// Service test of the runbooks and "what fixed it" (services/runbooks.js, services/alertActions.js), Batch 79, through the REAL
// repositories with an in-memory database (nothing connects anywhere). Run: node --test test/alerts/knowledge.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const STUB = 'data:text/javascript,' + encodeURIComponent(
  "const ex = async (sql, binds) => globalThis.__kbDb(String(sql), binds || {});" +
  "const conn = () => ({ execute: ex, commit: async () => { globalThis.__kbCommits++; }, rollback: async () => {}, release: async () => {}, close: async () => {} });" +
  "export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003, createPool: async () => ({ getConnection: async () => conn(), close: async () => {} }), getConnection: async () => conn() };");
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(STUB)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
process.env.DBOPS_PASSWORD = process.env.DBOPS_PASSWORD || 'test-fake-database';
console.error = () => {};

const SRV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const imp = (p) => import(pathToFileURL(path.join(SRV, p)).href);
const KB = await imp('db/sql/kb.js'), ALR = await imp('db/sql/alr.js');
const rb = await imp('services/runbooks.js'), act = await imp('services/alertActions.js');

// ---- the fake database
const T = new Date('2026-12-05T10:00:00Z');
let migrated = true;
const db = { runbooks: [], hist: [], fixes: [], events: [] };
globalThis.__kbCommits = 0;
const alert = { id: 42, alert_key: 'disk:srv:7:/u01', kind: 'disk', sev: 'crit', peak_sev: 'crit', entity_type: 'SERVER', entity_id: 7, source: 'db-srv-07', host: 'db-srv-07',
  environment: 'PROD', msg: 'Filesystem /u01 at 96%', first_seen: T, resolved_at: null };
const alertRow = (a) => [a.id, a.alert_key, a.kind, a.sev, a.peak_sev, a.entity_type, a.entity_id, a.source, a.host, a.environment, a.msg, a.first_seen, a.first_seen, null, a.resolved_at, null, 0,
  'A', null, null, null, null, null, null, null];
const missing = () => { throw new Error('ORA-00942: table or view does not exist'); };
globalThis.__kbDb = async (sql, b) => {
  const kbSql = Object.values(KB).includes(sql);
  if (kbSql && !migrated) missing();
  switch (sql) {
    case KB.SELECT_RUNBOOKS: return { rows: db.runbooks.map((r) => [r.id, r.kind, r.environment, r.title, r.body, r.by, T]) };
    case KB.UPDATE_RUNBOOK: { const r = db.runbooks.find((x) => x.kind === b.k && (x.environment || '*') === (b.e || '*')); if (r) Object.assign(r, { title: b.t, body: b.b, by: b.u }); return { rowsAffected: r ? 1 : 0 }; }
    case KB.INSERT_RUNBOOK: db.runbooks.push({ id: db.runbooks.length + 1, kind: b.k, environment: b.e, title: b.t, body: b.b, by: b.u }); return { rowsAffected: 1 };
    case KB.DELETE_RUNBOOK: { const n = db.runbooks.length; db.runbooks = db.runbooks.filter((x) => !(x.kind === b.k && (x.environment || '*') === (b.e || '*'))); return { rowsAffected: n - db.runbooks.length }; }
    case KB.INSERT_RUNBOOK_HIST: db.hist.push({ ...b }); return { rowsAffected: 1 };
    case KB.SELECT_RUNBOOK_HIST: return { rows: db.hist.filter((h) => h.k === b.k).reverse().map((h, i) => [i + 1, h.k, h.e, h.a, h.t, h.b, h.u, T]) };
    case KB.INSERT_FIX: db.fixes.push({ ...b, id: db.fixes.length + 1 }); return { rowsAffected: 1 };
    case KB.SELECT_FIXES_OF_ALERT: return { rows: db.fixes.filter((f) => f.aid === b.id).map((f) => [f.id, f.aid, f.k, f.et, f.eid, f.env, f.src, f.msg, f.tx, f.sc, f.u, T, 1]) };
    case KB.SELECT_FIXES_FOR: return { rows: db.fixes.filter((f) => f.k === b.k).map((f) => [f.id, f.aid, f.k, f.et, f.eid, f.env, f.src, f.msg, f.tx, f.sc, f.u, T, f.et === b.et && f.eid === b.eid ? 1 : 0])
      .sort((x, y) => y[12] - x[12]).slice(0, 3) };
    case KB.SELECT_FIXES_BY_KIND: return { rows: db.fixes.filter((f) => f.k === b.k).map((f) => [f.id, f.aid, f.k, f.et, f.eid, f.env, f.src, f.msg, f.tx, f.sc, f.u, T, 0]) };
    case KB.SELECT_FIX_COUNTS: return { rows: [] };
    case ALR.SELECT_ALERT_BY_ID: return { rows: b.id === alert.id ? [alertRow(alert)] : [] };
    case ALR.INSERT_ALERT_EVENT: db.events.push({ ...b }); return { rowsAffected: 1 };
    case ALR.SELECT_ALERT_EVENTS: return { rows: db.events.filter((e) => e.id === b.id).map((e) => [T, e.u, e.a, e.t]) };
    default: return { rows: [], rowsAffected: 0 };
  }
};
const ann = { username: 'ann', envs: ['ALL'] }; const devOnly = { username: 'dev', envs: ['DEV'] };

