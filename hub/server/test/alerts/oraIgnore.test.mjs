// Unit tests for the ORA ignore-list editor (Batch 78b, feature plan D13): lib/oraIgnore.js, the two repository additions in
// db/repositories/evt.js, services/oraIgnoreEditor.js (with a fake connection and a fake job queue) and the longer-string option of
// services/agentBus.js validateParams. Run: node --test test/alerts/oraIgnore.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
const ORA = 'data:text/javascript,' + encodeURIComponent('export default { NUMBER: 2010, STRING: 2001, CLOB: 2017, BIND_OUT: 3003 };');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(ORA)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
const L = await import('../../lib/oraIgnore.js');
const repo = await import('../../db/repositories/evt.js');
const SQL = await import('../../db/sql/evt.js');
const ASQL = await import('../../db/sql/act.js');
const svc = await import('../../services/oraIgnoreEditor.js');
const bus = await import('../../services/agentBus.js');

const R = (code, role, enabled = true, info = null) => ({ code, role, enabled, info });

test('a change is checked: real codes only, three roles, a short printable note; the last change to a rule wins', () => {
  assert.deepEqual(L.validateChanges([{ op: 'set', code: ' ora-12008 ', role: 'common', info: '  MV refresh\tnoise ' }]),
    [{ op: 'set', code: 'ORA-12008', role: 'COMMON', enabled: true, info: 'MV refresh noise' }]);
  assert.deepEqual(L.validateChanges([{ op: 'set', code: 'ORA-0', role: 'STANDBY', enabled: false }, { op: 'del', code: 'ORA-0', role: 'STANDBY' }]),
    [{ op: 'del', code: 'ORA-0', role: 'STANDBY' }]);
  for (const bad of [[], [{ op: 'set', code: 'ORA-12008;DROP', role: 'COMMON' }], [{ op: 'set', code: 'XYZ-1', role: 'COMMON' }], [{ op: 'set', code: 'ORA-1', role: 'BOTH' }],
    [{ op: 'nope', code: 'ORA-1', role: 'COMMON' }], [{ op: 'set', code: 'ORA-1', role: 'COMMON', info: 'x'.repeat(201) }], Array(201).fill({ op: 'del', code: 'ORA-1', role: 'COMMON' })])
    assert.throws(() => L.validateChanges(bad), (e) => e.status === 400);
});

test('the agent parameter is one compact line, and an over-long list is refused before anything is queued', () => {
  const s = L.encodeChanges([{ op: 'set', code: 'ORA-12008', role: 'COMMON', enabled: false, info: "it's \"noise\"" }, { op: 'del', code: 'TNS-12535', role: 'PRIMARY' }]);
  assert.equal(s, '[["s","ORA-12008","COMMON","N","it\'s \\"noise\\""],["d","TNS-12535","PRIMARY"]]');
  assert.ok(!/[\n\r]/.test(s));
  const many = Array.from({ length: 200 }, (_, i) => ({ op: 'set', code: 'ORA-' + (10000 + i), role: 'COMMON', enabled: true, info: 'n'.repeat(200) }));
  assert.throws(() => L.encodeChanges(many), /too many changes/);
});

test('preview, "make the same as", words and the compare view', () => {
  const a = [R('ORA-12008', 'COMMON'), R('TNS-12535', 'COMMON', true, 'timeouts'), R('ORA-2396', 'PRIMARY', false)];
  const b = [R('ORA-12008', 'COMMON'), R('TNS-12535', 'COMMON', true, 'old note'), R('ORA-0', 'STANDBY')];
  const d = L.diffToMatch(a, b);
  assert.deepEqual(d, [{ op: 'set', code: 'TNS-12535', role: 'COMMON', enabled: true, info: 'timeouts' }, { op: 'set', code: 'ORA-2396', role: 'PRIMARY', enabled: false, info: null },
    { op: 'del', code: 'ORA-0', role: 'STANDBY' }]);
  assert.deepEqual(L.applyChanges(b, d).map(L.ruleKey), L.sortRules(a.map((r) => ({ ...r }))).map(L.ruleKey));
  assert.deepEqual(L.diffToMatch(a, L.applyChanges(b, d)), []);
  assert.equal(L.summarize(d, b).text, '1 added, 1 changed, 1 removed');
  assert.equal(L.summarize([{ op: 'set', code: 'ORA-12008', role: 'COMMON', enabled: true, info: null }], b).text, 'already the same');
  const rows = L.compareRules([{ id: 1, name: 'APPDB1', rules: a }, { id: 2, name: 'APPDB2', rules: b }, { id: 3, name: 'APPDB3', rules: null }]);
  const t = rows.find((r) => r.code === 'TNS-12535');
  assert.equal(t.total, 2); assert.equal(t.have.length, 2); assert.equal(t.notes, 2);
  const p = rows.find((r) => r.code === 'ORA-2396');
  assert.deepEqual(p.missing, [{ id: 2, name: 'APPDB2' }]); assert.deepEqual(p.off, ['APPDB1']);
  assert.equal(L.compareLine(p), '1 of 2 · missing on APPDB2 · off on APPDB1');
  assert.deepEqual(rows.map((r) => r.role), ['COMMON', 'COMMON', 'PRIMARY', 'STANDBY']);
});

