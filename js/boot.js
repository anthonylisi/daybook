/* Safety net. Loaded before every other script and written to depend on none of them, so a fault
   anywhere else in the app cannot switch these off:
     1. a visible warning when any script fails
     2. offline support and updates
     3. syncing when the app opens or comes back to the front
     4. warnings about entries that exist only on this device, and about an overdue backup
   Every job is wrapped on its own, so one failing cannot stop the next. */
(function () {
  'use strict';
  var DAY = 86400000;
  function $(id) { return document.getElementById(id); }
  function put(id, text, tone) {
    var n = $(id);
    if (!n) return;
    n.textContent = text;
    if (tone !== undefined) n.className = 'value' + (tone ? ' ' + tone : '');
  }
  function guard(job) { try { job(); } catch (e) { /* one job failing must not stop the others */ } }

  /* ---------- 1. Warnings shown on every tab ---------- */
  var notes = {};
  function note(key, message) {
    if (message) notes[key] = message; else delete notes[key];
    var box = $('safetyBanner');
    if (!box) return;
    var keys = Object.keys(notes);
    box.textContent = '';
    keys.forEach(function (k) {
      var p = document.createElement('p');
      p.textContent = notes[k];
      box.appendChild(p);
    });
    if (notes.fault) {
      var a = document.createElement('a');
      a.href = 'rescue.html';
      a.textContent = 'Open Help and rescue';
      box.appendChild(a);
    }
    box.hidden = !keys.length;
  }

  window.addEventListener('error', function (ev) {
    var what = ev && ev.message ? ev.message : 'unknown error';
    var where = ev && ev.filename ? ' in ' + String(ev.filename).split('/').pop() : '';
    note('fault', 'Part of the app has failed (v' + (self.APP_VERSION || '?') + ': ' + what + where + '). ' +
      'Entries already saved are untouched. Help and rescue can back them up, upload them and reinstall the app.');
  });

  /* ---------- 2. Offline support and updates ---------- */
  guard(function () {
    if (!('serviceWorker' in navigator)) { put('vOffline', 'Not supported here', 'bad'); return; }
    var hadController = !!navigator.serviceWorker.controller;
    var reloading = false;

    function applyNow(reg) { if (reg.waiting) reg.waiting.postMessage('activate-update'); }

    function offerUpdate(reg) {
      if (!reg.waiting || !hadController) return;
      var banner = $('updateBanner'), btn = $('updateBtn');
      if (!banner || !btn) { applyNow(reg); return; }      // nothing to tap: just take the update
      banner.hidden = false;
      btn.onclick = function () { btn.disabled = true; applyNow(reg); };
    }

    // Follows a new version while it downloads. It ends up ready ("installed") or failed ("redundant").
    function follow(worker, onReady, onFail) {
      if (!worker) return;
      if (worker.state === 'installed') { onReady(); return; }
      worker.addEventListener('statechange', function () {
        if (worker.state === 'installed') onReady();
        else if (worker.state === 'redundant' && onFail) onFail();
      });
    }

    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController) { hadController = true; return; }   // first install: nothing to reload
      if (reloading) return;
      reloading = true;
      location.reload();
    });

    navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).then(function (reg) {
      // A version that finished downloading earlier is applied as the app opens: nothing is on screen to lose yet.
      if (reg.waiting && hadController) applyNow(reg);
      follow(reg.installing, function () { offerUpdate(reg); });
      reg.addEventListener('updatefound', function () {
        follow(reg.installing, function () { offerUpdate(reg); });
      });

      var check = $('updateCheckBtn');
      if (check) check.addEventListener('click', function () {
        var settled = false;
        put('updateStatus', 'Checking…');
        var slow = setTimeout(function () {
          if (!settled) put('updateStatus', 'Still checking. If this does not change, use Help and rescue to reinstall the app.');
        }, 15000);
        reg.update().then(function () {
          settled = true; clearTimeout(slow);
          if (reg.waiting) {
            put('updateStatus', 'Installing the new version…');
            applyNow(reg);
          } else if (reg.installing) {
            put('updateStatus', 'Downloading the new version…');
            follow(reg.installing, function () {
              put('updateStatus', 'Installing the new version…');
              applyNow(reg);
            }, function () {
              put('updateStatus', 'The download did not finish. Check your connection and tap again.');
            });
          } else {
            put('updateStatus', 'This is the latest version (v' + (self.APP_VERSION || '?') + ').');
          }
        }).catch(function (err) {
          settled = true; clearTimeout(slow);
          put('updateStatus', 'Could not check: ' + (err && err.message ? err.message : 'unknown error'));
        });
      });

      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible' && navigator.onLine) reg.update().catch(function () {});
      });
      return navigator.serviceWorker.ready;
    }).then(function () {
      put('vOffline', 'Yes', 'good');
    }).catch(function (err) {
      put('vOffline', 'Failed: ' + (err && err.message ? err.message : 'unknown error'), 'bad');
    });
  });

  /* ---------- 3. Sync without relying on any screen code ---------- */
  function trySync() {
    guard(function () {
      var D = self.Daybook;
      if (!D || !D.sync || !D.getSession || !navigator.onLine) return;
      D.getSession().then(function (session) {
        if (session && !session.expired) return D.sync();
      }).catch(function () {});
    });
  }

  /* ---------- 4. Entries stuck on this device, and the weekly backup ---------- */
  function checkData() {
    guard(function () {
      var D = self.Daybook;
      if (!D || !D.dirtyEntries || !D.kvGet) return;
      var now = Date.now();
      D.dirtyEntries().then(function (dirty) {
        var old = dirty.filter(function (e) { return now - Date.parse(e.updated_at) > DAY; });
        note('unsynced', old.length
          ? old.length + (old.length === 1 ? ' entry has' : ' entries have') + ' waited over a day to sync and ' +
            (old.length === 1 ? 'exists' : 'exist') + ' only on this device. Open the Check tab and tap Sync now.'
          : '');
      }).catch(function () {});
      Promise.all([D.kvGet('lastExport'), D.kvGet('firstOpened')]).then(function (v) {
        var since = v[0] || v[1];
        note('export', since && now - since > 7 * DAY
          ? 'Weekly backup is due: on the Check tab, tap Export my data and save the file.'
          : '');
      }).catch(function () {});
    });
  }

  self.DaybookSafety = { check: checkData, sync: trySync };

  window.addEventListener('load', function () { trySync(); checkData(); });
  window.addEventListener('online', trySync);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') { trySync(); checkData(); }
  });
  document.addEventListener('daybook:changed', checkData);
})();
