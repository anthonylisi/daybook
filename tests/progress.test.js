// The Progress tab: the arithmetic (P.progress) and the page drawn from it.
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const app = process.argv[2], plan = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const tick = (ms = 80) => new Promise(r => setTimeout(r, ms));

async function boot(today) {
  const html = fs.readFileSync(path.join(app, 'index.html'), 'utf8').replace(/<script[^>]*src=[^>]*><\/script>/g, '');
  const w = new JSDOM(html, { url: 'https://example.test/daybook/#progress', runScripts: 'outside-only', pretendToBeVisual: true }).window;
  w.indexedDB = new IDBFactory(); w.IDBKeyRange = IDBKeyRange; w.fetch = async () => { throw new TypeError('offline'); };
  w.confirm = () => true; w.scrollTo = () => {}; w.DAYBOOK_CONFIG = { url: 'https://x.test', key: 'k' };
  const errors = []; w.addEventListener('error', e => errors.push(e.message));
  for (const f of ['js/db.js', 'js/cloud.js', 'js/plan.js']) w.eval(fs.readFileSync(path.join(app, f), 'utf8'));
  const D = w.Daybook; D.localDay = () => today;
  await D.kvSet('session', { access_token: 't', refresh_token: 'r', expires_at: Date.now() + 3.6e6, user: { id: 'u', email: 'a@b.c' }, expired: false });
  const start = async () => { for (const f of ['js/week.js', 'js/guide.js', 'js/workout.js', 'js/progress.js']) w.eval(fs.readFileSync(path.join(app, f), 'utf8')); await tick(150); };
  return { w, D, P: D.Plan, errors, start, root: () => w.document.getElementById('progressRoot') };
}

