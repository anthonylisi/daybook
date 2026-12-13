/* Sign-in and sync with the server. Entries are saved on the device first (see db.js);
   this file uploads what is waiting, then downloads anything newer from other devices. */
(function () {
  'use strict';
  var D = self.Daybook = self.Daybook || {};
  var cfg = self.DAYBOOK_CONFIG;
  var PAGE = 500;
  var OVERLAP_MS = 5 * 60 * 1000;

  function AuthError(message) { this.name = 'AuthError'; this.message = message; }
  AuthError.prototype = Object.create(Error.prototype);
  function NetError(message) { this.name = 'NetError'; this.message = message; }
  NetError.prototype = Object.create(Error.prototype);
  D.AuthError = AuthError;
  D.NetError = NetError;

  function announce() { document.dispatchEvent(new CustomEvent('daybook:changed')); }

  function request(path, options) {
    options = options || {};
    var headers = { apikey: cfg.key };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.token) headers.Authorization = 'Bearer ' + options.token;
    if (options.prefer) headers.Prefer = options.prefer;
    return fetch(cfg.url + path, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: 'no-store'
    }).catch(function () {
      throw new NetError('No connection to the sync server.');
    }).then(function (res) {
      return res.text().then(function (text) {
        var json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
        return { ok: res.ok, status: res.status, json: json };
      });
    });
  }

  function storeSession(json) {
    var session = {
      access_token: json.access_token,
      refresh_token: json.refresh_token,
      expires_at: Date.now() + (json.expires_in || 3600) * 1000,
      user: { id: json.user.id, email: json.user.email },
      expired: false
    };
    return D.kvSet('session', session).then(function () { return session; });
  }

  D.getSession = function () { return D.kvGet('session'); };

  D.signIn = function (email, password) {
    return request('/auth/v1/token?grant_type=password', {
      method: 'POST', body: { email: email, password: password }
    }).then(function (r) {
      if (!r.ok || !r.json || !r.json.access_token) {
        var msg = r.json && (r.json.msg || r.json.error_description || r.json.message);
        throw new AuthError(r.status === 400 ? 'That email and password did not match.' : (msg || 'Sign-in failed.'));
      }
      return D.getSession().then(function (old) {
        // A different account must never inherit this device's entries.
        if (old && old.user && old.user.id !== r.json.user.id) {
          return D.clearEntries().then(function () { return D.kvDel('cursor'); });
        }
        // A fresh sign-in always pulls the full history, whatever position an earlier session left behind.
        if (!old) return D.kvDel('cursor');
      }).then(function () { return storeSession(r.json); });
    }).then(function (session) { announce(); return session; });
  };

  D.signOut = function () {
    // Let any sync in progress finish first, so it cannot write entries back after the wipe.
    var settle = syncing ? syncing.then(function () {}, function () {}) : Promise.resolve();
    return settle.then(D.getSession).then(function (session) {
      var tell = session && !session.expired
        ? request('/auth/v1/logout?scope=local', { method: 'POST', token: session.access_token }).catch(function () {})
        : Promise.resolve();
      return tell;
    }).then(function () {
      return Promise.all([D.kvDel('session'), D.kvDel('cursor'), D.kvDel('lastSync'), D.clearEntries()]);
    }).then(announce);
  };

  // Returns a usable access token, renewing it when it is about to run out.
  var renewing = null;
  function freshToken() {
    return D.getSession().then(function (session) {
      if (!session) throw new AuthError('Not signed in.');
      if (session.expired) throw new AuthError('Sign in again to resume sync.');
      if (session.expires_at - Date.now() > 60000) return session.access_token;
      if (renewing) return renewing;
      renewing = request('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', body: { refresh_token: session.refresh_token }
      }).then(function (r) {
        if (r.ok && r.json && r.json.access_token) {
          return storeSession(r.json).then(function (s) { return s.access_token; });
        }
        if (r.status === 400 || r.status === 401 || r.status === 403) {
          // Another open copy of the app may have renewed the session a moment ago: use that one.
          return D.getSession().then(function (now) {
            if (!now) throw new AuthError('Not signed in.');
            if (!now.expired && now.refresh_token !== session.refresh_token && now.expires_at - Date.now() > 60000) {
              return now.access_token;
            }
            now.expired = true;
            return D.kvSet('session', now).then(function () {
              throw new AuthError('Sign in again to resume sync.');
            });
          });
        }
        throw new NetError('The sync server did not respond properly (' + r.status + ').');
      });
      renewing.then(function () { renewing = null; }, function () { renewing = null; });
      return renewing;
    });
  }

  function serverFault(r) {
    if (r.status === 401 || r.status === 403) return new AuthError('Sign in again to resume sync.');
    var msg = r.json && r.json.message ? ' ' + r.json.message : '';
    return new NetError('The sync server refused the request (' + r.status + ').' + msg);
  }

  function fetchRows(token, ids) {
    var out = [];
    function next(from) {
      if (from >= ids.length) return Promise.resolve(out);
      var q = '/rest/v1/entries?select=id,kind,day,data,updated_at,deleted&id=in.(' + ids.slice(from, from + 50).join(',') + ')';
      return request(q, { token: token }).then(function (r) {
        if (!r.ok || !Array.isArray(r.json)) throw serverFault(r);
        out = out.concat(r.json);
        return next(from + 50);
      });
    }
    return next(0);
  }

  function pushAll(token) {
    return D.dirtyEntries().then(function (dirty) {
      if (!dirty.length) return 0;
      var batch = dirty.slice(0, PAGE);
      var rows = batch.map(function (e) {
        return { id: e.id, kind: e.kind, day: e.day, data: e.data, updated_at: e.updated_at, deleted: e.deleted };
      });
      return request('/rest/v1/entries?on_conflict=id&select=id', {
        method: 'POST', token: token, body: rows,
        prefer: 'resolution=merge-duplicates,return=representation'
      }).then(function (r) {
        if (!r.ok) throw serverFault(r);
        if (!Array.isArray(r.json)) return D.markSynced(rows);
        // The server lists the rows it stored. Any row it left out lost to a newer copy already there.
        var stored = {};
        r.json.forEach(function (x) { stored[x.id] = true; });
        var kept = rows.filter(function (x) { return stored[x.id]; });
        var lost = rows.filter(function (x) { return !stored[x.id]; });
        return D.markSynced(kept).then(function () {
          if (lost.length) return fetchRows(token, lost.map(function (x) { return x.id; }))
            .then(function (server) { return D.adoptRemote(lost, server); });
        });
      }).then(function () {
        if (dirty.length > PAGE) return pushAll(token).then(function (n) { return n + batch.length; });
        return batch.length;
      });
    });
  }

  function pullAll(token) {
    return D.kvGet('cursor').then(function (cursor) {
      // Read again from a few minutes before the last position. A row that another device was still
      // saving at that moment would otherwise be skipped for good; reading a row twice is harmless.
      var since = cursor ? new Date(Date.parse(cursor) - OVERLAP_MS).toISOString() : '1970-01-01T00:00:00Z';
      var newest = cursor;
      var total = 0;
      function page(offset) {
        var q = '/rest/v1/entries?select=id,kind,day,data,updated_at,deleted,synced_at' +
          '&synced_at=gt.' + encodeURIComponent(since) +
          '&order=synced_at.asc,id.asc&limit=' + PAGE + '&offset=' + offset;
        return request(q, { token: token }).then(function (r) {
          if (!r.ok || !Array.isArray(r.json)) throw serverFault(r);
          if (!r.json.length) return;
          // Rows from the overlap were seen before: only count the ones past the last position as new.
          total += r.json.filter(function (x) { return !cursor || x.synced_at > cursor; }).length;
          var last = r.json[r.json.length - 1].synced_at;
          if (!newest || last > newest) newest = last;
          return D.mergeRemote(r.json).then(function () {
            if (r.json.length === PAGE) return page(offset + PAGE);
          });
        });
      }
      return page(0).then(function () {
        if (newest && newest !== cursor) return D.kvSet('cursor', newest);
      }).then(function () { return total; });
    });
  }

  // One sync at a time. Resolves with { pushed, pulled }; rejects with AuthError or NetError.
  var syncing = null;
  D.sync = function () {
    if (syncing) return syncing;
    var result = {};
    syncing = freshToken().then(function (token) {
      return pushAll(token).then(function (n) {
        result.pushed = n;
        return pullAll(token);
      });
    }).then(function (n) {
      result.pulled = n;
      return D.kvSet('lastSync', Date.now());
    }).then(function () { return result; });
    var finish = function () { syncing = null; announce(); };
    syncing.then(finish, finish);
    return syncing;
  };

  D.isSyncing = function () { return !!syncing; };
})();
