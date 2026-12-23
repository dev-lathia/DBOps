// Unit tests for db/repositories/evt.js, the Batch 78 additions to alr.js / mnt.js, and services/alertLogEvents.js (with a fake
// connection). Run: node --test test/repositories/evt.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fakeConn, rowsFor } from '../fakeConn.mjs';
const ORA = 'data:text/javascript,' + encodeURIComponent('export default { NUMBER: 2010, STRING: 2001, CLOB: 2017, BIND_OUT: 3003 };');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(ORA)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
const repo = await import('../../db/repositories/evt.js');
const SQL = await import('../../db/sql/evt.js');
const alr = await import('../../db/repositories/alr.js');
const ASQL = await import('../../db/sql/alr.js');
const mnt = await import('../../db/repositories/mnt.js');
const MSQL = await import('../../db/sql/mnt.js');
const svc = await import('../../services/alertLogEvents.js');

const T = new Date('2026-12-03T03:01:00Z');
test('stop hint, corruption and watch state are written to CUR_DB_STATUS with bounded values', async () => {
  const c = fakeConn(() => ({ rowsAffected: 1 }));
  await repo.setStopHint(c, 7, { kind: 'clean', mode: 'immediate', at: '2026-12-03T03:01:00Z', started: null, evidence: 'x'.repeat(400), complete: true });
  assert.equal(c.calls[0].sql, SQL.UPDATE_STOP_HINT);
  assert.deepEqual({ ...c.calls[0].binds, e: c.calls[0].binds.e.length }, { k: 'clean', m: 'immediate', a: T, s: null, e: 300, c: 1, d: 7 });
  await repo.setCorruption(c, 7, { ranges: 2, blocks: 5, files: 1, nologging_blocks: 0, via: 'local sysdba' });
  assert.deepEqual(c.calls[1].binds, { r: 2, b: 5, f: 1, n: 0, v: 'local sysdba', d: 7 });
  await repo.setWatchState(c, 7, { watching: true, rules_from: 'own:ADMINDBA.ORA_ERROR_IGNORE_LIST', error: null });
  assert.deepEqual(c.calls[2].binds, { w: 1, rf: 'own:ADMINDBA.ORA_ERROR_IGNORE_LIST', e: null, d: 7 });
});
test('the ignore-list copy: rules as a CLOB, read back as text', async () => {
  const c = fakeConn((sql) => (sql === SQL.SELECT_ORA_IGNORE ? { rows: [['ADMINDBA', 'ORA_ERROR_IGNORE_LIST', '[{"code":"ORA-12012","role":"COMMON","enabled":true}]', 1, null, T]] } : { rows: [] }));
  await repo.saveIgnoreCopy(c, 7, 'ADMINDBA', 'ORA_ERROR_IGNORE_LIST', [{ code: 'ORA-12012', role: 'COMMON', enabled: true }], null);
  assert.equal(c.calls[0].binds.r.type, 2017); assert.equal(c.calls[0].binds.n, 1); assert.equal(c.calls[0].binds.e, null);
  await repo.saveIgnoreCopy(c, 7, 'ADMINDBA', 'ORA_ERROR_IGNORE_LIST', null, 'ORA-00942');
  assert.equal(c.calls[1].binds.r.val, null); assert.equal(c.calls[1].binds.n, null);
  const got = await repo.ignoreCopy(c, 7);
  assert.equal(c.calls[2].opts.fetchInfo.RULES.type, 2001);
  assert.deepEqual(got, { owner: 'ADMINDBA', table: 'ORA_ERROR_IGNORE_LIST', rules: [{ code: 'ORA-12012', role: 'COMMON', enabled: true }], count: 1, error: null, read_at: T.toISOString() });
});
test('configuration for a server: own tables, and a standby\'s primary rules', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.SELECT_IGNORE_TABLES_FOR_SERVER, [[7, 'ADMINDBA', 'ORA_ERROR_IGNORE_LIST']]],
    [SQL.SELECT_PRIMARY_RULES_FOR_SERVER, [[9, 7, 'APPDB', '[{"code":"ORA-16401","role":"STANDBY","enabled":true}]'], [10, 7, 'APPDB', 'not json']]]])));
  assert.deepEqual(await repo.ignoreTablesForServer(c, 4), { 7: { owner: 'ADMINDBA', table: 'ORA_ERROR_IGNORE_LIST' } });
  assert.deepEqual(await repo.primaryRulesForServer(c, 4), { 9: { from: 'APPDB (primary)', rules: [{ code: 'ORA-16401', role: 'STANDBY', enabled: true }] } });
  const s = await svc.ignoreConfigForServer(c, 4);
  assert.deepEqual(Object.keys(s.own), ['7']); assert.deepEqual(Object.keys(s.primary), ['9']);
  const old = fakeConn(() => { throw new Error('ORA-00942: table or view does not exist'); });
  assert.deepEqual(await svc.ignoreConfigForServer(old, 4), { own: {}, primary: {} });   // before migration 053: nothing, no error
});
test('readers: stop hints, corruption, watch state, a server database by name', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.SELECT_STOP_HINTS, [[7, 'CRASH', null, T, null, 'ORA-00600 → terminated', 0]]],
    [SQL.SELECT_CORRUPTION, [[7, 'APPDB3', 'PROD', 'db3', 2, 5, 1, 0, 'monitoring account']]],
    [SQL.SELECT_WATCH_STATE, [[1, 'own:A.B', null, T, 'CLEAN', 'immediate', T, T, 'x', 1, 0, 0, 0, 3, 'local sysdba', T]]],
    [SQL.SELECT_SERVER_DATABASE_BY_NAME, [[7, 'APPDB3', 'PROD']]], [SQL.SELECT_DB_TARGET, [['APPDB3', 'PROD', 'db3']]]])));
  assert.deepEqual((await repo.stopHints(c)).get(7), { kind: 'crash', mode: null, at: T.toISOString(), started: null, evidence: 'ORA-00600 → terminated', complete: false });
  assert.deepEqual(await repo.corruption(c), [{ db_id: 7, name: 'APPDB3', env: 'PROD', host: 'db3', ranges: 2, blocks: 5, files: 1, nologging: 0, via: 'monitoring account' }]);
  const w = await repo.watchState(c, 7);
  assert.equal(w.watching, true); assert.equal(w.stop.kind, 'clean'); assert.equal(w.stop.complete, true); assert.equal(w.corruption.blocks, 0); assert.equal(w.corruption.nologging_blocks, 3);
  assert.deepEqual(await repo.serverDatabasesByName(c, 4, 'appdb3'), [{ id: 7, name: 'APPDB3', env: 'PROD' }]);
  assert.deepEqual(c.calls.find((x) => x.sql === SQL.SELECT_SERVER_DATABASE_BY_NAME).binds, { s: 4, n: 'APPDB3', n2: 'APPDB3', n3: 'APPDB3' });
  assert.deepEqual(await repo.dbTarget(c, 7), { db_id: 7, source: 'APPDB3', env: 'PROD', host: 'db3' });
});
test('event alerts: open ones of a database, insert (class B with its count), repeat', async () => {
  const c = fakeConn((sql) => (sql === ASQL.SELECT_OPEN_EVENTS_FOR_DB ? { rows: [[41, 'ora_error:db:7:ORA-01555', 5, T, 'warn', 'warn']] } : sql === ASQL.INSERT_EVENT_ALERT ? { outBinds: { id: [77] } } : { rowsAffected: 1 }));
  const m = await alr.openEventsForDb(c, 7);
  assert.deepEqual(m.get('ora_error:db:7:ORA-01555'), { id: 41, occurrences: 5, first_seen: T.toISOString(), sev: 'warn', peak_sev: 'warn' });
  const id = await alr.insertEventAlert(c, { key: 'ora_error:db:7:ORA-00600', kind: 'ora_error', sev: 'crit', msg: 'm', n: 2 }, { db_id: 7, source: 'APPDB3', host: 'db3', env: 'PROD' });
  assert.equal(id, 77); const b = c.calls[1].binds; assert.equal(b.n, 2); assert.equal(b.eid, 7); assert.equal(b.peak, 'crit'); assert.equal(b.id.dir, 3003);
  assert.equal(await alr.touchEventAlert(c, 41, 'warn', 'warn', 'm2', 3), 1); assert.deepEqual(c.calls[2].binds, { sev: 'warn', peak: 'warn', msg: 'm2', n: 3, id: 41 });
});
test('running command windows of a target (dbops_maint.py stop)', async () => {
  const c = fakeConn(rowsFor(new Map([[MSQL.SELECT_RUNNING_FOR_SCOPE, [[3, 'DATABASE', 7, null, 'OS patch', T, T, 'NONE', null, null, 'COMMAND', 'cmd:oracle@db3', T, null, null, 'CONFIRMED', 'cmd:oracle@db3', T]]]])));
  const r = await mnt.runningForScope(c, 'DATABASE', 7);
  assert.equal(r[0].source, 'COMMAND'); assert.deepEqual(c.calls[0].binds, { st: 'DATABASE', sid: 7 });
});
test('recordAlertLog: a new error opens an event, a repeat adds to it, the hint / corruption / watch state / copy are saved', async () => {
  const c = fakeConn((sql) => {
    if (sql === SQL.SELECT_DB_TARGET) return { rows: [['APPDB3', 'PROD', 'db3']] };
    if (sql === ASQL.SELECT_OPEN_EVENTS_FOR_DB) return { rows: [[41, 'ora_error:db:7:ORA-01555', 5, T, 'warn', 'warn']] };
    if (sql === ASQL.INSERT_EVENT_ALERT) return { outBinds: { id: [78] } };
    return { rowsAffected: 1 };
  });
  await svc.recordAlertLog(c, 7, {
    stop_hint: { kind: 'clean', mode: 'immediate', at: '2026-12-03T03:01:00Z', complete: true },
    corruption: { ranges: 0, blocks: 0, files: 0, nologging_blocks: 0, via: 'monitoring account' },
    ora_ignore: { owner: 'ADMINDBA', table: 'ORA_ERROR_IGNORE_LIST', rules: [{ code: 'ORA-12012', role: 'COMMON', enabled: true }] },
    alert_log: { watching: true, rules_from: 'own:ADMINDBA.ORA_ERROR_IGNORE_LIST', events: [
      { code: 'ORA-01555', n: 2, first: '2026-12-03T04:30:00Z', last: '2026-12-03T04:36:00Z', line: 'ORA-01555: snapshot too old' },
      { code: 'ORA-00600', n: 1, first: '2026-12-03T05:00:00Z', last: '2026-12-03T05:00:00Z', line: 'ORA-00600: internal error code' }] },
  }, new Date('2026-12-03T06:00:00Z'));
  const sqls = c.calls.map((x) => x.sql);
  for (const s of [SQL.UPDATE_STOP_HINT, SQL.UPDATE_CORRUPTION, SQL.MERGE_ORA_IGNORE, SQL.UPDATE_ALOG_STATE, ASQL.INSERT_EVENT_ALERT, ASQL.UPDATE_EVENT_SEEN]) assert.ok(sqls.includes(s), s.slice(0, 40));
  const ins = c.calls.find((x) => x.sql === ASQL.INSERT_EVENT_ALERT).binds; assert.equal(ins.k, 'ora_error:db:7:ORA-00600'); assert.equal(ins.sev, 'crit');
  const up = c.calls.find((x) => x.sql === ASQL.UPDATE_EVENT_SEEN).binds; assert.equal(up.id, 41); assert.equal(up.n, 2); assert.match(up.msg, /^ORA-01555 × 7/);
  assert.equal(c.calls.filter((x) => x.sql === ASQL.INSERT_ALERT_EVENT).length, 2);   // each gets a timeline line
});
test('recordAlertLog never breaks telemetry: old agents, bad values, a database before migration 053', async () => {
  const none = fakeConn();
  await svc.recordAlertLog(none, 7, { status: 'OK' });                                   // a 1.29 agent: nothing to do
  await svc.recordAlertLog(none, 7, { stop_hint: { kind: 'boom' }, corruption: { blocks: -1 }, alert_log: 'x', ora_ignore: { owner: 'a;b', table: 'T' } });
  assert.equal(none.calls.length, 0);
  const old = fakeConn(() => { throw new Error('ORA-00904: "STOP_KIND": invalid identifier'); });
  await svc.recordAlertLog(old, 7, { stop_hint: { kind: 'crash' }, alert_log: { watching: true, events: [{ code: 'ORA-00600', n: 1, line: 'ORA-00600' }] } });   // no throw
  assert.ok(old.calls.length > 0);
});