(async () => {
  // ---------- nothing at all ----------
  let b = await boot('2026-12-09'); await b.start();
  ok(/No plan loaded/.test(b.root().textContent), 'with no plan the page says so');

  // ---------- an empty first week ----------
  b = await boot('2026-12-09');
  await b.D.saveEntry({ kind: 'plan', day: plan.start, data: { plan } });
  let p = b.P.progress(plan, b.P.index(await b.D.allEntries()), '2026-12-09');
  ok(p.week === 1 && p.weeks.length === 1 && p.attendance.done === 0 && p.attendance.planned === 3 && p.attendance.streak === 0, 'week 1, nothing done: 0 of 3, no streak');
  ok(p.weight.verdict === 'need-data' && p.weight.latest === null && p.lifts.length === 0 && p.strength.verdict === 'need-data' && p.length.average === null, 'no weight, lifts or lengths yet');
  await b.start();
  ok(/too early for trends/.test(b.root().textContent) && /0 of 3 sessions/.test(b.root().textContent) && /No weigh-ins yet/.test(b.root().textContent) && /No sets logged yet/.test(b.root().textContent), 'the empty page draws, with the early-weeks warning');
  ok(b.errors.length === 0, 'no script errors on an empty page (' + b.errors.join('; ') + ')');

  // ---------- five weeks of history ----------
  b = await boot('2027-01-06');                       // Wednesday of week 5
  const D = b.D, P = b.P;
  await D.saveEntry({ kind: 'plan', day: plan.start, data: { plan } });
  await D.saveEntry({ kind: 'screen', day: plan.start, data: { results: { squat: 'pass', hinge: 'fail', overhead: 'fail' } } });
  let idx = P.index(await D.allEntries());
  const A = P.exercises(plan, 'lowerA', P.rule(plan, 5), idx);
  const squat = A[0], hinge = A.find(x => x.ladder) || A[1], third = A.find(x => !x.ladder && x !== squat && !x.noWeight && !x.parts), fourth = A.find(x => !x.ladder && x !== squat && x !== third && !x.parts && !x.roundOnly);
  const wk = n => P.weekStart(plan, n);
  // weigh-ins: week 1 avg 195, week 2 avg 194, week 4 avg 191.5 (week 3 none), week 5 one reading 191
  const weights = [[wk(1), 195.4], [P.addDays(wk(1), 2), 194.6], [P.addDays(wk(1), 4), 195], [wk(2), 194.5], [P.addDays(wk(2), 3), 193.5], [wk(4), 192], [P.addDays(wk(4), 1), 191], [P.addDays(wk(4), 2), 191.5], [wk(5), 191]];
  for (const [day, lb] of weights) await D.saveEntry({ kind: 'weight', day, data: { lb } });
  // drinks: week 2 has 7 (over a cap of 6), week 5 has 2
  await D.saveEntry({ kind: 'drinks', day: P.addDays(wk(2), 4), data: { count: 4 } });
  await D.saveEntry({ kind: 'drinks', day: P.addDays(wk(2), 5), data: { count: 3 } });
  await D.saveEntry({ kind: 'drinks', day: wk(5), data: { count: 2 } });
  // sessions: week 1 full (3 of 3), week 2 short, weeks 3 and 4 as the plan's own targets, week 5 one so far
  const tgt = n => P.rule(plan, n).lifts + P.rule(plan, n).cardio;
  const addSession = (day, type) => D.saveEntry({ kind: 'session', day, data: { type, session: type === 'lift' ? 'lowerA' : 'steady' } });
  for (let d = 0; d < 3; d++) await addSession(P.addDays(wk(1), d * 2), 'lift');
  await addSession(wk(2), 'lift');
  for (const n of [3, 4]) for (let d = 0; d < tgt(n); d++) await addSession(P.addDays(wk(n), d), d % 2 ? 'cardio' : 'lift');
  await addSession(wk(5), 'lift');
  // lifts: squat 135 -> 135 -> 145 (rising); third exercise 40 x top then 35 (down); a substitute once
  const workout = async (day, week, mins, sets) => {
    await D.saveEntry({ kind: 'workout', day, data: { session: 'lowerA', week, startedAt: 1e6, finishedAt: 1e6 + mins * 60000 } });
    const id = (await D.allEntries()).filter(e => e.kind === 'workout' && e.day === day)[0].id;
    for (const [ex, key, name, weight, reps] of sets) for (const n of [1, 2]) await D.saveEntry({ kind: 'set', day, data: { workout: id, session: 'lowerA', ex: ex.id, key: key || ex.key, name: name || ex.name, n, weight, reps, unit: 'reps' } });
  };
  await workout(wk(1), 1, 34, [[squat, 0, 0, 135, squat.top - 2], [third, 0, 0, 40, third.top], [hinge, 0, 0, hinge.noWeight ? null : 20, 10], [fourth, 0, 0, fourth.noWeight ? null : 20, 8]]);
  await workout(wk(2), 2, 40, [[squat, 0, 0, 135, squat.top - 1], [third, 0, 0, 35, third.top], [fourth, 0, 0, fourth.noWeight ? null : 20, 9]]);
  await workout(wk(4), 4, 52, [[squat, 0, 0, 145, squat.top - 2], [squat, 'other|leg press', 'Leg press', 200, 12]]);
  await workout(wk(5), 5, 400, []);                    // Finish tapped hours late

  idx = P.index(await D.allEntries());
  p = P.progress(plan, idx, '2027-01-06');
  ok(p.week === 5 && p.weeks.length === 5, 'five weeks listed');
  ok(p.weeks[0].done === 3 && p.weeks[0].planned === 3 && p.weeks[1].done === 1 && p.weeks[1].planned === tgt(2), 'week 1 is 3 of 3 and week 2 is 1 of ' + tgt(2));
  ok(p.weeks[2].lifts + p.weeks[2].cardio === tgt(3) && p.weeks[2].cardio === Math.floor(tgt(3) / 2), 'lifts and cardio are counted apart');
  const total = [1, 2, 3, 4, 5].reduce((a, n) => a + tgt(n), 0);
  ok(p.attendance.done === 3 + 1 + tgt(3) + tgt(4) + 1 && p.attendance.planned === total, 'attendance totals: ' + p.attendance.done + ' of ' + p.attendance.planned);
  ok(p.attendance.streak === 2 && p.attendance.thisWeek === 1, 'two full weeks in a row (3 and 4); the unfinished week neither adds nor breaks it');

  const bw = p.weight;
  ok(bw.weekly.length === 4 && Math.abs(bw.weekly[0].avgWeight - 195) < 1e-9 && Math.abs(bw.weekly[1].avgWeight - 194) < 1e-9 && bw.weekly[2].n === 4 && Math.abs(bw.weekly[2].avgWeight - 191.5) < 1e-9, 'weekly averages 195, 194, 191.5; the week with no weigh-ins is skipped');
  ok(bw.since.n === 1 && bw.from.n === 1 && bw.to.n === 4 && Math.abs(bw.change - (-3.5)) < 1e-9 && Math.abs(bw.rate - 3.5 / 3) < 1e-9 && bw.verdict === 'on', 'the rate runs between weeks with 3+ weigh-ins: 3.5 lb over 3 weeks, inside the 1 to 2 band');
  ok(Math.abs(bw.lastChange - (-0.5)) < 1e-9 && bw.daily.length === 9, 'last change and the single readings are kept');
  const thin = P.index((await D.allEntries()).filter(e => !(e.kind === 'weight' && e.day === P.addDays(wk(4), 2))));
  const pt = P.progress(plan, thin, '2027-01-06');
  ok(pt.weight.verdict === 'early' && pt.weight.rate === null && pt.strength.verdict === 'need-data', 'with only one trusted week there is no rate and no strength verdict');
  const slowPlan = JSON.parse(JSON.stringify(plan)); slowPlan.calorieCheck.tooSlowLb = 1.5;
  ok(P.progress(slowPlan, idx, '2027-01-06').weight.verdict === 'slow', 'under the band reads as slow');
  slowPlan.calorieCheck.tooSlowLb = 0.2; slowPlan.calorieCheck.tooFastLb = 0.5;
  ok(P.progress(slowPlan, idx, '2027-01-06').weight.verdict === 'fast', 'over the band reads as fast');

  const lift = name => p.lifts.find(l => l.name === name);
  const s = lift(squat.name), t = lift(third.name), lp = lift('Leg press');
  ok(s && s.sessions === 3 && s.trend === 'rising' && s.first.weight === 135 && s.last.weight === 145, 'squat: three sessions, 135 to 145, rising');
  ok(t && t.sessions === 2 && t.trend === 'down' && t.last.weight === 35, 'a lift that dropped weight reads as down');
  ok(lp && lp.sessions === 1 && lp.trend === 'new' && lp.other, 'a substitute movement appears under its own name as new');
  ok(p.lifts[0].name === squat.name, 'lifts keep the plan\'s order');
  ok(p.strength.verdict === 'watch' && p.strength.down.length === 1 && p.strength.down[0] === third.name && p.strength.rising === 2 && p.strength.lifts === 3, 'strength: weight down, one of three lifts down, so "watch"');
  ok(p.drinks === undefined && p.weeks[1].drinks === 7 && p.weeks[1].drinkCap === 6 && p.weeks[4].drinks === 2, 'drinks per week: 7 in week 2, 2 this week');
  ok(p.length.workouts.length === 3 && p.length.average === 42 && p.length.odd === 1, 'workout length averages 34, 40 and 52 to 42; the 400-minute one is set aside');
  ok(p.ladder && p.ladder.rungs.length === plan.hingeLadder.length && p.ladder.rung === P.ladderRung(plan, idx), 'the ladder rung is reported');
  // the same movement logged in another slot, and the same set logged twice by two devices, count once
  const w5 = idx.workouts.find(e => e.day === wk(5)).id;
  for (const key of ['elsewhere|main|5', 'elsewhere|main|5']) await D.saveEntry({ kind: 'set', day: wk(5), data: { workout: w5, session: 'lowerB', ex: 'elsewhere', key, name: squat.name, n: 1, weight: 150, reps: 5, unit: 'reps' } });
  const dup = P.progress(plan, P.index(await D.allEntries()), '2027-01-06').lifts.filter(l => l.name === squat.name);
  ok(dup.length === 1 && dup[0].sessions === 4 && dup[0].last.weight === 150 && dup[0].last.sets.length === 1, 'one line per movement name; a doubled set counts once');
  for (const e of (await D.allEntries()).filter(e => e.kind === 'set' && e.data.ex === 'elsewhere')) await D.saveEntry({ id: e.id, kind: 'set', day: e.day, data: e.data, deleted: true });
  // holding and stalled
  const id4 = idx.workouts.find(e => e.day === wk(4)).id;
  for (const n of [1, 2]) await D.saveEntry({ kind: 'set', day: wk(4), data: { workout: id4, session: 'lowerA', ex: third.id, key: third.key, name: third.name, n, weight: 35, reps: third.top - 1, unit: 'reps' } });
  const second = idx.sets.filter(e => e.data.key === third.key && e.day === wk(2));
  for (const e of second) await D.saveEntry({ id: e.id, kind: 'set', day: e.day, data: Object.assign({}, e.data, { reps: third.top - 1 }) });
  idx = P.index(await D.allEntries());
  let p2 = P.progress(plan, idx, '2027-01-06');
  ok(p2.lifts.find(l => l.name === third.name).trend === 'holding', 'same weight and reps once: holding, not yet stalled');
  for (const n of [1, 2]) await D.saveEntry({ kind: 'set', day: wk(5), data: { workout: w5, session: 'lowerA', ex: third.id, key: third.key, name: third.name, n, weight: 35, reps: third.top - 1, unit: 'reps' } });
  idx = P.index(await D.allEntries());
  p2 = P.progress(plan, idx, '2027-01-06');
  ok(p2.lifts.find(l => l.name === third.name).trend === 'stalled', 'two sessions running at one weight with no added reps: stalled');
  ok(p2.strength.verdict === 'keeping' && p2.strength.holding === 1 && p2.strength.stalled === 1, 'nothing down, two rising, weight falling: keeping strength (a stall counts as holding, and is counted)');

  // ---------- made-up histories for the rules ----------
  {
    let clock = Date.parse('2026-12-07T08:00:00Z');
    const at = () => new Date(clock += 60000).toISOString();
    const E = [];
    const weigh = lbs => lbs.forEach((lb, i) => [0, 2, 4].forEach(d => E.push({ kind: 'weight', day: P.addDays(wk(i + 1), d), data: { lb }, updated_at: at() })));
    const sess = (week, id, list) => list.forEach(([key, name, weight, reps]) => [1, 2].forEach(n =>
      E.push({ kind: 'set', day: P.addDays(wk(week), id.charCodeAt(0) % 5), data: { workout: id + week, key, name, n, weight, reps, unit: 'reps' }, updated_at: at() })));
    // the recent rate: 1 lb a week for four weeks, then 3 lb a week for two
    weigh([200, 199, 198, 197, 196, 193, 190]);
    const day7 = P.addDays(wk(7), 5);
    let q = P.progress(plan, P.index(E), day7);
    ok(q.weight.from.n === 5 && q.weight.to.n === 7 && Math.abs(q.weight.rate - 3) < 1e-9 && q.weight.verdict === 'fast' && Math.abs(q.weight.change + 10) < 1e-9 && q.weight.since.n === 1,
      'the rate is the recent one (weeks 5 to 7: 3 lb a week, too fast), not the 1.7 average since week 1');
    // the hinge sits in two sessions with different rep targets: each is judged against itself
    const B = P.exercises(plan, 'lowerB', P.rule(plan, 5), idx), hA = A.find(x => x.ladder), hB = B.find(x => x.ladder);
    ok(hA && hB && hA.key !== hB.key && hA.name === hB.name, 'the hinge has one name and two slots');
    sess(1, 'a', [[hA.key, hA.name, 50, hA.top - 1]]); sess(1, 'b', [[hB.key, hB.name, 60, 6]]);
    sess(2, 'a', [[hA.key, hA.name, 50, hA.top - 1]]); sess(2, 'b', [[hB.key, hB.name, 65, 6]]);
    sess(3, 'a', [[hA.key, hA.name, 50, hA.top - 1]]);
    q = P.progress(plan, P.index(E), day7);
    let h = q.lifts.filter(l => l.name === hA.name);
    ok(h.length === 1 && h[0].sessions === 5 && h[0].trend === 'stalled' && h[0].first.weight === 50, 'lighter Lower A hinge after a heavier Lower B one is not "down": it is compared with the last Lower A (three alike: stalled)');
    sess(3, 'b', [[hB.key, hB.name, 70, 6]]);
    h = P.progress(plan, P.index(E), day7).lifts.find(l => l.name === hA.name);
    ok(h.trend === 'rising' && h.first.weight === 60 && h.last.weight === 70, 'and Lower B\'s hinge is rising on its own history');
    // one slot with a single session and another with one: no trend, and not labelled "1 session"
    const lone = P.progress(plan, P.index(E.concat([
      { kind: 'set', day: wk(1), data: { workout: 'm1', key: 'other|x', name: 'Odd lift', n: 1, weight: 10, reps: 5, unit: 'reps' }, updated_at: at() },
      { kind: 'set', day: wk(2), data: { workout: 'm2', key: 'other2|x', name: 'Odd lift', n: 1, weight: 5, reps: 5, unit: 'reps' }, updated_at: at() }])), day7).lifts.find(l => l.name === 'Odd lift');
    ok(lone.sessions === 2 && lone.trend === 'new', 'two slots with one session each give no trend');
    // level lifts: no "keeping muscle" claim
    sess(1, 'c', [[squat.key, squat.name, 135, 5], [third.key, third.name, 40, 8]]);
    sess(2, 'c', [[squat.key, squat.name, 135, 5], [third.key, third.name, 40, 8]]);
    q = P.progress(plan, P.index(E), day7);

    const flatE = E.filter(e => !(e.kind === 'set' && e.data.key === hB.key));
    q = P.progress(plan, P.index(flatE), day7);
    ok(q.strength.verdict === 'flat' && q.strength.rising === 0 && q.strength.lifts === 3, 'weight falling, nothing down, nothing rising: "level", not "keeping"');
    // down once is "watch"; down twice running is the plan's maintenance trigger
    const downE = flatE.slice(); const push = (week, weight) => [1, 2].forEach(n => downE.push({ kind: 'set', day: P.addDays(wk(week), 3), data: { workout: 'c' + week, key: squat.key, name: squat.name, n, weight, reps: 5, unit: 'reps' }, updated_at: at() }));
    push(3, 125);
    q = P.progress(plan, P.index(downE), day7);
    ok(q.strength.verdict === 'watch' && q.strength.downTwice.length === 0, 'a lift down once: watch');
    push(4, 115);
    q = P.progress(plan, P.index(downE), day7);
    ok(q.strength.verdict === 'maintenance' && q.strength.downTwice[0] === squat.name, 'the same lift down twice running: the plan\'s maintenance-week rule is raised');
  }

  // ---------- the page ----------
  await b.start();
  const text = b.root().textContent, doc = b.w.document;
  ok(!/too early/.test(text), 'no early warning in week 5');
  ok(/Holding your strength/.test(doc.getElementById('pStrength').textContent), 'the headline card gives the strength verdict');
  ok(new RegExp(p.attendance.done + ' of ' + total + ' sessions').test(text) && /Full weeks in a row: 2/.test(text), 'attendance figures shown');
  const att = doc.querySelector('#pAttendance svg');
  ok(att && att.querySelectorAll('rect.ghost').length === 5 && att.querySelectorAll('rect.bar').length === 5 && /3\/3/.test(att.textContent), 'attendance chart: a planned outline and a done bar for each of 5 weeks');
  const wt = doc.getElementById('pWeight');
  ok(/191 lb/.test(wt.querySelector('.stat').textContent) && /−3\.5 lb since week 1\. Recent rate, week 1 to week 4: 1\.2 lb lost per week/.test(wt.textContent) && /You are inside it/.test(wt.textContent), 'weight card: latest average, change and rate against the band');
  ok(/rests on 1 weigh-in/.test(wt.textContent), 'a thin weekly average is flagged');
  ok(wt.querySelectorAll('svg circle.pt').length === 4 && wt.querySelectorAll('svg circle.day').length === 9 && wt.querySelectorAll('svg polyline.ln').length === 1, 'weight chart: 4 weekly points, 9 single readings, one line');
  const bad = [...doc.querySelectorAll('svg *')].filter(n => [...n.attributes].some(a => /NaN|Infinity|undefined/.test(a.value)));
  ok(bad.length === 0, 'no chart mark has a broken position (' + bad.length + ')');
  const lifts = [...doc.querySelectorAll('#pLifts details.lift')];
  ok(lifts.length === p2.lifts.length && /145 lb × /.test(lifts[0].textContent) && /from 135 lb \(\+10\)/.test(lifts[0].textContent) && /Rising/.test(lifts[0].textContent), 'lifts list: squat at 145, up 10, rising');
  ok(lifts.some(l => /Stalled/.test(l.textContent)) && lifts.some(l => /Leg press/.test(l.textContent) && /1 session/.test(l.textContent)), 'stalled and one-session lifts are labelled');
  ok(lifts[0].querySelectorAll('li').length === 3, 'each lift opens to every session');
  ok(/1 lift flagged as stalled: tell Claude/.test(doc.getElementById('pStrength').textContent) && !/pattern of losing fat/.test(text), 'the strength card names the stall and no longer claims a pattern');
  const dr = doc.getElementById('pDrinks');
  ok(/2 of 6 this week/.test(dr.textContent) && /1 week over the cap/.test(dr.textContent) && dr.querySelectorAll('rect.over').length === 1 && dr.querySelector('line.cap'), 'drinks: this week, weeks over, the cap line, and the over-cap bar marked');
  ok(/Average workout42 min over 3 workouts/.test(doc.getElementById('pOther').textContent) && /1 workout left out/.test(doc.getElementById('pOther').textContent) && /Ladder rung/.test(doc.getElementById('pOther').textContent), 'ladder and workout length shown');
  ok(doc.querySelector('nav.tabs a[data-tab="progress"]') && doc.querySelector('[data-panel="progress"]'), 'the tab and its panel exist');
  // redraws when something is saved
  await D.saveEntry({ kind: 'drinks', day: P.addDays(wk(5), 1), data: { count: 1 } }); await tick(150);
  ok(/3 of 6 this week/.test(doc.getElementById('pDrinks').textContent), 'the page redraws after a save');
  ok(b.errors.length === 0, 'no script errors (' + b.errors.join('; ') + ')');
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
