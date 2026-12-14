// In-workout help: today's target, history, the stall flag, "Did something else", and the rest beep.
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const app = process.argv[2], plan = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const tick = (ms = 60) => new Promise(r => setTimeout(r, ms));

(async () => {
  const html = fs.readFileSync(path.join(app, 'index.html'), 'utf8').replace(/<script[^>]*src=[^>]*><\/script>/g, '');
  const w = new JSDOM(html, { url: 'https://example.test/daybook/', runScripts: 'outside-only', pretendToBeVisual: true }).window;
  w.indexedDB = new IDBFactory(); w.IDBKeyRange = IDBKeyRange; w.fetch = async () => { throw new TypeError('offline'); };
  w.confirm = () => true; w.scrollTo = () => {}; w.DAYBOOK_CONFIG = { url: 'https://x.test', key: 'k' };
  // a fake sound system that counts tones
  let tones = 0;
  const node = () => ({ connect() {}, start() { tones++; }, stop() {}, frequency: {}, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } });
  let resumes = 0, ctx = null;
  w.AudioContext = function () { return (ctx = { state: 'running', currentTime: 0, destination: {}, resume() { resumes++; this.state = 'running'; return Promise.resolve(); }, createOscillator: node, createGain: node }); };
  Object.defineProperty(w.navigator, 'audioSession', { value: { type: 'auto' }, configurable: true });
  const errors = []; w.addEventListener('error', e => errors.push(e.message));
  for (const f of ['js/db.js', 'js/cloud.js', 'js/plan.js']) w.eval(fs.readFileSync(path.join(app, f), 'utf8'));
  const D = w.Daybook, P = D.Plan; D.localDay = () => '2027-01-04';            // week 5, a Monday, full sets
  await D.kvSet('session', { access_token: 't', refresh_token: 'r', expires_at: Date.now() + 3.6e6, user: { id: 'u', email: 'a@b.c' }, expired: false });
  await D.saveEntry({ kind: 'plan', day: plan.start, data: { plan } });
  await D.saveEntry({ kind: 'screen', day: plan.start, data: { results: { squat: 'pass', hinge: 'fail', overhead: 'fail' } } });
  let idx = P.index(await D.allEntries());
  const list = P.exercises(plan, 'lowerA', P.rule(plan, 5), idx);
  const sq = list[0], second = list[1];
  // two earlier Lower A sessions at the same squat weight, short of the top of the range; four lifts done in all
  const past = [['2026-12-21', 'lowerA', 3], ['2026-12-22', 'upperA', 3], ['2026-12-28', 'lowerB', 4], ['2026-12-29', 'upperB', 4], ['2026-12-31', 'lowerA', 4]];
  for (const [day, s, wk] of past) {
    const e = await D.saveEntry({ kind: 'workout', day, data: { session: s, week: wk, startedAt: 1, finishedAt: 2 } });
    const id = e && e.id || (await D.allEntries()).filter(x => x.kind === 'workout' && x.day === day)[0].id;
    await D.saveEntry({ kind: 'session', day, data: { type: 'lift', session: s, workout: id } });
    if (s !== 'lowerA') continue;
    for (const n of [1, 2, 3]) await D.saveEntry({ kind: 'set', day, data: { workout: id, session: s, ex: sq.id, key: sq.key, name: sq.name, n, weight: 135, reps: sq.top - 2, unit: 'reps' } });
    for (const n of [1, 2, 3]) await D.saveEntry({ kind: 'set', day, data: { workout: id, session: s, ex: second.id, key: second.key, name: second.name, n, weight: 40, reps: second.top, unit: 'reps' } });
  }
  // a third, earlier session at the same squat weight and reps (no session entry, so the lift order is unchanged)
  {
    await D.saveEntry({ kind: 'workout', day: '2026-12-14', data: { session: 'lowerA', week: 2, startedAt: 1, finishedAt: 2 } });
    const id = (await D.allEntries()).filter(x => x.kind === 'workout' && x.day === '2026-12-14')[0].id;
    for (const n of [1, 2, 3]) await D.saveEntry({ kind: 'set', day: '2026-12-14', data: { workout: id, session: 'lowerA', ex: sq.id, key: sq.key, name: sq.name, n, weight: 135, reps: sq.top - 2, unit: 'reps' } });
  }
  // remove the last non-lowerA session so that Lower A is next: 4 lifts done -> sequence position 0
  const sess = (await D.allEntries()).filter(e => e.kind === 'session' && e.day === '2026-12-31')[0];
  await D.saveEntry({ id: sess.id, kind: 'session', day: sess.day, data: sess.data, deleted: true });

  idx = P.index(await D.allEntries());
  const hist = P.history(idx, sq.key, null);
  ok(hist.length === 3 && hist[0].day === '2026-12-31' && hist[1].day === '2026-12-21' && hist[0].sets.length === 3, 'history lists the earlier sessions, newest first');
  const st = P.stalled(plan, idx, sq, hist);
  ok(st && st.weight === 135 && st.times === 2, 'two sessions running at one weight with no added reps is a stall');
  ok(P.stalled(plan, idx, sq, hist.slice(0, 2)) === null, 'one session with no added reps is not yet a stall');
  // made-up histories, newest first: each session is a list of [weight, reps]
  const H = (...ss) => ss.map((sets, i) => ({ workout: 'x' + i, sets: sets.map(([weight, reps], n) => ({ data: { weight, reps, n: n + 1 } })) }));
  const t = sq.top, three = (wt, r) => [[wt, r], [wt, r], [wt, r]];
  ok(P.stalled(plan, idx, sq, H(three(135, t - 1), three(135, t - 2), three(135, t - 2))) === null, 'more reps at the same weight is progress, not a stall');
  ok(P.stalled(plan, idx, sq, H([[135, t - 1], [135, t - 2], [135, t - 2]], three(135, t - 2), three(135, t - 2))) === null, 'one extra rep on one set counts as added reps');
  ok(P.stalled(plan, idx, sq, H(three(135, t - 2), three(135, t - 1), three(135, t - 2), three(135, t - 2))) === null, 'a dip after a gain is one session without added reps, not two');
  const s4 = P.stalled(plan, idx, sq, H(three(135, t - 2), three(135, t - 2), three(135, t - 1), three(135, t - 2)));
  ok(s4 && s4.times === 2, 'two sessions below the earlier best are a stall');
  const ramp = [[95, t], [115, t], [135, t]];
  ok(P.stalled(plan, idx, sq, H(ramp, ramp, ramp)) === null, 'building up to one heavy set that reaches the top is never a stall');
  const rs = P.suggest(sq, ramp.map(([weight, reps], n) => ({ data: { weight, reps, n: n + 1 } })), P.rule(plan, 5), false);
  ok(rs.weight === 135 && /top weight for every set/.test(rs.why), 'and the advice is to do every set at that weight, not to add more');
  // a set stored twice: deleting it must not bring the older copy back
  {
    const mk = (id, at, deleted) => ({ id, kind: 'set', day: '2026-12-14', updated_at: at, deleted: !!deleted, data: { workout: 'tw', key: 'k', n: 1, weight: 25, reps: 8 } });
    ok(P.index([mk('a', '2026-12-14T10:00:00.000Z'), mk('b', '2026-12-14T10:00:01.000Z')]).sets.length === 1, 'a set stored twice counts once');
    ok(P.index([mk('a', '2026-12-14T10:00:00.000Z'), mk('b', '2026-12-14T10:05:00.000Z', true)]).sets.length === 0, 'deleting it does not bring the older copy back');
    const again = P.index([mk('a', '2026-12-14T10:00:00.000Z'), mk('b', '2026-12-14T10:05:00.000Z', true), mk('c', '2026-12-14T10:06:00.000Z')]).sets;
    ok(again.length === 1 && again[0].id === 'c', 'logging the set again after deleting it shows the new one');
  }
  ok(P.stalled(plan, idx, second, P.history(idx, second.key, null)) === null, 'a lift that reached the top is not stalled');
  ok(P.stalled(plan, idx, sq, hist.slice(0, 1)) === null, 'one session is never a stall');

  for (const f of ['js/week.js', 'js/guide.js', 'js/workout.js']) w.eval(fs.readFileSync(path.join(app, f), 'utf8'));
  await tick(100);
  const root = w.document.getElementById('workoutRoot');
  const text = () => root.textContent;
  const btn = re => [...root.querySelectorAll('button')].find(x => re.test(x.textContent));
  const click = async re => { const x = btn(re); if (!x) throw new Error('no button ' + re); x.click(); await tick(); };
  const log = async (n, weight, reps) => {
    const row = root.querySelectorAll('.ex .setrow')[n - 1], ins = row.querySelectorAll('input');
    const set = (i, v) => { i.value = String(v); i.dispatchEvent(new w.Event('input', { bubbles: true })); };
    set(ins[0], weight); set(ins[1], reps); row.querySelector('button').click(); await tick();
  };

  // ---- the beep ----
  ok(/Rest timer sound/.test(text()) && btn(/^Test the beep$/), 'the home screen has a sound card with a test button');
  await click(/^Test the beep$/);
  ok(tones === 3, 'the beep is three tones (' + tones + ')');
  ctx.state = 'interrupted'; resumes = 0;                // what an iPhone leaves behind after a call or a locked screen
  await click(/^Test the beep$/);
  ok(resumes >= 1 && ctx.state === 'running' && tones === 6, 'after an interruption the sound is started again and the beep plays');
  ctx.state = 'interrupted'; resumes = 0;
  w.document.body.dispatchEvent(new w.Event('click', { bubbles: true }));
  ok(resumes === 1, 'any tap restarts interrupted sound');
  ok(btn(/^Sound on silent: Off$/) && w.navigator.audioSession.type === 'auto', 'sound on silent starts off');
  await click(/^Sound on silent: Off$/);
  ok(btn(/^Sound on silent: On$/) && w.navigator.audioSession.type === 'playback' && w.localStorage.getItem('daybook.loud') === '1', 'turning it on asks the phone to play through the silent switch, and is remembered');
  await click(/^Sound on silent: On$/);
  ok(w.navigator.audioSession.type === 'auto', 'and off again');

  // ---- target, stall, history ----
  await click(/Lower A/);
  ok(new RegExp(sq.name).test(root.querySelector('.ex h2').textContent), 'walkthrough opens on the first exercise');
  const today = root.querySelector('.ex p.today');
  ok(today && today.textContent === 'Today: 135 lb × ' + sq.reps, 'the target line states today\'s weight and reps (' + (today && today.textContent) + ')');
  ok(/Stalled: 135 lb for 2 sessions running with no added reps/.test(text()) && /tell Claude/.test(text()) && !/scheme now/.test(text()), 'the stall flag shows, in the plan\'s own words');
  ok(/Last time \(/.test(text()), 'the last-time line is still there');
  ok(!root.querySelector('.hist'), 'history is closed to begin with');
  await click(/^History$/);
  const rows = [...root.querySelectorAll('.hist li')].map(x => x.textContent);
  ok(rows.length === 3 && /135 lb × /.test(rows[0]) && /31/.test(rows[0]) && /21/.test(rows[1]), 'History lists the sessions with weight and reps (' + rows.join(' | ') + ')');
  await click(/^History$/);
  ok(!root.querySelector('.hist'), 'tapping History again closes it');
  await click(/^Next/);
  const t2 = root.querySelector('.ex p.today');
  ok(t2 && t2.textContent.indexOf('Today: ' + (40 + second.step) + ' lb') === 0 && !/Stalled/.test(text()), 'a lift that hit the top shows the heavier target and no stall flag (' + (t2 && t2.textContent) + ')');
  await click(/Previous/);

  // ---- did something else ----
  await click(/^Did something else$/);
  ok(root.querySelector('#subName') && /in place of/.test(text()), 'the form asks what was done instead');
  await click(/^Use this$/);
  ok(/Type the movement first/.test(text()), 'an empty name is refused');
  const f = root.querySelector('#subName'); f.value = '  Leg  press '; await click(/^Use this$/);
  ok(root.querySelector('.ex h2').textContent === 'Leg press' && /sets · in place of/.test(text()) && !btn(/^How to$/) && !root.querySelector('.ex p.today'), 'the slot now shows Leg press, in place of the planned lift');
  const total = text().match(/(\d+) of (\d+) sets/);
  await log(1, 200, 12);
  await log(2, '', 15);
  let all = (await D.allEntries()).filter(e => !e.deleted && e.kind === 'set' && e.data.key === 'other|leg press');
  ok(all.length === 2 && all.some(s => s.data.weight === 200 && s.data.reps === 12) && all.some(s => s.data.weight === null && s.data.reps === 15) && all[0].data.name === 'Leg press' && all[0].data.ex === sq.id,
    'sets save under the new name, with or without a weight');
  ok(text().match(/(\d+) of (\d+) sets/)[1] === '2' && text().match(/(\d+) of (\d+) sets/)[2] === total[2], 'they count toward the workout\'s sets');
  idx = P.index(await D.allEntries());
  ok(P.history(idx, sq.key, null).length === 3, 'the planned lift\'s history is not touched');
  for (let i = 0; i < 12 && !btn(/^Finish workout$/); i++) await click(/^Next/);
  await click(/^Finish workout$/);
  ok(/Leg press: 200 × 12, 15/.test(text()), 'the summary lists it by name (' + (text().match(/Leg press[^.]*/) || [''])[0].slice(0, 40) + ')');
  // reopen and go back to the planned lift
  await click(/^Edit this workout$/);
  for (let i = 0; i < 12 && root.querySelector('.ex h2').textContent !== 'Leg press'; i++) await click(/Previous/);
  await click(/^Back to: /);
  all = (await D.allEntries()).filter(e => !e.deleted && e.kind === 'set' && e.data.key === 'other|leg press');
  ok(all.length === 0 && new RegExp(sq.name).test(root.querySelector('.ex h2').textContent) && btn(/^Did something else$/), 'going back removes those sets and restores the planned lift');
  ok(errors.length === 0, 'no script errors (' + errors.join('; ') + ')');
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
