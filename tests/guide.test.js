const fs = require('fs'), vm = require('vm'), path = require('path');
const { JSDOM } = require('jsdom');
const app = process.argv[2], plan = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const dom = new JSDOM('<body><button id="b">x</button></body>', { runScripts: 'outside-only' }); const w = dom.window;
w.eval(fs.readFileSync(path.join(app, 'js/plan.js'), 'utf8'));
// D.el lives in week.js; lift just that helper out for the test.
const wk = fs.readFileSync(path.join(app, 'js/week.js'), 'utf8');
w.eval('self.Daybook.el = (function(){' + wk.slice(wk.indexOf('function el('), wk.indexOf('function num(')) + 'return el;})();');
w.eval(fs.readFileSync(path.join(app, 'js/guide.js'), 'utf8'));
const G = w.Daybook.Guide, P = w.Daybook.Plan;
// every movement name the app can ever show: main names, easier versions, every ladder rung
const names = new Set();
for (const s of Object.values(plan.sessions)) for (const ex of s.exercises) { if (!ex.ladder) names.add(ex.name); if (ex.alt) names.add(ex.alt); }
plan.hingeLadder.forEach(n => names.add(n));
const missing = [...names].filter(n => G.find(n).length === 0);
ok(missing.length === 0, 'every movement in the plan has a guide (' + names.size + ' names)' + (missing.length ? ' MISSING: ' + missing.join(' | ') : ''));
const two = [...names].filter(n => /\+/.test(n));
ok(two.every(n => G.find(n).length === 2), 'each paired movement shows two guides: ' + two.map(n => G.find(n).map(g => g.title).join(' + ')).join(' ; '));
const show = n => G.find(n).map(g => g.title).join(' + ');
ok(show('Half-kneeling DB overhead press') === 'Half-kneeling DB overhead press' && show('DB hammer curl + DB overhead triceps extension (superset)') === 'DB hammer curl + DB overhead triceps extension', 'overhead press and overhead triceps are not confused');
ok(show('Chest-supported DB row (face-down on the incline bench)') === 'Chest-supported DB row' && show('Flat DB press, lighter than Upper A') === 'Flat DB bench press' && show('DB reverse lunge (if balance is poor)') === 'DB reverse lunge', 'longer names resolve to the right guide');
ok(show('DB RDL (above knee)') === 'DB Romanian deadlift (above knee)' && show('Barbell RDL') === 'Barbell Romanian deadlift' && show('Rack pull below knee') === 'Rack pull' && show('Floor deadlift') === 'Deadlift from the floor', 'each hinge ladder rung has its own guide');
const urls = G.allPhotos();
ok(urls.length === 54 && new Set(urls).size === 54 && urls.every(u => u.startsWith(G.photoBase) && /\/[01]\.jpg$/.test(u)), '54 distinct photo addresses');
fs.writeFileSync('photo-urls.json', JSON.stringify(urls));
w.document.getElementById('b').focus();
G.open('DB curl + lying DB triceps extension (superset)');
const o = w.document.querySelector('.goverlay');
ok(o && o.querySelectorAll('section.guide').length === 2 && o.querySelectorAll('img').length === 4 && /Set up/.test(o.textContent) && /Common mistake/.test(o.textContent), 'the pop-up shows both guides with four photos and all sections');
ok([...o.querySelectorAll('img')].every(i => i.alt && /start position|end position/.test(i.alt)), 'every photo has a text description');
o.querySelector('img').dispatchEvent(new w.Event('error'));
ok(/photo not saved yet/.test(o.textContent), 'a photo that cannot load says so instead of showing a broken image');
[...o.querySelectorAll('button')].find(b => b.textContent === 'Close').click();
ok(!w.document.querySelector('.goverlay') && w.document.activeElement.id === 'b', 'Close removes the pop-up and returns to the button');
G.open('Back squat'); w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' }));
ok(!w.document.querySelector('.goverlay'), 'Escape closes it');
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
