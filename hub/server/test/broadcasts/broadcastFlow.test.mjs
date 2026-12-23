// Service test of team broadcasts (services/broadcasts.js, Batch 80) through the REAL repositories with an in-memory database.
// Nothing connects anywhere: oracledb is stubbed, fetch is stubbed, and the Chat address is a fake one in a temp folder.
// Run: node --test test/broadcasts/broadcastFlow.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const STUB = 'data:text/javascript,' + encodeURIComponent(
  "const ex = async (sql, binds) => globalThis.__tbDb(String(sql), binds || {});" +
  "const conn = () => ({ execute: ex, commit: async () => {}, rollback: async () => {}, release: async () => {}, close: async () => {} });" +
  "export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003, createPool: async () => ({ getConnection: async () => conn(), close: async () => {} }), getConnection: async () => conn() };");
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(STUB)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
process.env.DBOPS_PASSWORD = process.env.DBOPS_PASSWORD || 'test-fake-database';
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'dbops-b80-'));
fs.writeFileSync(path.join(HOME, 'destinations.json'), JSON.stringify({ v: 1, enc: false, data: { 5: { url: 'https://chat.example.invalid/v1/spaces/FAKE/messages?key=FAKE' } } }));
process.env.DBOPS_NOTIFY_HOME = HOME; delete process.env.DBOPS_SECRET_KEY;
console.error = () => {};
const posts = []; globalThis.fetch = async (url, o) => { posts.push({ url: String(url), body: JSON.parse(o.body) }); return { ok: true, text: async () => '' }; };

const SRV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const imp = (p) => import(pathToFileURL(path.join(SRV, p)).href);
const TB = await imp('db/sql/tb.js'), SEC = await imp('db/sql/sec.js'), NTO = await imp('db/sql/nto.js');
const svc = await imp('services/broadcasts.js');

// ---- the fake database
const T0 = Date.parse('2026-12-05T10:00:00Z');
let migrated = true;
const db = { bc: [], rcpt: [], tpl: [{ id: 1, name: 'FYI', body: 'For your information: <what>.', spec: null, lvl: 'INFO', rn: 0, gc: 0, so: 30 }], deliveries: [] };
const USERS = [[1, 'axar', 'axar@example.test', 'ACTIVE', null], [2, 'ravi', 'ravi@example.test', 'ACTIVE', null], [3, 'priya', 'priya@example.test', 'ACTIVE', null], [4, 'gone', 'gone@example.test', 'DISABLED', null]];
const bcRow = (b) => [b.id, b.snd, b.body, b.lvl, b.rn, b.vid, b.vlab, b.et, b.eid, b.env, b.spec, b.gc, new Date(b.at), new Date(b.at + b.days * 864e5)];
const live = (b, all) => all === 1 || b.at + b.days * 864e5 > Date.now();
const missing = () => { throw new Error('ORA-00942: table or view does not exist'); };
globalThis.__tbDb = async (sql, b) => {
  if (Object.values(TB).includes(sql) && !migrated) missing();
  switch (sql) {
    case SEC.LIST_USERS_SELECT_USERS: return { rows: USERS };
    case NTO.SELECT_DESTINATIONS: return { rows: [[5, 'GCHAT', 'DBA room', 'https://chat…/FAKE', null, 1, 'ann', null, null, null]] };
    case NTO.SELECT_GROUPS: return { rows: [[10, 'PROD DBAs', '', 'ann', null, null, null]] };
    case NTO.SELECT_MEMBERS: return { rows: [[10, 'DEST', null, 5], [10, 'EMAIL', 'ravi@example.test', null], [10, 'EMAIL', 'priya@example.test', null]] };
    case NTO.INSERT_DELIVERY: db.deliveries.push({ ...b }); return { rowsAffected: 1 };
    case TB.INSERT_BROADCAST: { const id = db.bc.length + 1; db.bc.push({ ...b, id, at: T0 + id * 1000 }); return { outBinds: { id: [id] } }; }
    case TB.INSERT_RECIPIENT: db.rcpt.push({ id: b.id, u: b.u, seen: null, reply: null, rat: null }); return { rowsAffected: 1 };
    case TB.SELECT_RECEIVED: return { rows: db.rcpt.filter((r) => r.u === b.u).map((r) => [db.bc[r.id - 1], r]).filter(([x]) => live(x, b.all))
      .map(([x, r]) => [...bcRow(x), r.seen, r.reply, r.rat]).reverse() };
    case TB.SELECT_SENT: return { rows: db.bc.filter((x) => x.snd === b.u && live(x, b.all)).map((x) => { const rs = db.rcpt.filter((r) => r.id === x.id);
      return [...bcRow(x), rs.length, rs.filter((r) => r.seen).length, rs.filter((r) => r.rat).length]; }).reverse() };
    case TB.SELECT_BROADCAST: return { rows: db.bc[b.id - 1] ? [bcRow(db.bc[b.id - 1])] : [] };
    case TB.SELECT_RECIPIENTS: return { rows: db.rcpt.filter((r) => r.id === b.id).map((r) => [r.u, r.seen, r.reply, r.rat]) };
    case TB.IS_RECIPIENT: return { rows: [[db.rcpt.filter((r) => r.id === b.id && r.u === b.u).length]] };
    case TB.MARK_SEEN: { const r = db.rcpt.find((x) => x.id === b.id && x.u === b.u); if (r) r.seen = r.seen || new Date(); return { rowsAffected: r ? 1 : 0 }; }
    case TB.SET_REPLY: { const r = db.rcpt.find((x) => x.id === b.id && x.u === b.u); if (r) Object.assign(r, { reply: b.t, rat: new Date(), seen: r.seen || new Date() }); return { rowsAffected: r ? 1 : 0 }; }
    case TB.SELECT_TEMPLATES: return { rows: db.tpl.map((t) => [t.id, t.name, t.body, t.spec, t.lvl, t.rn, t.gc, t.so, 'DBOps', null]) };
    case TB.INSERT_TEMPLATE: if (db.tpl.some((t) => t.name.toUpperCase() === b.n.toUpperCase())) throw new Error('ORA-00001: unique constraint violated');
      db.tpl.push({ id: db.tpl.length + 1, name: b.n, body: b.b, spec: b.spec, lvl: b.lvl, rn: b.rn, gc: b.gc, so: b.so }); return { outBinds: { id: [db.tpl.length] } };
    case TB.DELETE_TEMPLATE: { const n = db.tpl.length; db.tpl = db.tpl.filter((t) => t.id !== b.id); return { rowsAffected: n - db.tpl.length }; }
    default: return { rows: [] };
  }
};
const axar = { username: 'axar', envs: ['ALL'] }, ravi = { username: 'ravi', envs: ['DEV'] }, priya = { username: 'priya', envs: ['PROD'] }, outsider = { username: 'zed', envs: ['DEV'] };

