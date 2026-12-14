/* Plan rules: pure calculations with no screen or storage code, so they can be tested on their own.
   Every number comes from the imported plan file; nothing about any particular plan is written here. */
(function () {
  'use strict';
  var D = self.Daybook = self.Daybook || {};
  var P = D.Plan = {};

  /* ---------- Dates as 'YYYY-MM-DD' local-day strings ---------- */
  function utc(day) { var a = day.split('-'); return Date.UTC(+a[0], +a[1] - 1, +a[2]); }
  function fromUtc(ms) { return new Date(ms).toISOString().slice(0, 10); }
  P.addDays = function (day, n) { return fromUtc(utc(day) + n * 86400000); };
  P.diffDays = function (from, to) { return Math.round((utc(to) - utc(from)) / 86400000); };
  P.toDate = function (day) { var a = day.split('-'); return new Date(+a[0], +a[1] - 1, +a[2]); };

  /* ---------- Clock times as 'HH:MM' ---------- */
  P.mins = function (hhmm) { var a = hhmm.split(':'); return +a[0] * 60 + +a[1]; };
  P.clock = function (mins) {
    mins = ((Math.round(mins) % 1440) + 1440) % 1440;
    var h = Math.floor(mins / 60), m = mins % 60;
    var h12 = h % 12 === 0 ? 12 : h % 12;
    return h12 + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? 'am' : 'pm');
  };

  /* ---------- Weeks ---------- */
  P.weekNumber = function (plan, day) { return Math.floor(P.diffDays(plan.start, day) / 7) + 1; };
  P.weekStart = function (plan, n) { return P.addDays(plan.start, (n - 1) * 7); };

  P.rule = function (plan, n) {
    var over = (plan.weeks.overrides || {})[String(n)] || {};
    var rule = {};
    var k;
    for (k in plan.weeks.default) rule[k] = plan.weeks.default[k];
    for (k in over) rule[k] = over[k];
    rule.week = n;
    rule.fixedKcal = over.kcal !== undefined;          // e.g. a holiday week: adjustments don't apply
    rule.intervals = n >= (plan.intervalsFromWeek || Infinity);
    return rule;
  };

  /* ---------- Group saved entries for quick lookup ---------- */
  function newer(a, b) { return !a || Date.parse(b.updated_at) > Date.parse(a.updated_at) ? b : a; }

  P.index = function (entries) {
    var idx = { weight: {}, drinks: {}, dayinfo: {}, layout: {}, sessions: [], adjusts: [], plan: null,
      sets: [], workouts: [], screen: null, ladder: null, pref: {} };
    var slots = {};                                    // one set per workout, movement and set number
    entries.forEach(function (e) {
      if (e.kind === 'set' && e.data) {
        // The same set logged on two devices before they synced arrives twice: the latest edit wins.
        // A deleted copy takes part too, so deleting the set does not bring an older copy back.
        var slot = e.data.workout + '|' + e.data.key + '|' + e.data.n;
        slots[slot] = newer(slots[slot], e);
        return;
      }
      if (e.deleted) return;
      if (e.kind === 'weight' || e.kind === 'drinks' || e.kind === 'dayinfo' || e.kind === 'layout') {
        idx[e.kind][e.day] = newer(idx[e.kind][e.day], e);      // one per day: the latest edit wins
      } else if (e.kind === 'session') idx.sessions.push(e);
      else if (e.kind === 'adjust') idx.adjusts.push(e);
      else if (e.kind === 'plan') idx.plan = newer(idx.plan, e);
      else if (e.kind === 'workout') idx.workouts.push(e);
      else if (e.kind === 'screen') idx.screen = newer(idx.screen, e);
      else if (e.kind === 'ladder') idx.ladder = newer(idx.ladder, e);
      else if (e.kind === 'pref') idx.pref[e.data.ex] = newer(idx.pref[e.data.ex], e);
    });
    idx.sets = Object.keys(slots).map(function (k) { return slots[k]; }).filter(function (s) { return !s.deleted; });
    return idx;
  };

  function inWeek(day, start) { var d = P.diffDays(start, day); return d >= 0 && d < 7; }

  function average(nums) {
    if (!nums.length) return null;
    return nums.reduce(function (a, b) { return a + b; }, 0) / nums.length;
  }

  P.weekWeights = function (plan, n, idx) {
    var start = P.weekStart(plan, n), out = [];
    for (var d = 0; d < 7; d++) {
      var e = idx.weight[P.addDays(start, d)];
      if (e && typeof e.data.lb === 'number') out.push(e.data.lb);
    }
    return out;
  };

  P.sessionsInWeek = function (plan, n, idx) {
    var start = P.weekStart(plan, n);
    return idx.sessions.filter(function (s) { return inWeek(s.day, start); });
  };

  P.kcalTarget = function (plan, n, idx) {
    var rule = P.rule(plan, n);
    if (rule.fixedKcal) return rule.kcal;
    var delta = idx.adjusts.reduce(function (sum, a) {
      return sum + (a.data.fromWeek <= n ? (a.data.delta || 0) : 0);
    }, 0);
    return rule.kcal + delta;
  };

  /* ---------- One week, day by day ---------- */
  P.buildWeek = function (plan, n, idx, today) {
    var rule = P.rule(plan, n);
    var start = P.weekStart(plan, n);
    var saved = idx.layout[start];
    var types = (saved && saved.data.types) || plan.layouts[rule.layout];
    var moves = (saved && saved.data.moved) || {};      // { fromDow: { to: dow, was: type } }
    var seq = plan.sequence;
    function liftOn(x) { return idx.sessions.some(function (s) { return s.day === x && s.data.type === 'lift'; }); }
    function dowName(x) { return P.toDate(x).toLocaleDateString(undefined, { weekday: 'short' }); }

    // Lifts follow a fixed order. A missed lift does not use up its place: the next lift done is the next in order.
    var pos = idx.sessions.filter(function (s) {
      return s.data.type === 'lift' && P.diffDays(s.day, start) > 0;
    }).length;

    var lastCardioDay = -1;
    types.forEach(function (t, i) { if (t === 'cardio') lastCardioDay = i; });

    var days = [];
    for (var d = 0; d < 7; d++) {
      var day = P.addDays(start, d);
      var done = idx.sessions.filter(function (s) { return s.day === day; });
      var liftDone = done.filter(function (s) { return s.data.type === 'lift'; })[0];
      var cardioDone = done.filter(function (s) { return s.data.type === 'cardio'; })[0];
      var type = liftDone ? 'lift' : cardioDone ? 'cardio' : types[d];
      var info = { day: day, dow: d, type: type, planned: types[d], isToday: day === today, past: day < today };

      if (type === 'lift') {
        var mv = moves[d];
        var toDay = mv && mv.to !== d && types[mv.to] === 'lift' ? P.addDays(start, mv.to) : null;
        if (liftDone) { info.status = 'done'; info.session = liftDone.data.session; info.entry = liftDone; pos++; }
        // Moved to another day this week: it keeps its place in the order and is not counted as missed.
        else if (toDay && (liftOn(toDay) || toDay >= today)) { info.status = liftOn(toDay) ? 'madeup' : 'moved'; info.movedTo = toDay; }
        else if (day < today) { info.status = 'missed'; info.session = seq[pos % seq.length]; }   // place not used up
        else { info.status = 'planned'; info.session = seq[pos % seq.length]; pos++; }
        if (info.session) {
          var s = plan.sessions[info.session] || { name: info.session, minutes: 0 };
          info.title = s.name + (s.focus ? ' · ' + s.focus : '');
          info.minutes = rule.liftMinutes || s.minutes;
          info.lengthLabel = '~' + info.minutes + ' min';
        } else {
          info.title = 'Lift';
          info.minutes = rule.liftMinutes || 50;
        }
        info.note = rule.liftNote || '';
      } else if (type === 'cardio') {
        var kind = cardioDone ? cardioDone.data.session
          : rule.cardioKind ? rule.cardioKind
          : (rule.intervals && d === lastCardioDay) ? 'intervals' : 'steady';
        var c = plan.cardio[kind] || plan.cardio.steady;
        info.session = kind;
        info.status = cardioDone ? 'done' : (day < today ? 'missed' : 'planned');
        info.entry = cardioDone || null;
        info.title = c.name;
        info.minutes = parseInt(c.minutes, 10) || 30;
        info.lengthLabel = c.minutes + ' min';
        info.note = c.detail || '';
      } else {
        info.status = 'rest';
        info.title = 'Rest';
        info.note = 'Walk only.';
      }
      days.push(info);
    }

    // A lift done on a day that was not planned as a lift day makes up a missed one.
    var extras = days.filter(function (x) { return x.status === 'done' && x.type === 'lift' && x.planned !== 'lift'; });
    days.forEach(function (x) {
      if (x.type === 'lift' && x.status === 'missed' && extras.length) { x.status = 'madeup'; x.movedTo = extras.shift().day; }
      if (!x.movedTo) return;
      days[P.diffDays(start, x.movedTo)].makesUp = x.day;
      x.type = 'rest'; x.session = null; x.minutes = 0; x.lengthLabel = ''; x.note = '';
      x.title = (x.status === 'madeup' ? 'Lift made up ' : 'Lift moved to ') + dowName(x.movedTo);
    });
    var missedLifts = days.filter(function (x) { return x.type === 'lift' && x.status === 'missed'; });
    // A missed day shows the lift that is owed now, which is not always the one planned for that day:
    // lifts follow a fixed order, so the planned one may have been done on a later day already.
    missedLifts.forEach(function (x) {
      x.session = P.nextLift(plan, idx);
      var owed = plan.sessions[x.session] || { name: x.session };
      x.title = 'Lift missed';
      x.lengthLabel = '';
      x.note = 'Nothing is skipped: the next lift you do is ' + owed.name + '.';
    });

    var weights = P.weekWeights(plan, n, idx);
    var prev = P.weekWeights(plan, n - 1, idx);
    var drinks = 0;
    days.forEach(function (x) {
      var e = idx.drinks[x.day];
      x.drinks = e && e.data.count ? e.data.count : 0;
      drinks += x.drinks;
      var w = idx.weight[x.day];
      x.weight = w && typeof w.data.lb === 'number' ? w.data.lb : null;
      var di = idx.dayinfo[x.day];
      x.time = di && di.data.time ? di.data.time : '';
    });

    return {
      week: n, rule: rule, start: start, end: P.addDays(start, 6), days: days, types: types.slice(), moved: moves, missedLifts: missedLifts,
      kcal: P.kcalTarget(plan, n, idx),
      sessionsDone: P.sessionsInWeek(plan, n, idx).length,
      sessionsTarget: rule.lifts + rule.cardio,
      plannedLifts: days.filter(function (x) { return x.type === 'lift'; }).length,
      plannedCardio: days.filter(function (x) { return x.type === 'cardio'; }).length,
      avgWeight: average(weights), weighIns: weights.length,
      prevAvgWeight: average(prev),
      drinks: drinks, drinkCap: rule.drinkCap, dailyMax: plan.drinks.dailyMax
    };
  };

  /* ---------- The day's meals, shifted around the workout ---------- */
  P.eating = function (plan, dayInfo, kcalTarget) {
    var E = plan.eating;
    var meals = plan.meals.slots.map(function (m) {
      return { id: m.id, name: m.name, timeLabel: m.timeLabel, time: P.mins(m.time), kcal: m.kcal, protein: m.protein, note: '' };
    });
    var notes = [];
    var shake = null;
    var start = dayInfo.time ? P.mins(dayInfo.time) : null;

    if (start !== null && dayInfo.type === 'lift') {
      var end = start + (dayInfo.minutes || 0);
      if (end < P.mins(E.shakeIfLiftEndsBefore)) {
        shake = { time: P.clock(end), protein: E.shake.protein, kcal: E.shake.kcal };
        notes.push('One scoop of whey right after the lift, about ' + P.clock(end) + '. It comes out of Meal 2.');
        if (meals[1]) meals[1].note = 'Option A without the whey, or option B with half a scoop.';
      } else if (end <= P.mins(E.noShakeIfLiftEndsBy)) {
        notes.push('No shake needed: Meal 1 at noon is close enough.');
      } else {
        var opens = meals[0].time;                         // the eating window never opens earlier than its first meal
        var late = end > P.mins(E.lateLiftEndsAfter);
        if (start < opens + 60) {
          // Too close to the window opening for a meal to sit an hour before: eat straight after.
          meals[0].timeLabel = P.clock(Math.max(end, opens));
          meals[0].note = 'Right after the lift. Nothing before noon.';
        } else {
          var pool = late ? meals.slice(0, -1) : meals;    // a late lift's last meal comes after it, not before
          var before = pool.filter(function (m) { return m.time >= start - 180 && m.time <= start - 60; });
          if (before.length) {
            notes.push(before[before.length - 1].name + ' sits 1–3 hours before the lift.');
          } else if (pool.length) {
            var want = Math.max(opens, start - 120);
            var near = pool.slice().sort(function (a, b) { return Math.abs(a.time - want) - Math.abs(b.time - want); })[0];
            near.note = 'Move to about ' + P.clock(want) + ' so it sits 1–3 hours before the lift.';
            near.timeLabel = P.clock(want);
          }
        }
        if (late) {
          var last = meals[meals.length - 1];
          last.timeLabel = P.clock(end);
          last.note = 'Right after the lift, even if that is past 8.';
        }
      }
      notes.push('Put most of the day\'s carbs in the meal before or after the workout, whichever comes first.');
    } else if (start !== null && dayInfo.type === 'cardio') {
      if (start < 720) notes.push('Morning cardio: fasted is fine.');
      notes.push('Put most of the day\'s carbs in the meal before or after the workout, whichever comes first.');
    }

    return {
      meals: meals, notes: notes, shake: shake,
      flex: plan.meals.flex, kcal: kcalTarget, protein: plan.targets.protein
    };
  };

  /* ---------- The fortnightly calorie check ---------- */
  P.calorieCheck = function (plan, n, idx) {
    var cc = plan.calorieCheck;
    if (!cc || n < cc.firstWeek || (n - cc.firstWeek) % cc.everyWeeks !== 0) return null;
    var a = P.sessionsInWeek(plan, n - 1, idx).length;
    var b = P.sessionsInWeek(plan, n - 2, idx).length;
    var late = average(P.weekWeights(plan, n - 1, idx));
    var early = average(P.weekWeights(plan, n - 3, idx));
    var out = {
      week: n, sessions: [b, a], minSessions: cc.minSessions, step: cc.stepKcal,
      applied: idx.adjusts.filter(function (x) { return x.data.checkWeek === n; })[0] || null
    };
    if (a < cc.minSessions || b < cc.minSessions) { out.verdict = 'attendance'; return out; }
    if (late === null || early === null) { out.verdict = 'need-weights'; return out; }
    out.rate = (early - late) / 2;                       // pounds lost per week
    out.verdict = out.rate < cc.tooSlowLb ? 'cut' : out.rate > cc.tooFastLb ? 'add' : 'hold';
    out.delta = out.verdict === 'cut' ? -cc.stepKcal : out.verdict === 'add' ? cc.stepKcal : 0;
    return out;
  };

  /* ---------- Workouts ---------- */
  P.nextLift = function (plan, idx) {
    var done = idx.sessions.filter(function (s) { return s.data.type === 'lift'; }).length;
    return plan.sequence[done % plan.sequence.length];
  };

  P.activeWorkout = function (idx) {
    var open = idx.workouts.filter(function (w) { return !w.data.finishedAt; });
    open.sort(function (a, b) { return b.data.startedAt - a.data.startedAt; });
    return open[0] || null;
  };

  // The highest rep count in a target like "8–10/side". Targets such as "max clean" have none.
  P.topReps = function (reps) {
    if (/max|round/i.test(reps)) return null;
    var nums = reps.match(/\d+/g);
    return nums ? Math.max.apply(null, nums.map(Number)) : null;
  };

  P.ladderRung = function (plan, idx) {
    if (idx.ladder && typeof idx.ladder.data.rung === 'number') return idx.ladder.data.rung;
    var passed = idx.screen && idx.screen.data.results && idx.screen.data.results.hinge === 'pass';
    if (!passed) return 0;
    var hingeTest = (plan.screen || []).filter(function (t) { return t.id === 'hinge'; })[0];
    var at = hingeTest ? plan.hingeLadder.indexOf(hingeTest.pass) : -1;
    return at >= 0 ? at : 0;
  };

  // The exercises of one session as they should be done this week:
  // fewer sets in ramp and deload weeks, easier versions where the movement screen or the user says so.
  P.exercises = function (plan, sessionId, rule, idx, subs) {
    var session = plan.sessions[sessionId];
    var results = idx.screen && idx.screen.data.results;
    return session.exercises.filter(function (ex) {
      return !(rule.skipAdded && ex.added);
    }).map(function (ex, i) {
      var sets = rule.setsPerExercise ? Math.min(ex.sets, rule.setsPerExercise)
        : rule.deload ? Math.max(1, Math.ceil(ex.sets / 2)) : ex.sets;
      var name = ex.name, usingAlt = false, inc = ex.inc, rung = null, reps = ex.reps;
      if (ex.ladder) {
        rung = Math.min(P.ladderRung(plan, idx), plan.hingeLadder.length - 1);
        name = plan.hingeLadder[rung];
        if (/^DB /.test(name)) inc = 'db';
      } else if (ex.alt) {
        var pref = idx.pref[ex.id];
        if (pref) usingAlt = !!pref.data.useAlt;
        else if (ex.decidedBy) usingAlt = !(results && results[ex.decidedBy] === 'pass');   // no pass recorded: easier version
        if (usingAlt) { name = ex.alt; inc = ex.altInc || (/\bDB\b|goblet/i.test(ex.alt) ? 'db' : inc); }
        if (usingAlt && ex.altReps) reps = ex.altReps;      // the other version may use a different rep target
      }
      var out = {
        id: ex.id, key: ex.id + '|' + (ex.ladder ? name : usingAlt ? 'alt' : 'main') + '|' + reps, name: name, sets: sets, reps: reps, top: P.topReps(reps),
        inc: inc, step: (plan.loading.increments || {})[inc] || 0,
        rest: i < 2 ? plan.rest.firstTwoLiftsSec : plan.rest.othersSec,
        unit: /\d\s*s$/.test(reps) ? 'sec' : 'reps',
        noWeight: inc === 'bw' || inc === 'band',
        perHand: inc === 'db',
        alt: ex.alt || null, main: ex.name, usingAlt: usingAlt,
        ladder: !!ex.ladder, rung: rung, added: !!ex.added
      };
      var sub = subs && subs[ex.id];
      if (sub && sub.name) {
        // Something else was done in this slot today: logged under its own name, with its own history.
        return {
          id: ex.id, key: 'other|' + sub.name.trim().toLowerCase().replace(/\s+/g, ' '), name: sub.name, sets: sets, reps: '', top: null,
          inc: 'other', step: 0, rest: out.rest, unit: 'reps', noWeight: false, weightOptional: true, perHand: false,
          alt: null, main: ex.name, usingAlt: false, ladder: false, rung: null, added: !!ex.added,
          sub: true, planned: name.replace(/\s*\(superset\)\s*$/i, '')
        };
      }
      var paired = / \+ /.test(name);
      if (out.noWeight && (paired || /round/i.test(reps))) {
        out.roundOnly = true;                              // nothing to weigh: each round is just ticked off
      } else if (paired) {
        // Two movements done back to back: each gets its own weight, reps, history and suggestion.
        var shared = reps.replace(/\s*each\s*$/i, '');
        out.title = name.replace(/\s*\(superset\)\s*$/i, '');
        out.parts = out.title.split(' + ').map(function (raw, j) {
          var m = raw.match(/^(.*?)\s*×\s*(.+)$/);
          var pn = (m ? m[1] : raw).trim(), pr = m ? m[2].trim() : shared;
          var pid = ex.id + '/' + (j + 1);
          return {
            id: pid, key: pid + '|' + (usingAlt ? 'alt' : 'main') + '|' + pr,
            legacyKey: j === 0 ? out.key : null,           // sets logged before the split count as the first movement's
            name: pn.charAt(0).toUpperCase() + pn.slice(1), sets: sets, reps: pr, top: P.topReps(pr),
            inc: inc, step: out.step, rest: out.rest, unit: 'reps', noWeight: false, perHand: out.perHand
          };
        });
      }
      return out;
    });
  };

  // How many sets (or rounds, for paired movements) of an exercise are logged in a workout.
  P.doneSets = function (idx, workoutId, ex) {
    if (!ex.parts) return P.setsOf(idx, workoutId, ex.key).length;
    return Math.min.apply(null, ex.parts.map(function (p) { return P.setsOf(idx, workoutId, p.key).length; }));
  };
  P.totalSets = function (list) {
    return list.reduce(function (a, x) { return a + x.sets * (x.parts ? x.parts.length : 1); }, 0);
  };

  P.setsOf = function (idx, workoutId, key) {
    return idx.sets.filter(function (s) { return s.data.workout === workoutId && (!key || s.data.key === key); })
      .sort(function (a, b) { return a.data.n - b.data.n; });
  };

  // The sets logged the last time this exact movement was done, in an earlier workout.
  P.lastSets = function (idx, key, notWorkoutId, legacyKey) {
    var byWorkout = {};
    idx.sets.forEach(function (s) {
      if (s.data.key !== key || s.data.workout === notWorkoutId) return;
      (byWorkout[s.data.workout] = byWorkout[s.data.workout] || []).push(s);
    });
    var best = null, bestAt = '';
    Object.keys(byWorkout).forEach(function (w) {
      var at = byWorkout[w].reduce(function (m, s) { return s.day > m ? s.day : m; }, '');
      var stamp = at + byWorkout[w][0].updated_at;
      if (stamp > bestAt) { bestAt = stamp; best = byWorkout[w]; }
    });
    if (!best && legacyKey) return P.lastSets(idx, legacyKey, notWorkoutId);
    return best ? best.sort(function (a, b) { return a.data.n - b.data.n; }) : [];
  };

  // Every earlier session of this exact movement, newest first: [{ workout, day, sets }].
  P.history = function (idx, key, notWorkoutId, legacyKey) {
    var by = {};
    idx.sets.forEach(function (s) {
      if (s.data.workout === notWorkoutId) return;
      if (s.data.key !== key && !(legacyKey && s.data.key === legacyKey)) return;
      (by[s.data.workout] = by[s.data.workout] || []).push(s);
    });
    return Object.keys(by).map(function (w) {
      // Sets saved before a pair was split are only used where the movement was not logged again on its own.
      var own = by[w].filter(function (s) { return s.data.key === key; });
      var sets = (own.length ? own : by[w]).sort(function (a, b) { return a.data.n - b.data.n; });
      var day = sets.reduce(function (m, s) { return s.day > m ? s.day : m; }, '');
      return { workout: w, day: day, stamp: day + sets[0].updated_at, sets: sets };
    }).sort(function (a, b) { return a.stamp < b.stamp ? 1 : -1; });
  };

  // The plan's rule: "stalled twice at the same weight". A stall is a session at the same weight that adds no
  // reps over the best earlier session at that weight. More reps at the same weight is progress, not a stall.
  // Deload sessions are left out. hist is newest first. Returns null, or { weight, times }.
  P.stalled = function (plan, idx, ex, hist) {
    if (!ex.top || ex.noWeight || ex.sub) return null;
    var real = hist.filter(function (h) {
      var w = idx.workouts.filter(function (x) { return x.id === h.workout; })[0];
      return !(w && P.rule(plan, w.data.week || 1).deload);
    });
    if (real.length < 3) return null;
    var weight = P.working(real[0].sets).weight;
    if (typeof weight !== 'number') return null;
    var run = [];                                        // sessions in a row at this weight, short of the top
    for (var i = 0; i < real.length; i++) {
      var work = P.working(real[i].sets);
      if (work.weight !== weight || P.reachedTop(ex, real[i].sets)) break;
      var reps = work.sets.map(function (s) { return s.data.reps; });
      run.push({ total: reps.reduce(function (a, b) { return a + b; }, 0), best: Math.max.apply(null, reps) });
    }
    var times = 0;
    for (var j = 0; j < run.length - 1; j++) {
      var earlier = run.slice(j + 1);
      var total = Math.max.apply(null, earlier.map(function (r) { return r.total; }));
      var best = Math.max.apply(null, earlier.map(function (r) { return r.best; }));
      if (run[j].total > total || run[j].best > best) break;             // this session added reps
      times++;
    }
    return times >= 2 ? { weight: weight, times: times } : null;
  };

  // The working weight is the heaviest one used; lighter build-up sets don't count toward progress.
  P.working = function (sets) {
    var weights = sets.map(function (s) { return s.data.weight; }).filter(function (w) { return typeof w === 'number'; });
    if (!weights.length) return { weight: null, sets: sets };
    var top = Math.max.apply(null, weights);
    return { weight: top, sets: sets.filter(function (s) { return s.data.weight === top; }) };
  };

  // Adding weight needs two or more sets at the heaviest weight, all at the top of the range.
  P.hitTop = function (ex, sets) {
    var work = P.working(sets).sets;
    return !!ex.top && work.length >= Math.min(ex.sets, 2) &&
      work.every(function (s) { return s.data.reps >= ex.top; });
  };
  // Sets that build up to one heavy set: that set reaching the top is not yet a reason to add weight,
  // and it is not a stall either.
  P.reachedTop = function (ex, sets) {
    var work = P.working(sets).sets;
    return !!ex.top && work.length >= 1 && work.every(function (s) { return s.data.reps >= ex.top; });
  };

  // The loading rule: every set at the top of the range last time means add weight; otherwise repeat.
  P.suggest = function (ex, last, rule, lastWasDeload) {
    if (ex.sub) {
      var was = last.length ? P.working(last).weight : null;
      return { weight: typeof was === 'number' ? was : null, why: '' };
    }
    if (!last.length) return { weight: null, why: 'First time: start light. Add weight while you could do 4 or more extra reps; stop when you are 3–4 short of your limit.' };
    if (ex.noWeight) return { weight: null, why: '' };
    var base = P.working(last).weight;
    if (typeof base !== 'number') return { weight: null, why: '' };
    if (rule.deload) return { weight: base, why: 'Deload: same weight as last time, half the sets.' };
    if (lastWasDeload) return { weight: base, why: 'Last time was the deload: repeat that weight before adding more.' };
    if (P.hitTop(ex, last) && ex.step) return { weight: base + ex.step, why: 'Every set hit the top of the range last time: add ' + ex.step + ' lb.' };
    if (P.reachedTop(ex, last)) return { weight: base, why: 'Repeat last time\'s top weight for every set. Your heaviest set reached the top of the range; the weight goes up once every set does.' };
    return { weight: base, why: 'Repeat last time\'s weight until every set reaches the top of the range.' };
  };

  /* ---------- Progress: everything the Progress tab shows, worked out from the saved entries ---------- */
  P.progress = function (plan, idx, today) {
    var now = Math.max(1, P.weekNumber(plan, today));
    var out = { week: now, started: today >= plan.start };

    // Week by week
    var weeks = [];
    for (var n = 1; n <= now; n++) {
      var v = P.buildWeek(plan, n, idx, today);
      var ss = P.sessionsInWeek(plan, n, idx);
      weeks.push({ n: n, start: v.start, current: n === now, planned: v.sessionsTarget, done: ss.length,
        lifts: ss.filter(function (s) { return s.data.type === 'lift'; }).length,
        cardio: ss.filter(function (s) { return s.data.type === 'cardio'; }).length,
        avgWeight: v.avgWeight, weighIns: v.weighIns, drinks: v.drinks, drinkCap: v.drinkCap });
    }
    out.weeks = weeks;

    // Attendance. A full week is one where every planned session was done.
    var past = weeks.filter(function (w) { return !w.current; });
    var cur = weeks[weeks.length - 1];
    var streak = 0;
    for (var i = past.length - 1; i >= 0 && past[i].done >= past[i].planned; i--) streak++;
    if (cur.done >= cur.planned && cur.planned > 0) streak++;
    out.attendance = {
      done: weeks.reduce(function (a, w) { return a + w.done; }, 0),
      planned: weeks.reduce(function (a, w) { return a + w.planned; }, 0),
      streak: streak, thisWeek: cur.done, thisWeekPlanned: cur.planned
    };

    // Body weight: weekly averages, because single readings swing by a pound or two on their own.
    var weighed = weeks.filter(function (w) { return w.avgWeight !== null; });
    var cc = plan.calorieCheck || {};
    var bw = { weekly: weighed, daily: Object.keys(idx.weight).sort().filter(function (d) { return typeof idx.weight[d].data.lb === 'number'; })
      .map(function (d) { return { day: d, lb: idx.weight[d].data.lb }; }),
      slow: cc.tooSlowLb, fast: cc.tooFastLb, first: weighed[0] || null, latest: weighed[weighed.length - 1] || null,
      change: null, rate: null, verdict: 'need-data', lastChange: null, from: null, to: null, minWeighIns: 3 };
    if (weighed.length >= 2) bw.lastChange = bw.latest.avgWeight - weighed[weighed.length - 2].avgWeight;
    // A rate is only worked out between two weeks that each have three or more weigh-ins and sit two or more weeks apart.
    // It is the recent rate: the latest such week against the nearest one two or more weeks before it, the same
    // window the calorie check uses, so a fast or slow fortnight is not hidden inside a long average.
    var solid = weighed.filter(function (w) { return w.weighIns >= bw.minWeighIns; });
    bw.since = null;
    var to = solid[solid.length - 1];
    var back = to ? solid.filter(function (w) { return w.n <= to.n - 2; }) : [];
    if (back.length) {
      bw.since = solid[0]; bw.from = back[back.length - 1]; bw.to = to;
      bw.change = to.avgWeight - bw.since.avgWeight;                     // total, since the first trusted week
      bw.rate = (bw.from.avgWeight - to.avgWeight) / (to.n - bw.from.n); // pounds lost per week, recent
      bw.verdict = typeof bw.slow !== 'number' ? 'none' : bw.rate < bw.slow ? 'slow' : bw.rate > bw.fast ? 'fast' : 'on';
    } else if (weighed.length) bw.verdict = 'early';
    out.weight = bw;

    // Lifts: one line per movement, session by session, using the working (heaviest) weight.
    // The same movement in two sessions (or two slots) is one lift here, so it is grouped by name.
    var known = {}, legacy = {}, order = [];
    function group(name) { return String(name).trim().toLowerCase(); }
    Object.keys(plan.sessions).forEach(function (sid) {
      P.exercises(plan, sid, {}, idx).forEach(function (ex) {
        (ex.parts || [ex]).forEach(function (u) {
          known[u.key] = u;
          if (order.indexOf(group(u.name)) < 0) order.push(group(u.name));
          if (u.legacyKey) legacy[u.legacyKey] = u;          // sets saved before a pair was split belong to its first movement
        });
      });
    });
    var byKey = {}, names = {};
    idx.sets.forEach(function (s) {
      if (s.data.unit === 'round' || !s.data.key) return;
      var old = legacy[s.data.key];
      var k = group(old ? old.name : s.data.name);
      if (order.indexOf(k) < 0) order.push(k);
      (byKey[k] = byKey[k] || []).push(s);
    });
    function deloadWorkout(id) {
      var w = idx.workouts.filter(function (x) { return x.id === id; })[0];
      return !!(w && P.rule(plan, w.data.week || 1).deload);
    }
    function slotOf(s) { return legacy[s.data.key] ? legacy[s.data.key].key : s.data.key; }
    function pointsOf(list) {                            // one point per workout, oldest first
      var byW = {};
      list.forEach(function (s) { (byW[s.data.workout] = byW[s.data.workout] || []).push(s); });
      return Object.keys(byW).map(function (wid) {
        var own = byW[wid].filter(function (s) { return !legacy[s.data.key]; });
        var sets = (own.length ? own : byW[wid]).sort(function (a, b) { return a.data.n - b.data.n; });
        var work = P.working(sets);
        var reps = work.sets.map(function (s) { return s.data.reps; });
        var day = sets.reduce(function (m, s) { return s.day > m ? s.day : m; }, '');
        return { workout: wid, day: day, stamp: day + sets[0].updated_at, slot: slotOf(sets[0]),
          weight: work.weight, reps: reps, avgReps: average(reps), sets: sets, deload: deloadWorkout(wid), unit: sets[0].data.unit };
      }).sort(function (a, b) { return a.stamp < b.stamp ? -1 : 1; });
    }
    function compare(last, prev) {
      var weighted = typeof last.weight === 'number';
      var was = weighted && typeof prev.weight === 'number' ? prev.weight : null;
      if (was !== null && last.weight !== was) return last.weight > was ? 'rising' : 'down';
      if (was === null && weighted) return 'rising';
      if (last.avgReps > prev.avgReps) return 'rising';
      if (!weighted && last.avgReps < prev.avgReps) return 'down';
      return 'holding';
    }
    out.lifts = order.filter(function (k) { return byKey[k]; }).map(function (k) {
      var points = pointsOf(byKey[k]);
      var other = { key: k, top: null, noWeight: false, sub: true, sets: 1 };
      var newest = points[points.length - 1];
      var ex = known[newest.slot] || other;
      var real = points.filter(function (p) { return !p.deload; });
      var last = real[real.length - 1] || newest;
      // The same movement can sit in two sessions with different rep targets (the hinge: 8-10 and 6). Each
      // slot is judged against its own earlier sessions; the list still shows the movement as one line.
      var bySlot = {}, pick = null;
      byKey[k].forEach(function (s) { (bySlot[slotOf(s)] = bySlot[slotOf(s)] || []).push(s); });
      Object.keys(bySlot).forEach(function (sk) {
        var pts = pointsOf(bySlot[sk]).filter(function (p) { return !p.deload; });
        if (pts.length > 1 && (!pick || pts[pts.length - 1].stamp > pick.pts[pick.pts.length - 1].stamp)) pick = { slot: sk, pts: pts };
      });
      var trend = 'new', downTwice = false;
      if (pick) {
        var q = pick.pts, a = q[q.length - 1], b = q[q.length - 2];
        trend = compare(a, b);
        if (trend === 'holding' && typeof a.weight === 'number' && P.stalled(plan, idx, known[pick.slot] || other, q.slice().reverse())) trend = 'stalled';
        downTwice = trend === 'down' && q.length > 2 && compare(b, q[q.length - 3]) === 'down';
      }
      var same = real.filter(function (p) { return p.slot === last.slot; });
      return { key: k, name: legacy[newest.sets[0].data.key] ? legacy[newest.sets[0].data.key].name : newest.sets[0].data.name,
        points: points, sessions: points.length, weighted: typeof last.weight === 'number', trend: trend, downTwice: downTwice,
        first: same[0] || last, last: last, perHand: !!ex.perHand, unit: last.unit, target: ex.reps || '', other: !!ex.sub };
    });

    // Strength while losing weight: the best sign available here that muscle is being kept.
    var judged = out.lifts.filter(function (l) { return l.trend !== 'new'; });
    var down = judged.filter(function (l) { return l.trend === 'down'; });
    var twice = down.filter(function (l) { return l.downTwice; });
    var rising = judged.filter(function (l) { return l.trend === 'rising'; }).length;
    out.strength = { lifts: judged.length, rising: rising,
      holding: judged.filter(function (l) { return l.trend === 'holding' || l.trend === 'stalled'; }).length,
      stalled: judged.filter(function (l) { return l.trend === 'stalled'; }).length,
      down: down.map(function (l) { return l.name; }), downTwice: twice.map(function (l) { return l.name; }),
      weightChange: bw.change, fromWeek: bw.since ? bw.since.n : null,
      // One lift or a thin weight trend proves nothing: wait for three lifts with a second session and a trusted rate.
      // "maintenance" is the plan's own trigger: a lift down two sessions running.
      verdict: judged.length < 3 || bw.change === null ? 'need-data' : bw.change >= 0 ? 'not-losing'
        : twice.length ? 'maintenance' : down.length ? 'watch' : rising ? 'keeping' : 'flat' };

    // Hinge ladder: where you are, and the first day each rung was logged.
    var ladder = plan.hingeLadder || [];
    var firstDay = {};
    idx.sets.forEach(function (s) {
      if (ladder.indexOf(s.data.name) < 0) return;
      if (!firstDay[s.data.name] || s.day < firstDay[s.data.name]) firstDay[s.data.name] = s.day;
    });
    out.ladder = ladder.length ? { rung: Math.min(P.ladderRung(plan, idx), ladder.length - 1), rungs: ladder,
      steps: ladder.map(function (name, i) { return { rung: i, name: name, day: firstDay[name] || null }; }).filter(function (x) { return x.day; }) } : null;

    // Workout length. A session left open for hours (Finish never tapped) is set aside, not averaged in.
    var timed = [], odd = 0;
    idx.workouts.forEach(function (w) {
      if (!w.data.finishedAt || !w.data.startedAt) return;
      var mins = Math.round((w.data.finishedAt - w.data.startedAt) / 60000);
      if (mins < 5 || mins > 150) { odd++; return; }
      timed.push({ day: w.day, session: w.data.session, name: (plan.sessions[w.data.session] || {}).name || w.data.session, mins: mins,
        planned: P.rule(plan, w.data.week || 1).liftMinutes || (plan.sessions[w.data.session] || {}).minutes || null, at: w.data.startedAt });
    });
    timed.sort(function (a, b) { return a.at - b.at; });
    out.length = { workouts: timed, odd: odd, average: timed.length ? Math.round(average(timed.map(function (t) { return t.mins; }))) : null };
    return out;
  };

  /* ---------- Is this file a plan the app can use? ---------- */
  P.validate = function (plan) {
    if (!plan || typeof plan !== 'object') return 'The file is not a plan.';
    if (plan.format !== 1) return 'The plan file format is not one this version understands.';
    var need = ['version', 'start', 'targets', 'weeks', 'layouts', 'sequence', 'meals', 'sessions', 'cardio', 'drinks', 'eating'];
    for (var i = 0; i < need.length; i++) if (plan[need[i]] === undefined) return 'The plan file is missing "' + need[i] + '".';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(plan.start)) return 'The plan start date is not valid.';
    if (!plan.weeks.default || !plan.layouts[plan.weeks.default.layout]) return 'The plan has no default week.';
    for (var k in plan.layouts) if (plan.layouts[k].length !== 7) return 'Week layout "' + k + '" does not have seven days.';
    for (var j = 0; j < plan.sequence.length; j++) {
      if (!plan.sessions[plan.sequence[j]]) return 'Session "' + plan.sequence[j] + '" is not defined.';
    }
    return '';
  };
})();