test('only a database with its own table, not a standby, can be written; PROD needs its name (or PROD for several)', () => {
  assert.deepEqual(L.writable({ ownTable: 'ADMINDBA.ORA_ERROR_IGNORE_LIST', role: 'PRIMARY' }), { ok: true, why: null });
  assert.equal(L.writable({ ownTable: 'ADMINDBA.ORA_ERROR_IGNORE_LIST', role: 'PHYSICAL STANDBY' }).ok, false);
  assert.equal(L.writable({ ownTable: null, rulesFrom: 'hub:APPDB1 (primary)' }).why, "uses APPDB1 (primary)'s list");
  assert.equal(L.writable({ ownTable: null }).why, 'no ignore table found on this database');
  assert.equal(L.prodWord([{ name: 'APPDB1', env: 'TEST' }]), null);
  assert.equal(L.prodWord([{ name: 'APPDB1', env: 'PROD' }, { name: 'APPDB2', env: 'TEST' }]), 'APPDB1');
  assert.equal(L.prodWord([{ name: 'APPDB1', env: 'PROD' }, { name: 'APPDB2', env: 'prod' }]), 'PROD');
});

// ---- repository ----
const ROW = (id, name, env, owner, table, rules, from, role) => [id, name, env, 'host' + id, owner, table, rules ? JSON.stringify(rules) : null, rules ? rules.length : null, null,
  new Date('2026-12-03T10:00:00Z'), from, role, 'READ WRITE'];
test('the overview maps each database; the table lookup gives owner / table or null', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.SELECT_IGNORE_OVERVIEW, [ROW(1, 'APPDB1', 'PROD', 'ADMINDBA', 'ORA_ERROR_IGNORE_LIST', [R('ORA-0', 'COMMON')], 'own:ADMINDBA.ORA_ERROR_IGNORE_LIST', 'PRIMARY'),
    ROW(2, 'APPDB1S', 'PROD', null, null, null, 'hub:APPDB1 (primary)', 'PHYSICAL STANDBY')]], [SQL.SELECT_IGNORE_TABLE_FOR_DB, [['DBADMIN', 'ORA_ERROR_IGNORE_LIST']]]])));
  const o = await repo.ignoreOverview(c);
  assert.equal(o[0].ownTable, 'ADMINDBA.ORA_ERROR_IGNORE_LIST'); assert.deepEqual(o[0].rules, [R('ORA-0', 'COMMON')]); assert.equal(o[0].readAt, '2026-12-03T10:00:00.000Z');
  assert.equal(o[1].ownTable, null); assert.equal(o[1].rules, null); assert.equal(o[1].role, 'PHYSICAL STANDBY');
  assert.deepEqual(c.calls[0].opts, { fetchInfo: { RULES: { type: 2001 } } });
  assert.deepEqual(await repo.ignoreTableFor(c, 9), { owner: 'DBADMIN', table: 'ORA_ERROR_IGNORE_LIST' });
  assert.equal(c.calls[1].binds.d, 9);
  assert.equal(await repo.ignoreTableFor(fakeConn(), 9), null);
});

