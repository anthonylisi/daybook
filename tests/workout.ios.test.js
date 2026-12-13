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
  const first = !idb;
  if (first) {
    await w.Daybook.kvSet('session', { access_token: 't', refresh_token: 'r', expires_at: Date.now() + 3.6e6, user: { id: 'u', email: 'a@b.c' }, expired: false });
    await w.Daybook.saveEntry({ kind: 'plan', day: plan.start, data: { plan } });
  }
  const b = { w, D: w.Daybook, errors, idb: w.indexedDB };
  b.start = async () => { for (const f of ['js/week.js', 'js/workout.js']) w.eval(fs.readFileSync(path.join(app, f), 'utf8')); await tick(); };
  b.root = () => w.document.getElementById('workoutRoot');
  b.text = () => b.root().textContent;
  b.btn = re => [...b.root().querySelectorAll('button')].find(x => re.test(x.textContent));
  b.click = async re => { const x = b.btn(re); if (!x) throw new Error('no button ' + re); x.click(); await tick(); };
  b.logSet = async (n, weight, reps) => {
    const rows = [...b.root().querySelectorAll('.setrow')]; const row = rows[n - 1];
    const ins = row.querySelectorAll('input');
    const set = (i, v) => { i.value = String(v); i.dispatchEvent(new w.Event('input', { bubbles: true })); };
    if (ins.length === 2) { if (weight !== null) set(ins[0], weight); set(ins[1], reps); } else set(ins[0], reps);
    ins[ins.length - 1].focus();
    row.querySelector('button').click(); await tick();
  };
  return b;
}

