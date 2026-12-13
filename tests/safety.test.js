// The safety net: nothing else in the app may be able to switch off updates, sync or the rescue page.
const fs = require('fs'), path = require('path'), vm = require('vm');
const { JSDOM } = require('jsdom');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
process.on('uncaughtException', () => {}); process.on('unhandledRejection', () => {});
const app = process.argv[2], plan = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const tick = (ms = 60) => new Promise(r => setTimeout(r, ms));
const read = f => fs.readFileSync(path.join(app, f), 'utf8');
const raw = read('index.html');
const srcs = [...raw.matchAll(/<script[^>]*src="([^"]+)"[^>]*><\/script>/g)].map(m => m[1]);

function seedWindow(idb) {
  const seed = new JSDOM('', { url: 'https://example.test/daybook/', runScripts: 'outside-only' }).window;
  seed.indexedDB = idb; seed.IDBKeyRange = IDBKeyRange; seed.eval(read('js/db.js'));
  return seed.Daybook;
}
const SESSION = { access_token: 'tok', refresh_token: 'r', expires_at: Date.now() + 3.6e6, user: { id: 'u', email: 'a@b.c' }, expired: false };

// Starts the whole app with one script replaced by a crash (or crashing half-way through).
async function start(broken, opts = {}) {
  const dom = new JSDOM(raw.replace(/<script[^>]*src=[^>]*><\/script>/g, ''), { url: 'https://example.test/daybook/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window; w.scrollTo = () => {};
  w.indexedDB = opts.idb || new IDBFactory(); w.IDBKeyRange = IDBKeyRange;
  const calls = [];
  w.fetch = async (u, o) => {
    calls.push({ url: String(u), method: (o && o.method) || 'GET' });
    if (/rest\/v1\/entries/.test(u)) { const body = o && o.body ? JSON.parse(o.body).map(x => ({ id: x.id })) : []; return { ok: true, status: 200, text: async () => JSON.stringify(body) }; }
    throw new TypeError('x');
  };
  let registered = 0;
  const reg = { waiting: null, installing: null, update: async () => {}, addEventListener() {} };
  Object.defineProperty(w.navigator, 'serviceWorker', { value: { controller: {}, ready: Promise.resolve(reg), addEventListener() {}, register: async () => { registered++; return reg; } } });
  if (!opts.idb) {
    const S = seedWindow(w.indexedDB);
    await S.kvSet('session', SESSION);
    await S.saveEntry({ kind: 'plan', day: plan.start, data: { plan } });
    if (opts.seed) await opts.seed(S);
  }
  for (const s of srcs) {
    let code = read(s);
    if (s === broken) code = opts.midway ? code.replace(opts.midway, m => 'throw new Error("boom");' + m) : 'throw new Error("boom")';
    try { w.eval(code); } catch (e) { w.dispatchEvent(new w.ErrorEvent('error', { message: e.message, filename: 'https://example.test/daybook/' + s })); }
  }
  w.dispatchEvent(new w.Event('load'));
  await tick(450);
  const t = id => { const n = w.document.getElementById(id); return n ? n.textContent : ''; };
  return { w, t, calls, registered: () => registered, banner: () => w.document.getElementById('safetyBanner'), reg,
    pushed: () => calls.some(c => /rest\/v1\/entries/.test(c.url) && c.method === 'POST') };
}

(async () => {
  /* ----- index.html: order and static pieces ----- */
  ok(srcs[0] === 'version.js' && srcs[1] === 'js/boot.js', 'the safety file loads before every script that could fail');
  ok(/<a[^>]+href="rescue\.html"/.test(raw), 'the Help link is plain HTML, so it works with all scripts dead');
  const shell = read('sw.js');
  ok(srcs.every(s => shell.includes("'./" + s + "'")) && shell.includes("'./rescue.html'"), 'every script and the rescue page are stored for offline use');
  ok(shell.match(/VERSION = '([^']+)'/)[1] === read('version.js').match(/APP_VERSION = '([^']+)'/)[1], 'sw.js and version.js carry the same version');

  /* ----- any other script failing leaves updates and launch sync working ----- */
  for (const s of srcs.filter(x => !/boot|db\.js|cloud|config|version/.test(x))) {
    const r = await start(s);
    ok(r.registered() === 1 && r.pushed() && !r.banner().hidden && /failed/.test(r.banner().textContent) && /rescue\.html/.test(r.banner().innerHTML),
      s + ' crashing: updates set up, unsynced entry uploaded, warning with rescue link shown');
  }
  // the real v0.4.5 fault: app.js dying half-way through
  let r = await start('js/app.js', { midway: '  /* ---------- Export everything to a file ---------- */' });
  ok(r.registered() === 1 && r.pushed() && /Part of the app has failed/.test(r.banner().textContent), 'app.js crashing half-way (the v0.4.5 fault): updates and sync still run, and it is no longer silent');
  r.w.document.getElementById('updateCheckBtn').click(); await tick(100);
  ok(/latest version/.test(r.t('updateStatus')), 'Check for update still answers with app.js dead');
  r = await start('js/cloud.js');
  ok(r.registered() === 1 && !r.banner().hidden, 'sync file crashing: updates still set up and the warning shows');
  r = await start('js/db.js');
  ok(r.registered() === 1 && !r.banner().hidden, 'database file crashing: updates still set up and the warning shows');
  r = await start('js/boot.js');
  ok(r.pushed(), 'safety file itself crashing: the app still syncs on opening by its own means');
  r = await start(null);
  ok(r.banner().hidden && r.registered() === 1 && r.t('vOffline') === 'Yes', 'healthy start: no warning, offline support on');

  /* ----- warnings about stuck entries and the weekly backup ----- */
  const old = new Date(Date.now() - 2 * 86400000).toISOString();
  r = await start(null, { seed: async S => { await S.kvSet('session', { ...SESSION, expired: true }); await S.kvSet('firstOpened', Date.now() - 9 * 86400000); } });
  // age the unsynced entry
  await new Promise((res, rej) => { const q = r.w.indexedDB.open('daybook'); q.onsuccess = () => { const tx = q.result.transaction('entries', 'readwrite'); const st = tx.objectStore('entries'); const g = st.getAll(); g.onsuccess = () => g.result.forEach(e => { e.updated_at = old; st.put(e); }); tx.oncomplete = () => { q.result.close(); res(); }; tx.onerror = rej; }; });
  r.w.DaybookSafety.check(); await tick(150);
  ok(/1 entry has waited over a day to sync/.test(r.banner().textContent), 'an entry stuck on the device for over a day raises a warning on every tab');
  ok(/Weekly backup is due/.test(r.banner().textContent), 'no export for over a week raises the backup reminder');
  r.w.URL.createObjectURL = () => 'blob:x'; r.w.URL.revokeObjectURL = () => {};
  r.w.document.getElementById('exportBtn').click(); await tick(200);
  ok(!/Weekly backup is due/.test(r.banner().textContent) && /Exported 1 entries/.test(r.t('exportStatus')), 'exporting clears the reminder');

  /* ----- the worker updates itself ----- */
  function worker() {
    const L = {}; const posted = []; let updates = 0;
    const self = { location: { origin: 'https://example.test' }, addEventListener: (k, f) => { L[k] = f; },
      registration: { waiting: null, update: async () => { updates++; } }, clients: { claim() {} }, skipWaiting() { posted.push('skip'); } };
    vm.runInNewContext(shell, { self, caches: { match: async () => ({}), open: async () => ({}), keys: async () => [] }, URL, Request: function () {}, Response: {}, fetch: async () => ({}), Promise, console });
    const nav = () => { const waits = []; L.fetch({ request: { method: 'GET', mode: 'navigate', url: 'https://example.test/daybook/' }, respondWith() {}, waitUntil: p => waits.push(p) }); return Promise.all(waits); };
    return { self, L, posted, updates: () => updates, nav };
  }
  let sw = worker(); await sw.nav();
  ok(sw.updates() === 1, 'opening the app makes the worker look for a new version, with no help from the page');
  sw = worker(); const sent = []; sw.self.registration.waiting = { postMessage: m => sent.push(m) }; await sw.nav();
  ok(sent[0] === 'activate-update' && sw.updates() === 0, 'a downloaded version is told to take over the next time the app opens');
  sw.L.message({ data: 'activate-update' });
  ok(sw.posted[0] === 'skip', 'the new version takes over when told');

  // a broken publish (empty or missing files) must never be installed
  async function install(bad) {
    const L = {}; const putKeys = []; let dropped = false;
    const self = { location: { origin: 'https://example.test' }, addEventListener: (k, f) => { L[k] = f; }, registration: {}, clients: {} };
    const res = (ok, n) => ({ ok, clone: () => ({ arrayBuffer: async () => new ArrayBuffer(n) }) });
    vm.runInNewContext(shell, { self, URL, Promise, console, Error, Request: function (u) { this.url = u; },
      caches: { open: async () => ({ put: async k => { putKeys.push(k); } }), delete: async () => { dropped = true; }, keys: async () => [], match: async () => null },
      fetch: async r => r.url === bad.url ? res(bad.ok, bad.bytes) : res(true, 10) });
    let p; L.install({ waitUntil: x => { p = x; } });
    return p.then(() => ({ installed: true, putKeys, dropped }), () => ({ installed: false, putKeys, dropped }));
  }
  let ins = await install({ url: 'none' });
  ok(ins.installed && ins.putKeys.length === srcs.length + 7, 'a complete download installs (' + ins.putKeys.length + ' files)');
  ins = await install({ url: './js/app.js', ok: true, bytes: 0 });
  ok(!ins.installed && ins.dropped, 'an empty file from the server (the v0.4.9 publish fault) stops the install; the old version stays');
  ins = await install({ url: './', ok: true, bytes: 0 });
  ok(!ins.installed, 'an empty main page stops the install');
  ins = await install({ url: './js/boot.js', ok: false, bytes: 10 });
  ok(!ins.installed, 'a missing file stops the install');

  /* ----- the rescue page, with no app code at all ----- */
  async function rescue(idb, opts = {}) {
    const html = read('rescue.html');
    const inline = html.match(/<script>([\s\S]*?)<\/script>/)[1];
    const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''), { url: 'https://example.test/daybook/rescue.html', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window; w.indexedDB = idb; w.IDBKeyRange = IDBKeyRange; w.confirm = () => true;
    const calls = [];
    w.fetch = async (u, o) => { calls.push({ url: String(u), body: o.body, auth: o.headers.Authorization });
      if (/grant_type=refresh_token/.test(u)) return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok2', refresh_token: 'r2', expires_in: 3600, user: { id: 'u', email: 'a@b.c' } }) };
      if (/grant_type=password/.test(u)) return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok3', refresh_token: 'r3', expires_in: 3600, user: { id: opts.otherUser ? 'someone-else' : 'u', email: 'a@b.c' } }) };
      const rows = JSON.parse(o.body); return { ok: true, status: 201, text: async () => JSON.stringify(rows.filter(x => !(opts.reject || []).includes(x.id)).map(x => ({ id: x.id }))) }; };
    let exported = null;
    w.URL.createObjectURL = b => { exported = b; return 'blob:x'; }; w.URL.revokeObjectURL = () => {};
    const unreg = []; const deleted = [];
    Object.defineProperty(w.navigator, 'serviceWorker', { value: { getRegistrations: async () => [{ unregister: async () => { unreg.push(1); return true; } }] } });
    w.caches = { keys: async () => ['shell-0.4.6', 'guide-photos-1'], delete: async k => { deleted.push(k); return true; } };
    if (!opts.noConfig) w.DAYBOOK_CONFIG = { url: 'https://x.test', key: 'k' };
    w.eval(inline); await tick(150);
    const t = id => w.document.getElementById(id).textContent;
    return { w, t, calls, exported: () => exported, unreg, deleted, click: async id => { w.document.getElementById(id).click(); await tick(250); } };
  }
  let idb = new IDBFactory(); let S = seedWindow(idb);
  await S.kvSet('session', SESSION);
  const e1 = await S.saveEntry({ kind: 'weight', day: '2026-12-08', data: { lb: 194 } });
  await S.saveEntry({ kind: 'set', day: '2026-12-08', data: { reps: 8 } });
  await S.saveEntry({ kind: 'set', day: '2026-12-08', data: { reps: 9 } });
  const ids = (await S.allEntries()).map(e => e.id);
  let p = await rescue(idb);
  ok(p.t('nAll') === '3' && p.t('nDirty') === '3' && /a@b\.c/.test(p.t('who')), 'rescue page reads the device on its own: 3 entries, 3 not uploaded, who is signed in');
  await p.click('exportBtn');
  ok(p.exported() && /Exported 3 entries/.test(p.t('exportStatus')) && typeof (await S.kvGet('lastExport')) === 'number', 'rescue export makes a file with all 3 entries');
  await p.click('uploadBtn');
  ok(p.calls.length === 1 && p.calls[0].auth === 'Bearer tok' && JSON.parse(p.calls[0].body).length === 3 && /Uploaded 3 of 3/.test(p.t('uploadStatus')) && p.t('nDirty') === '0', 'rescue upload sends all 3 and marks them uploaded');
  ok((await S.dirtyCount()) === 0 && (await S.allEntries()).length === 3, 'the app agrees afterwards: nothing waiting, nothing lost');
  await p.click('reinstallBtn');
  ok(p.unreg.length === 1 && p.deleted.join() === 'shell-0.4.6' && (await S.allEntries()).length === 3, 'reinstall removes the stored app code only: entries and photos are kept');

  // expired token is renewed; rows the server refuses stay waiting
  idb = new IDBFactory(); S = seedWindow(idb);
  await S.kvSet('session', { ...SESSION, expires_at: Date.now() - 1000 });
  await S.saveEntry({ kind: 'set', day: '2026-12-08', data: { reps: 8 } }); await S.saveEntry({ kind: 'set', day: '2026-12-08', data: { reps: 9 } });
  const two = (await S.allEntries()).map(e => e.id);
  p = await rescue(idb, { reject: [two[0]] });
  await p.click('uploadBtn');
  ok(/refresh_token/.test(p.calls[0].url) && p.calls[1].auth === 'Bearer tok2' && (await S.getSession ? true : true) && (await S.kvGet('session')).refresh_token === 'r2', 'an expired sign-in is renewed and the new one is kept for the app');
  ok(/Uploaded 1 of 2/.test(p.t('uploadStatus')) && (await S.dirtyCount()) === 1, 'an entry the server did not store stays marked as waiting');

  // signed out: needs sign-in; a different account is refused
  idb = new IDBFactory(); S = seedWindow(idb);
  await S.kvSet('session', { ...SESSION, expired: true });
  await S.saveEntry({ kind: 'set', day: '2026-12-08', data: { reps: 8 } });
  p = await rescue(idb, { otherUser: true });
  await p.click('uploadBtn');
  ok(/Sign in above/.test(p.t('uploadStatus')) && p.calls.length === 0, 'expired sign-in: asks for sign-in before uploading');
  p.w.document.getElementById('email').value = 'a@b.c'; p.w.document.getElementById('password').value = 'pw';
  await p.click('uploadBtn');
  ok(/different account/.test(p.t('uploadStatus')) && (await S.dirtyCount()) === 1 && !p.calls.some(c => /rest\/v1/.test(c.url)), 'entries are never uploaded into a different account');
  p = await rescue(idb);
  p.w.document.getElementById('email').value = 'a@b.c'; p.w.document.getElementById('password').value = 'pw';
  await p.click('uploadBtn');
  ok(/Uploaded 1 of 1/.test(p.t('uploadStatus')), 'signing in on the rescue page with the same account uploads');

  // restore from an export file
  idb = new IDBFactory(); S = seedWindow(idb);
  await S.kvSet('session', SESSION);
  const keepNew = await S.saveEntry({ id: ids[0], kind: 'weight', day: '2026-12-08', data: { lb: 190 } });
  const exportFile = { exportedAt: 'x', app: 't', entries: [
    { id: ids[0], kind: 'weight', day: '2026-12-08', data: { lb: 194 }, updated_at: '2026-12-08T10:00:00.000Z', deleted: false, dirty: 0 },
    { id: ids[1], kind: 'set', day: '2026-12-08', data: { reps: 8 }, updated_at: '2026-12-08T10:00:00.000Z', deleted: false, dirty: 0 },
    { junk: true } ] };
  p = await rescue(idb);
  const input = p.w.document.getElementById('restoreFile');
  const file = new p.w.File([JSON.stringify(exportFile)], 'x.json', { type: 'application/json' });
  file.text = async () => JSON.stringify(exportFile);
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  Object.defineProperty(input, 'value', { set() {}, get() { return ''; }, configurable: true });
  input.dispatchEvent(new p.w.Event('change')); await tick(300);
  const after = await S.allEntries();
  ok(after.length === 2 && after.find(e => e.id === ids[0]).data.lb === 190 && after.find(e => e.id === ids[1]).dirty === 1 && /Restored 1 entries/.test(p.t('restoreStatus')), 'restore brings back the missing entry, keeps the newer one on the device, and queues it for upload');

  // no database on the device: the page says so and creates nothing
  idb = new IDBFactory();
  p = await rescue(idb);
  const names = await idb.databases();
  ok(/No Daybook data was found/.test(p.t('dbStatus')) && names.length === 0, 'on a device with no data the rescue page says so and creates nothing');
  p = await rescue(new IDBFactory(), { noConfig: true }); await p.click('uploadBtn');
  ok(/could not be loaded/.test(p.t('uploadStatus')), 'if the server address file is missing, upload says so instead of failing silently');

  /* ----- a missed day shows the lift that is owed ----- */
  const dom = new JSDOM('', { url: 'https://example.test/', runScripts: 'outside-only' }); dom.window.eval(read('js/plan.js'));
  const P = dom.window.Daybook.Plan;
  const idx = P.index([{ kind: 'session', day: '2026-12-07', data: { type: 'lift', session: 'lowerA' }, updated_at: 'a' }, { kind: 'session', day: '2026-12-11', data: { type: 'lift', session: 'upperA' }, updated_at: 'a' }]);
  const wk = P.buildWeek(plan, 1, idx, '2026-12-13');
  ok(wk.days[2].status === 'missed' && wk.days[2].session === 'lowerB' && /next lift you do is Lower B/.test(wk.days[2].note) && wk.days[2].title === 'Lift missed', 'Mon and Fri done, Wed missed: Wednesday now says the lift owed is Lower B, not Upper A');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
