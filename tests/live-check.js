// After publishing: every file a phone will download must match what was committed, byte for byte,
// when requested the way a browser does (compressed). Run:  node tests/live-check.js
const { execSync } = require('child_process'), fs = require('fs'), path = require('path'), zlib = require('zlib'), https = require('https');
const root = path.resolve(__dirname, '..'), base = 'https://anthonylisi.github.io/daybook/';
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const files = [...sw.slice(sw.indexOf('const SHELL'), sw.indexOf('];')).matchAll(/'\.\/([^']*)'/g)].map(m => m[1] || 'index.html').concat(['sw.js']);
const get = (f, enc) => new Promise((res, rej) => https.get(base + f + '?live=' + Date.now(), { headers: { 'Accept-Encoding': enc, 'User-Agent': 'Mozilla/5.0' } }, r => {
  const parts = []; r.on('data', d => parts.push(d)); r.on('end', () => { let b = Buffer.concat(parts);
    try { if (r.headers['content-encoding'] === 'gzip') b = zlib.gunzipSync(b); else if (r.headers['content-encoding'] === 'br') b = zlib.brotliDecompressSync(b); } catch (e) { return rej(e); }
    res({ status: r.statusCode, body: b }); }); }).on('error', rej));
(async () => {
  let bad = 0;
  for (const f of [...new Set(files)]) {
    const want = execSync('git show HEAD:' + f, { cwd: root, maxBuffer: 1 << 26 });
    for (const enc of ['gzip', 'identity']) {
      const got = await get(f, enc).catch(e => ({ status: 0, body: Buffer.alloc(0) }));
      const same = got.status === 200 && Buffer.compare(got.body, want) === 0;
      if (!same) { bad++; console.log('MISMATCH ' + f + ' (' + enc + '): status ' + got.status + ', ' + got.body.length + ' bytes, expected ' + want.length); }
    }
  }
  console.log(bad ? '\nLIVE SITE IS WRONG: ' + bad + ' problem(s). Republish.' : 'Live site matches the committed files (' + new Set(files).size + ' files, compressed and plain).');
  process.exit(bad ? 1 : 0);
})();
