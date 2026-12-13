// Release gate: every suite must pass before a version is published.
//   node tests/run.js <path to a plan file>
const { spawnSync } = require('child_process'), fs = require('fs'), path = require('path');
const app = path.resolve(__dirname, '..'), plan = process.argv[2];
if (!plan || !fs.existsSync(plan)) { console.error('Give the path to a plan file.'); process.exit(2); }
let bad = 0, total = 0;
for (const f of fs.readdirSync(__dirname).filter(x => /\.test\.js$/.test(x)).sort()) {
  const r = spawnSync(process.execPath, [path.join(__dirname, f), app, plan], { encoding: 'utf8' });
  const m = (r.stdout || '').match(/(\d+) passed, (\d+) failed/);
  const failed = r.status !== 0 || !m || +m[2] > 0;
  if (m) total += +m[1];
  console.log((failed ? 'FAIL ' : 'ok   ') + f.padEnd(24) + (m ? m[0] : 'did not finish'));
  if (failed) { bad++; console.log((r.stdout || '').split('\n').filter(l => /^FAIL/.test(l)).join('\n')); if (!m) console.log((r.stderr || '').split('\n').slice(0, 6).join('\n')); }
}
console.log(bad ? '\nDO NOT PUBLISH: ' + bad + ' suite(s) failing.' : '\nAll suites pass (' + total + ' checks).');
process.exit(bad ? 1 : 0);