// ---- service ----
const USER = { userId: 5, username: 'asha', envs: ['ALL'], perms: ['run.actions', 'view.details'] };
const TEST_ONLY = { userId: 6, username: 'ravi', envs: ['TEST'], perms: ['run.actions', 'view.details'] };
const FLEET = [
  ROW(1, 'APPDB1', 'PROD', 'ADMINDBA', 'ORA_ERROR_IGNORE_LIST', [R('ORA-12008', 'COMMON'), R('ORA-0', 'STANDBY')], 'own:ADMINDBA.ORA_ERROR_IGNORE_LIST', 'PRIMARY'),
  ROW(2, 'APPDB1S', 'PROD', null, null, null, 'hub:APPDB1 (primary)', 'PHYSICAL STANDBY'),
  ROW(3, 'APPDB4', 'TEST', 'DBADMIN', 'ORA_ERROR_IGNORE_LIST', [R('ORA-12008', 'COMMON', false)], 'own:DBADMIN.ORA_ERROR_IGNORE_LIST', 'PRIMARY'),
  ROW(4, 'APPDB7', 'TEST', 'DBADMIN', 'ORA_ERROR_IGNORE_LIST', [], 'own:DBADMIN.ORA_ERROR_IGNORE_LIST', 'PRIMARY'),
];
function harness(jobs) {
  const conn = fakeConn((sql, binds) => {
    if (sql === SQL.SELECT_IGNORE_OVERVIEW) return { rows: FLEET };
    if (sql === ASQL.WAIT_JOB_SELECT_RUN_LOG) return { rows: [jobs.status(binds.id)] };
    return { rows: [] };
  });
  const queued = []; let t = 0;
  const deps = { pool: async () => ({ getConnection: async () => conn }), wait: async (ms) => { t += ms; }, now: () => t, start: () => {},
    trigger: async (p, u) => { const r = jobs.trigger(p, u, queued.length); queued.push(p); return r; } };
  return { conn, queued, deps };
}
const OUT = (rules, applied) => 'x\n' + JSON.stringify({ ok: true, applied, before: 1, after: rules.length, rules });

test('the overview only shows the caller\'s environments, says which can be written, and compares the lists', async () => {
  const { deps, conn } = harness({});
  const rows = await repo.ignoreOverview(conn);
  assert.deepEqual(rows.filter((d) => bus.envScoped(TEST_ONLY, d.env)).map((d) => d.name), ['APPDB4', 'APPDB7']);
  await assert.rejects(svc.startApply({ changes: [{ op: 'del', code: 'ORA-0', role: 'COMMON' }], database_ids: [1] }, TEST_ONLY, deps), (e) => e.status === 404);
});

test('apply: refused for a standby, a source that is also a target, PROD without the typed name; nothing is queued', async () => {
  const { deps, queued } = harness({});
  const ch = [{ op: 'set', code: 'ORA-1555', role: 'COMMON' }];
  await assert.rejects(svc.startApply({ changes: ch, database_ids: [2] }, USER, deps), (e) => e.status === 409 && /APPDB1S: uses APPDB1/.test(e.message));
  await assert.rejects(svc.startApply({ changes: ch, database_ids: [1, 3] }, USER, deps), (e) => e.status === 428 && /type APPDB1/.test(e.message));
  await assert.rejects(svc.startApply({ changes: ch, database_ids: [] }, USER, deps), (e) => e.status === 400);
  await assert.rejects(svc.startApply({ source_id: 3, database_ids: [3, 4] }, USER, deps), /source cannot also be a target/);
  assert.equal(queued.length, 0);
});

