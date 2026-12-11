/* Screen logic for the shell: tabs, account and sync, the device checks, and app updates. */
(function () {
  'use strict';
  var D = self.Daybook;
  var $ = function (id) { return document.getElementById(id); };
  function set(id, text, tone) {
    var el = $(id);
    el.textContent = text;
    el.className = 'value' + (tone ? ' ' + tone : '');
  }
  function errText(err) { return err && err.message ? err.message : 'Unknown error.'; }

  $('version').textContent = 'v' + (self.APP_VERSION || '?');

  /* ---------- Tabs ---------- */
  var TITLES = { check: 'Check', week: 'Week', workout: 'Workout' };
  function showTab() {
    var name = location.hash.slice(1);
    if (!TITLES[name]) name = 'week';
    document.querySelectorAll('.panel').forEach(function (p) { p.hidden = p.dataset.panel !== name; });
    document.querySelectorAll('nav.tabs a').forEach(function (a) {
      if (a.dataset.tab === name) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    $('title').textContent = TITLES[name];
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', showTab);
  showTab();

  /* ---------- Installed or browser tab ---------- */
  var isPhone = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  var standalone = window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  set('vMode', standalone ? 'Installed app' : 'Browser tab', standalone || !isPhone ? 'good' : 'warn');
  // The install hint only matters on a phone; on a computer a browser tab is the intended way in.
  $('installHint').hidden = standalone || !isPhone;

  /* ---------- Connection ---------- */
  function showOnline() {
    set('vOnline', navigator.onLine ? 'Online' : 'Offline', navigator.onLine ? '' : 'warn');
    $('offlineBanner').hidden = navigator.onLine;
  }
  window.addEventListener('online', function () { showOnline(); autoSync(); });
  window.addEventListener('offline', showOnline);
  showOnline();

  /* ---------- Dates ---------- */
  function fmtDate(ms) {
    return new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }
  function fmtTime(ms) {
    return new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  }
  function daysBetween(fromMs, toMs) {
    var a = new Date(fromMs); a.setHours(0, 0, 0, 0);
    var b = new Date(toMs); b.setHours(0, 0, 0, 0);
    return Math.round((b - a) / 86400000);
  }
  function ago(ms) {
    var mins = Math.round((Date.now() - ms) / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return mins + ' min ago';
    if (mins < 60 * 24) return Math.round(mins / 60) + ' h ago';
    return fmtTime(ms);
  }

  /* ---------- Account and sync ---------- */
  var DAY_MS = 86400000;
  var lastProblem = '';

  function renderAccount() {
    return Promise.all([D.getSession(), D.kvGet('lastSync'), D.dirtyCount()]).then(function (v) {
      var session = v[0], lastSync = v[1], pending = v[2];
      var signedIn = !!session && !session.expired;
      $('signInForm').hidden = signedIn;
      $('account').hidden = !signedIn;
      $('syncTest').hidden = !session;
      if (session && session.expired && !$('email').value) $('email').value = session.user.email;

      if (signedIn) {
        set('vUser', session.user.email);
        set('vSynced', D.isSyncing() ? 'Syncing…' : (lastSync ? ago(lastSync) : 'Not yet'));
        set('vPending', pending ? pending + (pending === 1 ? ' entry' : ' entries') : 'Nothing', pending ? 'warn' : 'good');
        $('syncBtn').disabled = D.isSyncing();
      }

      var stale = '';
      if (session && session.expired) {
        stale = 'Sync is paused: sign in again on the Check tab. Until you do, unsynced entries exist only on this device.';
      } else if (signedIn && lastSync && Date.now() - lastSync > DAY_MS) {
        stale = 'Not synced since ' + fmtTime(lastSync) + '. ' +
          (pending ? pending + ' waiting on this device. ' : '') +
          'If this continues with a good connection, the Supabase project may be paused: open its dashboard and press Restore.';
      }
      $('staleBanner').textContent = stale;
      $('staleBanner').hidden = !stale;
      return renderNotes();
    }).catch(function (err) {
      $('accountStatus').textContent = 'Local storage failed: ' + errText(err);
    });
  }

  function runSync(quiet) {
    if (!quiet) $('accountStatus').textContent = 'Syncing…';
    var p = D.sync().then(function (r) {
      lastProblem = '';
      $('accountStatus').textContent = quiet ? '' :
        'Synced. Sent ' + r.pushed + ', received ' + r.pulled + '.';
      return r;
    }, function (err) {
      var signedOut = err && err.name === 'AuthError';
      // Background attempts stay quiet when simply offline; the banner covers that.
      if (!quiet || signedOut || navigator.onLine) {
        lastProblem = errText(err);
        $('accountStatus').textContent = lastProblem;
      }
      throw err;
    });
    renderAccount();
    return p;
  }

  function autoSync() {
    D.getSession().then(function (session) {
      if (session && !session.expired && navigator.onLine) runSync(true).catch(function () {});
    }).catch(function () {});
  }

  $('signInForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var email = $('email').value.trim();
    var password = $('password').value;
    if (!email || !password) return;
    $('signInBtn').disabled = true;
    $('accountStatus').textContent = 'Signing in…';
    D.signIn(email, password).then(function () {
      $('password').value = '';
      $('accountStatus').textContent = 'Signed in.';
      return runSync(false).catch(function () {});
    }, function (err) {
      $('accountStatus').textContent = errText(err);
    }).then(function () { $('signInBtn').disabled = false; });
  });

  $('syncBtn').addEventListener('click', function () { runSync(false).catch(function () {}); });

  $('signOutBtn').addEventListener('click', function () {
    D.dirtyCount().then(function (pending) {
      var msg = pending
        ? pending + ' unsynced ' + (pending === 1 ? 'entry' : 'entries') + ' on this device will be lost. Sign out anyway?'
        : 'Sign out? Entries are removed from this device and stay in your database.';
      if (!window.confirm(msg)) return;
      return D.signOut().then(function () { $('accountStatus').textContent = 'Signed out.'; });
    }).catch(function (err) { $('accountStatus').textContent = errText(err); });
  });

  /* ---------- Sync test notes ---------- */
  var deviceName = /iPhone|iPod/.test(navigator.userAgent) ? 'iPhone'
    : /iPad/.test(navigator.userAgent) ? 'iPad'
    : /Android/.test(navigator.userAgent) ? 'Phone' : 'Computer';

  function renderNotes() {
    return D.entriesByKind('test-note').then(function (notes) {
      notes.sort(function (a, b) { return a.updated_at < b.updated_at ? 1 : -1; });
      var list = $('noteList');
      list.textContent = '';
      notes.slice(0, 6).forEach(function (n) {
        var li = document.createElement('li');
        li.appendChild(document.createTextNode(n.data.text || ''));
        var meta = document.createElement('span');
        meta.className = 'meta' + (n.dirty ? ' pending' : '');
        meta.textContent = (n.data.from || 'Unknown device') + ' · ' + fmtTime(Date.parse(n.updated_at)) +
          (n.dirty ? ' · waiting to sync' : ' · synced');
        li.appendChild(meta);
        list.appendChild(li);
      });
    });
  }

  $('syncNoteBtn').addEventListener('click', function () {
    var text = $('syncNote').value.trim();
    if (!text) { $('syncNoteStatus').textContent = 'Type a note first.'; return; }
    D.saveEntry({ kind: 'test-note', data: { text: text, from: deviceName } }).then(function () {
      $('syncNote').value = '';
      $('syncNoteStatus').textContent = 'Saved on this device.';
      renderAccount();
      return runSync(true).then(function () {
        $('syncNoteStatus').textContent = 'Saved and synced.';
      }, function () {
        $('syncNoteStatus').textContent = 'Saved on this device. It will sync when it can.';
      });
    }).catch(function (err) {
      $('syncNoteStatus').textContent = 'Could not save: ' + errText(err);
    });
  });

  document.addEventListener('daybook:changed', renderAccount);

  /* ---------- Unsynced count, shown on every tab ---------- */
  function showUnsynced() {
    D.dirtyCount().then(function (n) {
      $('unsynced').hidden = !n;
      $('unsynced').textContent = n + ' unsynced';
    }).catch(function () {});
  }
  document.addEventListener('daybook:saved', showUnsynced);
  document.addEventListener('daybook:changed', showUnsynced);
  showUnsynced();

  /* ---------- Exercise photos: saved on the device so the guides work with no connection ---------- */
  function savePhotos() {
    if (!D.Guide) { set('vPhotos', 'Not available here', 'warn'); return; }
    D.Guide.savePhotos(function (saved, total) {
      set('vPhotos', saved + ' of ' + total, saved === total ? 'good' : 'warn');
    }).then(function (r) {
      set('vPhotos', r.saved + ' of ' + r.total + (r.saved === r.total ? '' : ' (open the app with a connection)'), r.saved === r.total ? 'good' : 'warn');
    }).catch(function () { set('vPhotos', 'Not available here', 'warn'); });
  }
  // The guide code loads after this file, so wait for the whole page before using it.
  window.addEventListener('load', savePhotos);
  window.addEventListener('online', savePhotos);

  /* ---------- Export everything to a file ---------- */
  $('exportBtn').addEventListener('click', function () {
    D.allEntries().then(function (entries) {
      var name = 'daybook-export-' + D.localDay() + '.json';
      var text = JSON.stringify({ exportedAt: new Date().toISOString(), app: self.APP_VERSION, entries: entries }, null, 1);
      var file = null;
      try { file = new File([text], name, { type: 'application/json' }); } catch (e) { /* older browser */ }
      // On a phone, hand the file to the share sheet (Save to Files); on a computer, download it.
      if (isPhone && file && navigator.canShare && navigator.canShare({ files: [file] })) {
        return navigator.share({ files: [file], title: name }).then(function () { return entries.length; });
      }
      var url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      var a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      return entries.length;
    }).then(function (n) {
      $('exportStatus').textContent = 'Exported ' + n + ' entries.';
    }).catch(function (err) {
      $('exportStatus').textContent = err && err.name === 'AbortError' ? 'Export cancelled.' : 'Export failed: ' + errText(err);
    });
  });

  /* ---------- Storage check ---------- */
  function showNote(note) {
    if (note && note.text) set('vNote', '“' + note.text + '” · ' + fmtDate(note.savedAt), 'good');
    else set('vNote', 'None saved', 'warn');
  }

  function storageCheck() {
    var now = Date.now();
    return D.kvGet('firstOpened').then(function (first) {
      if (!first) { first = now; return D.kvSet('firstOpened', first).then(function () { return first; }); }
      return first;
    }).then(function (first) {
      set('vFirst', fmtDate(first));
      set('vDays', String(daysBetween(first, now)));
      return D.kvGet('opens');
    }).then(function (opens) {
      opens = (opens || 0) + 1;
      set('vOpens', String(opens));
      return D.kvSet('opens', opens);
    }).then(function () {
      return D.kvGet('note');
    }).then(showNote).catch(function (err) {
      ['vFirst', 'vDays', 'vOpens', 'vNote'].forEach(function (id) { set(id, 'Unavailable', 'bad'); });
      $('noteStatus').textContent = 'Local storage failed: ' + errText(err) + ' Private browsing blocks it.';
      $('saveNote').disabled = true;
    });
  }

  $('saveNote').addEventListener('click', function () {
    var text = $('noteInput').value.trim();
    if (!text) { $('noteStatus').textContent = 'Type a word first.'; return; }
    var note = { text: text, savedAt: Date.now() };
    D.kvSet('note', note).then(function () {
      showNote(note);
      $('noteInput').value = '';
      $('noteStatus').textContent = 'Saved on this device only.';
      showUsage();
    }).catch(function (err) {
      $('noteStatus').textContent = 'Could not save: ' + errText(err);
    });
  });

  function showUsage() {
    if (!(navigator.storage && navigator.storage.estimate)) { set('vUsage', 'Not reported'); return; }
    navigator.storage.estimate().then(function (e) {
      var kb = Math.round((e.usage || 0) / 1024);
      set('vUsage', kb < 1024 ? kb + ' KB' : (kb / 1024).toFixed(1) + ' MB');
    }).catch(function () { set('vUsage', 'Not reported'); });
  }
  function persistCheck() {
    if (!(navigator.storage && navigator.storage.persist)) { set('vPersist', 'Not supported here', 'warn'); return; }
    navigator.storage.persisted().then(function (already) {
      return already ? true : navigator.storage.persist();
    }).then(function (ok) {
      set('vPersist', ok ? 'Yes' : 'Not granted', ok ? 'good' : 'warn');
    }).catch(function () { set('vPersist', 'Not reported', 'warn'); });
  }

  storageCheck().then(function () {
    persistCheck();
    showUsage();
    return renderAccount();
  }).then(autoSync);

  // Sync again whenever the app returns to the front, and keep "last synced" current.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') { renderAccount(); autoSync(); }
  });
  setInterval(function () { if (document.visibilityState === 'visible') renderAccount(); }, 60000);

  /* ---------- Keep the screen on ---------- */
  var wakeLock = null;
  var wakeWanted = false;
  function wakeUi() { $('wakeBtn').textContent = wakeWanted ? 'Turn off' : 'Turn on'; }
  function requestWake() {
    if (!('wakeLock' in navigator)) {
      wakeWanted = false; wakeUi();
      $('wakeStatus').textContent = 'Not supported on this device.';
      return;
    }
    navigator.wakeLock.request('screen').then(function (lock) {
      wakeLock = lock;
      $('wakeStatus').textContent = 'On. The screen should stay awake while this app is open.';
      lock.addEventListener('release', function () {
        wakeLock = null;
        if (wakeWanted) $('wakeStatus').textContent = 'Paused while the app was in the background.';
      });
    }).catch(function (err) {
      wakeWanted = false; wakeUi();
      $('wakeStatus').textContent = 'The device refused: ' + (err && err.name ? err.name : 'unknown reason') + '.';
    });
  }
  $('wakeBtn').addEventListener('click', function () {
    wakeWanted = !wakeWanted;
    wakeUi();
    if (wakeWanted) { requestWake(); return; }
    if (wakeLock) wakeLock.release();
    $('wakeStatus').textContent = 'Off.';
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && wakeWanted && !wakeLock) requestWake();
  });

  /* ---------- Offline support and updates ---------- */
  if (!('serviceWorker' in navigator)) {
    set('vOffline', 'Not supported here', 'bad');
    return;
  }
  var hadController = !!navigator.serviceWorker.controller;
  var reloading = false;

  function offerUpdate(reg) {
    if (!reg.waiting || !hadController) return;
    $('updateBanner').hidden = false;
    $('updateBtn').onclick = function () {
      $('updateBtn').disabled = true;
      reg.waiting.postMessage('activate-update');
    };
  }

  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (!hadController) { hadController = true; return; }   // first install: nothing to reload
    if (reloading) return;
    reloading = true;
    location.reload();
  });

  // Follows a new version while it downloads. It ends up either ready ("installed") or failed ("redundant").
  function follow(worker, onReady, onFail) {
    if (!worker) return;
    if (worker.state === 'installed') { onReady(); return; }
    worker.addEventListener('statechange', function () {
      if (worker.state === 'installed') onReady();
      else if (worker.state === 'redundant' && onFail) onFail();
    });
  }
  function applyNow(reg) { if (reg.waiting) reg.waiting.postMessage('activate-update'); }

  navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).then(function (reg) {
    // A version that finished downloading earlier is applied as the app opens: nothing is on screen to lose yet.
    if (reg.waiting && hadController) applyNow(reg);
    // One may already be downloading by the time this code runs; without this it would never be offered.
    follow(reg.installing, function () { offerUpdate(reg); });
    reg.addEventListener('updatefound', function () {
      follow(reg.installing, function () { offerUpdate(reg); });
    });

    $('updateCheckBtn').addEventListener('click', function () {
      var status = $('updateStatus');
      var settled = false;
      status.textContent = 'Checking…';
      var slow = setTimeout(function () {
        if (!settled) status.textContent = 'Still checking. If this does not change, close the app fully and open it again.';
      }, 15000);
      reg.update().then(function () {
        settled = true; clearTimeout(slow);
        if (reg.waiting) {
          status.textContent = 'Installing the new version…';
          applyNow(reg);
        } else if (reg.installing) {
          status.textContent = 'Downloading the new version…';
          follow(reg.installing, function () {
            status.textContent = 'Installing the new version…';
            applyNow(reg);
          }, function () {
            status.textContent = 'The download did not finish. Check your connection and tap again.';
          });
        } else {
          status.textContent = 'This is the latest version (v' + self.APP_VERSION + ').';
        }
      }).catch(function (err) {
        settled = true; clearTimeout(slow);
        status.textContent = 'Could not check: ' + errText(err);
      });
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && navigator.onLine) reg.update().catch(function () {});
    });
    return navigator.serviceWorker.ready;
  }).then(function () {
    set('vOffline', 'Yes', 'good');
    showUsage();
  }).catch(function (err) {
    set('vOffline', 'Failed: ' + errText(err), 'bad');
  });
})();
