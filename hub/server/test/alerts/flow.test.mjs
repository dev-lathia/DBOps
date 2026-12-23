// Flow test of the alert lifecycle through the REAL hub code (services/alerts.js -> services/alertLifecycle.js ->
// db/repositories/alr.js), Batch 54. Run: node --test test/alerts/flow.test.mjs
// The database driver is replaced by an in-memory fake (nothing connects anywhere):
//   * ALR_ALERTS and CFG_ALERT_THRESHOLDS behave like tables, with a test clock for SYSTIMESTAMP;
//   * the telemetry the alert checks read (databases, tablespaces, servers, backups …) comes from `world`, set per step.
// Each step moves the clock and runs one evaluation, exactly as the hub's sweep does every 60 s.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const STUB = 'data:text/javascript,' + encodeURIComponent(
  "const ex = async (sql, binds) => globalThis.__fakeDb(String(sql), binds || {});" +
  "const conn = () => ({ execute: ex, commit: async () => {}, rollback: async () => {}, release: async () => {}, close: async () => {} });" +
  "export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003, createPool: async () => ({ getConnection: async () => conn(), close: async () => {} }), getConnection: async () => conn() };");
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(STUB)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
process.env.DBOPS_PASSWORD = process.env.DBOPS_PASSWORD || 'test-fake-database';
console.error = () => {}; console.log = () => {};

const SRV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const imp = (p) => import(pathToFileURL(path.join(SRV, p)).href);
const ALR = await imp('db/sql/alr.js'), CFG = await imp('db/sql/cfg.js'), CUR = await imp('db/sql/cur.js'), REG = await imp('db/sql/reg.js');
const alerts = await imp('services/alerts.js'), life = await imp('services/alertLifecycle.js');

// ---- the fake database
let now = Date.parse('2026-11-26T10:00:00Z');
const MIN = 60e3;
const rows = []; let nextId = 1; const thr = new Map();
const world = { dbs: [], ts: [], servers: [], rman: null, throwRman: false };
const COLS = (r) => [r.id, r.alert_key, r.kind, r.sev, r.peak_sev, r.entity_type, r.entity_id, r.source, r.host, r.environment, r.msg, r.first_seen, r.last_seen, r.clear_since, r.resolved_at, r.resolve_note, r.reopen_count];
const D = () => new Date(now);
const set = (r, b) => Object.assign(r, { kind: b.kind, sev: b.sev, peak_sev: b.peak, source: b.src, host: b.host, environment: b.env, msg: b.msg, last_seen: D() });
const open = () => rows.filter((r) => !r.resolved_at);
globalThis.__fakeDb = async (sql, b) => {
  const one = (r) => ({ rows: [], rowsAffected: r ? 1 : 0 });
  switch (sql) {
    case ALR.SELECT_OPEN_ALERTS: return { rows: open().map(COLS) };
    case ALR.SELECT_RECENTLY_RESOLVED: return { rows: rows.filter((r) => r.resolved_at && r.resolved_at >= now - b.m * MIN).sort((x, y) => y.resolved_at - x.resolved_at).map(COLS) };
    case ALR.SELECT_RESOLVED: return { rows: rows.filter((r) => r.resolved_at && r.resolved_at >= now - b.d * 1440 * MIN).sort((x, y) => y.resolved_at - x.resolved_at).slice(0, 200).map(COLS) };
    case ALR.INSERT_ALERT: {
      if (open().some((r) => r.alert_key === b.k)) throw new Error('ORA-00001: unique constraint (ALR_ALERTS_OPEN_UX) violated');
      rows.push({ id: nextId++, alert_key: b.k, kind: b.kind, sev: b.sev, peak_sev: b.peak, entity_type: b.et, entity_id: b.eid, source: b.src, host: b.host, environment: b.env, msg: b.msg,
        first_seen: D(), last_seen: D(), clear_since: null, resolved_at: null, resolve_note: null, reopen_count: 0 });
      return one(true);
    }
    case ALR.UPDATE_ALERT_SEEN: { const r = open().find((x) => x.id === b.id); if (r) { set(r, b); r.clear_since = null; } return one(r); }
    case ALR.UPDATE_ALERT_CLEARING: { const r = open().find((x) => x.id === b.id && !x.clear_since); if (r) r.clear_since = D(); return one(r); }
    case ALR.UPDATE_ALERT_RESOLVE_IF_CLEAR: { const r = open().find((x) => x.id === b.id && x.clear_since && x.clear_since <= now - b.m * MIN); if (r) Object.assign(r, { resolved_at: D(), resolve_note: 'cleared' }); return one(r); }
    case ALR.UPDATE_ALERT_RESOLVE_NOW: { const r = open().find((x) => x.id === b.id); if (r) Object.assign(r, { resolved_at: D(), resolve_note: b.note }); return one(r); }
    case ALR.UPDATE_ALERT_REOPEN: { const r = rows.find((x) => x.id === b.id && x.resolved_at); if (r) { set(r, b); Object.assign(r, { resolved_at: null, resolve_note: null, clear_since: null, reopen_count: r.reopen_count + 1 }); } return one(r); }
    case CFG.SELECT_ALERT_THRESHOLDS: return { rows: [...thr].map(([k, v]) => [k, v, D(), 'ann']) };
    case CFG.MERGE_ALERT_THRESHOLD: thr.set(b.k, b.v); return one(true);
    case CFG.DELETE_ALERT_THRESHOLD: return one(thr.delete(b.k));
    case REG.BUILD_ALERTS_SELECT_DATABASES: return { rows: world.dbs };
    case CUR.BUILD_ALERTS_SELECT_TABLESPACE_STATUS: return { rows: world.ts.filter((r) => r[5] >= b.w) };
    case REG.BUILD_ALERTS_SELECT_SERVERS: return { rows: world.servers };
    case CUR.BUILD_ALERTS_SELECT_RMAN_STATUS: if (world.throwRman) throw new Error('ORA-00942: table or view does not exist'); return { rows: world.rman || [] };
    default: return { rows: [] };
  }
};
const step = async (minutes) => { now += minutes * MIN; return alerts.evaluateAlerts(); };
const byKey = (k) => rows.filter((r) => r.alert_key === k);
// a healthy database / server row as the checks read it
const db = (id, name) => [id, name, 'DEV', 'h3', 'OK', 'OPEN', 'READ WRITE', null, null, null, 'PRIMARY', 30];
const srv = (vs, d2) => [3, 'h3', 'DEV', vs, null, 40, d2, 20, 30];

