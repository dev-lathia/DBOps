// Flow test (Batch 79): the REAL evaluator (services/alerts.js evaluateLive) raises the forecast and the DBOps-itself alerts from
// what the repositories read, and reports their families as evaluated only when every part could be read. In-memory database.
// Run: node --test test/alerts/intelFlow.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const STUB = 'data:text/javascript,' + encodeURIComponent(
  "const ex = async (sql, binds) => globalThis.__intelDb(String(sql), binds || {});" +
  "const conn = () => ({ execute: ex, commit: async () => {}, rollback: async () => {}, release: async () => {}, close: async () => {} });" +
  "export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003, createPool: async () => ({ getConnection: async () => conn(), close: async () => {} }), getConnection: async () => conn() };");
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(STUB)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
process.env.DBOPS_PASSWORD = process.env.DBOPS_PASSWORD || 'test-fake-database';
console.error = () => {}; console.warn = () => {};

const SRV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const imp = (p) => import(pathToFileURL(path.join(SRV, p)).href);
const REG = await imp('db/sql/reg.js'), MET = await imp('db/sql/met.js'), INTEL = await imp('db/sql/intel.js'), NTO = await imp('db/sql/nto.js');
const alerts = await imp('services/alerts.js'), intel = await imp('services/intelligence.js');
const { effectiveThresholds, withEnvironments } = await imp('config/alertThresholds.js');

const day = (n) => new Date(Date.now() - n * 86400000);
const world = { failSpace: false };
globalThis.__intelDb = async (sql) => {
  if (sql === REG.BUILD_ALERTS_SELECT_DATABASES) return { rows: [[3, 'ORDERS', 'PROD', 'h3', 'OK', 'OPEN', 'READ WRITE', null, null, new Date(), 'PRIMARY', 10]] };
  if (sql === REG.BUILD_ALERTS_SELECT_SERVERS) return { rows: [[7, 'db-srv-07', 'TEST', 'VERIFIED', 'OK', 40, 50, 10, 20]] };
  if (sql === MET.selectCapacityGrowthView(false)) return { rows: [[3, 'USERS', 80, 2, 10, 30, 3, new Date(Date.now() + 1.5 * 86400000)]] };
  if (sql === INTEL.FRA_DAILY_PEAKS) return { rows: [] };
  if (sql === INTEL.DISK_DAILY_PEAKS) return { rows: [3, 2, 1, 0].map((n, i) => [7, day(n), 40, 60 + i * 8]) };   // /u01 +8 %/day from 84 -> 2 days
  if (sql === INTEL.SELECT_DBOPS_SPACE) { if (world.failSpace) throw new Error('ORA-00942: table or view does not exist'); return { rows: [['DBOPS_DATA', 960, 1000, 96, 'tablespace']] }; }
  if (sql === INTEL.SELECT_MAINT_JOB) return { rows: [['DBOPS_MAINT_HOURLY', 'TRUE', 'SCHEDULED', new Date(), new Date(), 0, 'SUCCEEDED']] };
  if (sql === INTEL.MAINT_LOG_LAST) return { rows: [[new Date()]] };
  if (sql === NTO.LAST_RESULTS || sql === NTO.SELECT_DESTINATIONS) return { rows: [] };
  if (/cur_server_status|cur_db_status/i.test(sql) && /COUNT/i.test(sql)) return { rows: [[new Date(), 1, 1]] };   // collectors: everybody reports
  return { rows: [] };
};
const t = withEnvironments(effectiveThresholds({}), {});
const conn = { execute: async (s, b) => globalThis.__intelDb(String(s), b || {}) };

test('forecast + DBOps itself through the real evaluator', async () => {
  intel._resetForecastCache();
  const { alerts: out, meta } = await alerts.evaluateLive(conn, t);
  const mine = out.filter((a) => a.kind === 'forecast' || a.kind === 'dbops_health').map((a) => [a.key, a.sev]);
  assert.deepEqual(mine, [['forecast:db:3:ts:USERS', 'crit'], ['forecast:srv:7:/u01', 'crit'], ['dbops_health:space:DBOPS_DATA', 'crit']]);
  assert.ok(meta.evaluated.has('forecast')); assert.ok(meta.evaluated.has('dbops'));
});

test('a part that cannot be read: its family is not evaluated (its open alerts are held, not resolved)', async () => {
  world.failSpace = true;
  const { alerts: out, meta } = await alerts.evaluateLive(conn, t);
  assert.equal(out.some((a) => a.key === 'dbops_health:space:DBOPS_DATA'), false);
  assert.equal(meta.evaluated.has('dbops'), false); assert.ok(meta.evaluated.has('forecast'));
  world.failSpace = false;
});
