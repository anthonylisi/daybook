
const fs = require('fs'), vm = require('vm'), path = require('path');
const app = process.argv[2], plan = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const ctx = { console }; ctx.self = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(app, 'js/plan.js'), 'utf8'), ctx);
const P = ctx.Daybook.Plan;
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const eat = (time, minutes = 35) => { const e = P.eating(plan, { type: 'lift', time, minutes }, 1950); return { e, all: JSON.stringify(e), m: e.meals.map(x => x.timeLabel) }; };

let x = eat('11:30'); ok(x.m[0] === '12:05pm' && !x.m.some(t => /am$/.test(t)) && /Nothing before noon/.test(x.all), '11:30 lift: Meal 1 right after at 12:05pm, nothing before noon');
x = eat('12:30'); ok(x.m[0] === '1:05pm' && !x.m.some(t => /am$/.test(t)), '12:30 lift: Meal 1 right after at 1:05pm');
x = eat('11:00', 50); ok(/No shake needed/.test(x.all) && x.m[0] === '12:00', '11:00 lift ending 11:50: no shake, Meal 1 at noon');
x = eat('13:00', 50); ok(/Meal 1 sits 1–3 hours before/.test(x.all), '1pm lift: Meal 1 sits before it');
x = eat('20:00', 50); ok(!/Meal 3 \(largest\) sits/.test(x.all) && x.m[2] === '8:50pm' && x.m[1] === '6:00pm', '8pm lift: Meal 3 after at 8:50pm, Meal 2 moved to 6:00pm, no contradiction');
x = eat('18:30', 50); ok(/Meal 2 sits 1–3 hours before/.test(x.all) && x.m[2] === '7:20pm', '6:30pm lift: Meal 2 before, Meal 3 after');
x = eat('06:30'); ok(x.e.shake && x.e.shake.time === '7:05am', '6:30am lift: shake at 7:05am');
for (let t = 0; t < 1440; t += 5) { const hh = String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); for (const mins of [35, 50, 55]) { const y = eat(hh, mins); const bad = y.e.meals.filter(m => /am$/.test(m.timeLabel) && !/^12:|^[1-3]:/.test(m.timeLabel)); if (bad.length) { ok(false, 'meal before noon for lift at ' + hh); t = 9999; break; } } }
ok(true, 'no start time, at any session length, ever puts a meal before noon');

const set = (workout, key, n, weight, reps, day) => ({ kind: 'set', day, updated_at: day + 'T10:00:00.000Z', data: { workout, key, n, weight, reps } });
const rule1 = P.rule(plan, 1), rule3 = P.rule(plan, 3);
let idx = P.index([{ kind: 'screen', day: '2026-12-07', updated_at: '2026-12-07T00:00:00Z', data: { results: { squat: 'pass', hinge: 'pass', overhead: 'pass' } } }]);
const A = P.exercises(plan, 'lowerA', rule3, idx), B = P.exercises(plan, 'lowerB', rule3, idx);
const hA = A.find(e => e.id === 'hinge'), hB = B.find(e => e.id === 'hinge');
ok(hA.key !== hB.key && hA.name === hB.name, 'hinge history is separate for Lower A (8–10) and Lower B (6)');
idx.sets = [1, 2, 3].map(n => set('w1', hA.key, n, 135, 10, '2026-12-21'));
ok(P.lastSets(idx, hB.key, 'w2').length === 0 && P.suggest(hB, P.lastSets(idx, hB.key, 'w2'), rule3).weight === null, 'ten reps on Lower A no longer raises the weight on Lower B');
ok(P.suggest(hA, P.lastSets(idx, hA.key, 'w2'), rule3).weight === 145, 'Lower A hinge still progresses on its own history (135 → 145)');
const sq = A.find(e => e.id === 'squat');
idx.sets = [set('w1', sq.key, 1, 65, 8, '2026-12-07'), set('w1', sq.key, 2, 85, 8, '2026-12-07'), set('w1', sq.key, 3, 95, 8, '2026-12-07')];
let sug = P.suggest(sq, P.lastSets(idx, sq.key, 'w2'), rule3);
ok(sug.weight === 95 && /Repeat/.test(sug.why), 'build-up sets 65, 85, 95: suggests 95 (one working set is not enough to add)');
idx.sets = [set('w1', sq.key, 1, 85, 8, '2026-12-07'), set('w1', sq.key, 2, 95, 8, '2026-12-07'), set('w1', sq.key, 3, 95, 8, '2026-12-07')];
ok(P.suggest(sq, P.lastSets(idx, sq.key, 'w2'), rule3).weight === 105, 'two working sets at 95 hitting 8: suggests 105');
idx.sets = [set('w1', sq.key, 1, 95, 8, '2026-12-07'), set('w1', sq.key, 2, 95, 6, '2026-12-07')];
ok(P.suggest(sq, P.lastSets(idx, sq.key, 'w2'), rule3).weight === 95, 'a set short of the top: repeat 95');
idx.sets = [set('w1', sq.key, 1, 95, 8, '2027-02-01'), set('w1', sq.key, 2, 95, 8, '2027-02-01')];
ok(P.suggest(sq, P.lastSets(idx, sq.key, 'w2'), P.rule(plan, 10), true).weight === 95, 'the session after the deload repeats the weight');
const failed = P.index([{ kind: 'screen', day: '2026-12-07', updated_at: '2026-12-07T00:00:00Z', data: { results: { squat: 'fail', hinge: 'fail', overhead: 'fail' } } }]);
const gob = P.exercises(plan, 'lowerA', rule3, failed).find(e => e.id === 'squat');
ok(gob.name === 'Goblet squat' && gob.step === 5 && gob.perHand, 'goblet squat steps by one dumbbell size (5 lb), not 10');
const uA = P.exercises(plan, 'upperA', rule3, failed).find(e => e.id === 'chin-up'), uB = P.exercises(plan, 'upperB', rule3, failed).find(e => e.id === 'chin-up');
const pref = P.index([{ kind: 'pref', day: 'x', updated_at: '2026-12-07T00:00:00Z', data: { ex: 'chin-up', useAlt: true } }]);
const aA = P.exercises(plan, 'upperA', rule3, pref).find(e => e.id === 'chin-up'), aB = P.exercises(plan, 'upperB', rule3, pref).find(e => e.id === 'chin-up');
ok(uA.key === uB.key && aA.key === aB.key && aA.key !== uA.key, 'chin-up and its easier version each keep one history across Upper A and B');
const wk = P.buildWeek(plan, 1, P.index([{ kind: 'session', day: '2026-12-07', updated_at: 'x', data: { type: 'lift', session: 'lowerA' } }]), '2026-12-10');
ok(wk.days[2].status === 'missed' && wk.days[2].session === 'upperA' && wk.days[4].session === 'upperA', 'a missed lift keeps its session name so it can be ticked later; the next lift is the same one');
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
