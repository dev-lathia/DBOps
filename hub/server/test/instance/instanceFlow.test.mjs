// Service test of the start / stop buttons (services/instanceControl.js, Batch 81) through the REAL repositories and agentBus.triggerAction,
// with an in-memory database. Nothing connects anywhere: oracledb is stubbed. Run: node --test test/instance/instanceFlow.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const STUB = 'data:text/javascript,' + encodeURIComponent(
  "const ex = async (sql, binds) => globalThis.__icDb(String(sql), binds || {});" +
  "const conn = () => ({ execute: ex, commit: async () => {}, rollback: async () => {}, release: async () => {}, close: async () => {} });" +
  "export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003, CLOB: 2017, createPool: async () => ({ getConnection: async () => conn(), close: async () => {} }), getConnection: async () => conn() };");
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(STUB)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
process.env.DBOPS_PASSWORD = process.env.DBOPS_PASSWORD || 'test-fake-database';
console.error = () => {}; console.log = () => {};

const SRV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const imp = (p) => import(pathToFileURL(path.join(SRV, p)).href);
const IC = await imp('db/sql/ictl.js'), MNT = await imp('db/sql/mnt.js'), ACT = await imp('db/sql/act.js'), REG = await imp('db/sql/reg.js');
const svc = await imp('services/instanceControl.js');
const bus = await imp('services/agentBus.js');

// ---- the fake database
const DBS = { 10: { name: 'APPDB9', env: 'PROD', sid: 'APPDB9', type: 'ORACLE', srv: 3 }, 12: { name: 'FINDEV', env: 'DEV', sid: 'FINDEV', type: 'ORACLE', srv: 4 },
  20: { name: 'ATPX', env: 'DEV', sid: null, type: 'ATP', srv: 4 } };
const CAT = { instance_control: [31, 'WRITE', '{"op":{"type":"string","required":true},"shutdown_mode":{"type":"string","required":false},"dbsid":{"type":"string","required":false}}'],
  instance_state: [32, 'READ', '{"dbsid":{"type":"string","required":false}}'], startup_database: [7, 'WRITE', '{"dbsid":{"type":"string","required":true},"mode":{"type":"string","required":false}}'] };
let migrated = true; let busy = 0;
const st = { jobs: [], windows: [] };
globalThis.__icDb = async (sql, b) => {
  if (sql === IC.SELECT_DB) { const d = DBS[b.id]; return { rows: d ? [[b.id, d.name, d.env, d.sid, d.type, d.srv, 'host' + d.srv]] : [] }; }
  if (sql === IC.SELECT_SHUTDOWN_WINDOWS) return { rows: st.windows.filter((w) => w.scope_id === b.id && w.src === 'SHUTDOWN' && !w.ended).map((w) => [w.id]) };
  if (sql === MNT.INSERT_WINDOW) { if (!migrated && b.src === 'SHUTDOWN') throw new Error('ORA-02290: check constraint (MNT_WINDOWS_SOURCE_CK) violated');
    const id = st.windows.length + 1; st.windows.push({ id, scope_id: b.sid, src: b.src, reason: b.r, s: b.s, e: b.e, stat: b.stat }); return { outBinds: { id: [id] } }; }
  if (sql === MNT.END_WINDOW) { const w = st.windows.find((x) => x.id === b.id && !x.ended); if (w) w.ended = b.u; return { rowsAffected: w ? 1 : 0 }; }
  if (sql === REG.TRIGGER_ACTION_SELECT_DATABASES) { const d = DBS[b.id]; return { rows: d ? [[b.id, d.srv, d.env]] : [] }; }
  if (sql === REG.TRIGGER_ACTION_SELECT_SERVERS) return { rows: [[b.id, b.id === 3 ? 'PROD' : 'DEV']] };
  if (sql === REG.TRIGGER_ACTION_SELECT_DATABASES_3) { const d = DBS[b[0]]; return { rows: d ? [[d.sid, d.type]] : [] }; }
  if (sql === REG.TRIGGER_ACTION_SELECT_DATABASES_4) return { rows: Object.values(DBS).some((d) => d.srv === b.s && d.sid === b.x) ? [[1]] : [] };
  if (sql === REG.TRIGGER_ACTION_SELECT_SERVERS_2) return { rows: [['VERIFIED']] };
  if (sql === ACT.TRIGGER_ACTION_SELECT_CATALOG) { const c = CAT[b.n]; if (!c || (!migrated && b.n !== 'startup_database')) return { rows: [] }; return { rows: [[c[0], 1, c[1], 1, c[2]]] }; }
  if (sql === ACT.TRIGGER_ACTION_SELECT_RUN_LOG) return { rows: [[busy]] };
  if (/INSERT INTO dbops_admin\.act_run_log/i.test(sql)) { const id = 900 + st.jobs.length; st.jobs.push({ id, aid: b.aid, tt: b.tt, tid: b.tid, params: JSON.parse(b.params), status: 'PENDING', output: null }); return { outBinds: { rid: id } }; }
  if (sql === ACT.WAIT_JOB_SELECT_RUN_LOG) { const j = st.jobs.find((x) => x.id === b.id); return { rows: j ? [[j.status, j.output]] : [] }; }
  return { rows: [[0]] };
};
const ADMIN = { username: 'axar', roles: ['ADMIN'], perms: ['run.actions', 'manage.maintenance', 'view.details'], envs: ['ALL'] };
const USER = { username: 'priya', roles: ['USER'], perms: ['run.actions', 'view.details'], envs: ['DEV'] };
const last = () => st.jobs[st.jobs.length - 1];