test('open, escalate, clear, resolve, re-open (flapping)', async () => {
  world.dbs = [db(7, 'db7'), db(8, 'db8')]; world.servers = [srv('VERIFIED', 40)];
  world.ts = [[7, 'db7', 'DEV', 'h3', 'USERS', 90]];
  await step(0);
  let [a] = byKey('tablespace:db:7:USERS');
  assert.equal(a.sev, 'warn'); assert.equal(a.peak_sev, 'warn'); assert.equal(a.resolved_at, null); const t0 = a.first_seen;

  world.ts = [[7, 'db7', 'DEV', 'h3', 'USERS', 96.4]]; await step(1);
  [a] = byKey('tablespace:db:7:USERS');
  assert.equal(a.sev, 'crit'); assert.equal(a.peak_sev, 'crit'); assert.equal(a.first_seen, t0, 'same alert, not a new one'); assert.match(a.msg, /96\.4% full/);

  world.ts = [[7, 'db7', 'DEV', 'h3', 'USERS', 70]]; await step(1);
  assert.ok(a.clear_since, 'clearing started'); assert.equal(a.resolved_at, null);
  let page = await alerts.listAlerts();
  assert.equal(page.alerts.length, 0, 'not in the live list');
  assert.deepEqual(page.pending.map((p) => [p.key, p.state]), [['tablespace:db:7:USERS', 'clearing']]);

  await step(1); assert.equal(a.resolved_at, null, 'clear for 1 min < 2 min: still open');
  await step(1.5); assert.ok(a.resolved_at, 'clear for 2.5 min: resolved'); assert.equal(a.resolve_note, 'cleared');
  page = await alerts.listAlerts();
  assert.equal(page.resolved[0].key, 'tablespace:db:7:USERS'); assert.equal(page.resolved[0].peak_sev, 'crit');
  assert.equal(page.pending.length, 0);

  world.ts = [[7, 'db7', 'DEV', 'h3', 'USERS', 91]]; await step(3);
  assert.equal(byKey('tablespace:db:7:USERS').length, 1, 'came back within 10 min: the same row re-opened');
  assert.equal(a.resolved_at, null); assert.equal(a.reopen_count, 1); assert.equal(a.sev, 'warn'); assert.equal(a.peak_sev, 'crit');
  page = await alerts.listAlerts();
  const live = page.alerts.find((x) => x.key === 'tablespace:db:7:USERS');
  assert.equal(live.reopened, 1); assert.equal(live.peak_sev, 'crit'); assert.equal(live.first_seen, new Date(t0).toISOString());
});