test('apply runs each database in turn, waits while another write runs, and records a result per database', async () => {
  const st = { 1: ['RUNNING', 'COMPLETED'], 2: ['FAILED'] }; const seen = {};
  const jobs = {
    trigger: (p, u, i) => { if (p.databaseId === 3 && !seen.busy) { seen.busy = 1; throw Object.assign(new Error('a write action is already in progress for this server'), { status: 409 }); }
      return { job_id: p.databaseId === 3 ? 1 : 2 }; },
    status: (id) => { const q = st[id]; const s = q.length > 1 ? q.shift() : q[0]; return [s, s === 'COMPLETED' ? OUT([R('ORA-12008', 'COMMON'), R('ORA-1555', 'COMMON')], 1) : s === 'FAILED' ? 'out\n[error] ora_ignore_write: the database is PHYSICAL STANDBY / MOUNTED' : null]; },
  };
  const { deps, queued, conn } = harness(jobs);
  const r = await svc.startApply({ changes: [{ op: 'set', code: 'ora-1555', role: 'COMMON', info: 'snapshot too old on reports' }], database_ids: [3, 4, 1], prod_confirm: 'appdb1' }, USER, deps);
  assert.deepEqual(r.items.map((x) => [x.name, x.status, x.summary]), [['APPDB4', 'queued', '1 added'], ['APPDB7', 'queued', '1 added'], ['APPDB1', 'queued', '1 added']]);
  const run = svc._runs.get(r.id);
  await svc.runItems(run, USER, deps);
  assert.deepEqual(queued.map((p) => [p.databaseId, p.actionName]), [[3, 'ora_ignore_write'], [4, 'ora_ignore_write'], [1, 'ora_ignore_write']]);
  assert.equal(seen.busy, 1);   // the first try found another write running on that server: it waited and queued again
  assert.equal(queued[0].parameters.changes, '[["s","ORA-1555","COMMON","Y","snapshot too old on reports"]]');
  assert.deepEqual(Object.keys(queued[0].parameters), ['changes']);   // owner / table / dbsid are added by triggerAction from the registry
  const pub = svc.getRun(r.id, USER);
  assert.equal(pub.finished, true);
  assert.deepEqual(pub.items.map((x) => x.status), ['done', 'failed', 'failed']);
  assert.equal(pub.items[0].applied, 1); assert.equal(pub.items[0].rules_after.length, 2);
  assert.match(pub.items[1].error, /PHYSICAL STANDBY/);
  const merge = conn.calls.find((x) => x.sql === SQL.MERGE_ORA_IGNORE);
  assert.equal(merge.binds.d, 3); assert.equal(merge.binds.o, 'DBADMIN'); assert.equal(merge.binds.t, 'ORA_ERROR_IGNORE_LIST'); assert.equal(merge.binds.n, 2);
  assert.throws(() => svc.getRun(r.id, TEST_ONLY), (e) => e.status === 403);
  assert.throws(() => svc.getRun('rnope', USER), (e) => e.status === 404);
});

test('"make the same as" gives each target its own changes; a target already the same is not written', async () => {
  const { deps } = harness({});
  const r = await svc.startApply({ source_id: 1, database_ids: [3, 4], prod_confirm: undefined }, USER, deps);
  assert.deepEqual(r.items.map((x) => [x.name, x.changes, x.summary]), [['APPDB4', 2, '1 added, 1 changed'], ['APPDB7', 2, '2 added']]);
  const r2 = await svc.startApply({ source_id: 3, database_ids: [4] }, USER, deps);
  assert.equal(r2.items[0].summary, '1 added');
  const same = await svc.startApply({ changes: [{ op: 'set', code: 'ORA-12008', role: 'COMMON', enabled: false }], database_ids: [3] }, USER, deps);
  assert.deepEqual(same.items.map((x) => [x.status, x.summary]), [['same', 'already the same']]);
});

test('the agent output is read from its last JSON line; an [error] tail is not mistaken for it', () => {
  assert.deepEqual(svc.parseWriteOutput('noise\n{"ok":true,"applied":2}'), { ok: true, applied: 2 });
  assert.equal(svc.parseWriteOutput('[error] only an error'), null);
  assert.deepEqual(svc.parseWriteOutput('a\n{"ok":true}\n[error] boom'), { ok: true });
  assert.equal(svc.parseWriteOutput(''), null);
});

test('validateParams: a schema may allow a longer string with "max" (capped at 30000); 1000 stays the default', () => {
  const schema = JSON.stringify({ changes: { type: 'string', required: true, max: 30000 }, note: { type: 'string' } });
  assert.equal(bus.validateParams(schema, { changes: 'x'.repeat(29000) }, 'a').changes.length, 29000);
  assert.throws(() => bus.validateParams(schema, { changes: 'x'.repeat(30001) }, 'a'), /max 30000/);
  assert.throws(() => bus.validateParams(schema, { changes: 'ok', note: 'x'.repeat(1001) }, 'a'), /max 1000/);
  assert.throws(() => bus.validateParams(JSON.stringify({ c: { type: 'string', max: 99999999 } }), { c: 'x'.repeat(30001) }, 'a'), /max 30000/);
  assert.throws(() => bus.validateParams(schema, { changes: 'a\nb' }, 'a'), /control characters/);
});