test('a planned shutdown opens its window first, then queues instance_control with the SID from the registry', async () => {
  const r = await svc.control(12, { op: 'shutdown', mode: 'immediate', planned: { minutes: 60, reason: 'Patch 19.25' } }, ADMIN);
  assert.equal(r.command, 'SHUTDOWN IMMEDIATE');
  const w = st.windows[r.window_id - 1];
  assert.deepEqual([w.src, w.scope_id, w.stat, w.reason], ['SHUTDOWN', 12, 'CONFIRMED', 'Shutdown from DBOps (IMMEDIATE): Patch 19.25']);
  assert.equal(Math.round((w.e - w.s) / 60000), 60);
  assert.deepEqual([last().aid, last().tt, last().tid], [31, 'DATABASE', 12]);
  assert.deepEqual(last().params, { op: 'shutdown', shutdown_mode: 'immediate', dbsid: 'FINDEV' });
});

test('the generic action route cannot reach instance_control; the SID never comes from the caller', async () => {
  await assert.rejects(bus.triggerAction({ databaseId: 12, actionName: 'instance_control', parameters: { op: 'shutdown', shutdown_mode: 'abort' } }, ADMIN), (e) => e.status === 403);
  const t = await bus.triggerAction({ databaseId: 12, actionName: 'instance_state', parameters: { dbsid: 'OTHER' } }, USER);
  assert.equal(st.jobs.find((j) => j.id === t.job_id).params.dbsid, 'FINDEV', 'the registry SID replaces what was sent');
  await assert.rejects(bus.triggerAction({ databaseId: 12, actionName: 'instance_control', parameters: { op: 'shutdown', shutdown_mode: 'abort' }, internal: bus.INSTANCE_INTERNAL }, USER), /admins only/, 'ABORT for admins, also at queue time');
});

test('refusals: ABORT by a non-admin, PROD without the typed name, ATP, another environment, planned without the permission', async () => {
  const n = st.jobs.length; const nw = st.windows.length;
  await assert.rejects(svc.control(12, { op: 'shutdown', mode: 'abort', confirm_abort: true }, USER), (e) => e.status === 403);
  await assert.rejects(svc.control(10, { op: 'shutdown' }, ADMIN), /type its name \(APPDB9\)/);
  await assert.rejects(svc.control(20, { op: 'shutdown' }, ADMIN), /OCI console/);
  await assert.rejects(svc.control(10, { op: 'shutdown', confirm_name: 'APPDB9' }, USER), (e) => e.status === 403, 'PROD is outside priya\'s environments');
  await assert.rejects(svc.control(12, { op: 'shutdown', planned: { minutes: 30 } }, USER), /manage\.maintenance/);
  assert.deepEqual([st.jobs.length, st.windows.length], [n, nw], 'nothing queued, no window');
});

test('start goes through startup_database on the server with the mode', async () => {
  const r = await svc.control(10, { op: 'start', mode: 'mount', confirm_name: 'appdb9' }, ADMIN);
  assert.equal(r.command, 'STARTUP MOUNT');
  assert.deepEqual([last().aid, last().tt, last().tid, last().params], [7, 'SERVER', 3, { dbsid: 'APPDB9', mode: 'mount' }]);
});

test('if the job cannot be queued, the window just opened is ended again', async () => {
  busy = 1;
  await assert.rejects(svc.control(12, { op: 'shutdown', planned: { minutes: 30 } }, ADMIN), /already in progress/);
  busy = 0;
  const w = st.windows[st.windows.length - 1];
  assert.equal(w.ended, 'dbops', 'the database is still up: its alerts must not stay silenced');
});

test('afterwards: a failed shutdown ends its window; a successful open ends the SHUTDOWN windows', async () => {
  const r = await svc.control(12, { op: 'shutdown', planned: { minutes: 30 } }, ADMIN);
  const s1 = await svc.settle('shutdown', 12, r.window_id, { status: 'FAILED', data: { ok: false } });
  assert.deepEqual(s1, { what: 'end_this', ended: [r.window_id] });
  const r2 = await svc.control(12, { op: 'shutdown', planned: { minutes: 30 } }, ADMIN);
  assert.deepEqual(await svc.settle('shutdown', 12, r2.window_id, { status: 'COMPLETED', data: { ok: true } }), { what: 'keep', ended: [] });
  const s3 = await svc.settle('open', 12, null, { status: 'COMPLETED', data: { ok: true } });
  assert.equal(s3.what, 'end_shutdown_windows');
  assert.ok(s3.ended.includes(r2.window_id));
  assert.equal(st.windows.filter((w) => w.scope_id === 12 && w.src === 'SHUTDOWN' && !w.ended).length, 0, 'no SHUTDOWN window left running on FINDEV');
});

test('the live state comes from instance_state and offers the next steps', async () => {
  const p = svc.liveState(12, USER);
  await new Promise((r) => setTimeout(r, 30));
  const j = last(); j.status = 'COMPLETED'; j.output = 'x\n' + JSON.stringify({ ok: true, state: { status: 'MOUNTED', role: 'PHYSICAL STANDBY', sessions: 0 } });
  const out = await p;
  assert.deepEqual(out.steps, ['open_read_only', 'shutdown']);
  assert.equal(out.db.name, 'FINDEV');
});

test('before migration 057 the buttons say so', async () => {
  migrated = false;
  await assert.rejects(svc.control(12, { op: 'shutdown' }, ADMIN), /migration 057/);
  await assert.rejects(svc.control(12, { op: 'shutdown', planned: { minutes: 30 } }, ADMIN), /migration 057/);
  migrated = true;
});