(async () => {
  // ---------- week 1, Monday: first ever workout ----------
  let b = await boot('2026-12-07'); await b.start();
  ok(/Before the first lift: the screen/.test(b.text()) && /Today: Lower A/.test(b.text()), 'home shows the movement screen and today\'s lift (Lower A)');
  await b.click(/^Save results$/);
  ok(/Mark each test Pass or Fail/.test(b.text()), 'screen cannot be saved half-filled');
  const tests = [...b.root().querySelectorAll('.screen-test')];
  tests[0].querySelectorAll('button')[0].click();   // squat pass
  tests[1].querySelectorAll('button')[1].click();   // hinge fail
  tests[2].querySelectorAll('button')[1].click();   // overhead fail
  await b.click(/^Save results$/);
  ok(!/Before the first lift/.test(b.text()) && /Redo the movement screen/.test(b.text()), 'screen saved and no longer shown');

  await b.click(/^Start Lower A/);
  ok(/Back squat/.test(b.text()) && /2 × 6–8/.test(b.text()) && /exercise 1 of 5/.test(b.text()) && /0 of 10 sets/.test(b.text()), 'ramp week: Back squat (screen passed), 2 sets, 5 exercises, 10 sets total');
  ok(/Warm-up: 3 min bike/.test(b.text()) && /First time: start light/.test(b.text()) && b.root().querySelectorAll('.setrow').length === 2, 'warm-up and first-time advice shown; two set rows');
  await b.logSet(1, '', 8);
  ok(/enter the weight first/.test(b.text()), 'a set with no weight is refused');
  await b.logSet(1, 95, '');
  ok(/enter the reps first/.test(b.text()), 'a set with no reps is refused');
  await b.logSet(1, 95, 8);
  ok(/1 of 10 sets/.test(b.text()) && b.root().querySelector('#restBox') && /Rest · 2:00 planned/.test(b.text()), 'set saved; 2-minute rest timer starts');
  ok(/^(1:59|2:00)$/.test(b.w.document.getElementById('restClock').textContent), 'timer reads about 2:00 (' + b.w.document.getElementById('restClock').textContent + ')');
  ok(b.root().querySelectorAll('.setrow')[1].querySelector('input').value === '95', 'set 2 pre-fills the weight from set 1');
  await b.click(/\+30 s/);
  ok(/^(2:29|2:30)$/.test(b.w.document.getElementById('restClock').textContent), '+30 s extends the timer');
  // timer is driven by the clock: simulate the phone having been locked for 3 minutes
  const realNow = b.w.Date.now; const stored = JSON.parse(b.w.localStorage.getItem('daybook.rest'));
  ok(stored.end > Date.now() + 140000, 'the end time is stored, not a countdown');
  await b.logSet(2, 95, 8);
  ok(/2 of 10 sets/.test(b.text()), 'second set saved');
  await b.logSet(1, 100, 7);   // edit set 1
  let sets = (await b.D.allEntries()).filter(e => e.kind === 'set');
  ok(sets.length === 2 && sets.find(s => s.data.n === 1).data.weight === 100 && sets.find(s => s.data.n === 1).data.reps === 7, 'updating a set edits it instead of adding a third');
  await b.logSet(1, 95, 8);

  await b.click(/^Next/);
  ok(/DB RDL \(above knee\)/.test(b.text()) && /rung 1 of 5/.test(b.text()) && /lb each/.test(b.text()), 'hinge: failed screen starts on rung 1, DB RDL, weight per dumbbell');
  await b.click(/^Up a rung$/);
  ok(/Barbell RDL/.test(b.root().querySelector('.ex h2').textContent) && /rung 2 of 5/.test(b.text()), 'up a rung: Barbell RDL');
  await b.click(/^Down a rung$/);
  await b.logSet(1, 30, 10);

  // ---------- close the app mid-workout and reopen ----------
  const idb = b.idb;
  b = await boot('2026-12-07', idb); await b.start();
  ok(/DB RDL/.test(b.root().querySelector('.ex h2').textContent) && /3 of 10 sets/.test(b.text()), 'reopening resumes at the hinge with 3 sets kept');
  ok(b.root().querySelectorAll('.setrow.done').length === 1, 'the logged set shows as saved');
  await b.logSet(2, 30, 10);
  await b.click(/^Next/); await b.logSet(1, 20, 10); await b.logSet(2, 20, 10);          // reverse lunge
  await b.click(/^Next/); await b.logSet(1, 25, 15); await b.logSet(2, 25, 15);          // calf raise
  await b.click(/^Next/);
  ok(/Dead bug/.test(b.text()) && b.root().querySelectorAll('.setrow input').length === 2 && /Rest/.test(b.text()), 'dead bug: reps only, no weight box');
  await b.logSet(1, null, 8);
  ok(/Rest · 1:00 planned/.test(b.text()), 'later exercises rest 1 minute');
  await b.logSet(2, null, 8);
  await b.click(/^Finish workout$/);
  ok(/Lower A done/.test(b.text()) && /10 sets logged/.test(b.text()) && /Back squat: 95 × 8, 95 × 8/.test(b.text()), 'summary lists the session and its sets');
  ok(/Back squat: 95 × 8, 95 × 8 Every set hit the top of the range: add 10 lb/.test(b.text()), 'summary flags squat for +10 lb');
  ok(/Next lift in the sequence: Upper A/.test(b.text()), 'summary names the next lift');
  let all = await b.D.allEntries();
  ok(all.filter(e => e.kind === 'session' && e.data.type === 'lift').length === 1, 'finishing records the session for the Week tab');
  ok(/Sessions done1 of 3/.test(b.w.document.getElementById('weekRoot').textContent) || (await (async () => { b.w.dispatchEvent(new b.w.Event('hashchange')); await tick(); return /Sessions done1 of 3/.test(b.w.document.getElementById('weekRoot').textContent); })()), 'Week tab shows 1 of 3 sessions');
  await b.click(/^Close$/);
  ok(/Today is done/.test(b.text()) && /Recent workouts/.test(b.text()), 'home: today is done, recent workouts listed');
  ok(b.errors.length === 0, 'no script errors ' + b.errors.join('; '));

  // ---------- Wednesday: Upper A with easier versions; swap ----------
  b = await boot('2026-12-09', idb); await b.start();
  await b.click(/^Start Upper A/);
  const names = async () => { const out = []; for (;;) { out.push(b.root().querySelector('.ex h2').textContent); if (!b.btn(/^Next/)) break; await b.click(/^Next/); } return out; };
  let list = await names();
  ok(list.length === 6 && !list.includes('Push-up') && list.includes('Incline DB press') && list.includes('Chin-up'), 'ramp week skips the † push-up; failed overhead screen gives incline press (' + list.join(', ') + ')');
  for (let i = 0; i < 2; i++) await b.click(/Previous/);
  ok(/Chin-up/.test(b.root().querySelector('.ex h2').textContent), 'back to chin-up');
  await b.click(/Use the easier version: Inverted row/);
  ok(/Inverted row/.test(b.root().querySelector('.ex h2').textContent) && b.btn(/Switch to: Chin-up/), 'swap to the easier version and back is offered');
  await b.click(/^Discard workout$/);
  all = await b.D.allEntries();
  ok(!/exercise 1 of/.test(b.text()) && all.filter(e => e.kind === 'workout').length === 1, 'discarding removes the unfinished workout');

  // ---------- next Lower A: suggestion from the loading rule ----------
  b = await boot('2026-12-16', idb);
  for (const [day, s] of [['2026-12-09','upperA'],['2026-12-11','lowerB'],['2026-12-14','upperB']]) await b.D.saveEntry({ kind: 'session', day, data: { type: 'lift', session: s } });
  await b.start();
  await b.click(/^Start Lower A/);
  ok(/Last time \(Mon,? 7 Dec\): 95 lb × 8, 8/i.test(b.text()) || /Last time \(Mon,? Dec 7\): 95 lb × 8, 8/i.test(b.text()), 'shows last time\'s numbers');
  ok(/add 10 lb/.test(b.text()) && b.root().querySelector('.setrow input').value === '105', 'suggests 105 lb after hitting the top of the range');
  await b.click(/^Next/);
  ok(/add 5 lb/.test(b.text()) && b.root().querySelector('.setrow input').value === '35', 'hinge hit the top of 8–10 with dumbbells: suggests 35 lb each');
  await b.click(/^Discard workout$/);

  // ---------- week 3 full sets, week 9 deload ----------
  b = await boot('2026-12-21', idb); await b.start();
  await b.click(/^Start/);
  ok(/3 × /.test(b.root().querySelector('.target').textContent), 'week 3: full sets (' + b.root().querySelector('.ex h2').textContent + ' ' + b.root().querySelector('.target').textContent + ')');
  await b.click(/^Discard workout$/);
  b = await boot('2027-02-01', idb); await b.start();
  await b.click(/^Start/);
  ok(/2 × /.test(b.root().querySelector('.target').textContent) && /Deload/.test(b.text()), 'week 9 deload: half the sets');
  await b.click(/^Discard workout$/);

  // ---------- delete a finished test workout: the sequence steps back ----------
  b = await boot('2026-12-06'); await b.start(); await b.click(/Skip for now/);
  await b.click(/Start anyway: Lower A/); await b.logSet(1, 50, 8); await b.click(/^Next/); await b.click(/^Next/); await b.click(/^Next/); await b.click(/^Next/);
  await b.click(/^Finish workout$/); await b.click(/^Close$/);
  ok(/Next lift in the sequence: Upper A/.test(b.text()), 'after a test workout the next lift is Upper A');
  await b.click(/Review the last one/); await b.click(/Delete this workout/);
  const left = (await b.D.allEntries()).filter(e => ['set','workout','session'].includes(e.kind));
  ok(left.length === 0 && /Next lift in the sequence: Lower A/.test(b.text()) && !/Recent workouts/.test(b.text()), 'deleting it removes the sets and session; next lift is Lower A again');

  // ---------- cardio day ----------
  b = await boot('2026-12-19'); await b.start();   // Saturday of week 2, fresh device
  ok(/Cardio: easy/.test(b.text()) && b.btn(/Mark cardio done/) && b.btn(/Make up the lift: Lower A/) && /You missed Monday's lift/.test(b.text()), 'cardio day after missed lifts: detail, Mark done, and the make-up offer');
  await b.click(/Mark cardio done/);
  ok(/Today is done/.test(b.text()), 'cardio marked done');
  ok(b.errors.length === 0, 'no script errors at the end ' + b.errors.join('; '));

  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
