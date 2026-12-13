const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const app = process.argv[2], plan = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const tick = (ms = 40) => new Promise(r => setTimeout(r, ms));

async function boot(todayStr, idb) {
  const html = fs.readFileSync(path.join(app, 'index.html'), 'utf8').replace(/<script[^>]*src=[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { url: 'https://example.test/daybook/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.indexedDB = idb || new IDBFactory(); w.IDBKeyRange = IDBKeyRange;
  w.fetch = async () => { throw new TypeError('offline'); };
  w.confirm = () => true; w.scrollTo = () => {};
  w.DAYBOOK_CONFIG = { url: 'https://x.test', key: 'k' };
  const errors = []; w.addEventListener('error', e => errors.push(e.message));
  for (const f of ['js/db.js', 'js/cloud.js', 'js/plan.js']) w.eval(fs.readFileSync(path.join(app, f), 'utf8'));
  w.Daybook.localDay = () => todayStr;
  if (!idb) {
    await w.Daybook.kvSet('session', { access_token: 't', refresh_token: 'r', expires_at: Date.now() + 3.6e6, user: { id: 'u', email: 'a@b.c' }, expired: false });
    await w.Daybook.saveEntry({ kind: 'plan', day: plan.start, data: { plan } });
    await w.Daybook.saveEntry({ kind: 'screen', day: plan.start, data: { results: { squat: 'pass', hinge: 'fail', overhead: 'fail' } } });
  }
  const b = { w, D: w.Daybook, errors, idb: w.indexedDB };
  b.start = async () => { for (const f of ['js/week.js', 'js/guide.js', 'js/workout.js']) w.eval(fs.readFileSync(path.join(app, f), 'utf8')); await tick(); };
  b.root = () => w.document.getElementById('workoutRoot');
  b.week = () => w.document.getElementById('weekRoot');
  b.text = () => b.root().textContent;
  b.btn = re => [...b.root().querySelectorAll('button')].find(x => re.test(x.textContent));
  b.click = async re => { const x = b.btn(re); if (!x) throw new Error('no button ' + re); x.click(); await tick(); };
  b.set = (i, v) => { i.value = String(v); i.dispatchEvent(new w.Event('input', { bubbles: true })); };
  b.days = () => [...b.week().querySelectorAll('details.day')];
  return b;
}
const lift = (D, day, session) => D.saveEntry({ kind: 'session', day, data: { type: 'lift', session } });

let c = null, e = null;
(async () => {
  /* ===== Supersets: Friday of week 1, Upper A already done once the old way ===== */
  let b = await boot('2026-12-18');                    // Friday, week 2 (ramp)
  const D = b.D;
  await lift(D, '2026-12-07', 'lowerA');
  // the old combined entry from Upper A on Dec 11: one weight for "curl + triceps"
  const oldW = await D.saveEntry({ kind: 'workout', day: '2026-12-11', data: { session: 'upperA', week: 1, startedAt: 1, finishedAt: 2 } });
  const wid = oldW.id || (await D.allEntries()).find(e => e.kind === 'workout').id;
  for (const n of [1, 2]) await D.saveEntry({ kind: 'set', day: '2026-12-11', data: { workout: wid, session: 'upperA', ex: 'curl-triceps', key: 'curl-triceps|main|10–12 each', name: 'DB curl + lying DB triceps extension (superset)', n, weight: 20, reps: 12, unit: 'reps' } });
  await lift(D, '2026-12-11', 'upperA');
  await lift(D, '2026-12-14', 'lowerB'); await lift(D, '2026-12-16', 'upperB');
  await lift(D, '2026-12-09', 'x');                    // five lifts done, so the next is Upper A again
  await b.start();
  const P = D.Plan, idx = P.index(await D.allEntries());
  const list = P.exercises(plan, 'upperA', P.rule(plan, 2), idx);
  const pair = list.find(x => x.id === 'curl-triceps'), band = list.find(x => x.id === 'band-work');
  ok(pair.parts && pair.parts.length === 2 && pair.parts[0].name === 'DB curl' && pair.parts[1].name === 'Lying DB triceps extension' && pair.parts[0].reps === '10–12' && pair.parts[0].top === 12, 'the curl + triceps superset splits into two movements, 10–12 each');
  ok(band.roundOnly && !band.parts, 'the band pair has no weight, so it is tick-only');
  ok(!list.find(x => x.id === 'chin-up').roundOnly && !list.find(x => x.id === 'chin-up').parts, 'a single bodyweight movement (chin-up) still logs reps');
  const lb = P.exercises(plan, 'upperB', P.rule(plan, 5), idx).find(x => x.id === 'hammer-curl-triceps');
  ok(lb.parts && lb.parts[0].name === 'DB hammer curl' && lb.parts[1].name === 'DB overhead triceps extension', 'Upper B hammer curl pair splits too');
  ok(D.Guide.find(pair.parts[0].name).length === 1 && D.Guide.find(pair.parts[1].name).length === 1 && D.Guide.find(lb.parts[1].name).length === 1, 'each movement still has its own guide');

  await b.click(/^Start Upper A/);
  const names = list.map(x => x.id);
  for (let i = 0; i < names.indexOf('curl-triceps'); i++) await b.click(/^Next/);
  ok(/DB curl \+ lying DB triceps extension/.test(b.root().querySelector('.ex h2').textContent) && !/superset\)/.test(b.root().querySelector('.ex h2').textContent) && /2 rounds × 10–12 each/.test(b.text()), 'superset card: title and "2 rounds × 10–12 each"');
  let rounds = [...b.root().querySelectorAll('.round')];
  ok(rounds.length === 2 && rounds[0].querySelectorAll('.pairrow').length === 2 && rounds[0].querySelectorAll('input').length === 4, 'two rounds, each with a curl row and a triceps row (weight + reps each)');
  ok(/DB curl: last time \(.*11.*\): 20 lb × 12, 12/.test(b.text()) && /DB curl: Every set hit the top/.test(b.text()), 'the old combined entry is shown as the curl\'s history, with its suggestion');
  let ins = rounds[0].querySelectorAll('input');
  ok(ins[0].value === '25' && ins[2].value === '', 'curl pre-filled at 25 (20 + 5); triceps starts blank');
  b.set(ins[1], 10); ins[1].focus();
  await b.click(/^Save round$/);
  ok(/Round 1, Lying DB triceps extension: enter the weight first/.test(b.text()), 'a round is refused until both movements are filled in');
  rounds = [...b.root().querySelectorAll('.round')]; ins = rounds[0].querySelectorAll('input');
  ok(ins[1].value === '10', 'what was typed is kept after the refusal');
  b.set(ins[2], 15); b.set(ins[3], 11); ins[3].focus();
  await b.click(/^Save round$/);
  let sets = (await D.allEntries()).filter(e => e.kind === 'set' && !e.deleted && e.data.pair === 'curl-triceps');
  ok(sets.length === 2 && sets.find(s => s.data.name === 'DB curl').data.weight === 25 && sets.find(s => s.data.name === 'DB curl').data.reps === 10 &&
     sets.find(s => /triceps/.test(s.data.name)).data.weight === 15 && sets.find(s => /triceps/.test(s.data.name)).data.reps === 11, 'one tap saves two sets: curl 25 × 10, triceps 15 × 11');
  ok(b.root().querySelector('#restBox') && b.root().querySelectorAll('.round.done').length === 1, 'the rest timer starts after the round, and the round shows as saved');
  rounds = [...b.root().querySelectorAll('.round')]; ins = rounds[1].querySelectorAll('input');
  ok(ins[0].value === '25' && ins[2].value === '15', 'round 2 pre-fills both weights from round 1');
  b.set(ins[1], 10); b.set(ins[3], 12); await b.click(/^Save round$/);
  // edit round 1
  rounds = [...b.root().querySelectorAll('.round')]; ins = rounds[0].querySelectorAll('input');
  b.set(ins[3], 12); rounds[0].querySelector('button').click(); await tick();
  sets = (await D.allEntries()).filter(e => e.kind === 'set' && !e.deleted && e.data.pair === 'curl-triceps');
  ok(sets.length === 4 && sets.filter(s => /triceps/.test(s.data.name)).every(s => s.data.reps === 12), 'updating a round edits its sets instead of adding more');

  await b.click(/^Next/);
  ok(/Band pull-apart/.test(b.root().querySelector('.ex h2').textContent) && b.root().querySelectorAll('.tickrow').length === 2 && b.root().querySelectorAll('.ex input').length === 0, 'band work: two "Round done" rows and no number boxes');
  await b.click(/^Round done$/);
  ok(b.root().querySelectorAll('.tickrow.done').length === 1 && b.btn(/^Undo$/), 'one tap marks a round done');
  await b.click(/^Undo$/);
  ok(b.root().querySelectorAll('.tickrow.done').length === 0, 'Undo clears it');
  await b.click(/^Round done$/); await b.click(/^Round done$/);

  // reopen mid-workout: resume logic copes with paired exercises
  const b2 = await boot('2026-12-18', b.idb); await b2.start();
  { const i3 = P.index(await b2.D.allEntries()); const wk = P.activeWorkout(i3); const l3 = P.exercises(plan, 'upperA', P.rule(plan, 2), i3);
  ok(P.doneSets(i3, wk.id, l3.find(x => x.id === 'curl-triceps')) === 2 && P.doneSets(i3, wk.id, l3.find(x => x.id === 'band-work')) === 2 && /exercise 1 of/.test(b2.text()), 'reopening: the superset and band work count as finished; resumes at the first unfinished exercise'); }
  for (let i = 0; i < 12 && !b2.btn(/^Finish workout$/); i++) await b2.click(/^Next/);
  await b2.click(/^Finish workout$/);
  ok(/DB curl: 25 × 10, 25 × 10/.test(b2.text()) && /Lying DB triceps extension: 15 × 12, 15 × 12/.test(b2.text()) && /2 rounds/.test(b2.text()), 'summary lists curl and triceps separately, and the band rounds');
  ok(/Lying DB triceps extension: 15 × 12, 15 × 12 Every set hit the top/.test(b2.text()) && !/DB curl: 25 × 10, 25 × 10 Every/.test(b2.text()), 'only the triceps earns "add weight next time"');
  const idx2 = P.index(await b2.D.allEntries());
  const p2 = P.exercises(plan, 'upperA', P.rule(plan, 5), idx2).find(x => x.id === 'curl-triceps').parts;
  const s0 = P.suggest(p2[0], P.lastSets(idx2, p2[0].key, null, p2[0].legacyKey), P.rule(plan, 5), false);
  const s1 = P.suggest(p2[1], P.lastSets(idx2, p2[1].key, null, p2[1].legacyKey), P.rule(plan, 5), false);
  ok(s0.weight === 25 && s1.weight === 20, 'next time: curl repeats 25, triceps goes to 20');
  ok(b.errors.length === 0 && b2.errors.length === 0, 'no script errors (' + b.errors.concat(b2.errors).join('; ') + ')');

  /* ===== Make-up: the real week. Mon done, Wed missed, Fri done, today Saturday ===== */
  c = await boot('2026-12-12');
  await lift(c.D, '2026-12-07', 'lowerA'); await lift(c.D, '2026-12-11', 'upperA');
  await c.start();
  ok(/Make up Wednesday's lift/.test(c.text()) && /Lower B/.test(c.text()) && c.btn(/^Make up the lift: Lower B/) && !c.btn(/^Make up the lift/).classList.contains('quiet'), 'Saturday (rest day): the Workout tab offers to make up Wednesday with Lower B, as the main button');
  let t = c.days().map(d => d.querySelector('summary').textContent);
  ok(/Missed/.test(t[2]), 'Week tab: Wednesday shows Missed');
  let sel = [...c.days()[2].querySelectorAll('select')].find(s => /Choose a day/.test(s.textContent));
  ok(sel && [...sel.options].map(o => o.textContent).join('|').match(/^Choose a day…\|Sat.*\(rest day\)\|Sun.*\(rest day\)$/), 'Wednesday offers "Make it up on": Saturday or Sunday only');
  sel.value = '6'; sel.dispatchEvent(new c.w.Event('change', { bubbles: true })); await tick(80); (c||e).w.document.dispatchEvent(new (c||e).w.CustomEvent('daybook:changed')); await tick(80);
  t = c.days().map(d => d.querySelector('summary').textContent);
  ok(/Lift moved to Sun/.test(t[2]) && /Moved/.test(t[2]) && !/Missed/.test(t[2]) && /Lower B/.test(t[6]), 'moved to Sunday: Wednesday reads "moved", Sunday becomes Lower B');
  ok(/Makes up the lift from Wednesday/.test(c.days()[6].textContent) && /Sessions done2 of 3/.test(c.week().textContent) && !/laid out with/.test(c.week().textContent), 'Sunday says what it makes up; no "wrong number of lifts" warning');
  ok(!/Make up Wednesday/.test(c.text()) && /No lift planned today/.test(c.text()), 'Workout tab on Saturday no longer nags: the lift is booked for Sunday');
  [...c.days()[2].querySelectorAll('button')].find(x => /Undo the move/.test(x.textContent)).click(); await tick(80); (c||e).w.document.dispatchEvent(new (c||e).w.CustomEvent('daybook:changed')); await tick(80);
  t = c.days().map(d => d.querySelector('summary').textContent);
  ok(/Missed/.test(t[2]) && /Rest/.test(t[6]), 'Undo the move puts both days back');

  // do it today instead, with the button
  await c.click(/^Make up the lift: Lower B/);
  ok(/^Lower B/.test(c.root().querySelector('.progress').textContent), 'the make-up starts Lower B (' + c.root().querySelector('.ex h2').textContent + ')');
  for (let i = 0; i < 12 && !c.btn(/^Finish workout$/); i++) await c.click(/^Next/);
  await c.click(/^Finish workout$/); await c.click(/^Close$/); c.w.document.dispatchEvent(new c.w.CustomEvent('daybook:changed')); await tick(80);
  t = c.days().map(d => d.querySelector('summary').textContent);
  ok(/Lift made up Sat/.test(t[2]) && /Made up/.test(t[2]) && /Lower B/.test(t[5]) && /Done/.test(t[5]), 'after the Saturday lift: Wednesday reads "Made up Sat", Saturday is Lower B, done');
  ok(/Sessions done3 of 3/.test(c.week().textContent), 'the week counts 3 of 3');
  ok(/Today is done/.test(c.text()) && /Next lift in the sequence: Upper B/.test(c.text()), 'the sequence carries on to Upper B');

  // not made up: next week starts with the lift that was owed
  let d = await boot('2026-12-14');
  await lift(d.D, '2026-12-07', 'lowerA'); await lift(d.D, '2026-12-11', 'upperA');
  await d.start();
  ok(/Today: Lower B/.test(d.text()) && !/Make up/.test(d.text()), 'never made up: Monday of week 2 is simply Lower B, nothing skipped');

  // today's lift can be moved before it is missed
  ok(c.errors.length === 0, 'no script errors in the make-up run (' + c.errors.join('; ') + ')'); e = await boot('2026-12-09'); c = null;
  await lift(e.D, '2026-12-07', 'lowerA'); await e.start();
  sel = [...e.days()[2].querySelectorAll('select')].find(s => /Choose a day/.test(s.textContent));
  ok(sel && /Move this lift to/.test(e.days()[2].textContent) && [...sel.options].length === 4, 'today\'s lift can be moved to Thu, Sat or Sun... (' + [...sel.options].map(o => o.textContent).join('|') + ')');
  sel.value = '3'; sel.dispatchEvent(new e.w.Event('change', { bubbles: true })); await tick(80); (c||e).w.document.dispatchEvent(new (c||e).w.CustomEvent('daybook:changed')); await tick(80);
  t = e.days().map(x => x.querySelector('summary').textContent);
  ok(/Lift moved to Thu/.test(t[2]) && /Upper A/.test(t[3]) && /Lower B/.test(t[4]) && /Today's lift is moved to Thursday/.test(e.text()), 'moved to Thursday: Thu is Upper A, Fri is Lower B, Workout tab says so');
  ok(d.errors.length + e.errors.length === 0, 'no script errors (' + d.errors.concat(e.errors).join('; ') + ')');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
