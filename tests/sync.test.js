// Runs the real db.js and cloud.js for two pretend devices against a pretend server.
const fs = require('fs'), vm = require('vm'), path = require('path');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const app = process.argv[2];
const src = f => fs.readFileSync(path.join(app, f), 'utf8');

// ---- pretend server: one table, same rules as setup.sql ----
const table = new Map(); let clock = 1000; let online = true; let tokenOk = true;
const stamp = () => new Date(Date.UTC(2026, 11, 6) + (clock++)).toISOString().replace('Z', '000+00:00');
async function fakeFetch(url, opt = {}) {
  if (!online) throw new TypeError('offline');
  const u = new URL(url); const h = opt.headers || {}; const body = opt.body ? JSON.parse(opt.body) : null;
  const reply = (status, json) => ({ ok: status < 300, status, text: async () => json === undefined ? '' : JSON.stringify(json) });
  if (u.pathname === '/auth/v1/token') {
    if (u.searchParams.get('grant_type') === 'password')
      return body.password === 'right' ? reply(200, { access_token: 'tok', refresh_token: 'r1', expires_in: 3600, user: { id: 'u1', email: body.email } })
                                       : reply(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    return tokenOk ? reply(200, { access_token: 'tok', refresh_token: 'r2', expires_in: 3600, user: { id: 'u1', email: 'a@b.c' } }) : reply(400, { msg: 'bad refresh' });
  }
  if (u.pathname === '/auth/v1/logout') return reply(204);
  if (u.pathname === '/rest/v1/entries') {
    if (h.Authorization !== 'Bearer tok') return reply(401, { message: 'permission denied' });
    if (opt.method === 'POST') {
      const stored = [];
      for (const row0 of body) {
        const row = { ...row0 };
        if (Date.parse(row.updated_at) > Date.now()) row.updated_at = new Date().toISOString();   // trigger: no future stamps
        const old = table.get(row.id);
        if (old && Date.parse(row.updated_at) < Date.parse(old.updated_at)) continue;   // trigger: older copy ignored
        table.set(row.id, { ...row, synced_at: stamp() }); stored.push({ id: row.id });
      }
      return /return=representation/.test(h.Prefer || '') ? reply(201, stored) : reply(201);
    }
    if (u.searchParams.get('id')) {
      const ids = u.searchParams.get('id').replace(/^in\.\(|\)$/g, '').split(',');
      return reply(200, ids.map(i => table.get(i)).filter(Boolean));
    }
    const since = u.searchParams.get('synced_at').replace(/^gt\./, '');
    const limit = +u.searchParams.get('limit'), offset = +u.searchParams.get('offset');
    const rows = [...table.values()].filter(r => r.synced_at > since).sort((a, b) => a.synced_at < b.synced_at ? -1 : 1);
    return reply(200, rows.slice(offset, offset + limit));
  }
  return reply(404, {});
}

function device(clockOffset = 0) {
  class SkewDate extends Date { constructor(...a) { if (a.length) super(...a); else super(Date.now() + clockOffset); } static now() { return Date.now() + clockOffset; } }
  const ctx = { indexedDB: new IDBFactory(), IDBKeyRange, fetch: fakeFetch, crypto: globalThis.crypto, URL, Date: SkewDate, Promise, console,
    CustomEvent: class { constructor(t) { this.type = t; } }, document: { dispatchEvent() {} },
    DAYBOOK_CONFIG: { url: 'https://x.test', key: 'k' } };
  ctx.self = ctx; vm.createContext(ctx);
  vm.runInContext(src('js/db.js'), ctx); vm.runInContext(src('js/cloud.js'), ctx);
  return ctx.Daybook;
}
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const phone = device(), desk = device();
  try { await phone.signIn('a@b.c', 'wrong'); ok(false, 'wrong password rejected'); } catch (e) { ok(e.name === 'AuthError', 'wrong password rejected'); }
  try { await phone.sync(); ok(false, 'sync refused when signed out'); } catch (e) { ok(e.name === 'AuthError', 'sync refused when signed out'); }
  await phone.signIn('a@b.c', 'right'); await desk.signIn('a@b.c', 'right');

  const n1 = await phone.saveEntry({ kind: 'test-note', data: { text: 'from phone' } });
  ok(await phone.dirtyCount() === 1, 'new entry waits to sync');
  let r = await phone.sync(); ok(r.pushed === 1 && await phone.dirtyCount() === 0, 'phone uploads it and clears the mark');
  r = await desk.sync(); const got = await desk.entriesByKind('test-note');
  ok(got.length === 1 && got[0].data.text === 'from phone' && got[0].dirty === 0, 'desktop receives the note');
  r = await desk.sync(); ok(r.pulled === 0, 'second sync receives nothing new');
  await phone.sync(); await phone.sync(); ok(table.size === 1, 'resending never duplicates');

  // offline save, then reconnect
  online = false;
  await phone.saveEntry({ kind: 'test-note', data: { text: 'offline note' } });
  try { await phone.sync(); ok(false, 'offline sync reports no connection'); } catch (e) { ok(e.name === 'NetError', 'offline sync reports no connection'); }
  ok(await phone.dirtyCount() === 1, 'offline entry stays queued');
  online = true; await phone.sync(); await desk.sync();
  ok((await desk.entriesByKind('test-note')).length === 2, 'queued entry arrives after reconnecting');

  // conflict: both edit the same entry; the later edit wins on both devices
  await desk.saveEntry({ id: n1.id, kind: 'test-note', day: n1.day, data: { text: 'desk edit (older)' } });
  await wait(15);
  await phone.saveEntry({ id: n1.id, kind: 'test-note', day: n1.day, data: { text: 'phone edit (newer)' } });
  await phone.sync(); await desk.sync(); await phone.sync(); await desk.sync();
  const p = (await phone.entriesByKind('test-note')).find(e => e.id === n1.id), d = (await desk.entriesByKind('test-note')).find(e => e.id === n1.id);
  ok(p.data.text === 'phone edit (newer)' && d.data.text === 'phone edit (newer)' && table.get(n1.id).data.text === 'phone edit (newer)', 'latest edit wins everywhere');
  ok(await desk.dirtyCount() === 0 && await phone.dirtyCount() === 0, 'nothing left waiting after the conflict');

  // deletion travels
  await phone.saveEntry({ id: n1.id, kind: 'test-note', day: n1.day, data: p.data, deleted: true });
  await phone.sync(); await desk.sync();
  ok(!(await desk.entriesByKind('test-note')).some(e => e.id === n1.id), 'a deletion reaches the other device');

  // wiped phone: a fresh device signs in and gets everything back
  const wiped = device(); await wiped.signIn('a@b.c', 'right'); await wiped.sync();
  ok((await wiped.entriesByKind('test-note')).length === 1, 'a wiped device restores from the server');

  // many entries (paging)
  for (let i = 0; i < 1203; i++) await phone.saveEntry({ kind: 'bulk', data: { i } });
  r = await phone.sync(); ok(r.pushed === 1203, 'uploads 1,203 entries in pages (' + r.pushed + ')');
  r = await desk.sync(); ok((await desk.entriesByKind('bulk')).length === 1203, 'downloads 1,203 entries in pages');

  // ---- clocks that are wrong ----
  const HOUR = 3600000;
  // a device running an hour slow edits an entry it has already received: the edit must still count
  const slow = device(-HOUR); await slow.signIn('a@b.c', 'right'); await slow.sync();
  const target = (await slow.entriesByKind('test-note'))[0];
  await slow.saveEntry({ id: target.id, kind: 'test-note', day: target.day, data: { text: 'slow clock edit' } });
  r = await slow.sync(); await desk.sync();
  ok(table.get(target.id).data.text === 'slow clock edit' && (await desk.entriesByKind('test-note')).find(e => e.id === target.id).data.text === 'slow clock edit', 'an edit from a slow-clock device still wins');
  // the slow device edits a stale copy while the server already holds a newer one: it must adopt the server copy, not pretend it synced
  await phone.sync();
  await wait(5); await phone.saveEntry({ id: target.id, kind: 'test-note', day: target.day, data: { text: 'phone newer' } }); await phone.sync();
  await slow.saveEntry({ id: target.id, kind: 'test-note', day: target.day, data: { text: 'slow stale edit' } });
  await slow.sync();
  const sl = (await slow.entriesByKind('test-note')).find(e => e.id === target.id);
  ok(table.get(target.id).data.text === 'phone newer' && sl.data.text === 'phone newer' && sl.dirty === 0, 'a losing edit is replaced by the server copy instead of silently diverging');
  // a device running an hour fast saves; a correct-clock device must still be able to edit afterwards
  const fast = device(HOUR); await fast.signIn('a@b.c', 'right'); await fast.sync();
  const f1 = await fast.saveEntry({ kind: 'test-note', data: { text: 'from the future' } }); await fast.sync();
  ok(Date.parse(table.get(f1.id).updated_at) <= Date.now() + 1000, 'a future timestamp is capped on the server');
  await desk.sync(); await wait(5);
  await desk.saveEntry({ id: f1.id, kind: 'test-note', day: f1.day, data: { text: 'corrected later' } }); await desk.sync();
  await fast.sync();
  ok(table.get(f1.id).data.text === 'corrected later' && (await fast.entriesByKind('test-note')).find(e => e.id === f1.id).data.text === 'corrected later', 'a later correct edit beats the fast-clock entry everywhere');

  // sign-out during a sync must not leave entries or a sync position behind
  const racer = device(); await racer.signIn('a@b.c', 'right');
  const inflight = racer.sync(); await racer.signOut(); await inflight.catch(() => {});
  ok(!(await racer.getSession()) && (await racer.allEntries()).length === 0 && !(await racer.kvGet('cursor')), 'signing out mid-sync leaves nothing behind');
  await racer.signIn('a@b.c', 'right'); await racer.sync();
  ok((await racer.allEntries()).length === table.size - [...table.values()].filter(x => x.deleted).length, 'signing back in restores the full history');

  // expired session that cannot renew: entries stay, sync asks for sign-in
  const s = await phone.getSession(); s.expires_at = Date.now() - 1; await phone.kvSet('session', s); tokenOk = false;
  await phone.saveEntry({ kind: 'test-note', data: { text: 'while expired' } });
  try { await phone.sync(); ok(false, 'expired session asks for sign-in'); } catch (e) { ok(e.name === 'AuthError', 'expired session asks for sign-in'); }
  ok(await phone.dirtyCount() === 1 && (await phone.getSession()).expired === true, 'entry kept while signed out');
  tokenOk = true; await phone.signIn('a@b.c', 'right'); r = await phone.sync();
  ok(r.pushed === 1, 'entry uploads after signing in again');

  await phone.signOut(); ok(!(await phone.getSession()) && (await phone.entriesByKind('bulk')).length === 0, 'sign-out clears the device');
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
