/* The Week tab and the plan import card. Reads everything from the local database,
   so it works with no connection; each change is saved locally, then synced. */
(function () {
  'use strict';
  var D = self.Daybook, P = D.Plan;
  var root = document.getElementById('weekRoot');
  var state = { week: null, open: {}, idx: null, plan: null, session: null, deferred: false };

  /* ---------- Small helpers ---------- */
  function el(tag, props, kids) {
    var node = document.createElement(tag);
    props = props || {};
    Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
      else if (k === 'value') node.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'open' || k === 'selected') node[k] = !!v;
      else node.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (kid) {
      if (kid === null || kid === undefined || kid === false) return;
      node.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
    });
    return node;
  }
  function num(n) { return Math.round(n).toLocaleString(); }
  function lb(n) { return (Math.round(n * 10) / 10).toFixed(1); }
  function dayLabel(day, long) {
    return P.toDate(day).toLocaleDateString(undefined, long
      ? { weekday: 'long', day: 'numeric', month: 'short' }
      : { weekday: 'short', day: 'numeric', month: 'short' });
  }
  function today() { return D.localDay(); }

  var syncTimer = null;
  function syncSoon() {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(function () {
      if (navigator.onLine && state.session && !state.session.expired) D.sync().catch(function () {});
    }, 1500);
  }

  D.el = el;
  D.syncSoon = syncSoon;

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
    return a && root.contains(a) && (a.tagName === 'SELECT' ||
      (a.tagName === 'INPUT' && a.type !== 'checkbox'));
  }

  function refresh() {
    return load().then(function () {
      renderPlanCard();
      // Don't redraw under someone's fingers; redraw once they leave the field.
      if (typing()) { state.deferred = true; return; }
      render();
    }).catch(function (err) {
      root.textContent = 'Local storage failed: ' + (err && err.message ? err.message : 'unknown error');
    });
  }
  root.addEventListener('focusout', function () {
    setTimeout(function () {
      if (state.deferred && !typing()) { state.deferred = false; render(); }
    }, 0);
  });

  // After a tap that saved something: let go of any focused field first (a phone keeps it focused
  // when a button is tapped), so the redraw is not held back until the keyboard closes.
  function redraw() {
    var a = document.activeElement;
    if (a && root.contains(a) && a.blur) a.blur();
    state.deferred = false;
    return refresh();
  }

  /* ---------- Saving ---------- */
  function stamp(data) { data.plan = state.plan.version; return data; }

  function saveOnePerDay(kind, day, data, fromTap) {
    var old = state.idx[kind][day];
    var merged = {};
    var k;
    if (old) for (k in old.data) merged[k] = old.data[k];
    for (k in data) merged[k] = data[k];
    return D.saveEntry({ id: old && old.id, kind: kind, day: day, data: stamp(merged) })
      .then(fromTap ? redraw : refresh).then(syncSoon);
  }

  function setDone(info, done) {
    var p;
    if (done && !info.entry) {
      p = D.saveEntry({ kind: 'session', day: info.day, data: stamp({ type: info.type, session: info.session }) });
    } else if (!done && info.entry) {
      p = D.saveEntry({ id: info.entry.id, kind: 'session', day: info.entry.day, data: info.entry.data, deleted: true });
    } else return;
    p.then(redraw).then(syncSoon);
  }

  function setType(view, dow, type) {
    var types = view.types.slice();
    types[dow] = type;
    var moved = {};                                      // a move that involves this day no longer holds
    Object.keys(view.moved).forEach(function (k) {
      if (+k !== dow && view.moved[k].to !== dow) moved[k] = view.moved[k];
    });
    saveLayout(view, types, moved);
  }

  function saveLayout(view, types, moved) {
    var old = state.idx.layout[view.start];
    D.saveEntry({ id: old && old.id, kind: 'layout', day: view.start, data: stamp({ types: types, moved: moved }) })
      .then(redraw).then(syncSoon);
  }

  // Move a lift to another day of the same week, so it is made up instead of lost.
  function moveLift(view, fromDow, toDow) {
    var types = view.types.slice(), moved = {};
    Object.keys(view.moved).forEach(function (k) { moved[k] = view.moved[k]; });
    moved[fromDow] = { to: toDow, was: types[toDow] };
    types[toDow] = 'lift';
    saveLayout(view, types, moved);
  }

  function undoMove(view, fromDow) {
    var types = view.types.slice(), moved = {};
    Object.keys(view.moved).forEach(function (k) { if (+k !== fromDow) moved[k] = view.moved[k]; });
    var mv = view.moved[fromDow];
    if (mv) types[mv.to] = mv.was || 'rest';
    saveLayout(view, types, moved);
  }

  /* ---------- Drawing ---------- */
  function row(label, value, tone) {
    return el('li', {}, [el('span', { class: 'label', text: label }), el('span', { class: 'value' + (tone ? ' ' + tone : ''), text: value })]);
  }

  function render() {
    root.textContent = '';
    var plan = state.plan;
    if (!plan) {
      root.appendChild(el('div', { class: 'empty' }, [
        el('h2', { text: 'No plan loaded' }),
        el('p', { text: state.session ? 'Import your plan file on the Check tab. If you already imported it on another device, sync first.'
                                      : 'Sign in on the Check tab first, then import your plan file there.' })
      ]));
      return;
    }
    var now = today();
    var current = Math.max(1, P.weekNumber(plan, now));
    if (state.week === null) state.week = current;
    var view = P.buildWeek(plan, state.week, state.idx, now);
    var rule = view.rule;

    if (!state.session) {
      root.appendChild(el('div', { class: 'banner stale', text: 'Not signed in: entries stay on this device only. Sign in on the Check tab.' }));
    }
    if (now < plan.start && state.week === 1) {
      root.appendChild(el('div', { class: 'banner install' }, [el('strong', { text: 'The plan starts ' + dayLabel(plan.start, true) + '. ' }), 'This is week 1.']));
    }

    /* Header card */
    var head = el('div', { class: 'card' });
    head.appendChild(el('div', { class: 'weeknav' }, [
      el('button', { type: 'button', class: 'quiet small', 'aria-label': 'Previous week', disabled: state.week <= 1, text: '‹',
        onclick: function () { state.week--; render(); } }),
      el('div', { class: 'weektitle' }, [
        el('h2', { text: 'Week ' + view.week + ' · ' + rule.phase }),
        el('p', { text: dayLabel(view.start) + ' to ' + dayLabel(view.end) + (state.week === current ? '' : ' · not the current week') })
      ]),
      el('button', { type: 'button', class: 'quiet small', 'aria-label': 'Next week', text: '›',
        onclick: function () { state.week++; render(); } })
    ]));

    var list = el('ul', { class: 'rows' });
    list.appendChild(row('Sessions done', view.sessionsDone + ' of ' + view.sessionsTarget,
      view.sessionsDone >= view.sessionsTarget ? 'good' : ''));
    var avg = view.avgWeight === null ? 'No weigh-ins yet'
      : lb(view.avgWeight) + ' lb (' + view.weighIns + (view.weighIns === 1 ? ' day' : ' days') + ')';
    if (view.avgWeight !== null && view.prevAvgWeight !== null) {
      var change = view.avgWeight - view.prevAvgWeight;
      avg += ' · ' + (change > 0 ? '+' : '') + lb(change) + ' vs last week';
    }
    list.appendChild(row('Average weight', avg));
    list.appendChild(row('Drinks', view.drinks + ' of ' + view.drinkCap, view.drinks > view.drinkCap ? 'bad' : ''));
    list.appendChild(row('Food target', num(view.kcal) + ' kcal · ' + plan.targets.protein + ' g protein'));
    head.appendChild(list);

    var plannedOff = view.plannedLifts !== rule.lifts || view.plannedCardio !== rule.cardio;
    if (plannedOff) {
      head.appendChild(el('p', { class: 'note warn', text: 'This week is laid out with ' + view.plannedLifts + ' lifts and ' +
        view.plannedCardio + ' cardio; the plan calls for ' + rule.lifts + ' and ' + rule.cardio + '.' }));
    }
    if (rule.weekNote) head.appendChild(el('p', { class: 'note', text: rule.weekNote }));
    if (state.week !== current) {
      head.appendChild(el('div', { class: 'actions' }, [el('button', { type: 'button', class: 'quiet', text: 'Back to this week',
        onclick: function () { state.week = current; render(); } })]));
    }
    root.appendChild(head);

    /* Calorie check */
    var check = P.calorieCheck(plan, state.week, state.idx);
    if (check) root.appendChild(checkCard(check));

    /* Day cards */
    view.days.forEach(function (info) { root.appendChild(dayCard(view, info)); });
  }

  function checkCard(check) {
    var card = el('div', { class: 'card check' }, [el('h2', { text: 'Calorie check' })]);
    var text, canApply = false;
    if (check.verdict === 'attendance') {
      text = 'Not this fortnight: you logged ' + check.sessions[0] + ' and ' + check.sessions[1] +
        ' sessions, and the check needs at least ' + check.minSessions + ' in both weeks. Fix attendance and re-check in two weeks.';
    } else if (check.verdict === 'need-weights') {
      text = 'Attendance is fine, but there are no weigh-ins in one of the two weeks being compared, so there is nothing to judge.';
    } else {
      var rate = lb(Math.abs(check.rate)) + ' lb a week';
      var moved = check.rate >= 0 ? 'You are losing about ' + rate + '. ' : 'You are gaining about ' + rate + '. ';
      if (check.verdict === 'hold') text = moved + 'That is on target. Leave calories alone.';
      else if (check.verdict === 'cut') { text = moved + 'That is under 1 lb. Cut ' + check.step + ' kcal from carbs, then wait two weeks.'; canApply = true; }
      else { text = moved + 'That is over 2 lb. Add ' + check.step + ' kcal, then wait two weeks.'; canApply = true; }
    }
    card.appendChild(el('p', { text: text }));
    if (check.applied) {
      card.appendChild(el('p', { class: 'note', text: 'Applied: ' + (check.applied.data.delta > 0 ? '+' : '') + check.applied.data.delta + ' kcal from this week.' }));
      card.appendChild(el('div', { class: 'actions' }, [el('button', { type: 'button', class: 'quiet', text: 'Undo',
        onclick: function () {
          var a = check.applied;
          D.saveEntry({ id: a.id, kind: 'adjust', day: a.day, data: a.data, deleted: true }).then(redraw).then(syncSoon);
        } })]));
    } else if (canApply) {
      card.appendChild(el('div', { class: 'actions' }, [el('button', { type: 'button',
        text: 'Apply ' + (check.delta > 0 ? '+' : '') + check.delta + ' kcal',
        onclick: function () {
          D.saveEntry({ kind: 'adjust', day: today(), data: stamp({ delta: check.delta, checkWeek: check.week, fromWeek: check.week }) })
            .then(redraw).then(syncSoon);
        } })]));
    }
    return card;
  }

  var TYPE_NAMES = { lift: 'Lift', cardio: 'Cardio', rest: 'Rest' };

  function dayCard(view, info) {
    var plan = state.plan;
    var isOpen = state.open[info.day] !== undefined ? state.open[info.day] : info.isToday;
    var chip = info.status === 'done' ? el('span', { class: 'chip good', text: 'Done' })
      : info.status === 'missed' ? el('span', { class: 'chip bad', text: 'Missed' })
      : info.status === 'madeup' ? el('span', { class: 'chip good', text: 'Made up' })
      : info.status === 'moved' ? el('span', { class: 'chip', text: 'Moved' })
      : info.isToday ? el('span', { class: 'chip', text: 'Today' }) : null;

    var summary = el('summary', {}, [
      el('span', { class: 'when', text: dayLabel(info.day) }),
      el('span', { class: 'what', text: info.title + (info.lengthLabel ? ' · ' + info.lengthLabel : '') }),
      chip
    ]);
    var card = el('details', { class: 'card day' + (info.isToday ? ' today' : ''), open: isOpen }, [summary]);
    card.addEventListener('toggle', function () { state.open[info.day] = card.open; });

    var body = el('div', { class: 'daybody' });

    /* Session */
    var active = info.type !== 'rest';
    if (info.note) body.appendChild(el('p', { class: 'note', text: info.note }));
    if (info.makesUp) body.appendChild(el('p', { class: 'note shift', text: 'Makes up the lift from ' + dayLabel(info.makesUp, true) + '.' }));
    var controls = el('div', { class: 'fields' });
    if (active && (info.session || info.entry)) {
      controls.appendChild(el('label', { class: 'tick' }, [
        el('input', { type: 'checkbox', checked: info.status === 'done',
          onchange: function (ev) { setDone(info, ev.target.checked); } }),
        ' Done'
      ]));
    }
    controls.appendChild(el('label', { class: 'inline' }, [
      el('span', { text: 'Planned' }),
      el('select', { disabled: info.status === 'done',
        onchange: function (ev) { setType(view, info.dow, ev.target.value); } },
        Object.keys(TYPE_NAMES).map(function (t) {
          return el('option', { value: t, text: TYPE_NAMES[t], selected: t === info.planned });
        }))
    ]));
    if (active) {
      controls.appendChild(el('label', { class: 'inline' }, [
        el('span', { text: 'Start time' }),
        el('input', { type: 'time', value: info.time,
          onchange: function (ev) { saveOnePerDay('dayinfo', info.day, { time: ev.target.value || '' }); } })
      ]));
    }
    body.appendChild(controls);

    /* Making up a lift on another day of this week */
    var now = today();
    var canMove = info.type === 'lift' && view.end >= now && info.day <= now &&
      (info.status === 'missed' || (info.status === 'planned' && info.isToday));
    if (canMove) {
      var spots = view.days.filter(function (x) {
        return x.day >= now && x.day !== info.day && x.planned !== 'lift' && !(x.type === 'lift' && x.status === 'done');
      });
      if (spots.length) {
        body.appendChild(el('label', { class: 'inline' }, [
          el('span', { text: info.status === 'missed' ? 'Make it up on' : 'Move this lift to' }),
          el('select', { onchange: function (ev) { if (ev.target.value !== '') moveLift(view, info.dow, +ev.target.value); } },
            [el('option', { value: '', text: 'Choose a day…' })].concat(spots.map(function (x) {
              return el('option', { value: String(x.dow), text: dayLabel(x.day) + ' (' + TYPE_NAMES[x.planned].toLowerCase() + ' day)' });
            })))
        ]));
      } else if (info.status === 'missed') {
        body.appendChild(el('p', { class: 'note', text: 'No free day is left this week. The lift stays next in line.' }));
      }
    }
    if (info.status === 'moved') {
      body.appendChild(el('div', { class: 'actions' }, [el('button', { type: 'button', class: 'quiet', text: 'Undo the move',
        onclick: function () { undoMove(view, info.dow); } })]));
    }

    /* Meals */
    var eat = P.eating(plan, info, view.kcal);
    body.appendChild(el('h3', { text: 'Eating' }));
    var meals = el('ul', { class: 'meals' });
    if (eat.shake) {
      meals.appendChild(el('li', {}, [
        el('span', { class: 'mt', text: eat.shake.time }),
        el('span', { class: 'mn' }, ['Whey shake', el('span', { class: 'meta', text: '~' + eat.shake.kcal + ' kcal · ~' + eat.shake.protein + ' g protein' })])
      ]));
    }
    eat.meals.forEach(function (m) {
      meals.appendChild(el('li', {}, [
        el('span', { class: 'mt', text: m.timeLabel }),
        el('span', { class: 'mn' }, [m.name,
          el('span', { class: 'meta', text: '~' + m.kcal + ' kcal · ~' + m.protein + ' g protein' }),
          m.note ? el('span', { class: 'meta shift', text: m.note }) : null])
      ]));
    });
    meals.appendChild(el('li', {}, [
      el('span', { class: 'mt', text: 'Any' }),
      el('span', { class: 'mn' }, [eat.flex.name, el('span', { class: 'meta', text: '~' + eat.flex.kcal + ' kcal' })])
    ]));
    body.appendChild(meals);
    body.appendChild(el('p', { class: 'note', text: 'Day target: ' + num(eat.kcal) + ' kcal · ' + eat.protein + ' g protein.' +
      (view.rule.fixedKcal ? ' The meals above are the normal day; the rest is yours this week.' : '') }));
    eat.notes.forEach(function (n) { body.appendChild(el('p', { class: 'note shift', text: n })); });
    if (info.drinks > 0 && plan.drinks.drinkingDay && !view.rule.fixedKcal) {
      body.appendChild(el('p', { class: 'note shift', text: 'Drinking day: ' + plan.drinks.drinkingDay.join(' ') }));
    }

    /* Log */
    body.appendChild(el('h3', { text: 'Log' }));
    var log = el('div', { class: 'fields' });
    log.appendChild(el('label', { class: 'inline' }, [
      el('span', { text: 'Morning weight (lb)' }),
      el('input', { type: 'number', inputmode: 'decimal', step: '0.1', min: '50', max: '500', class: 'short',
        value: info.weight === null ? '' : String(info.weight),
        onchange: function (ev) {
          var v = parseFloat(ev.target.value);
          saveOnePerDay('weight', info.day, { lb: isNaN(v) ? null : Math.round(v * 10) / 10 });
        } })
    ]));
    var over = info.drinks > view.dailyMax;
    log.appendChild(el('div', { class: 'inline' }, [
      el('span', { text: 'Drinks' }),
      el('span', { class: 'stepper' }, [
        el('button', { type: 'button', class: 'quiet small', 'aria-label': 'One fewer drink', disabled: info.drinks <= 0, text: '−',
          onclick: function () { saveOnePerDay('drinks', info.day, { count: Math.max(0, info.drinks - 1) }, true); } }),
        el('span', { class: 'count' + (over ? ' bad' : ''), text: String(info.drinks) }),
        el('button', { type: 'button', class: 'quiet small', 'aria-label': 'One more drink', text: '+',
          onclick: function () { saveOnePerDay('drinks', info.day, { count: info.drinks + 1 }, true); } })
      ])
    ]));
    body.appendChild(log);
    if (over) body.appendChild(el('p', { class: 'note warn', text: 'Over the limit of ' + view.dailyMax + ' on one day.' }));

    card.appendChild(body);
    return card;
  }

  /* ---------- Plan import card (on the Check tab) ---------- */
  var planStatus = document.getElementById('planStatus');
  var planFile = document.getElementById('planFile');

  function renderPlanCard() {
    var e = state.idx && state.idx.plan;
    var v = document.getElementById('vPlan');
    var w = document.getElementById('vPlanWhen');
    document.getElementById('planCard').hidden = !state.session;
    if (e) {
      v.textContent = e.data.plan.version + ' · starts ' + dayLabel(e.data.plan.start);
      v.className = 'value good';
      w.textContent = new Date(Date.parse(e.updated_at)).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    } else {
      v.textContent = 'None'; v.className = 'value warn';
      w.textContent = '—';
    }
  }

  planFile.addEventListener('change', function () {
    var file = planFile.files && planFile.files[0];
    if (!file) return;
    planStatus.textContent = 'Reading…';
    file.text().then(function (text) {
      var plan;
      try { plan = JSON.parse(text); } catch (err) { throw new Error('That file is not valid plan data.'); }
      var problem = P.validate(plan);
      if (problem) throw new Error(problem);
      var old = state.idx.plan;
      return D.saveEntry({ id: old && old.id, kind: 'plan', day: plan.start, data: { plan: plan, file: file.name } })
        .then(function () { return plan; });
    }).then(function (plan) {
      planStatus.textContent = 'Imported plan ' + plan.version + '. Open the Week tab.';
      state.week = null;
      return refresh().then(syncSoon);
    }).catch(function (err) {
      planStatus.textContent = err && err.message ? err.message : 'Could not import that file.';
    }).then(function () { planFile.value = ''; });
  });

  /* ---------- Keep current ---------- */
  document.addEventListener('daybook:changed', refresh);
  window.addEventListener('hashchange', refresh);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') refresh();
  });
  refresh();
})();
