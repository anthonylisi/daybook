/* The Workout tab: a guided walkthrough of one session. Every set is saved the moment it is entered,
   so a half-finished workout can be picked up again after the app is closed. */
(function () {
  'use strict';
  var D = self.Daybook, P = D.Plan, el = D.el;
  var root = document.getElementById('workoutRoot');
  var state = { idx: null, plan: null, session: null, ex: null, draft: {}, deferred: false,
                summary: null, skipScreen: false, screenDraft: null, message: '', history: false, subForm: false };

  function today() { return D.localDay(); }
  function fmtW(n) { return (Math.round(n * 10) / 10).toString(); }
  function dayLabel(day) {
    return P.toDate(day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  }
  function stamp(data) { data.plan = state.plan.version; return data; }
  function week() { return Math.max(1, P.weekNumber(state.plan, today())); }

  /* ---------- Rest timer: counts to a fixed end time, so it is right after the phone locks ---------- */
  var rest = { end: 0, total: 0, beeped: true };
  try {
    var storedRest = JSON.parse(localStorage.getItem('daybook.rest') || 'null');
    if (storedRest && storedRest.end > Date.now() - 600000) { rest.end = storedRest.end; rest.total = storedRest.total; rest.beeped = storedRest.end < Date.now(); }
  } catch (e) { /* no stored timer */ }
  function keepRest() { try { localStorage.setItem('daybook.rest', JSON.stringify({ end: rest.end, total: rest.total })); } catch (e) {} }
  function startRest(seconds) { rest.end = Date.now() + seconds * 1000; rest.total = seconds; rest.beeped = false; keepRest(); }
  function clearRest() { rest.end = 0; rest.beeped = true; keepRest(); }

  // A phone on silent mutes the beep unless the page asks to play like a music app does.
  var loud = false;
  try { loud = localStorage.getItem('daybook.loud') === '1'; } catch (e) {}
  function applySound() { try { if (navigator.audioSession) navigator.audioSession.type = loud ? 'playback' : 'auto'; } catch (e) {} }
  applySound();

  var audio = null;
  // After a call, an alarm or a locked screen the phone can leave sound "interrupted" rather than "suspended".
  // Anything other than running is asked to start again; the phone allows that on the next tap at the latest.
  function wakeSound() {
    try {
      if (!audio || audio.state === 'running' || audio.state === 'closed') return;
      var p = audio.resume();
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }
  function primeSound() {                       // must be called from a tap for the phone to allow sound later
    try {
      if (!audio || audio.state === 'closed') { var A = self.AudioContext || self.webkitAudioContext; audio = A ? new A() : null; }
      wakeSound();
    } catch (e) {}
  }
  document.addEventListener('touchend', wakeSound, true);
  document.addEventListener('click', wakeSound, true);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') wakeSound(); });
  function beep() {
    try {
      if (!audio) return;
      wakeSound();
      [[0, 880], [0.32, 880], [0.64, 1175]].forEach(function (p) {       // three short tones, the last one higher
        var at = audio.currentTime + p[0];
        var o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = p[1]; o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(0.6, at);
        g.gain.exponentialRampToValueAtTime(0.001, at + 0.28);
        o.start(at); o.stop(at + 0.3);
      });
    } catch (e) {}
  }
  function clockText(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
  }
  function tick() {
    var box = document.getElementById('restBox');
    if (!rest.end || !box) return;
    var left = rest.end - Date.now();
    var over = left <= 0;
    document.getElementById('restClock').textContent = over ? 'Go' : clockText(left);
    document.getElementById('restLabel').textContent = over
      ? 'Rest over ' + clockText(-left) + ' ago. Start the next set.'
      : 'Rest · ' + clockText(rest.total * 1000) + ' planned';
    box.className = 'card rest' + (over ? ' over' : '');
    if (over && !rest.beeped) { rest.beeped = true; beep(); }
  }
  setInterval(tick, 250);

  /* ---------- Keep the screen on during a workout ---------- */
  var lock = null, wantLock = false;
  function holdScreen() {
    wantLock = true;
    if (lock || !('wakeLock' in navigator)) return;
    navigator.wakeLock.request('screen').then(function (l) {
      lock = l;
      l.addEventListener('release', function () { lock = null; });
    }).catch(function () {});
  }
  function freeScreen() { wantLock = false; if (lock) lock.release().catch(function () {}); }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') { if (wantLock) holdScreen(); refresh(); }
  });

  /* ---------- Loading ---------- */
  function load() {
    return Promise.all([D.allEntries(), D.getSession()]).then(function (v) {
      state.idx = P.index(v[0]);
      state.session = v[1] || null;
      state.plan = state.idx.plan ? state.idx.plan.data.plan : null;
    });
  }
  function typing() {
    var a = document.activeElement;
    return a && root.contains(a) && a.tagName === 'INPUT';
  }
  function refresh() {
    return load().then(function () {
      if (typing()) { state.deferred = true; return; }
      render();
    }).catch(function (err) {
      root.textContent = 'Local storage failed: ' + (err && err.message ? err.message : 'unknown error');
    });
  }
  root.addEventListener('focusout', function () {
    setTimeout(function () { if (state.deferred && !typing()) { state.deferred = false; render(); } }, 0);
  });
  // Called after a tap that saved something. A phone leaves the last field focused when a button
  // is tapped, so let go of it first; otherwise the redraw would wait for the keyboard to close.
  function saved() {
    var a = document.activeElement;
    if (a && root.contains(a) && a.blur) a.blur();
    state.deferred = false;
    return refresh().then(D.syncSoon);
  }

  /* ---------- Drawing: which screen? ---------- */
  function render() {
    root.textContent = '';
    if (!state.plan) {
      root.appendChild(el('div', { class: 'empty' }, [el('h2', { text: 'No plan loaded' }),
        el('p', { text: 'Import your plan file on the Check tab first.' })]));
      return;
    }
    if (!state.session) {
      root.appendChild(el('div', { class: 'banner stale', text: 'Not signed in: sets stay on this device only. Sign in on the Check tab.' }));
    }
    if (state.summary) { renderSummary(); return; }
    var active = P.activeWorkout(state.idx);
    if (active) { holdScreen(); renderWorkout(active); }
    else { freeScreen(); renderHome(); }
    tick();
  }

  /* ---------- Home: what is next ---------- */
  function renderHome() {
    var plan = state.plan, idx = state.idx, now = today();
    var n = week(), rule = P.rule(plan, n);
    var view = P.buildWeek(plan, n, idx, now);
    var info = view.days.filter(function (d) { return d.isToday; })[0] || null;
    var next = P.nextLift(plan, idx);
    var s = plan.sessions[next];

    if (!idx.screen && !state.skipScreen) { root.appendChild(screenCard()); }

    var card = el('div', { class: 'card' });
    var liftToday = info && info.type === 'lift' && info.status === 'planned';
    var owed = view.missedLifts[0] || null;              // a lift missed earlier this week, not yet made up
    var wd = function (day) { return P.toDate(day).toLocaleDateString(undefined, { weekday: 'long' }); };
    var makeUp = owed && !liftToday && !(info && info.status === 'done');
    if (info && info.status === 'done') {
      card.appendChild(el('h2', { text: 'Today is done' }));
      card.appendChild(el('p', { text: info.title + ' is logged. Next lift in the sequence: ' + s.name + '.' }));
    } else if (info && info.type === 'cardio') {
      card.appendChild(el('h2', { text: info.title + ' · ' + info.lengthLabel }));
      card.appendChild(el('p', { text: info.note }));
      card.appendChild(el('div', { class: 'actions' }, [el('button', { type: 'button', text: 'Mark cardio done',
        onclick: function () {
          D.saveEntry({ kind: 'session', day: now, data: stamp({ type: 'cardio', session: info.session }) }).then(saved);
        } })]));
      if (makeUp) card.appendChild(el('p', { class: 'note shift', text: 'You missed ' + wd(owed.day) + '\'s lift. You can make it up today instead of cardio.' }));
    } else if (liftToday) {
      card.appendChild(el('h2', { text: 'Today: ' + s.name + ' · ' + s.focus }));
      card.appendChild(el('p', { text: 'About ' + (rule.liftMinutes || s.minutes) + ' minutes. ' + (rule.liftNote || '') }));
      if (info.makesUp) card.appendChild(el('p', { class: 'note shift', text: 'This makes up ' + wd(info.makesUp) + '\'s lift.' }));
    } else if (makeUp) {
      card.appendChild(el('h2', { text: 'Make up ' + wd(owed.day) + '\'s lift' }));
      card.appendChild(el('p', { text: s.name + ' · ' + s.focus + '. About ' + (rule.liftMinutes || s.minutes) + ' minutes. It counts toward this week.' }));
    } else if (info && info.status === 'moved') {
      card.appendChild(el('h2', { text: 'Today\'s lift is moved to ' + wd(info.movedTo) }));
      card.appendChild(el('p', { text: 'Next lift in the sequence: ' + s.name + ' · ' + s.focus + '.' }));
    } else {
      card.appendChild(el('h2', { text: now < plan.start ? 'The plan starts ' + dayLabel(plan.start) : 'No lift planned today' }));
      card.appendChild(el('p', { text: 'Next lift in the sequence: ' + s.name + ' · ' + s.focus + '.' }));
    }
    var cardioToday = info && info.type === 'cardio' && info.status !== 'done';
    card.appendChild(el('div', { class: 'actions' }, [el('button', { type: 'button', class: liftToday || (makeUp && !cardioToday) ? '' : 'quiet',
      text: (liftToday ? 'Start ' : makeUp ? 'Make up the lift: ' : cardioToday ? 'Lift instead: ' : 'Start anyway: ') + s.name,
      onclick: function () { startWorkout(next, n); } })]));
    root.appendChild(card);

    var done = idx.workouts.filter(function (w) { return w.data.finishedAt; })
      .sort(function (a, b) { return b.data.finishedAt - a.data.finishedAt; }).slice(0, 4);
    if (done.length) {
      var recent = el('div', { class: 'card' }, [el('h2', { text: 'Recent workouts' })]);
      var list = el('ul', { class: 'rows' });
      done.forEach(function (w) {
        var name = (plan.sessions[w.data.session] || {}).name || w.data.session;
        list.appendChild(el('li', {}, [el('span', { class: 'label', text: dayLabel(w.day) }),
          el('span', { class: 'value', text: name + ' · ' + P.setsOf(idx, w.id).length + ' sets' })]));
      });
      recent.appendChild(list);
      recent.appendChild(el('div', { class: 'actions' }, [el('button', { type: 'button', class: 'quiet', text: 'Review the last one',
        onclick: function () { state.summary = done[0].id; render(); } })]));
      root.appendChild(recent);
    }

    if (idx.screen) {
      root.appendChild(el('div', { class: 'actions' }, [el('button', { type: 'button', class: 'quiet', text: 'Redo the movement screen',
        onclick: function () { state.screenDraft = null; state.redoScreen = true; root.insertBefore(screenCard(), root.firstChild); } })]));
    }
    root.appendChild(soundCard());
    root.appendChild(stopCard());
  }

  /* ---------- The rest-over beep ---------- */
  function soundCard() {
    var status = el('p', { class: 'note', role: 'status', text: '' });
    var kids = [el('summary', { text: 'Rest timer sound' }),
      el('p', { class: 'note', text: 'Three short tones play when a rest ends, while the app is open on screen. A locked phone stays quiet.' })];
    var buttons = [el('button', { type: 'button', class: 'quiet', text: 'Test the beep', onclick: function () {
      primeSound(); beep();
      status.textContent = 'Played. If you heard nothing, check the volume' + (loud ? '.' : ' and the silent switch.');
    } })];
    if (navigator.audioSession) {
      buttons.push(el('button', { type: 'button', class: 'quiet', 'aria-pressed': String(loud),
        text: 'Sound on silent: ' + (loud ? 'On' : 'Off'), onclick: function () {
          loud = !loud;
          try { localStorage.setItem('daybook.loud', loud ? '1' : '0'); } catch (e) {}
          applySound(); render();
        } }));
      kids.push(el('p', { class: 'note', text: 'Sound on silent lets the beep play with the silent switch on. It may pause music from another app: test it once with your music playing.' }));
    } else {
      kids.push(el('p', { class: 'note', text: 'With the phone on silent the beep is muted; the timer still turns green.' }));
    }
    kids.push(el('div', { class: 'actions' }, buttons));
    kids.push(status);
    return el('details', { class: 'card plain' }, kids);
  }

  /* ---------- The one-time movement screen ---------- */
  function screenCard() {
    var plan = state.plan;
    var old = state.idx.screen && state.idx.screen.data.results;
    var draft = state.screenDraft = state.screenDraft || (old ? JSON.parse(JSON.stringify(old)) : {});
    var card = el('div', { class: 'card check' }, [
      el('h2', { text: 'Before the first lift: the screen' }),
      el('p', { text: '10 minutes, no weight, once. Each result picks which version of a lift you start on. Film the first two from the side.' })
    ]);
    plan.screen.forEach(function (t) {
      var pass = el('button', { type: 'button', class: 'quiet', 'aria-pressed': String(draft[t.id] === 'pass'), text: 'Pass' });
      var fail = el('button', { type: 'button', class: 'quiet', 'aria-pressed': String(draft[t.id] === 'fail'), text: 'Fail' });
      var out = el('p', { class: 'note', text: draft[t.id] ? 'You will use: ' + (draft[t.id] === 'pass' ? t.pass : t.fail) : 'Pass: ' + t.pass + '. Fail: ' + t.fail + '.' });
      function pick(v) {
        draft[t.id] = v;
        pass.setAttribute('aria-pressed', String(v === 'pass'));
        fail.setAttribute('aria-pressed', String(v === 'fail'));
        out.textContent = 'You will use: ' + (v === 'pass' ? t.pass : t.fail);
      }
      pass.addEventListener('click', function () { pick('pass'); });
      fail.addEventListener('click', function () { pick('fail'); });
      card.appendChild(el('div', { class: 'screen-test' }, [el('p', { text: t.test }), el('div', { class: 'choice' }, [pass, fail]), out]));
    });
    var status = el('div', { class: 'status', role: 'status' });
    card.appendChild(el('div', { class: 'actions' }, [
      el('button', { type: 'button', text: 'Save results', onclick: function () {
        var missing = plan.screen.filter(function (t) { return !draft[t.id]; });
        if (missing.length) { status.textContent = 'Mark each test Pass or Fail first.'; return; }
        var e = state.idx.screen;
        state.screenDraft = null; state.redoScreen = false;
        D.saveEntry({ id: e && e.id, kind: 'screen', day: e ? e.day : today(), data: stamp({ results: draft }) }).then(saved);
      } }),
      el('button', { type: 'button', class: 'quiet', text: old ? 'Cancel' : 'Skip for now', onclick: function () {
        state.screenDraft = null; state.redoScreen = false;
        if (!old) state.skipScreen = true;
        render();
      } })
    ]));
    if (!old) card.appendChild(el('p', { class: 'note', text: 'If you skip it, the app uses the easier version of each lift until you do it.' }));
    card.appendChild(status);
    return card;
  }

  /* ---------- Starting, finishing, discarding ---------- */
  function startWorkout(sessionId, n) {
    primeSound();
    state.ex = 0; state.draft = {}; state.message = ''; state.history = false; state.subForm = false;
    clearRest();
    D.saveEntry({ kind: 'workout', day: today(), data: stamp({ session: sessionId, week: n, startedAt: Date.now(), finishedAt: null }) })
      .then(saved).then(function () { window.scrollTo(0, 0); });
  }

  function finishWorkout(w) {
    var data = JSON.parse(JSON.stringify(w.data));
    data.finishedAt = data.firstFinishedAt || Date.now();
    var already = state.idx.sessions.some(function (s) { return s.day === w.day && s.data.type === 'lift'; });
    clearRest(); freeScreen();
    D.saveEntry({ id: w.id, kind: 'workout', day: w.day, data: data }).then(function () {
      if (already) return;
      return D.saveEntry({ kind: 'session', day: w.day, data: stamp({ type: 'lift', session: w.data.session, workout: w.id }) });
    }).then(function () {
      state.summary = w.id; state.ex = null; state.draft = {};
      return saved();
    }).then(function () { window.scrollTo(0, 0); });
  }

  function discardWorkout(w) {
    var sets = P.setsOf(state.idx, w.id);
    var msg = sets.length ? 'Discard this workout and its ' + sets.length + ' logged sets?' : 'Discard this workout?';
    if (!window.confirm(msg)) return;
    clearRest(); freeScreen();
    var jobs = sets.map(function (s) { return D.saveEntry({ id: s.id, kind: 'set', day: s.day, data: s.data, deleted: true }); });
    jobs.push(D.saveEntry({ id: w.id, kind: 'workout', day: w.day, data: w.data, deleted: true }));
    Promise.all(jobs).then(function () { state.ex = null; state.draft = {}; return saved(); });
  }

  // Opens a finished workout again so its sets can be corrected. Its place in the week does not change.
  function reopenWorkout(w) {
    var data = JSON.parse(JSON.stringify(w.data));
    data.firstFinishedAt = data.firstFinishedAt || data.finishedAt;
    data.finishedAt = null;
    state.summary = null; state.ex = 0; state.draft = {}; state.message = '';
    D.saveEntry({ id: w.id, kind: 'workout', day: w.day, data: data }).then(saved).then(function () { window.scrollTo(0, 0); });
  }

  // Sets logged for the same slot under another version of the movement (say the inverted row, before
  // switching to the dumbbell row) are replaced by the new set, not kept beside it.
  function dropStale(w, ex, n) {
    return Promise.all(P.setsOf(state.idx, w.id).filter(function (s) {
      return s.data.ex === ex.id && s.data.n === n && s.data.key !== ex.key;
    }).map(function (s) {
      return D.saveEntry({ id: s.id, kind: 'set', day: s.day, data: s.data, deleted: true });
    }));
  }

  // Removes a finished workout, its sets, and the session it recorded, so the lift sequence steps back.
  function deleteWorkout(w) {
    var sets = P.setsOf(state.idx, w.id);
    if (!window.confirm('Delete this workout and its ' + sets.length + ' sets? The next lift goes back to this session.')) return;
    var jobs = sets.map(function (s) { return D.saveEntry({ id: s.id, kind: 'set', day: s.day, data: s.data, deleted: true }); });
    state.idx.sessions.filter(function (s) { return s.data.workout === w.id; }).forEach(function (s) {
      jobs.push(D.saveEntry({ id: s.id, kind: 'session', day: s.day, data: s.data, deleted: true }));
    });
    jobs.push(D.saveEntry({ id: w.id, kind: 'workout', day: w.day, data: w.data, deleted: true }));
    Promise.all(jobs).then(function () { state.summary = null; return saved(); });
  }

  // "Did something else": the slot is logged under the movement actually done, for this workout only.
  function setSub(w, ex, name) {
    var data = JSON.parse(JSON.stringify(w.data));
    data.subs = data.subs || {};
    var jobs = [];
    if (name) data.subs[ex.id] = { name: name };
    else {
      delete data.subs[ex.id];
      jobs = P.setsOf(state.idx, w.id, ex.key).map(function (s) {
        return D.saveEntry({ id: s.id, kind: 'set', day: s.day, data: s.data, deleted: true });
      });
    }
    state.subForm = false; state.history = false; state.message = '';
    return Promise.all(jobs).then(function () {
      return D.saveEntry({ id: w.id, kind: 'workout', day: w.day, data: data });
    }).then(saved);
  }
  function subForm(w, ex) {
    var names = {};
    state.idx.sets.forEach(function (s) { if (/^other\|/.test(s.data.key || '')) names[s.data.name] = 1; });
    var listId = 'subNames';
    var input = el('input', { type: 'text', id: 'subName', maxlength: '60', autocomplete: 'off', list: listId, placeholder: 'e.g. Lat pulldown' });
    var status = el('div', { class: 'status', role: 'status' });
    return el('div', { class: 'subform' }, [
      el('label', { class: 'field', for: 'subName', text: 'What did you do in place of ' + (ex.title || ex.name) + '?' }),
      input,
      el('datalist', { id: listId }, Object.keys(names).sort().map(function (n) { return el('option', { value: n }); })),
      el('p', { class: 'note', text: 'Today only. It is logged under its own name and keeps its own history; the plan does not change.' }),
      el('div', { class: 'actions' }, [
        el('button', { type: 'button', text: 'Use this', onclick: function () {
          var name = input.value.trim().replace(/\s+/g, ' ');
          if (!name) { status.textContent = 'Type the movement first.'; return; }
          setSub(w, ex, name);
        } }),
        el('button', { type: 'button', class: 'quiet', text: 'Cancel', onclick: function () { state.subForm = false; render(); } })
      ]),
      status
    ]);
  }
  function setsText(sets) {
    var first = sets[0].data.weight;
    var same = sets.every(function (x) { return x.data.weight === first; });
    var unit = sets[0].data.unit === 'sec' ? ' s' : '';
    if (same) return (typeof first === 'number' ? fmtW(first) + ' lb × ' : '') + sets.map(function (x) { return x.data.reps; }).join(', ') + unit;
    return sets.map(function (x) { return (typeof x.data.weight === 'number' ? fmtW(x.data.weight) + ' × ' : '') + x.data.reps; }).join(', ') + unit;
  }

  /* ---------- The walkthrough ---------- */
  function renderWorkout(w) {
    var plan = state.plan, idx = state.idx;
    var rule = P.rule(plan, w.data.week || week());
    var s = plan.sessions[w.data.session];
    var list = P.exercises(plan, w.data.session, rule, idx, w.data.subs);

    if (state.ex === null) {                       // resuming: go to the first exercise with sets left
      state.ex = 0;
      for (var i = 0; i < list.length; i++) {
        if (P.doneSets(idx, w.id, list[i]) < list[i].sets) { state.ex = i; break; }
        state.ex = Math.min(i + 1, list.length - 1);
      }
    }
    state.ex = Math.max(0, Math.min(state.ex, list.length - 1));
    var ex = list[state.ex];
    // A paired exercise is logged as its two movements; anything else is one unit.
    var units = (ex.parts || [ex]).map(function (u) {
      var last = P.lastSets(idx, u.key, w.id, u.legacyKey);
      var lastWorkout = last.length ? idx.workouts.filter(function (x) { return x.id === last[0].data.workout; })[0] : null;
      var lastWasDeload = !!(lastWorkout && P.rule(plan, lastWorkout.data.week || 1).deload);
      var hist = P.history(idx, u.key, w.id, u.legacyKey);
      return { ex: u, logged: P.setsOf(idx, w.id, u.key), last: last, hist: hist, stall: P.stalled(plan, idx, u, hist),
        hint: P.suggest(u, last, rule, lastWasDeload) };
    });
    var logged = units[0].logged;
    var doneHere = P.doneSets(idx, w.id, ex);
    var totalDone = P.setsOf(idx, w.id).length;
    var totalSets = P.totalSets(list);

    var head = el('div', { class: 'card' }, [
      el('p', { class: 'progress', text: s.name + ' · exercise ' + (state.ex + 1) + ' of ' + list.length + ' · ' + totalDone + ' of ' + totalSets + ' sets' }),
      rule.liftNote ? el('p', { class: 'note', text: rule.liftNote }) : null,
      state.ex === 0 && !logged.length ? el('p', { class: 'note shift', text: 'Warm-up: ' + plan.warmup }) : null,
      w.day !== today() ? el('p', { class: 'note warn', text: 'This workout was started on ' + dayLabel(w.day) + '. Finish it or discard it.' }) : null
    ]);
    root.appendChild(head);

    /* Exercise card */
    var card = el('div', { class: 'card ex' }, [
      el('div', { class: 'exhead' }, [
        el('h2', { text: ex.title || ex.name }),
        el('div', { class: 'exbtns' }, [
          ex.sub ? null : el('button', { type: 'button', class: 'quiet howto', text: 'How to', onclick: function () { D.Guide.open(ex.name); } }),
          ex.roundOnly ? null : el('button', { type: 'button', class: 'quiet howto', 'aria-expanded': String(state.history), text: 'History',
            onclick: function () { state.history = !state.history; render(); } })
        ])
      ]),
      el('p', { class: 'target', text: ex.sub ? ex.sets + (ex.sets === 1 ? ' set' : ' sets') + ' · in place of ' + ex.planned
        : ex.parts ? ex.sets + ' rounds × ' + ex.reps
        : ex.roundOnly ? ex.sets + ' rounds' : ex.sets + ' × ' + ex.reps })
    ]);
    // What to load today, stated outright, with a flag when the lift has stopped moving.
    units.forEach(function (u) {
      if (ex.roundOnly || u.ex.noWeight || ex.sub) return;
      var tag = ex.parts ? u.ex.name + ': ' : '';
      var each = u.ex.perHand ? ' lb each' : ' lb';
      card.appendChild(el('p', { class: 'today', text: 'Today: ' + tag + (u.hint.weight !== null
        ? fmtW(u.hint.weight) + each + ' × ' + u.ex.reps
        : 'find your working weight, ' + u.ex.reps + ' reps') }));
      if (u.stall && !rule.deload) card.appendChild(el('p', { class: 'note warn stall', text: tag + 'Stalled: ' + fmtW(u.stall.weight) + ' lb for ' +
        u.stall.times + ' sessions running with no added reps. Your plan\'s rule: tell Claude, and this lift\'s scheme changes. Train it as written today.' }));
    });
    if (ex.parts) card.appendChild(el('p', { class: 'note', text: 'Do both movements back to back, then rest. Each has its own weight.' }));
    var firstTime = '';
    units.forEach(function (u) {
      var last = u.last, tag = ex.parts ? u.ex.name + ': ' : '';
      if (!last.length) { firstTime = u.hint.why; return; }
      if (ex.roundOnly) return;
      var same = last.every(function (x) { return x.data.weight === last[0].data.weight; });
      var shown = same
        ? (typeof last[0].data.weight === 'number' ? fmtW(last[0].data.weight) + ' lb × ' : '') + last.map(function (x) { return x.data.reps; }).join(', ')
        : last.map(function (x) { return (typeof x.data.weight === 'number' ? fmtW(x.data.weight) + ' × ' : '') + x.data.reps; }).join(', ');
      card.appendChild(el('p', { class: 'note', text: (tag ? tag + 'last time (' : 'Last time (') + dayLabel(last[0].day) + '): ' + shown }));
      if (u.hint.why) card.appendChild(el('p', { class: 'note', text: tag + u.hint.why }));
    });
    if (firstTime && !ex.roundOnly) card.appendChild(el('p', { class: 'note', text: firstTime }));
    if (state.history && !ex.roundOnly) {
      var box = el('div', { class: 'hist' }, [el('h3', { text: 'Last five sessions' })]);
      units.forEach(function (u) {
        if (ex.parts) box.appendChild(el('p', { class: 'histname', text: u.ex.name }));
        if (!u.hist.length) { box.appendChild(el('p', { class: 'note', text: 'Nothing logged before today.' })); return; }
        var ul = el('ul', { class: 'rows' });
        u.hist.slice(0, 5).forEach(function (h) {
          ul.appendChild(el('li', {}, [el('span', { class: 'label', text: dayLabel(h.day) }), el('span', { class: 'value', text: setsText(h.sets) })]));
        });
        box.appendChild(ul);
      });
      card.appendChild(box);
    }

    for (var n = 1; n <= ex.sets; n++) {
      card.appendChild(ex.parts ? roundRow(w, ex, n, units)
        : ex.roundOnly ? tickRow(w, ex, n, logged)
        : setRow(w, ex, n, logged, units[0].hint));
    }
    if (state.message) card.appendChild(el('div', { class: 'status', role: 'status', text: state.message }));

    var swaps = [];
    if (ex.alt) {
      swaps.push(el('button', { type: 'button', class: 'quiet',
        text: ex.usingAlt ? 'Switch to: ' + ex.main : 'Use the easier version: ' + ex.alt,
        onclick: function () {
          var old = idx.pref[ex.id];
          D.saveEntry({ id: old && old.id, kind: 'pref', day: old ? old.day : today(), data: stamp({ ex: ex.id, useAlt: !ex.usingAlt }) }).then(saved);
        } }));
    }
    if (ex.sub) {
      swaps.push(el('button', { type: 'button', class: 'quiet', text: 'Back to: ' + ex.planned, onclick: function () {
        if (logged.length && !window.confirm('Remove the ' + logged.length + ' sets logged for ' + ex.name + '?')) return;
        setSub(w, ex, null);
      } }));
    } else if (!state.subForm) {
      swaps.push(el('button', { type: 'button', class: 'quiet', text: 'Did something else',
        onclick: function () { state.subForm = true; render(); var f = document.getElementById('subName'); if (f) f.focus(); } }));
    }
    if (swaps.length) card.appendChild(el('div', { class: 'actions' }, swaps));
    if (state.subForm && !ex.sub) card.appendChild(subForm(w, ex));
    if (ex.ladder) {
      var ladder = plan.hingeLadder;
      card.appendChild(el('p', { class: 'note', text: 'Hinge ladder: rung ' + (ex.rung + 1) + ' of ' + ladder.length +
        '. Move up when every set of this rung feels easy.' + (ex.rung + 1 < ladder.length ? ' Next: ' + ladder[ex.rung + 1] + '.' : '') }));
      var setRung = function (r) {
        var old = idx.ladder;
        D.saveEntry({ id: old && old.id, kind: 'ladder', day: old ? old.day : today(), data: stamp({ rung: r }) }).then(saved);
      };
      card.appendChild(el('div', { class: 'actions' }, [
        el('button', { type: 'button', class: 'quiet', text: 'Down a rung', disabled: ex.rung <= 0 || logged.length > 0, onclick: function () { setRung(ex.rung - 1); } }),
        el('button', { type: 'button', class: 'quiet', text: 'Up a rung', disabled: ex.rung >= ladder.length - 1 || logged.length > 0, onclick: function () { setRung(ex.rung + 1); } })
      ]));
    }
    root.appendChild(card);

    /* Rest timer */
    if (rest.end) {
      root.appendChild(el('div', { class: 'card rest', id: 'restBox' }, [
        el('p', { id: 'restLabel', text: 'Rest' }),
        el('div', { class: 'clock', id: 'restClock', role: 'timer', text: '' }),
        el('div', { class: 'actions' }, [
          el('button', { type: 'button', class: 'quiet', text: '+30 s', onclick: function () {
            rest.end = Math.max(rest.end, Date.now()) + 30000; rest.beeped = false; keepRest(); tick(); } }),
          el('button', { type: 'button', class: 'quiet', text: 'Dismiss', onclick: function () { clearRest(); render(); } })
        ])
      ]));
    }

    /* Navigation */
    var isLast = state.ex === list.length - 1;
    var exDone = doneHere >= ex.sets;
    root.appendChild(el('div', { class: 'nav2' }, [
      el('button', { type: 'button', class: 'quiet', text: '‹ Previous', disabled: state.ex === 0,
        onclick: function () { state.ex--; state.message = ''; state.history = false; state.subForm = false; render(); window.scrollTo(0, 0); } }),
      isLast
        ? el('button', { type: 'button', class: exDone ? '' : 'quiet', text: 'Finish workout',
            onclick: function () {
              if (totalDone < totalSets && !window.confirm('You logged ' + totalDone + ' of ' + totalSets + ' sets. Finish anyway?')) return;
              finishWorkout(w);
            } })
        : el('button', { type: 'button', class: exDone ? '' : 'quiet', text: 'Next ›',
            onclick: function () { state.ex++; state.message = ''; state.history = false; state.subForm = false; render(); window.scrollTo(0, 0); } })
    ]));

    root.appendChild(el('div', { class: 'actions' }, [el('button', { type: 'button', class: 'quiet', text: 'Discard workout',
      onclick: function () { discardWorkout(w); } })]));
    root.appendChild(stopCard());
  }

  function setRow(w, ex, n, logged, hint) {
    var have = logged.filter(function (x) { return x.data.n === n; })[0] || null;
    var dk = w.id + '|' + ex.key + '|' + n;
    var draft = state.draft[dk] || {};
    var prev = logged.filter(function (x) { return x.data.n < n && typeof x.data.weight === 'number'; }).pop();
    var weightValue = draft.weight !== undefined ? draft.weight
      : have && typeof have.data.weight === 'number' ? fmtW(have.data.weight)
      : prev ? fmtW(prev.data.weight)
      : hint.weight !== null ? fmtW(hint.weight) : '';
    var repsValue = draft.reps !== undefined ? draft.reps : have ? String(have.data.reps) : '';

    var wIn = ex.noWeight ? null : el('input', { type: 'number', inputmode: 'decimal', step: '0.5', min: '0', value: weightValue,
      id: 'w' + n, oninput: function (ev) { (state.draft[dk] = state.draft[dk] || {}).weight = ev.target.value; } });
    var rIn = el('input', { type: 'number', inputmode: 'numeric', step: '1', min: '0', value: repsValue, placeholder: ex.top ? String(ex.top) : '',
      id: 'r' + n, oninput: function (ev) { (state.draft[dk] = state.draft[dk] || {}).reps = ev.target.value; } });

    function save() {
      primeSound();
      var reps = parseInt(rIn.value, 10);
      var weight = wIn ? parseFloat(wIn.value) : null;
      if (isNaN(reps) || reps <= 0) { state.message = 'Set ' + n + ': enter the ' + (ex.unit === 'sec' ? 'seconds' : 'reps') + ' first.'; render(); return; }
      if (wIn && ex.weightOptional && wIn.value.trim() === '') weight = null;        // e.g. a bodyweight movement
      else if (wIn && (isNaN(weight) || weight < 0)) { state.message = 'Set ' + n + ': enter the weight first.'; render(); return; }
      state.message = '';
      delete state.draft[dk];
      var isNew = !have;
      D.saveEntry({ id: have && have.id, kind: 'set', day: w.day, data: stamp({
        workout: w.id, session: w.data.session, ex: ex.id, key: ex.key, name: ex.name,
        n: n, weight: wIn ? weight : null, reps: reps, unit: ex.unit
      }) }).then(function () { return dropStale(w, ex, n); }).then(function () {
        if (isNew) startRest(ex.rest);
        return saved();
      });
    }

    return el('div', { class: 'setrow' + (have ? ' done' : '') + (ex.noWeight ? ' noweight' : '') }, [
      el('span', { class: 'setn', text: 'Set ' + n }),
      wIn ? el('div', {}, [el('label', { for: 'w' + n, text: ex.weightOptional ? 'lb (if any)' : ex.perHand ? 'lb each' : 'lb' }), wIn]) : null,
      el('div', {}, [el('label', { for: 'r' + n, text: ex.unit === 'sec' ? 'seconds' : 'reps' }), rIn]),
      el('button', { type: 'button', class: have ? 'quiet' : '', text: have ? 'Update' : 'Save', onclick: save })
    ]);
  }

  // One round of a paired exercise: a weight and a rep count for each movement, saved together.
  function roundRow(w, ex, n, units) {
    var rows = units.map(function (u, j) {
      var p = u.ex;
      var have = u.logged.filter(function (x) { return x.data.n === n; })[0] || null;
      var dk = w.id + '|' + p.key + '|' + n;
      var draft = state.draft[dk] || {};
      var prev = u.logged.filter(function (x) { return x.data.n < n && typeof x.data.weight === 'number'; }).pop();
      var weightValue = draft.weight !== undefined ? draft.weight
        : have && typeof have.data.weight === 'number' ? fmtW(have.data.weight)
        : prev ? fmtW(prev.data.weight)
        : u.hint.weight !== null ? fmtW(u.hint.weight) : '';
      var repsValue = draft.reps !== undefined ? draft.reps : have ? String(have.data.reps) : '';
      var wIn = el('input', { type: 'number', inputmode: 'decimal', step: '0.5', min: '0', value: weightValue,
        id: 'w' + n + '_' + j, oninput: function (ev) { (state.draft[dk] = state.draft[dk] || {}).weight = ev.target.value; } });
      var rIn = el('input', { type: 'number', inputmode: 'numeric', step: '1', min: '0', value: repsValue, placeholder: p.top ? String(p.top) : '',
        id: 'r' + n + '_' + j, oninput: function (ev) { (state.draft[dk] = state.draft[dk] || {}).reps = ev.target.value; } });
      return { p: p, have: have, dk: dk, wIn: wIn, rIn: rIn, j: j };
    });
    var allHave = rows.every(function (r) { return r.have; });

    function save() {
      primeSound();
      var vals = [];
      for (var i = 0; i < rows.length; i++) {
        var reps = parseInt(rows[i].rIn.value, 10), weight = parseFloat(rows[i].wIn.value);
        if (isNaN(weight) || weight < 0) { state.message = 'Round ' + n + ', ' + rows[i].p.name + ': enter the weight first.'; render(); return; }
        if (isNaN(reps) || reps <= 0) { state.message = 'Round ' + n + ', ' + rows[i].p.name + ': enter the reps first.'; render(); return; }
        vals.push({ weight: weight, reps: reps });
      }
      state.message = '';
      Promise.all(rows.map(function (r, i) {
        delete state.draft[r.dk];
        return D.saveEntry({ id: r.have && r.have.id, kind: 'set', day: w.day, data: stamp({
          workout: w.id, session: w.data.session, ex: r.p.id, key: r.p.key, name: r.p.name, pair: ex.id,
          n: n, weight: vals[i].weight, reps: vals[i].reps, unit: 'reps'
        }) });
      })).then(function () {
        if (!allHave) startRest(ex.rest);
        return saved();
      });
    }

    return el('div', { class: 'round' + (allHave ? ' done' : '') }, [
      el('div', { class: 'roundhead' }, [
        el('span', { class: 'setn', text: 'Round ' + n }),
        el('button', { type: 'button', class: allHave ? 'quiet' : '', text: allHave ? 'Update' : 'Save round', onclick: save })
      ])
    ].concat(rows.map(function (r) {
      return el('div', { class: 'setrow pairrow' + (r.have ? ' done' : '') }, [
        el('span', { class: 'pname', text: r.p.name }),
        el('div', {}, [el('label', { for: 'w' + n + '_' + r.j, text: r.p.perHand ? 'lb each' : 'lb' }), r.wIn]),
        el('div', {}, [el('label', { for: 'r' + n + '_' + r.j, text: 'reps' }), r.rIn])
      ]);
    })));
  }

  // A round with nothing to weigh or count: one tap marks it done.
  function tickRow(w, ex, n, logged) {
    var have = logged.filter(function (x) { return x.data.n === n; })[0] || null;
    function toggle() {
      primeSound();
      state.message = '';
      if (have) {
        D.saveEntry({ id: have.id, kind: 'set', day: have.day, data: have.data, deleted: true }).then(saved);
        return;
      }
      D.saveEntry({ kind: 'set', day: w.day, data: stamp({
        workout: w.id, session: w.data.session, ex: ex.id, key: ex.key, name: ex.name, n: n, weight: null, reps: 1, unit: 'round'
      }) }).then(function () { startRest(ex.rest); return saved(); });
    }
    return el('div', { class: 'setrow tickrow' + (have ? ' done' : '') }, [
      el('span', { class: 'setn', text: 'Round ' + n }),
      el('span', { class: 'tickstate', text: have ? 'Done' : '' }),
      el('button', { type: 'button', class: have ? 'quiet' : '', text: have ? 'Undo' : 'Round done', onclick: toggle })
    ]);
  }

  /* ---------- End-of-session summary ---------- */
  function renderSummary() {
    var plan = state.plan, idx = state.idx;
    var w = idx.workouts.filter(function (x) { return x.id === state.summary; })[0];
    if (!w) { state.summary = null; render(); return; }
    var rule = P.rule(plan, w.data.week || week());
    var s = plan.sessions[w.data.session];
    var all = P.setsOf(idx, w.id);
    var mins = w.data.finishedAt ? Math.max(1, Math.round((w.data.finishedAt - w.data.startedAt) / 60000)) : null;

    var card = el('div', { class: 'card' }, [
      el('h2', { text: s.name + ' done' }),
      el('p', { text: dayLabel(w.day) + (mins ? ' · ' + mins + ' min' : '') + ' · ' + all.length + ' sets logged' })
    ]);
    var byKey = {}, order = [];
    all.forEach(function (x) { if (!byKey[x.data.key]) { byKey[x.data.key] = []; order.push(x.data.key); } byKey[x.data.key].push(x); });
    var targets = {};
    P.exercises(plan, w.data.session, rule, idx, w.data.subs).forEach(function (ex) {
      targets[ex.key] = ex;
      (ex.parts || []).forEach(function (p) { targets[p.key] = p; });
    });
    var list = el('ul', { class: 'plainlist' });
    order.forEach(function (key) {
      var sets = byKey[key], ex = targets[key];
      var line = sets[0].data.unit === 'round' ? sets[0].data.name + ': ' + sets.length + (sets.length === 1 ? ' round' : ' rounds')
        : sets[0].data.name + ': ' + sets.map(function (x) {
        return (typeof x.data.weight === 'number' ? fmtW(x.data.weight) + ' × ' : '') + x.data.reps + (x.data.unit === 'sec' ? ' s' : '');
      }).join(', ');
      var li = el('li', { text: line });
      if (ex && !ex.noWeight && !ex.parts && !rule.deload && P.hitTop(ex, sets) && sets.length >= ex.sets) {
        li.appendChild(el('span', { class: 'meta', text: ' Every set hit the top of the range: add ' + ex.step + ' lb next time.' }));
      }
      list.appendChild(li);
    });
    if (!order.length) card.appendChild(el('p', { class: 'note', text: 'No sets were logged.' }));
    card.appendChild(list);
    var next = plan.sessions[P.nextLift(plan, idx)];
    card.appendChild(el('p', { class: 'note', text: 'Next lift in the sequence: ' + next.name + '.' }));
    card.appendChild(el('div', { class: 'actions' }, [
      el('button', { type: 'button', text: 'Close', onclick: function () { state.summary = null; render(); } }),
      el('button', { type: 'button', class: 'quiet', text: 'Edit this workout', onclick: function () { reopenWorkout(w); } }),
      el('button', { type: 'button', class: 'quiet', text: 'Delete this workout', onclick: function () { deleteWorkout(w); } })
    ]));
    root.appendChild(card);
  }

  /* ---------- When to stop ---------- */
  function stopCard() {
    var list = el('ul', { class: 'stoplist' });
    (state.plan.stop || []).forEach(function (r) {
      list.appendChild(el('li', { class: r.emergency ? 'emergency' : '' }, [
        el('strong', { text: r.is + ': ' + r.do }), r.feel]));
    });
    return el('details', { class: 'card plain' }, [el('summary', { text: 'When to stop' }), list]);
  }

  document.addEventListener('daybook:changed', refresh);
  window.addEventListener('hashchange', refresh);
  refresh();
})();