test('a blip shorter than the resolve-after time never resolves', async () => {
  world.ts = [[7, 'db7', 'DEV', 'h3', 'USERS', 70]]; await step(1);
  const [a] = byKey('tablespace:db:7:USERS'); assert.ok(a.clear_since);
  world.ts = [[7, 'db7', 'DEV', 'h3', 'USERS', 92]]; await step(1);
  assert.equal(a.resolved_at, null); assert.equal(a.clear_since, null, 'seen again: clearing cancelled'); assert.equal(a.reopen_count, 1);
});

test('server offline: its disk alert is held (unconfirmed), never resolved; it resolves after the server is back', async () => {
  world.servers = [srv('VERIFIED', 91)]; await step(1);
  const [disk] = byKey('disk:srv:3:/u01'); assert.equal(disk.sev, 'warn');
  world.servers = [srv('OFFLINE', null)]; await step(1); await step(5);
  assert.equal(disk.resolved_at, null); assert.equal(disk.clear_since, null, 'held: the clock does not even start');
  assert.equal(byKey('server_offline:srv:3')[0].sev, 'crit');
  const page = await alerts.listAlerts();
  assert.deepEqual(page.pending.filter((p) => p.key === 'disk:srv:3:/u01').map((p) => p.state), ['unconfirmed']);
  world.servers = [srv('VERIFIED', 50)]; await step(1); await step(3);
  assert.ok(disk.resolved_at); assert.ok(byKey('server_offline:srv:3')[0].resolved_at);
});

test('a check that cannot run holds its alerts; a removed database resolves as target_removed', async () => {
  world.rman = [[8, 'db8', 'DEV', 'h3', 5, 100, null, 'DB FULL', 'COMPLETED', 100, 'PRIMARY']];
  await step(1);
  const [bk] = byKey('dbbackup:db:8'); assert.equal(bk.kind, 'backup_stale'); assert.equal(bk.sev, 'crit');
  world.throwRman = true; await step(1); await step(5);
  assert.equal(bk.resolved_at, null, 'backups table missing: held, not resolved');
  world.throwRman = false; world.dbs = [db(7, 'db7')]; world.rman = []; await step(1);
  assert.ok(bk.resolved_at); assert.equal(bk.resolve_note, 'target_removed');
});

test('thresholds from Admin > Settings change what alerts (and the change clears the alert)', async () => {
  world.dbs = [db(7, 'db7')]; world.ts = [[7, 'db7', 'DEV', 'h3', 'USERS', 92]];
  const d = await life.setAlertThresholds({ ts_warn_pct: 93, ts_crit_pct: 97 }, { username: 'ann' });
  assert.equal(d.settings.find((s) => s.key === 'ts_warn_pct').value, 93);
  assert.equal(d.settings.find((s) => s.key === 'ts_warn_pct').overridden, true);
  await step(1);
  const [a] = byKey('tablespace:db:7:USERS'); assert.ok(a.clear_since, '92% is below the new 93% warning');
  await assert.rejects(life.setAlertThresholds({ ts_warn_pct: 98 }, { username: 'ann' }), /lower than its critical value \(97\)/);
  await life.setAlertThresholds({ ts_warn_pct: null, ts_crit_pct: null }, { username: 'ann' });
  assert.equal((await life.getAlertThresholds()).ts_warn_pct, 85);
});

test('re-open window 0: a returning problem is a new alert', async () => {
  await life.setAlertThresholds({ reopen_window_min: 0 }, { username: 'ann' });
  world.ts = [[7, 'db7', 'DEV', 'h3', 'USERS', 70]]; await step(1); await step(3);
  assert.ok(byKey('tablespace:db:7:USERS').every((r) => r.resolved_at));
  world.ts = [[7, 'db7', 'DEV', 'h3', 'USERS', 90]]; await step(1);
  const all = byKey('tablespace:db:7:USERS');
  assert.equal(all.length, 2); assert.equal(all[1].reopen_count, 0); assert.equal(all[1].resolved_at, null);
});
