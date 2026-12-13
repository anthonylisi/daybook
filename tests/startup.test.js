// Loads every script in the order index.html lists them, the way a phone does, and fails on any start-up error.
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const app = process.argv[2];
const tick = (ms = 60) => new Promise(r => setTimeout(r, ms));
(async () => {
  const raw = fs.readFileSync(path.join(app, 'index.html'), 'utf8');
  const srcs = [...raw.matchAll(/<script[^>]*src="([^"]+)"[^>]*><\/script>/g)].map(m => m[1]);
  const dom = new JSDOM(raw.replace(/<script[^>]*src=[^>]*><\/script>/g, ''), { url: 'https://example.test/daybook/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.indexedDB = new IDBFactory(); w.IDBKeyRange = IDBKeyRange;
  w.fetch = async () => { throw new TypeError('offline'); };
  let registered = 0, listeners = {};
  const reg = { waiting: null, installing: null, update: async () => {}, addEventListener: (k, f) => { listeners[k] = f; } };
  Object.defineProperty(w.navigator, 'serviceWorker', { value: { controller: {}, ready: Promise.resolve(reg), addEventListener() {}, register: async () => { registered++; return reg; } } });
  const errors = [];
  w.addEventListener('error', e => errors.push(e.message));
  for (const s of srcs) { try { w.eval(fs.readFileSync(path.join(app, s), 'utf8')); } catch (e) { errors.push(s + ': ' + e.message); } }
  w.dispatchEvent(new w.Event('load'));
  await tick(150);
  const t = id => w.document.getElementById(id).textContent;
  let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
  ok(errors.length === 0, 'no script fails while the app starts (' + errors.join('; ') + ')');
  ok(registered === 1, 'offline support and the update check get set up');
  ok(t('vOffline') === 'Yes', 'Works offline reads Yes (' + t('vOffline') + ')');
  ok(!/Checking/.test(t('vPhotos')) && !/Checking/.test(t('vPersist')) && !/Checking/.test(t('vUsage')), 'no "This device" row is stuck on Checking (' + [t('vPhotos'), t('vPersist'), t('vUsage')].join(' | ') + ')');
  w.document.getElementById('updateCheckBtn').click(); await tick(100);
  ok(/latest version/.test(t('updateStatus')), 'Check for update answers (' + t('updateStatus') + ')');
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
