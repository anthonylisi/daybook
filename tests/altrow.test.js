// Swapping the chin-up slot's other version to a dumbbell row, and correcting a finished workout.
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const app = process.argv[2], plan = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const tick = (ms = 50) => new Promise(r => setTimeout(r, ms));
// the revised plan: the slot's other version is a weighted row with its own rep target
const r3 = JSON.parse(JSON.stringify(plan)); r3.version = 'v5-r3';
for (const s of ['upperA', 'upperB']) { const e = r3.sessions[s].exercises.find(x => x.id === 'chin-up'); e.alt = 'One-arm DB row'; e.altInc = 'db'; e.altReps = '8–10/side'; }

(async () => {
  const html = fs.readFileSync(path.join(app, 'index.html'), 'utf8').replace(/<script[^>]*src=[^>]*><\/script>/g, '');
  const w = new JSDOM(html, { url: 'https://example.test/daybook/', runScripts: 'outside-only', pretendToBeVisual: true }).window;
  w.indexedDB = new IDBFactory(); w.IDBKeyRange = IDBKeyRange; w.fetch = async () => { throw new TypeError('offline'); };
  w.confirm = () => true; w.scrollTo = () => {}; w.DAYBOOK_CONFIG = { url: 'https://x.test', key: 'k' };
  const errors = []; w.addEventListener('error', e => errors.push(e.message));
  for (const f of ['js/db.js', 'js/cloud.js', 'js/plan.js']) w.eval(fs.readFileSync(path.join(app, f), 'utf8'));
  const D = w.Daybook, P = D.Plan; D.localDay = () => '2026-12-14';
  await D.kvSet('session', { access_token: 't', refresh_token: 'r', expires_at: Date.now() + 3.6e6, user: { id: 'u', email: 'a@b.c' }, expired: false });
  const planEntry = await D.saveEntry({ kind: 'plan', day: plan.start, data: { plan } });
  await D.saveEntry({ kind: 'screen', day: plan.start, data: { results: { squat: 'pass', hinge: 'fail', overhead: 'fail' } } });
  await D.saveEntry({ kind: 'pref', day: '2026-12-11', data: { ex: 'chin-up', useAlt: true } });
  for (const [d, s] of [['2026-12-07', 'lowerA'], ['2026-12-11', 'upperA'], ['2026-12-13', 'lowerB']]) await D.saveEntry({ kind: 'session', day: d, data: { type: 'lift', session: s } });
  // today's Upper B, finished under the old plan with the inverted row ticked off
  await D.saveEntry({ kind: 'workout', day: '2026-12-14', data: { session: 'upperB', week: 2, startedAt: 1000, finishedAt: 3001000 } });
  const wid = (await D.allEntries()).find(e => e.kind === 'workout').id;
  await D.saveEntry({ kind: 'session', day: '2026-12-14', data: { type: 'lift', session: 'upperB', workout: wid } });
  for (const n of [1, 2]) await D.saveEntry({ kind: 'set', day: '2026-12-14', data: { workout: wid, session: 'upperB', ex: 'chin-up', key: 'chin-up|alt|max clean', name: 'Inverted row', n, weight: null, reps: 1, unit: 'reps' } });
  for (const n of [1, 2]) await D.saveEntry({ kind: 'set', day: '2026-12-14', data: { workout: wid, session: 'upperB', ex: 'lateral-raise', key: 'lateral-raise|main|12–15', name: 'DB lateral raise', n, weight: 10, reps: 12, unit: 'reps' } });

  // old plan still behaves as before
  let idx = P.index(await D.allEntries());
  let slot = P.exercises(plan, 'upperB', P.rule(plan, 2), idx).find(x => x.id === 'chin-up');
  ok(slot.name === 'Inverted row' && slot.noWeight && slot.key === 'chin-up|alt|max clean', 'old plan: the slot is still the inverted row, reps only');

  // import the revised plan (same entry, as the Check tab does)
  const cur = (await D.allEntries()).find(e => e.kind === 'plan');
  await D.saveEntry({ id: cur.id, kind: 'plan', day: r3.start, data: { plan: r3 } });
  idx = P.index(await D.allEntries());
  slot = P.exercises(r3, 'upperB', P.rule(r3, 2), idx).find(x => x.id === 'chin-up');
  ok(slot.name === 'One-arm DB row' && !slot.noWeight && slot.perHand && slot.reps === '8–10/side' && slot.top === 10 && slot.step === 5 && slot.key === 'chin-up|alt|8–10/side', 'revised plan: the slot is a one-arm DB row, weighted, 8–10 a side, +5 lb steps');
  const a = P.exercises(r3, 'upperA', P.rule(r3, 5), idx).find(x => x.id === 'chin-up');
  ok(a.name === 'One-arm DB row' && a.sets === 3, 'same on Upper A');
  const pref = (await D.allEntries()).find(e => e.kind === 'pref');
  await D.saveEntry({ id: pref.id, kind: 'pref', day: pref.day, data: { ex: 'chin-up', useAlt: false } });
  const main = P.exercises(r3, 'upperB', P.rule(r3, 2), P.index(await D.allEntries())).find(x => x.id === 'chin-up');
  ok(main.name === 'Chin-up' && main.noWeight && main.reps === 'max clean' && main.alt === 'One-arm DB row', 'switching back gives the chin-up, reps only, unchanged');
  await D.saveEntry({ id: pref.id, kind: 'pref', day: pref.day, data: { ex: 'chin-up', useAlt: true } });

  for (const f of ['js/week.js', 'js/guide.js', 'js/workout.js']) w.eval(fs.readFileSync(path.join(app, f), 'utf8'));
  await tick(80);
  ok(D.Guide.find('One-arm DB row').length === 1, 'the row has a How to guide');
  const root = w.document.getElementById('workoutRoot');
  const btn = re => [...root.querySelectorAll('button')].find(x => re.test(x.textContent));
  const click = async re => { const x = btn(re); if (!x) throw new Error('no button ' + re); x.click(); await tick(80); };
  await click(/Review the last one/);
  ok(/Inverted row: 1, 1/.test(root.textContent) && btn(/^Edit this workout$/), 'the finished workout shows the inverted row and can be opened for editing');
  await click(/^Edit this workout$/);
  ok(/Upper B · exercise 1 of/.test(root.textContent), 'editing reopens the walkthrough');
  for (let i = 0; i < 10 && !/One-arm DB row/.test(root.querySelector('.ex h2').textContent); i++) await click(/^Next/);
  ok(/One-arm DB row/.test(root.querySelector('.ex h2').textContent) && /2 × 8–10\/side/.test(root.textContent) && root.querySelectorAll('.ex .setrow input').length === 4, 'the slot shows the row with a weight box and a reps box per set');
  const log = async (n, weight, reps) => {
    const row = root.querySelectorAll('.ex .setrow')[n - 1], ins = row.querySelectorAll('input');
    const set = (i, v) => { i.value = String(v); i.dispatchEvent(new w.Event('input', { bubbles: true })); };
    set(ins[0], weight); set(ins[1], reps); ins[1].focus(); row.querySelector('button').click(); await tick(80);
  };
  await log(1, 25, 8); await log(2, 25, 8);
  let all = (await D.allEntries()).filter(e => !e.deleted);
  ok(all.filter(e => e.kind === 'set' && e.data.name === 'Inverted row').length === 0 && all.filter(e => e.kind === 'set' && e.data.name === 'One-arm DB row' && e.data.weight === 25 && e.data.reps === 8).length === 2, 'logging 25 × 8 twice replaces the two inverted-row ticks');
  ok(all.filter(e => e.kind === 'set' && e.data.ex === 'lateral-raise').length === 2, 'other sets in the workout are untouched');
  for (let i = 0; i < 10 && !btn(/^Finish workout$/); i++) await click(/^Next/);
  await click(/^Finish workout$/);
  all = (await D.allEntries()).filter(e => !e.deleted);
  const wk = all.find(e => e.kind === 'workout');
  ok(/One-arm DB row: 25 × 8, 25 × 8/.test(root.textContent) && !/Inverted row/.test(root.textContent), 'the summary now shows the row at 25 × 8, 8');
  ok(wk.data.finishedAt === 3001000 && all.filter(e => e.kind === 'session' && e.day === '2026-12-14').length === 1 && all.filter(e => e.kind === 'session').length === 4, 'editing keeps the original finish time and does not add a second session');
  ok(/Next lift in the sequence: Lower A/.test(root.textContent), 'the lift sequence is unchanged by the edit');
  ok(errors.length === 0, 'no script errors (' + errors.join('; ') + ')');
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
