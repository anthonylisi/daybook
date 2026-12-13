// A row another device was still saving when this one last synced must not be skipped for good.
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const { IDBFactory, IDBKeyRange } = require('fake-indexeddb');
const app = process.argv[2];
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
(async () => {
  const w = new JSDOM('', { url: 'https://example.test/daybook/', runScripts: 'outside-only' }).window;
  w.indexedDB = new IDBFactory(); w.IDBKeyRange = IDBKeyRange; w.DAYBOOK_CONFIG = { url: 'https://x.test', key: 'k' };
  const table = []; const asked = [];
  w.fetch = async (u, o) => {
    const url = new URL(u);
    if ((o.method || 'GET') === 'POST') return { ok: true, status: 201, text: async () => '[]' };
    const since = url.searchParams.get('synced_at').replace(/^gt\./, ''); asked.push(since);
    const offset = +url.searchParams.get('offset');
    const rows = table.filter(r => Date.parse(r.synced_at) > Date.parse(since)).sort((a, b) => a.synced_at < b.synced_at ? -1 : 1);
    return { ok: true, status: 200, text: async () => JSON.stringify(rows.slice(offset, offset + 500)) };
  };
  for (const f of ['js/db.js', 'js/cloud.js']) w.eval(fs.readFileSync(path.join(app, f), 'utf8'));
  const D = w.Daybook;
  await D.kvSet('session', { access_token: 't', refresh_token: 'r', expires_at: Date.now() + 3.6e6, user: { id: 'u', email: 'a@b.c' }, expired: false });
  const row = (id, at) => ({ id, kind: 'set', day: '2026-12-08', data: { n: 1 }, updated_at: at, deleted: false, synced_at: at });
  table.push(row('00000000-0000-4000-8000-000000000001', '2026-12-08T10:00:00.000000+00:00'));
  let r = await D.sync();
  ok(r.pulled === 1 && (await D.allEntries()).length === 1, 'first sync receives the one row');
  // another device's row lands with an EARLIER server time than the position this device already reached
  table.push(row('00000000-0000-4000-8000-000000000002', '2026-12-08T09:59:58.000000+00:00'));
  r = await D.sync();
  ok((await D.allEntries()).length === 2, 'the late row is picked up on the next sync instead of being skipped for good');
  ok(Date.parse('2026-12-08T10:00:00Z') - Date.parse(asked[1]) === 300000, 'each sync re-reads the five minutes before its last position');
  r = await D.sync();
  ok(r.pulled === 0 && (await D.allEntries()).length === 2 && (await D.kvGet('cursor')) === '2026-12-08T10:00:00.000000+00:00', 'rows read twice are not counted as new, and the position never moves backwards');
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
