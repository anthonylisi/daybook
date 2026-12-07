/* Local database (IndexedDB). Everything is saved here first; sync copies it to the server later.
   Stores:  kv       small named values (session, sync position, storage-check markers)
            entries  every logged item, keyed by an id made on this device */
(function () {
  'use strict';
  var D = self.Daybook = self.Daybook || {};

  var dbPromise = new Promise(function (resolve, reject) {
    if (!('indexedDB' in self)) { reject(new Error('This browser has no local database.')); return; }
    var req = indexedDB.open('daybook', 2);
    req.onupgradeneeded = function () {
      var db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('entries')) {
        var s = db.createObjectStore('entries', { keyPath: 'id' });
        s.createIndex('dirty', 'dirty');   // 1 = waiting to sync, 0 = synced
        s.createIndex('kind', 'kind');
      }
    };
    req.onblocked = function () { reject(new Error('Close other open copies of this app, then reopen it.')); };
    req.onsuccess = function () {
      var db = req.result;
      db.onversionchange = function () { db.close(); };
      resolve(db);
    };
    req.onerror = function () { reject(req.error); };
  });

  // Runs work(store, setResult) inside one transaction and resolves when it has fully committed.
  function run(storeName, mode, work) {
    return dbPromise.then(function (db) {
      return new Promise(function (resolve, reject) {
        var result;
        var tx = db.transaction(storeName, mode);
        tx.oncomplete = function () { resolve(result); };
        tx.onerror = tx.onabort = function () { reject(tx.error || new Error('Local database error.')); };
        work(tx.objectStore(storeName), function (v) { result = v; });
      });
    });
  }

  D.kvGet = function (key) {
    return run('kv', 'readonly', function (s, done) {
      var r = s.get(key); r.onsuccess = function () { done(r.result); };
    });
  };
  D.kvSet = function (key, value) {
    return run('kv', 'readwrite', function (s) { s.put(value, key); });
  };
  D.kvDel = function (key) {
    return run('kv', 'readwrite', function (s) { s.delete(key); });
  };

  D.newId = function () {
    if (self.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    var h = Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  };

  D.localDay = function (date) {
    var d = date || new Date();
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };

  // Save a new entry or an edit. Always marks it as waiting to sync.
  D.saveEntry = function (fields) {
    var entry = {
      id: fields.id || D.newId(),
      kind: fields.kind,
      day: fields.day || D.localDay(),
      data: fields.data || {},
      updated_at: null,
      deleted: !!fields.deleted,
      dirty: 1
    };
    return run('entries', 'readwrite', function (s) {
      var now = Date.now();
      var r = s.get(entry.id);
      r.onsuccess = function () {
        // An edit is always stamped later than the copy it replaces, even if this device's clock runs slow.
        var t = r.result ? Math.max(now, Date.parse(r.result.updated_at) + 1) : now;
        entry.updated_at = new Date(t).toISOString();
        s.put(entry);
      };
    }).then(function () {
      if (typeof document !== 'undefined' && typeof CustomEvent === 'function') document.dispatchEvent(new CustomEvent('daybook:saved'));
      return entry;
    });
  };

  D.entriesByKind = function (kind) {
    return run('entries', 'readonly', function (s, done) {
      var r = s.index('kind').getAll(kind);
      r.onsuccess = function () { done(r.result.filter(function (e) { return !e.deleted; })); };
    });
  };

  D.allEntries = function () {
    return run('entries', 'readonly', function (s, done) {
      var r = s.getAll(); r.onsuccess = function () { done(r.result.filter(function (e) { return !e.deleted; })); };
    });
  };

  D.dirtyEntries = function () {
    return run('entries', 'readonly', function (s, done) {
      var r = s.index('dirty').getAll(1); r.onsuccess = function () { done(r.result); };
    });
  };

  D.dirtyCount = function () {
    return run('entries', 'readonly', function (s, done) {
      var r = s.index('dirty').count(1); r.onsuccess = function () { done(r.result); };
    });
  };

  // After a successful upload: clear the waiting mark, unless the entry was edited again meanwhile.
  D.markSynced = function (sent) {
    return run('entries', 'readwrite', function (s) {
      sent.forEach(function (row) {
        var r = s.get(row.id);
        r.onsuccess = function () {
          var local = r.result;
          if (local && local.updated_at === row.updated_at) { local.dirty = 0; s.put(local); }
        };
      });
    });
  };

  // The server kept its own newer copy of these rows and ignored ours. Take the server's copy,
  // unless the entry has been edited again on this device since it was sent.
  D.adoptRemote = function (sent, serverRows) {
    var sentAt = {};
    sent.forEach(function (row) { sentAt[row.id] = row.updated_at; });
    return run('entries', 'readwrite', function (s) {
      serverRows.forEach(function (row) {
        var r = s.get(row.id);
        r.onsuccess = function () {
          var local = r.result;
          if (local && local.updated_at !== sentAt[row.id]) return;
          s.put({
            id: row.id, kind: row.kind, day: row.day, data: row.data || {},
            updated_at: new Date(Date.parse(row.updated_at)).toISOString(),
            deleted: !!row.deleted, dirty: 0
          });
        };
      });
    });
  };

  // Take rows from the server. The latest edit wins; a newer unsynced local edit is kept.
  D.mergeRemote = function (rows) {
    return run('entries', 'readwrite', function (s) {
      rows.forEach(function (row) {
        var r = s.get(row.id);
        r.onsuccess = function () {
          var local = r.result;
          // Only an unsynced local edit can outrank the server. A synced copy always yields, so a device
          // whose clock once ran fast cannot hold on to a stale entry.
          if (local && local.dirty && Date.parse(local.updated_at) > Date.parse(row.updated_at)) return;
          if (local && local.dirty && Date.parse(local.updated_at) === Date.parse(row.updated_at)) {
            local.dirty = 0; s.put(local); return;
          }
          s.put({
            id: row.id, kind: row.kind, day: row.day, data: row.data || {},
            // Keep the device's own timestamp format so later comparisons are exact.
            updated_at: new Date(Date.parse(row.updated_at)).toISOString(),
            deleted: !!row.deleted, dirty: 0
          });
        };
      });
    });
  };

  D.clearEntries = function () {
    return run('entries', 'readwrite', function (s) { s.clear(); });
  };
})();
