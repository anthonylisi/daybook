// Loads the real page and scripts in a pretend browser, imports the real plan file, and exercises the Week tab.
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const app = process.argv[2], planPath = process.argv[3];
const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));

async function boot(todayStr) {
  const html = fs.readFileSync(path.join(app, 'index.html'), 'utf8').replace(/<script[^>]*src=[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { url: 'https://example.test/daybook/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.indexedDB = new IDBFactory(); w.IDBKeyRange = IDBKeyRange;
  w.fetch = async () => { throw new TypeError('offline'); };
  w.DAYBOOK_CONFIG = { url: 'https://x.test', key: 'k' };
  const errors = []; w.addEventListener('error', e => errors.push(e.message));
  for (const f of ['js/db.js', 'js/cloud.js', 'js/plan.js']) w.eval(fs.readFileSync(path.join(app, f), 'utf8'));
  w.Daybook.localDay = () => todayStr;                       // pin "today"
  await w.Daybook.kvSet('session', { access_token: 't', refresh_token: 'r', expires_at: Date.now() + 3.6e6, user: { id: 'u', email: 'a@b.c' }, expired: false });
  return { w, D: w.Daybook, errors, startWeek: async () => { w.eval(fs.readFileSync(path.join(app, 'js/week.js'), 'utf8')); await tick(); } };
}
const text = w => w.document.getElementById('weekRoot').textContent;
const cards = w => [...w.document.querySelectorAll('#weekRoot details.day')];
const fire = (w, node, type) => node.dispatchEvent(new w.Event(type, { bubbles: true }));

(async () => {
  const P0 = (await boot('2026-12-06')).D.Plan;
  ok(P0.validate(plan) === '', 'the plan file passes validation');
  ok(P0.weekNumber(plan, '2026-12-07') === 1 && P0.weekNumber(plan, '2026-12-13') === 1 && P0.weekNumber(plan, '2026-12-14') === 2, 'week 1 is Dec 7–13');
  ok(P0.weekStart(plan, 7) === '2027-01-18' && P0.weekStart(plan, 9) === '2027-02-01' && P0.weekStart(plan, 3) === '2026-12-21', 'weeks 3, 7, 9 start Dec 21, Jan 18, Feb 1');
  const r = n => P0.rule(plan, n);
  ok(r(1).lifts === 3 && r(1).cardio === 0 && r(2).cardio === 1 && r(3).lifts === 4 && r(3).cardio === 2, 'ramp: 3 lifts, then 3+1, then 4+2');
  ok(r(3).kcal === 2500 && r(4).kcal === 2500 && r(3).drinkCap === 10 && r(5).kcal === 1950 && r(5).drinkCap === 6, 'holiday weeks 2,500 kcal and cap 10; week 5 back to 1,950 and 6');
  ok(r(9).phase === 'Deload' && !r(6).intervals && r(7).intervals, 'deload in week 9; intervals from week 7');
  // A different time zone must not shift the week (dates are handled as plain calendar days).
  ok(P0.addDays('2027-03-13', 1) === '2027-03-14' && P0.addDays('2027-03-14', 1) === '2027-03-15' && P0.diffDays('2026-12-07', '2027-03-15') === 98, 'daylight-saving change does not shift days');

  // ----- before the plan starts: shows week 1 -----
  let b = await boot('2026-12-06'); let { w, D } = b;
  await b.startWeek();
  ok(/No plan loaded/.test(text(w)), 'with no plan, the Week tab says so');
  await D.saveEntry({ kind: 'plan', day: plan.start, data: { plan } });
  fire(w, w.document, 'daybook:changed'); await tick();
  ok(/Week 1 · Ramp/.test(text(w)) && /The plan starts/.test(text(w)), 'the day before the start it shows week 1 and the start date');
  let c = cards(w);
  const titles = () => cards(w).map(x => x.querySelector('.what').textContent);
  ok(c.length === 7 && /Lower A/.test(titles()[0]) && /Rest/.test(titles()[1]) && /Upper A/.test(titles()[2]) && /Lower B/.test(titles()[4]), 'week 1: Lower A Mon, Upper A Wed, Lower B Fri (' + titles().join(' | ') + ')');
  ok(/~35 min/.test(titles()[0]) && /Sessions done0 of 3/.test(text(w)) && /Drinks0 of 6/.test(text(w)) && /1,950 kcal · 180 g/.test(text(w)), 'header: 0 of 3 sessions, drinks 0 of 6, 1,950 kcal · 180 g');
  ok(/Flex/.test(c[0].textContent) && /12:00/.test(c[0].textContent) && /3:30–4:00/.test(c[0].textContent) && /7:00–7:30/.test(c[0].textContent), 'day card shows three meals with times and the flex line');
  ok(b.errors.length === 0, 'no script errors so far ' + b.errors.join('; '));

  // ----- week 1, Monday: enter things -----
  b = await boot('2026-12-07'); ({ w, D } = b);
  await D.saveEntry({ kind: 'plan', day: plan.start, data: { plan } });
  await b.startWeek();
  c = cards(w);
  ok(c[0].open && !c[1].open && /Today/.test(c[0].querySelector('summary').textContent), 'today\'s card is open and marked');
  // early lift → shake rule
  let time = c[0].querySelector('input[type=time]'); time.value = '06:30'; fire(w, time, 'change'); await tick();
  c = cards(w);
  ok(/Whey shake/.test(c[0].textContent) && /7:05am/.test(c[0].textContent) && /without the whey/.test(c[0].textContent), 'lift at 6:30am: shake at 7:05am and Meal 2 loses its whey');
  time = c[0].querySelector('input[type=time]'); time.value = '10:30'; fire(w, time, 'change'); await tick();
  ok(/No shake needed/.test(cards(w)[0].textContent) && !/Whey shake/.test(cards(w)[0].textContent), 'lift ending 11:05am: no shake');
  time = cards(w)[0].querySelector('input[type=time]'); time.value = '17:30'; fire(w, time, 'change'); await tick();
  ok(/Meal 2 sits 1–3 hours before/.test(cards(w)[0].textContent), 'lift at 5:30pm: Meal 2 sits before it');
  time = cards(w)[0].querySelector('input[type=time]'); time.value = '19:00'; fire(w, time, 'change'); await tick();
  ok(/7:35pm/.test(cards(w)[0].textContent) && /Right after the lift/.test(cards(w)[0].textContent), 'lift at 7pm: Meal 3 moves to 7:35pm');
  time = cards(w)[0].querySelector('input[type=time]'); time.value = '14:00'; fire(w, time, 'change'); await tick();
  ok(/Meal 1 sits 1–3 hours before/.test(cards(w)[0].textContent), 'lift at 2pm: Meal 1 sits before it');

  // weight
  let wt = cards(w)[0].querySelector('input[type=number]'); wt.value = '195.4'; fire(w, wt, 'change'); await tick();
  ok(/195\.4 lb \(1 day\)/.test(text(w)), 'weight entry shows in the weekly average');
  // drinks: three taps → over the daily limit
  for (let i = 0; i < 3; i++) { cards(w)[0].querySelector('input[type=number]').focus(); cards(w)[0].querySelector('button[aria-label="One more drink"]').click(); await tick(); }
  ok(/Drinks3 of 6/.test(text(w)) && /Over the limit of 2/.test(cards(w)[0].textContent) && /Drinking day/.test(cards(w)[0].textContent), 'three drinks: weekly count, over-2 warning and the drinking-day changes');
  cards(w)[0].querySelector('button[aria-label="One fewer drink"]').click(); await tick();
  ok(/Drinks2 of 6/.test(text(w)), 'minus button lowers the count');
  // tick the lift done
  cards(w)[0].querySelector('input[type=number]').focus();
  let box = cards(w)[0].querySelector('input[type=checkbox]'); box.checked = true; fire(w, box, 'change'); await tick();
  ok(/Sessions done1 of 3/.test(text(w)) && /Done/.test(cards(w)[0].querySelector('summary').textContent), 'ticking the lift counts it and marks the day Done');
  let all = await D.allEntries();
  ok(all.filter(e => e.kind === 'session').length === 1 && all.find(e => e.kind === 'session').data.session === 'lowerA' && all.find(e => e.kind === 'session').data.plan === 'v5', 'the session is saved as Lower A and stamped with plan v5');
  ok(all.filter(e => e.kind === 'weight').length === 1 && all.filter(e => e.kind === 'drinks').length === 1 && all.filter(e => e.kind === 'dayinfo').length === 1, 'edits update one entry per day, not many');
  ok(await D.dirtyCount() === all.length, 'every change is queued for sync');
  box = cards(w)[0].querySelector('input[type=checkbox]'); box.checked = false; fire(w, box, 'change'); await tick();
  ok(/Sessions done0 of 3/.test(text(w)), 'unticking removes it');
  box = cards(w)[0].querySelector('input[type=checkbox]'); box.checked = true; fire(w, box, 'change'); await tick();
  // move Wednesday's lift to Tuesday
  let sel = cards(w)[2].querySelector('select'); sel.value = 'rest'; fire(w, sel, 'change'); await tick();
  ok(/laid out with 2 lifts/.test(text(w)), 'removing a lift warns that the week is short');
  sel = cards(w)[1].querySelector('select'); sel.value = 'lift'; fire(w, sel, 'change'); await tick();
  ok(/Upper A/.test(titles()[1]) && /Rest/.test(titles()[2]) && !/laid out with/.test(text(w)), 'moved to Tuesday: it becomes Upper A and the warning clears');
  ok(b.errors.length === 0, 'no script errors while entering data ' + b.errors.join('; '));

  // ----- a missed lift does not use up its place -----
  b = await boot('2026-12-10'); ({ w, D } = b);     // Thursday; Monday done, Wednesday missed
  await D.saveEntry({ kind: 'plan', day: plan.start, data: { plan } });
  await D.saveEntry({ kind: 'session', day: '2026-12-07', data: { type: 'lift', session: 'lowerA' } });
  await b.startWeek();
  const t = cards(w).map(x => x.querySelector('summary').textContent);
  ok(/Missed/.test(t[2]) && /Upper A/.test(t[4]), 'Wednesday missed, so Friday is Upper A (not Lower B)');

  // ----- week 3: holiday, full week, sequence carries on -----
  b = await boot('2026-12-21'); ({ w, D } = b);
  await D.saveEntry({ kind: 'plan', day: plan.start, data: { plan } });
  for (const [day, s] of [['2026-12-07','lowerA'],['2026-12-09','upperA'],['2026-12-11','lowerB'],['2026-12-14','upperB'],['2026-12-16','lowerA'],['2026-12-18','upperA']])
    await D.saveEntry({ kind: 'session', day, data: { type: 'lift', session: s } });
  await b.startWeek();
  const t3 = cards(w).map(x => x.querySelector('.what').textContent);
  ok(/Week 3 · Holiday/.test(text(w)) && /2,500 kcal/.test(text(w)) && /Drinks0 of 10/.test(text(w)) && /Sessions done0 of 6/.test(text(w)), 'week 3: Holiday, 2,500 kcal, drinks of 10, sessions of 6');
  ok(/Lower B/.test(t3[0]) && /Upper B/.test(t3[1]) && /steady/.test(t3[2]) && /Lower A/.test(t3[3]) && /Upper A/.test(t3[4]) && /steady/.test(t3[5]) && /Rest/.test(t3[6]), 'week 3 order continues: ' + t3.map(x => x.split(' · ')[0]).join(', '));
  // previous / next week
  w.document.querySelector('button[aria-label="Previous week"]').click(); await tick();
  ok(/Week 2 · Ramp/.test(text(w)) && /Sessions done3 of 4/.test(text(w)) && /easy/.test(cards(w)[5].textContent), 'previous week: week 2 shows 3 of 4 with easy cardio on Saturday');

  // ----- week 7: intervals + calorie check -----
  async function week7(weights4, weights6, sess5, sess6) {
    const b = await boot('2027-01-18'); const { w, D } = b;
    await D.saveEntry({ kind: 'plan', day: plan.start, data: { plan } });
    for (let i = 0; i < 7; i++) {
      if (weights4) await D.saveEntry({ kind: 'weight', day: D.Plan.addDays('2026-12-28', i), data: { lb: weights4 } });
      if (weights6) await D.saveEntry({ kind: 'weight', day: D.Plan.addDays('2027-01-11', i), data: { lb: weights6 } });
    }
    for (let i = 0; i < sess5; i++) await D.saveEntry({ kind: 'session', day: D.Plan.addDays('2027-01-04', i), data: { type: i % 3 === 2 ? 'cardio' : 'lift', session: 'x' } });
    for (let i = 0; i < sess6; i++) await D.saveEntry({ kind: 'session', day: D.Plan.addDays('2027-01-11', i), data: { type: i % 3 === 2 ? 'cardio' : 'lift', session: 'x' } });
    await b.startWeek(); return b;
  }
  b = await week7(194, 193, 6, 5); ({ w, D } = b);
  ok(/Week 7 · Cut/.test(text(w)) && /intervals/.test(cards(w)[5].textContent) && /steady/.test(cards(w)[2].textContent), 'week 7: Saturday is intervals, Wednesday stays steady');
  ok(/losing about 0\.5 lb a week/.test(text(w)) && /Cut 150 kcal/.test(text(w)), 'check: 0.5 lb a week → cut 150');
  [...w.document.querySelectorAll('#weekRoot button')].find(x => /Apply/.test(x.textContent)).click(); await tick();
  ok(/1,800 kcal/.test(text(w)) && /Applied: -150/.test(text(w)), 'applying it lowers the target to 1,800');
  [...w.document.querySelectorAll('#weekRoot button')].find(x => /Undo/.test(x.textContent)).click(); await tick();
  ok(/1,950 kcal/.test(text(w)), 'undo restores 1,950');
  b = await week7(194, 191, 5, 5); ok(/on target/.test(text(b.w)), 'check: 1.5 lb a week → hold');
  b = await week7(194, 189, 6, 6); ok(/Add 150 kcal/.test(text(b.w)), 'check: 2.5 lb a week → add 150');
  b = await week7(194, 193, 4, 6); ok(/needs at least 5 in both weeks/.test(text(b.w)) && !/Apply/.test(text(b.w)), 'check: 4 sessions in one week → no adjustment offered');
  b = await week7(null, 193, 6, 6); ok(/no weigh-ins/.test(text(b.w)), 'check: missing weigh-ins → says so');
  b = await boot('2027-01-25'); await b.D.saveEntry({ kind: 'plan', day: plan.start, data: { plan } }); await b.startWeek();
  ok(!/Calorie check/.test(text(b.w)), 'week 8: no calorie check');
  b = await boot('2027-02-01'); await b.D.saveEntry({ kind: 'plan', day: plan.start, data: { plan } }); await b.startWeek();
  ok(/Week 9 · Deload/.test(text(b.w)) && /half the sets/.test(text(b.w)) && /Calorie check/.test(text(b.w)), 'week 9: deload note, and the next check is due');

  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