test('the alert panel gets the starter until the team writes a runbook; the PROD one wins for PROD', async () => {
  let d = await act.alertDetail(42, ann);
  assert.equal(d.knowledge.ready, true); assert.equal(d.knowledge.runbook.starter, true); assert.equal(d.knowledge.runbook.title, 'Server filesystem full');
  assert.ok(d.knowledge.runbook.blocks.some((x) => x.type === 'step' && x.code.length));
  await rb.saveRunbook({ kind: 'disk', title: 'Disk (all)', body: '1. general step' }, ann);
  await rb.saveRunbook({ kind: 'disk', environment: 'PROD', title: 'Disk PROD', body: '1. Call the storage team\n$ df -h /u01\n2. Tell #dba' }, ann);
  d = await act.alertDetail(42, ann);
  assert.equal(d.knowledge.runbook.title, 'Disk PROD'); assert.equal(d.knowledge.runbook.starter, false);
  assert.deepEqual(d.knowledge.runbook.steps, ['1. Call the storage team', '2. Tell #dba']);
  assert.deepEqual(db.hist.map((h) => [h.k, h.e, h.a]), [['disk', null, 'SAVE'], ['disk', 'PROD', 'SAVE']]);
});

test('saving: an edit keeps the old text in history; bad input is refused; delete', async () => {
  const r = await rb.saveRunbook({ kind: 'disk', environment: 'PROD', title: 'Disk PROD', body: '1. Call storage, then extend' }, ann);
  assert.equal(r.result, 'updated'); assert.equal(r.detail.runbooks.find((x) => x.environment === 'PROD').body, '1. Call storage, then extend');
  assert.equal(r.detail.history.length, 3);
  await assert.rejects(rb.saveRunbook({ kind: 'disk', body: '$ sqlplus system/manager@db:1521/ORCL' }, ann), (e) => e.status === 400 && /password/.test(e.message));
  await assert.rejects(rb.saveRunbook({ kind: 'nope', body: '1. x' }, ann), (e) => e.status === 400);
  const del = await rb.deleteRunbook('disk', null, ann); assert.equal(del.ok, true);
  assert.deepEqual(db.runbooks.map((x) => x.environment), ['PROD']);
  await assert.rejects(rb.deleteRunbook('disk', null, ann), (e) => e.status === 404);
  await assert.rejects(rb.deleteRunbook('disk', 'QA', ann), (e) => e.status === 400);
  await assert.rejects(rb.runbookDetail('nope'), (e) => e.status === 404);
});

test('what fixed it: on the timeline, in the fixes, shown next time; scope and validation', async () => {
  const x = await rb.recordFix(42, { text: 'Removed 40 GB of old exports', script: '$ find /u01/exports -mtime +30 -delete' }, ann);
  assert.deepEqual(db.events.at(-1), { id: 42, u: 'ann', a: 'fix', t: 'Removed 40 GB of old exports (+ script)' });
  assert.equal(db.fixes[0].aid, 42); assert.equal(db.fixes[0].et, 'SERVER'); assert.equal(db.fixes[0].eid, 7); assert.equal(db.fixes[0].env, 'PROD');
  assert.equal(x.knowledge.own_fixes.length, 1); assert.equal(x.knowledge.fixes.length, 0, 'its own fix is not repeated as a "last time"');
  assert.equal(x.events.at(-1).action, 'fix');
  await assert.rejects(rb.recordFix(42, { text: 'ok' }, ann), (e) => e.status === 400);
  await assert.rejects(rb.recordFix(42, { text: 'used password=abc123 to log in' }, ann), (e) => e.status === 400);
  await assert.rejects(rb.recordFix(42, { text: 'cleaned up' }, devOnly), (e) => e.status === 403);
  await assert.rejects(rb.recordFix(99, { text: 'cleaned up' }, ann), (e) => e.status === 404);
  // a later alert of the same kind sees it as "the last time"
  const other = await rb.alertKnowledge({ execute: async (s, b) => globalThis.__kbDb(s, b) }, { id: 77, kind: 'disk', entity_type: 'SERVER', entity_id: 7, env: 'PROD' });
  assert.equal(other.fixes.length, 1); assert.equal(other.fixes[0].same_target, true); assert.equal(other.fixes[0].text, 'Removed 40 GB of old exports');
});

test('before migration 055: reads say not ready (the starter still shows), writes answer 409', async () => {
  migrated = false; rb.invalidateRunbooks();
  const d = await act.alertDetail(42, ann);
  assert.equal(d.knowledge.ready, false); assert.equal(d.knowledge.runbook.starter, true);
  assert.equal((await rb.listRunbooks()).ready, false);
  await assert.rejects(rb.saveRunbook({ kind: 'fra', body: '1. x' }, ann), (e) => e.status === 409 && /055/.test(e.message));
  await assert.rejects(rb.recordFix(42, { text: 'cleaned up' }, ann), (e) => e.status === 409);
  migrated = true; rb.invalidateRunbooks();
});
