/* The Progress tab: attendance, body weight, lifts and habits over the whole plan.
   All the arithmetic is in plan.js (P.progress); this file only draws it. */
(function () {
  'use strict';
  var D = self.Daybook, P = D.Plan, el = D.el;
  var root = document.getElementById('progressRoot');
  var NS = 'http://www.w3.org/2000/svg';
  var openLifts = {};

  function svg(tag, attrs, kids) {
    var n = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k]; else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function tip(text) { return svg('title', { text: text }); }
  function num(n, d) { var f = Math.pow(10, d === undefined ? 1 : d); return (Math.round(n * f) / f).toString(); }
  function signed(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + num(Math.abs(n)); }
  function dayLabel(day) { return P.toDate(day).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); }
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

  /* One bar per week. Optional dashed outline (the planned amount) and a dashed limit line. */
  function bars(items, opt) {
    var W = 320, H = 118, top = 16, base = 92, left = 4;
    var max = Math.max.apply(null, items.map(function (i) { return Math.max(i.value, i.target || 0); }).concat([opt.cap || 0, 1]));
    var slot = (W - left * 2) / Math.max(items.length, 6), bw = Math.min(28, slot - 6);
    var y = function (v) { return base - (v / max) * (base - top); };
    var kids = [svg('line', { class: 'grid', x1: 0, x2: W, y1: base + 0.5, y2: base + 0.5 })];
    items.forEach(function (it, i) {
      var x = left + i * slot + (slot - bw) / 2;
      if (it.target) kids.push(svg('rect', { class: 'ghost', x: x, y: y(it.target), width: bw, height: base - y(it.target), rx: 3 }));
      if (it.value > 0) kids.push(svg('rect', { class: it.bad ? 'bar over' : 'bar', x: x, y: y(it.value), width: bw, height: Math.max(2, base - y(it.value)), rx: 3 }, [tip(it.tip)]));
      kids.push(svg('text', { class: 'val', x: x + bw / 2, y: y(Math.max(it.value, it.target || 0)) - 4, 'text-anchor': 'middle', text: it.label }));
      kids.push(svg('text', { x: x + bw / 2, y: base + 14, 'text-anchor': 'middle', text: 'W' + it.week }));
    });
    if (opt.cap) {
      kids.push(svg('line', { class: 'cap', x1: 0, x2: W, y1: y(opt.cap), y2: y(opt.cap) }));
      kids.push(svg('text', { x: W, y: y(opt.cap) - 4, 'text-anchor': 'end', text: opt.capLabel }));
    }
    return svg('svg', { class: 'chart', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': opt.label }, kids);
  }

  /* Body weight: faint dots for single readings, a line through the weekly averages. */
  function weightChart(bw) {
    var W = 320, H = 150, top = 14, base = 120, left = 30, right = 300;
    var d0 = bw.weekly[0].start, d1 = P.addDays(bw.weekly[bw.weekly.length - 1].start, 6);
    var daily = bw.daily.filter(function (d) { return d.day >= d0 && d.day <= d1; });
    var vals = daily.map(function (d) { return d.lb; }).concat(bw.weekly.map(function (w) { return w.avgWeight; }));
    var lo = Math.floor(Math.min.apply(null, vals) - 1), hi = Math.ceil(Math.max.apply(null, vals) + 1);
    var span = Math.max(13, P.diffDays(d0, d1));
    var x = function (day) { return left + (P.diffDays(d0, day) / span) * (right - left); };
    var y = function (v) { return base - ((v - lo) / (hi - lo)) * (base - top); };
    var kids = [];
    [lo, (lo + hi) / 2, hi].forEach(function (g) {
      kids.push(svg('line', { class: 'grid', x1: left, x2: W, y1: y(g), y2: y(g) }));
      kids.push(svg('text', { x: left - 5, y: y(g) + 3, 'text-anchor': 'end', text: num(g, 0) }));
    });
    daily.forEach(function (d) {
      kids.push(svg('circle', { class: 'day', cx: x(d.day), cy: y(d.lb), r: 2 }, [tip(dayLabel(d.day) + ': ' + num(d.lb) + ' lb')]));
    });
    var pts = bw.weekly.map(function (w) { return { x: x(P.addDays(w.start, 3)), y: y(w.avgWeight), w: w }; });
    if (pts.length > 1) kids.push(svg('polyline', { class: 'ln', points: pts.map(function (p) { return num(p.x) + ',' + num(p.y); }).join(' ') }));
    pts.forEach(function (p, i) {
      kids.push(svg('circle', { class: 'pt', cx: p.x, cy: p.y, r: 4 }, [tip('Week ' + p.w.n + ' average: ' + num(p.w.avgWeight) + ' lb from ' + plural(p.w.weighIns, 'weigh-in'))]));
      if (i === 0 || i === pts.length - 1) kids.push(svg('text', { class: 'val', x: p.x, y: p.y - 9, 'text-anchor': pts.length === 1 ? 'middle' : i === 0 ? 'start' : 'end', text: num(p.w.avgWeight) }));
      kids.push(svg('text', { x: p.x, y: base + 16, 'text-anchor': 'middle', text: 'W' + p.w.n }));
    });
    return svg('svg', { class: 'chart', viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Weekly average body weight' }, kids);
  }

  function spark(values) {
    var W = 72, H = 28, pad = 5;
    var lo = Math.min.apply(null, values), hi = Math.max.apply(null, values);
    var x = function (i) { return values.length === 1 ? W - pad : pad + i * (W - pad * 2) / (values.length - 1); };
    var y = function (v) { return hi === lo ? H / 2 : H - pad - ((v - lo) / (hi - lo)) * (H - pad * 2); };
    var kids = [];
    if (values.length > 1) kids.push(svg('polyline', { class: 'ln', points: values.map(function (v, i) { return num(x(i)) + ',' + num(y(v)); }).join(' ') }));
    kids.push(svg('circle', { class: 'pt', cx: x(values.length - 1), cy: y(values[values.length - 1]), r: 3.5 }));
    return svg('svg', { class: 'chart spark', viewBox: '0 0 ' + W + ' ' + H, 'aria-hidden': 'true' }, kids);
  }

  function table(title, rows) {
    var ul = el('ul', { class: 'rows' });
    rows.forEach(function (r) { ul.appendChild(el('li', {}, [el('span', { class: 'label', text: r[0] }), el('span', { class: 'value', text: r[1] })])); });
    return el('details', { class: 'plain' }, [el('summary', { text: title }), ul]);
  }

  /* ---------- Cards ---------- */
  function strengthCard(s) {
    var card = el('div', { class: 'card check', id: 'pStrength' }, [el('h2', { text: 'Strength while losing weight' })]);
    if (s.verdict === 'need-data') {
      card.appendChild(el('p', { text: 'Not enough yet. This needs three lifts with a second session logged, and a weight trend between two weeks of three or more weigh-ins.' }));
      if (s.lifts) card.appendChild(el('p', { class: 'note', text: 'Lifts so far: ' + s.rising + ' rising, ' + s.holding + ' holding, ' + s.down.length + ' down.' }));
      return card;
    }
    var counts = s.rising + ' rising, ' + s.holding + ' holding, ' + s.down.length + ' down';
    var lost = 'Weight is ' + (s.weightChange < 0 ? 'down ' : 'up ') + num(Math.abs(s.weightChange)) + ' lb since week ' + s.fromWeek;
    var stuck = s.stalled ? ' ' + plural(s.stalled, 'lift') + ' flagged as stalled: tell Claude, and that lift\'s scheme changes.' : '';
    if (s.verdict === 'keeping') {
      card.appendChild(el('p', { class: 'stat', text: 'Holding your strength' }));
      card.appendChild(el('p', { text: lost + ', no lift has gone down and ' + s.rising + (s.rising === 1 ? ' is' : ' are') + ' rising (' + counts + '). That is the best sign this page has that muscle is being kept; it is a sign, not a measurement.' + stuck }));
    } else if (s.verdict === 'flat') {
      card.appendChild(el('p', { class: 'stat', text: 'Lifts are level' }));
      card.appendChild(el('p', { text: lost + '. No lift is down, and none is rising (' + counts + '). Your plan counts holding your numbers while the scale drops as success; it is weaker evidence than rising lifts.' + stuck }));
    } else if (s.verdict === 'maintenance') {
      card.appendChild(el('p', { class: 'stat', text: 'Down twice running: ' + s.downTwice.join(', ') }));
      card.appendChild(el('p', { class: 'note warn', text: lost + ' (' + counts + '). Your plan\'s rule: if lifts drop two weeks running, eat at maintenance for one week, train as normal, then resume. Check the entries are right, then tell Claude before changing anything.' }));
    } else if (s.verdict === 'watch') {
      card.appendChild(el('p', { class: 'stat', text: 'Watch ' + plural(s.down.length, 'lift') }));
      card.appendChild(el('p', { text: lost + ' (' + counts + '). Down last session: ' + s.down.join(', ') + '. One off day is normal; the same lift down twice is the signal to look at sleep, protein and how fast the weight is coming off.' }));
    } else {
      card.appendChild(el('p', { class: 'stat', text: 'Weight is not falling yet' }));
      card.appendChild(el('p', { text: lost + '. Lifts: ' + counts + '.' }));
    }
    return card;
  }

  function attendanceCard(p) {
    var a = p.attendance;
    var card = el('div', { class: 'card', id: 'pAttendance' }, [el('h2', { text: 'Attendance' }),
      el('p', { class: 'stat', text: a.done + ' of ' + a.planned + ' sessions' }),
      el('p', { text: 'This week: ' + a.thisWeek + ' of ' + a.thisWeekPlanned + '. ' +
        (a.streak ? 'Full weeks in a row: ' + a.streak + '.' : 'No full week in a row yet.') })]);
    card.appendChild(bars(p.weeks.map(function (w) {
      return { week: w.n, value: w.done, target: w.planned, label: w.done + '/' + w.planned,
        tip: 'Week ' + w.n + ': ' + plural(w.lifts, 'lift') + ', ' + w.cardio + ' cardio, of ' + w.planned + ' planned' };
    }), { label: 'Sessions done against planned, by week' }));
    card.appendChild(el('p', { class: 'note', text: 'Filled bar: sessions done. Dashed outline: sessions planned.' }));
    return card;
  }

  function weightCard(p) {
    var bw = p.weight;
    var card = el('div', { class: 'card', id: 'pWeight' }, [el('h2', { text: 'Body weight' })]);
    if (!bw.latest) { card.appendChild(el('p', { text: 'No weigh-ins yet. Enter your weight on the Week tab.' })); return card; }
    card.appendChild(el('p', { class: 'stat', text: num(bw.latest.avgWeight) + ' lb' }));
    var line = 'Week ' + bw.latest.n + ' average, from ' + plural(bw.latest.weighIns, 'weigh-in') + '.';
    if (bw.change !== null) {
      line += ' ' + signed(bw.change) + ' lb since week ' + bw.since.n + '. Recent rate, week ' + bw.from.n + ' to week ' + bw.to.n + ': ' + (bw.rate >= 0 ? num(bw.rate) + ' lb lost per week' : num(-bw.rate) + ' lb gained per week') + '.';
    } else if (bw.lastChange !== null) {
      line += ' ' + signed(bw.lastChange) + ' lb against the last week you weighed in.';
    }
    card.appendChild(el('p', { text: line }));
    if (bw.verdict === 'early') {
      card.appendChild(el('p', { class: 'note', text: 'No rate yet. It is worked out between your latest week with three or more weigh-ins and one like it two or more weeks earlier.' }));
    } else if (bw.verdict !== 'none') {
      var band = 'Your plan aims for ' + bw.slow + ' to ' + bw.fast + ' lb per week.';
      card.appendChild(el('p', { class: 'note' + (bw.verdict === 'on' ? '' : ' warn'), text:
        bw.verdict === 'on' ? band + ' You are inside it.'
        : bw.verdict === 'slow' ? band + ' You are under it. The calorie check on the Week tab decides whether to change anything; this page does not.'
        : band + ' You are over it. Losing faster than this costs muscle; the calorie check on the Week tab decides whether to change anything.' }));
    }
    if (bw.latest.weighIns < 3) card.appendChild(el('p', { class: 'note', text: 'This week\'s average rests on ' + plural(bw.latest.weighIns, 'weigh-in') + '. Three or more make it trustworthy.' }));
    card.appendChild(weightChart(bw));
    card.appendChild(el('p', { class: 'note', text: 'Line: weekly averages. Small dots: single weigh-ins.' }));
    card.appendChild(table('Week by week', bw.weekly.map(function (w) {
      return ['Week ' + w.n + ' · ' + plural(w.weighIns, 'weigh-in'), num(w.avgWeight) + ' lb'];
    })));
    return card;
  }

  var TREND = { rising: ['Rising', 'good'], holding: ['Holding', ''], stalled: ['Stalled', 'warn'], down: ['Down', 'bad'], 'new': ['1 session', 'plain'] };
  function setsText(pt) {
    return pt.sets.map(function (s) { return (typeof s.data.weight === 'number' ? num(s.data.weight) + ' × ' : '') + s.data.reps; }).join(', ') +
      (pt.unit === 'sec' ? ' s' : '') + (pt.deload ? ' (deload)' : '');
  }
  function liftsCard(p) {
    var card = el('div', { class: 'card', id: 'pLifts' }, [el('h2', { text: 'Lifts' })]);
    if (!p.lifts.length) { card.appendChild(el('p', { text: 'No sets logged yet.' })); return card; }
    card.appendChild(el('p', { text: 'Heaviest weight used each session. Rising means more weight, or more reps at the same weight, than the last time you did it in the same session. Stalled means two sessions running at one weight with no added reps. Tap a lift for every session.' }));
    p.lifts.forEach(function (l) {
      var t = l.trend === 'new' && l.sessions > 1 ? ['No trend yet', 'plain'] : TREND[l.trend];
      var now = l.weighted ? num(l.last.weight) + ' lb × ' + l.last.reps.join(', ') : l.last.reps.join(', ') + (l.unit === 'sec' ? ' s' : ' reps');
      var from = l.sessions > 1 && l.weighted && typeof l.first.weight === 'number' && l.first.weight !== l.last.weight
        ? ' · from ' + num(l.first.weight) + ' lb (' + signed(l.last.weight - l.first.weight) + ')' : '';
      var series = l.points.map(function (pt) { return l.weighted ? (typeof pt.weight === 'number' ? pt.weight : 0) : pt.avgReps; });
      var ul = el('ul', { class: 'rows' });
      l.points.slice().reverse().forEach(function (pt) {
        ul.appendChild(el('li', {}, [el('span', { class: 'label', text: dayLabel(pt.day) }), el('span', { class: 'value', text: setsText(pt) })]));
      });
      var d = el('details', { class: 'lift' }, [
        el('summary', {}, [
          el('span', { class: 'lname' }, [l.name, el('span', { class: 'lmeta', text: now + from })]),
          spark(series),
          el('span', { class: 'chip ' + t[1], text: t[0] })
        ]), ul]);
      if (openLifts[l.key]) d.setAttribute('open', '');
      d.addEventListener('toggle', function () { openLifts[l.key] = d.open; });
      card.appendChild(d);
    });
    return card;
  }

  function drinksCard(p) {
    var cur = p.weeks[p.weeks.length - 1];
    var over = p.weeks.filter(function (w) { return w.drinks > w.drinkCap; }).length;
    var card = el('div', { class: 'card', id: 'pDrinks' }, [el('h2', { text: 'Drinks' }),
      el('p', { class: 'stat', text: cur.drinks + ' of ' + cur.drinkCap + ' this week' }),
      el('p', { text: over ? plural(over, 'week') + ' over the cap so far.' : 'No week over the cap so far.' })]);
    card.appendChild(bars(p.weeks.map(function (w) {
      return { week: w.n, value: w.drinks, label: String(w.drinks), bad: w.drinks > w.drinkCap, tip: 'Week ' + w.n + ': ' + plural(w.drinks, 'drink') + ', cap ' + w.drinkCap };
    }), { cap: cur.drinkCap, capLabel: 'cap ' + cur.drinkCap, label: 'Drinks per week against the weekly cap' }));
    return card;
  }

  function otherCard(p) {
    var card = el('div', { class: 'card', id: 'pOther' }, [el('h2', { text: 'Hinge ladder and workout length' })]);
    var ul = el('ul', { class: 'rows' });
    function row(a, b) { ul.appendChild(el('li', {}, [el('span', { class: 'label', text: a }), el('span', { class: 'value', text: b })])); }
    if (p.ladder) {
      row('Ladder rung', (p.ladder.rung + 1) + ' of ' + p.ladder.rungs.length + ' · ' + p.ladder.rungs[p.ladder.rung]);
      p.ladder.steps.forEach(function (s) { row('Rung ' + (s.rung + 1) + ' first logged', dayLabel(s.day)); });
    }
    var L = p.length;
    if (L.average !== null) {
      row('Average workout', L.average + ' min over ' + plural(L.workouts.length, 'workout'));
      L.workouts.slice(-6).reverse().forEach(function (w) {
        row(dayLabel(w.day) + ' · ' + w.name, w.mins + ' min' + (w.planned ? ' (plan ' + w.planned + ')' : ''));
      });
    } else row('Workout length', 'No finished workouts yet');
    card.appendChild(ul);
    if (L.odd) card.appendChild(el('p', { class: 'note', text: plural(L.odd, 'workout') + ' left out of the average: shorter than 5 minutes or longer than 2.5 hours, usually because Finish was tapped late.' }));
    return card;
  }

  function render(idx) {
    root.textContent = '';
    var plan = idx.plan ? idx.plan.data.plan : null;
    if (!plan) {
      root.appendChild(el('div', { class: 'empty' }, [el('h2', { text: 'No plan loaded' }), el('p', { text: 'Import your plan file on the Check tab first.' })]));
      return;
    }
    var p = P.progress(plan, idx, D.localDay());
    if (!p.started) {
      root.appendChild(el('div', { class: 'empty' }, [el('h2', { text: 'Nothing to show yet' }), el('p', { text: 'Progress starts with the plan on ' + dayLabel(plan.start) + '.' })]));
      return;
    }
    if (p.week < 4) root.appendChild(el('div', { class: 'banner install', text: 'Week ' + p.week + ': too early for trends. Read this page as a record, not a verdict, until about week 4.' }));
    [strengthCard(p.strength), attendanceCard(p), weightCard(p), liftsCard(p), drinksCard(p), otherCard(p)].forEach(function (c) { root.appendChild(c); });
  }

  function refresh() {
    return D.allEntries().then(function (entries) { render(P.index(entries)); }).catch(function (err) {
      root.textContent = 'Could not draw this page: ' + (err && err.message ? err.message : 'unknown error');
    });
  }
  function ifShown() { if (location.hash === '#progress') refresh(); }      // drawn when looked at, not on every save elsewhere
  document.addEventListener('daybook:changed', ifShown);
  document.addEventListener('daybook:saved', ifShown);
  window.addEventListener('hashchange', function () { if (location.hash === '#progress') refresh(); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') ifShown(); });
  refresh();
})();