test('the composer sees names, groups (with who is in them and their Chat spaces), and templates — never an e-mail address', async () => {
  const d = await svc.directory(axar);
  assert.equal(d.ready, true); assert.equal(d.me, 'axar');
  assert.deepEqual(d.people, [{ name: 'ravi' }, { name: 'priya' }]);   // not the sender, not a disabled user
  assert.deepEqual(d.groups, [{ token: 'prod-dbas', name: 'PROD DBAs', people: ['priya', 'ravi'], chat: 1 }]);
  assert.equal(d.all, 2); assert.equal(d.templates[0].name, 'FYI');
  assert.doesNotMatch(JSON.stringify(d), /@example\.test|chat\.example/);
});

test('send to a group + Chat: everyone in it gets it, the Chat space gets one card, the delivery is logged', async () => {
  const r = await svc.sendBroadcast({ body: '@prod-dbas FRA on PRODCDB at 91% — what is filling it?', level: 'IMPORTANT', reply_needed: true, gchat: true,
    view: { id: 'db-12', label: 'PRODCDB › Backups', entity_type: 'DATABASE', entity_id: 12, environment: 'PROD', path: '/db/12/backups' } }, axar);
  assert.deepEqual({ ok: r.ok, id: r.id, reached: r.reached, sent: r.chat.sent }, { ok: true, id: 1, reached: 2, sent: 1 });
  assert.equal(posts.length, 1); assert.equal(posts[0].body.text, '[IMPORTANT] Message from axar');
  assert.equal(db.deliveries.length, 1); assert.equal(db.deliveries[0].ev, 'broadcast'); assert.equal(db.deliveries[0].st, 'SENT');
  assert.doesNotMatch(db.deliveries[0].tg, /key=FAKE/);   // the log shows the masked address only
  await assert.rejects(svc.sendBroadcast({ body: '@nobody hi' }, axar), (e) => e.status === 400 && /Nobody is called @nobody/.test(e.message));
});

test('the bell and the banner: unseen and Important for the recipient; "no access" outside their environment; Seen; reply', async () => {
  let inb = await svc.inbox(ravi);
  assert.equal(inb.unseen, 1); assert.deepEqual(inb.important, [1]); assert.equal(inb.received[0].view_ok, false);   // ravi only sees DEV
  assert.equal((await svc.inbox(priya)).received[0].view_ok, true);
  await svc.markSeen(1, priya);
  const d = await svc.reply(1, 'archivelogs from the night batch — backed up and deleted', ravi);
  assert.equal(d.recipients.find((x) => x.user === 'ravi').reply_text, 'archivelogs from the night batch — backed up and deleted');
  inb = await svc.inbox(ravi); assert.equal(inb.unseen, 0); assert.deepEqual(inb.important, []);
  const mine = await svc.inbox(axar);
  assert.deepEqual(mine.sent[0].counts, { all: 2, seen: 2, replied: 1 });
  await assert.rejects(svc.broadcastDetail(1, outsider), (e) => e.status === 404);   // only the sender and the recipients see it
  await assert.rejects(svc.markSeen(1, outsider), (e) => e.status === 404);
  await assert.rejects(svc.reply(1, '', ravi), (e) => e.status === 400);
});

test('history: what I sent or received, searchable; templates: admins add, a duplicate name is refused', async () => {
  await svc.sendBroadcast({ body: '@ravi FYI the patch window moved to Sunday' }, axar);
  assert.equal((await svc.history(ravi, '')).items.length, 2);
  assert.deepEqual((await svc.history(ravi, 'sunday patch')).items.map((x) => x.id), [2]);
  assert.equal((await svc.history(priya, 'sunday')).items.length, 0);
  assert.equal((await svc.history(axar, 'fra')).items[0].box, 'sent');
  const t = await svc.saveTemplate(null, { name: 'Change window', body: 'Planned work on <what>.', rcpt_spec: '@all', level: 'IMPORTANT' }, axar);
  assert.equal(t.templates.length, 2);
  await assert.rejects(svc.saveTemplate(null, { name: 'change WINDOW', body: 'x' }, axar), (e) => e.status === 409);
  assert.equal((await svc.deleteTemplate(t.id, axar)).templates.length, 1);
});

test('before migration 056: reads say not ready, writes say what to do', async () => {
  migrated = false;
  try {
    assert.equal((await svc.inbox(ravi)).ready, false);
    assert.equal((await svc.directory(axar)).ready, false);
    await assert.rejects(svc.sendBroadcast({ body: '@ravi hi' }, axar), (e) => e.status === 409 && /migration 056/.test(e.message));
  } finally { migrated = true; fs.rmSync(HOME, { recursive: true, force: true }); }
});
