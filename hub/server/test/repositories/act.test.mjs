// Unit tests for db/repositories/act.js (code reform D3c3, Batch 56). Run: node --test test/repositories/act.test.mjs
// Each test checks the statement sent, the binds (and execute options), and how rows become objects. No database is
// used (test/fakeConn.mjs); the repository's `oracledb` import (bind type constants only) gets a constants stand-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fakeConn, rowsFor } from '../fakeConn.mjs';

const ORA = 'data:text/javascript,' + encodeURIComponent('export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003 };');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(ORA)}, shortCircuit: true } : n(s, c); }`), import.meta.url);
const repo = await import('../../db/repositories/act.js');
const SQL = await import('../../db/sql/act.js');

const OUT = { type: 2010, dir: 3003 };                               // { type: NUMBER, dir: BIND_OUT }
const TEXT = { fetchInfo: { OUTPUT: { type: 2001 } } };              // OUTPUT CLOB as STRING
const one = (rows) => fakeConn(() => ({ rows }));
const T0 = new Date('2026-11-01T00:00:00Z'), T1 = new Date('2026-11-01T00:05:00Z');

test('catalogue: active rows for the agent, stats with empty-table defaults', async () => {
  assert.deepEqual(await repo.activeCatalog(one([['read_x', '2', 'body', null, 'READ'], ['w', 1, '', '{"a":{}}', 'WRITE']])), [
    { name: 'read_x', version: 2, script_ref: 'body', parameters_schema: null, lane: 'READ' }, { name: 'w', version: 1, script_ref: null, parameters_schema: '{"a":{}}', lane: 'WRITE' }]);
  assert.deepEqual(await repo.catalogStats(one([[5, '3']])), { count: 5, max_version: 3 });
  assert.deepEqual(await repo.catalogStats(one([[null, null]])), { count: 0, max_version: 0 });
  assert.match(SQL.ACTIVE_CATALOG_SELECT_CATALOG, /is_active = 1/);
});
test('latestAction / latestReadAction / ATP actions: numbers, null when missing, the right text', async () => {
  const c = one([['15', '2', 'WRITE', 1, '{}']]);
  assert.deepEqual(await repo.latestAction(c, 'Restart_DB'), { id: 15, version: 2, lane: 'WRITE', isActive: 1, parametersSchema: '{}' });
  assert.deepEqual(c.calls[0], { sql: SQL.TRIGGER_ACTION_SELECT_CATALOG, binds: { n: 'Restart_DB' } });
  assert.equal(await repo.latestAction(fakeConn(), 'x'), null);
  const r = one([['12', '1']]);
  assert.deepEqual(await repo.latestReadAction(r, 'read_x'), { id: 12, version: 1 });
  assert.deepEqual(await repo.latestReadAction(r, 'read_x', true), { id: 12, version: 1 });
  assert.deepEqual(r.calls.map((x) => x.sql), [SQL.RUN_READ_SELECT_CATALOG_2, SQL.RUN_READ_SELECT_CATALOG]);
  for (const s of [SQL.RUN_READ_SELECT_CATALOG, SQL.RUN_READ_SELECT_CATALOG_2]) assert.match(s, /lane = 'READ'/, 'a read can only start a READ-lane action');
  assert.equal(await repo.latestReadAction(fakeConn(), 'x'), null);
  assert.deepEqual(await repo.atpBucketAction(one([[13, '1']])), { id: 13, version: 1 });
  const p = one([[14, 2]]);
  assert.deepEqual(await repo.atpPackAction(p, 'read_atp_resources'), { id: 14, version: 2 });
  assert.deepEqual(p.calls[0].binds, { n: 'read_atp_resources' });
  assert.equal(await repo.atpBucketAction(fakeConn()), null);
  assert.equal(await repo.atpPackAction(fakeConn(), 'x'), null);
});
test('queueing: binds in order, an OUT id, the optional CLIENT_IP column, the new id as a number', async () => {
  const c = fakeConn(() => ({ outBinds: { rid: '41' } }));
  const j = { actorUserId: 1, targetType: 'DATABASE', targetId: 7, actionId: 15, version: 2, paramsJson: '{}' };
  assert.equal(await repo.queueAction(c, j, null), 41);
  assert.equal(await repo.queueRead(c, j, '10.0.0.1'), 41);
  assert.deepEqual(c.calls[0], { sql: SQL.insertRunLogAction(SQL.runLogIpParts(null)), binds: { actor: 1, tt: 'DATABASE', tid: 7, aid: 15, ver: 2, params: '{}', rid: OUT } });
  assert.deepEqual(c.calls[1], { sql: SQL.insertRunLogRead(SQL.runLogIpParts('10.0.0.1')), binds: { actor: 1, tt: 'DATABASE', tid: 7, aid: 15, ver: 2, pj: '{}', cip: '10.0.0.1', rid: OUT } });
  assert.doesNotMatch(c.calls[0].sql, /client_ip/); assert.match(c.calls[1].sql, /client_ip/);
  assert.match(c.calls[0].sql, /'PENDING'/);
  const a = { actorUserId: 1, databaseId: 9, actionId: 13, version: 1, paramsJson: '{"via":"hub-atp"}' };
  assert.equal(await repo.startAtpRead(c, a, 'x'.repeat(80)), 41);
  assert.equal(await repo.startAtpJob(c, a, null), 41);
  assert.deepEqual(c.calls[2].binds, { actor: 1, tid: 9, aid: 13, ver: 1, cip: 'x'.repeat(64), rid: OUT }, 'the address is cut to the column size');
  assert.deepEqual(c.calls[3], { sql: SQL.insertRunLogAtpJob(SQL.runLogIpParts(null)), binds: { actor: 1, tid: 9, aid: 13, ver: 1, pj: '{"via":"hub-atp"}', rid: OUT } });
  for (const x of c.calls.slice(2)) assert.match(x.sql, /'RUNNING'/, 'a hub-run ATP read starts RUNNING');
});
test('in flight: counts (null as 0), removal check with its positional bind', async () => {
  assert.equal(await repo.writesInFlight(one([[2]]), 3), 2);
  assert.equal(await repo.writesInFlight(one([[null]]), 3), 0);
  const q = one([[1]]);
  assert.equal(await repo.writesQueuedOrRunning(q, 3), 1);
  assert.deepEqual(q.calls[0], { sql: SQL.TRIGGER_ACTION_SELECT_RUN_LOG, binds: { sid: 3 } });
  assert.equal(await repo.writesQueuedOrRunning(one([[null]]), 3), 0);
  const r = one([['2']]);
  assert.equal(await repo.recentOpenServerJobs(r, 3), 2);
  assert.deepEqual(r.calls[0], { sql: SQL.REMOVE_SERVER_SELECT_RUN_LOG, binds: [3] });
  assert.equal(await repo.recentOpenServerJobs(one([[null]]), 3), 0);
  assert.match(SQL.CLAIM_NEXT_JOB_SELECT_RUN_LOG, /a\.lane = 'WRITE' AND j\.status IN \('DISPATCHED','RUNNING'\)/);
});
test('the claim: READ-only candidates while a write runs, the conditional flip, the job as stored', async () => {
  const c = one([[88]]);
  assert.equal(await repo.nextPendingJobId(c, 3, true), 88);
  assert.equal(await repo.nextPendingJobId(c, 3, false), 88);
  assert.deepEqual(c.calls.map((x) => [x.sql, x.binds]), [[SQL.CLAIM_NEXT_JOB_SELECT_RUN_LOG_2, { sid: 3 }], [SQL.CLAIM_NEXT_JOB_SELECT_RUN_LOG_3, { sid: 3 }]]);
  assert.match(SQL.CLAIM_NEXT_JOB_SELECT_RUN_LOG_2, /a\.lane = 'READ'/);
  assert.equal(await repo.nextPendingJobId(fakeConn(), 3, false), null);
  assert.equal(await repo.markDispatched(fakeConn(() => ({ rowsAffected: 1 })), 88), 1);
  assert.equal(await repo.markDispatched(fakeConn(), 88), 0, 'a lost race changes 0 rows; the caller discards it');
  assert.match(SQL.CLAIM_NEXT_JOB_UPDATE_RUN_LOG, /WHERE id = :id AND status = 'PENDING'/, 'the flip is conditional: the atomic claim');
  assert.deepEqual(await repo.claimedJob(one([[88, 'read_x', '2', 'READ', '{"a":1}']]), 88), { id: 88, actionName: 'read_x', version: '2', lane: 'READ', paramsText: '{"a":1}' });
  assert.equal(await repo.claimedJob(fakeConn(), 88), null);
});
test('results: owner, the terminal flip only from DISPATCHED / RUNNING, notice data, sweeps', async () => {
  assert.deepEqual(await repo.jobOwner(one([['RUNNING', 'DATABASE', '3']]), 9), { status: 'RUNNING', targetType: 'DATABASE', ownerServerId: '3' });
  assert.equal(await repo.jobOwner(fakeConn(), 9), null);
  const f = fakeConn(() => ({ rowsAffected: 1 }));
  assert.equal(await repo.finishDispatched(f, 9, 'FAILED', null), 1);
  assert.deepEqual(f.calls[0], { sql: SQL.REPORT_JOB_RESULT_UPDATE_RUN_LOG, binds: { st: 'FAILED', out: null, id: 9 } });
  assert.match(SQL.REPORT_JOB_RESULT_UPDATE_RUN_LOG, /status IN \('DISPATCHED','RUNNING'\)/, 'no double reporting');
  assert.deepEqual(await repo.jobForNotice(one([['restart_db', 'WRITE', 'DATABASE', 7, 1, 'DEV', 'db7', 3, '{}']]), 9),
    { name: 'restart_db', lane: 'WRITE', targetType: 'DATABASE', targetId: 7, actorUserId: 1, environment: 'DEV', targetLabel: 'db7', serverId: 3, paramsText: '{}' });
  assert.equal(await repo.jobForNotice(fakeConn(), 9), null);
  const s = fakeConn((sql) => (sql === SQL.SWEEP_TIMED_OUT_SELECT_RUN_LOG ? { rows: [[5], ['6']] } : { rowsAffected: 2 }));
  assert.deepEqual(await repo.overdueJobIds(s, 300), [5, 6]);
  assert.equal(await repo.markOverdueTimedOut(s, 300), 2);
  assert.deepEqual(s.calls.map((x) => x.binds), [{ secs: 300 }, { secs: 300 }]);
  const e = fakeConn(() => ({ rowsAffected: 4 }));
  assert.equal(await repo.expirePending(e, 3600), 4);
  assert.deepEqual(e.calls[0], { sql: SQL.expirePendingJobs(3600), binds: undefined });
});
test('status for waiters and the UI: OUTPUT read as text, mapping, null when missing', async () => {
  const w = one([['COMPLETED', 'out']]);
  assert.deepEqual(await repo.jobStatus(w, 9), { status: 'COMPLETED', output: 'out' });
  assert.deepEqual(w.calls[0], { sql: SQL.WAIT_JOB_SELECT_RUN_LOG, binds: { id: 9 }, opts: TEXT });
  assert.equal(await repo.jobStatus(fakeConn(), 9), null);
  const v = one([['9', 'restart_db', 'WRITE', 'COMPLETED', 'o', T0, 'DEV']]);
  assert.deepEqual(await repo.jobForViewer(v, 9), { id: '9', actionName: 'restart_db', lane: 'WRITE', status: 'COMPLETED', output: 'o', finishedAt: T0, environment: 'DEV' });
  assert.deepEqual(v.calls[0].opts, TEXT);
  assert.equal(await repo.jobForViewer(fakeConn(), 9), null);
  const r = one([[9, 'a', 'DATABASE', '7', 'COMPLETED', '1', 'ann', T0, T0, T1], [8, null, 'SERVER', 3, 'PENDING', 0, null, null, null, null]]);
  assert.deepEqual(await repo.recentJobs(r, '5'), [
    { id: 9, action_name: 'a', target_type: 'DATABASE', target_id: 7, status: 'COMPLETED', actor_user_id: 1, actor_name: 'ann', created_at: T0.toISOString(), dispatched_at: T0.toISOString(), finished_at: T1.toISOString() },
    { id: 8, action_name: null, target_type: 'SERVER', target_id: 3, status: 'PENDING', actor_user_id: null, actor_name: null, created_at: null, dispatched_at: null, finished_at: null }]);
  assert.deepEqual(r.calls[0].binds, { n: 5 });
  const full = fakeConn(() => ({ rows: [[9, 'a', 2, 'DATABASE', 7, 'OK', 1, 'ann', T0, T0, T1, 'TKT-1', 'p', 'o', 'b', 'f']] }));
  const [x] = await repo.recentJobsFull(full, 5, '7');
  assert.deepEqual(x, { id: 9, actionName: 'a', actionVersion: 2, targetType: 'DATABASE', targetId: 7, status: 'OK', actorUserId: 1, actorName: 'ann', startedAt: T0, dispatchedAt: T0, finishedAt: T1, ticket: 'NJ', params: 'p', output: 'o', before: 'b', after: 'f' });
  await repo.recentJobsFull(full, 5);
  assert.deepEqual(full.calls.map((c) => [c.sql, c.binds]), [[SQL.selectRunLogRecent(true), { n: 5, db: 7 }], [SQL.selectRunLogRecent(false), { n: 5 }]]);
});
test('reads: reuse (fresh flag as 1 / 0), the ATP cache, closing a hub-run read', async () => {
  const c = one([['55']]);
  const r = { actionId: 12, targetType: 'SERVER', targetId: 3, paramsJson: '{}', cacheS: 30 };
  assert.equal(await repo.reusableRead(c, { ...r, fresh: true }), 55);
  assert.equal(await repo.reusableRead(c, r), 55);
  assert.deepEqual(c.calls.map((x) => x.binds), [{ aid: 12, tt: 'SERVER', tid: 3, pj: '{}', cs: 30, fresh: 1 }, { aid: 12, tt: 'SERVER', tid: 3, pj: '{}', cs: 30, fresh: 0 }]);
  assert.equal(await repo.reusableRead(fakeConn(), r), null);
  const a = one([[61, 'x']]);
  assert.deepEqual(await repo.cachedAtpRead(a, 12, 9, 30), { id: 61, output: 'x' });
  assert.deepEqual(a.calls[0].binds, { aid: 12, tid: 9, cs: 30 });
  assert.equal(await repo.cachedAtpRead(fakeConn(), 12, 9, 30), null);
  const u = fakeConn();
  await repo.completeAtpRead(u, 61, '{"a":1}'); await repo.failAtpRead(u, 62, 'why'); await repo.finishAtpJob(u, 63, 'FAILED', '{"ok":false}');
  assert.deepEqual(u.calls.map((x) => [x.sql, x.binds]), [
    [SQL.RUN_READ_ATP_UPDATE_RUN_LOG, { o: { val: '{"a":1}', type: 2001 }, id: 61 }], [SQL.RUN_READ_ATP_UPDATE_RUN_LOG_2, { o: 'why', id: 62 }],
    [SQL.READ_ATP_BUCKET_UPDATE_RUN_LOG, { st: 'FAILED', o: { val: '{"ok":false}', type: 2001 }, id: 63 }]]);
});
test('audit timeline: job entries, one job, last-day counts, facets and people with the range binds', async () => {
  const JO = { COMPLETED: 'OK', PENDING: 'RUNNING' };
  const p = fakeConn(() => ({ rows: [[5, 'restart_db', 'WRITE', '2', 'DATABASE', '7', 'COMPLETED', '1', 'ann', T0, T1, 'TKT-1', 'p', '10.0.0.1', 'db7'], [6, null, 'READ', null, 'SERVER', 3, 'WEIRD', 4, null, T0, null, null, null, null, null]] }));
  const e = await repo.listJobsPage(p, { before: T1, limit: 10, f: {}, hasIp: true, includeReads: true, jobOutcome: JO });
  assert.deepEqual(e[0], { key: 'job-5', kind: 'job', at: T0.toISOString(), category: 'ACTION', action: 'restart_db', lane: 'WRITE', version: 2, outcome: 'OK', status: 'COMPLETED', actorId: 1, actor: 'ann',
    targetType: 'DATABASE', targetId: 7, target: 'db7', ticket: 'NJ', summary: 'p', ip: '10.0.0.1', durationMs: 300000 });
  assert.equal(e[1].action, 'action #6'); assert.equal(e[1].outcome, 'WEIRD'); assert.equal(e[1].actor, 'user #4'); assert.equal(e[1].target, 'server #3 (removed)'); assert.equal(e[1].durationMs, null);
  const sel = SQL.selectJobsPage({ before: T1, limit: 10, f: {}, hasIp: true, includeReads: true, jobOutcome: JO });
  assert.deepEqual(p.calls[0], { sql: sel.sql, binds: sel.binds });
  const g = one([[5, 'a', 'WRITE', 1, 'SERVER', 3, 'FAILED', 1, 'ann', T0, T0, T1, 'NJ', 'P', 'O', 'B', 'A', '10.0.0.2', 'h3']]);
  assert.deepEqual(await repo.getJobEntry(g, 5, false), { id: 5, action: 'a', lane: 'WRITE', version: 1, targetType: 'SERVER', targetId: 3, status: 'FAILED', actorId: 1, actor: 'ann',
    queuedAt: T0, dispatchedAt: T0, finishedAt: T1, ticket: 'NJ', params: 'P', output: 'O', before: 'B', after: 'A', ip: '10.0.0.2', target: 'h3' });
  assert.deepEqual(g.calls[0], { sql: SQL.selectJobEntry(false), binds: { id: 5 } });
  assert.equal(await repo.getJobEntry(fakeConn(), 5, true), null);
  assert.deepEqual(await repo.jobCountsLastDay(one([['WRITE', 'COMPLETED', '3']])), [{ lane: 'WRITE', status: 'COMPLETED', count: 3 }]);
  const fc = one([['ann', 'restart_db'], [null, 'x']]);
  assert.deepEqual(await repo.jobFacets(fc, { from: '2026-11-01T00:00:00Z' }), [{ actor: 'ann', action: 'restart_db' }, { actor: null, action: 'x' }]);
  assert.deepEqual(fc.calls[0], { sql: SQL.selectJobFacets(' AND j.started_at >= :fromTs'), binds: { fromTs: T0 } });
  const pp = one([['ann', 'FAILED', '2', T1], [null, 'OK', 1, null]]);
  assert.deepEqual(await repo.jobPeople(pp, { to: T1 }), [{ actor: 'ann', status: 'FAILED', count: 2, lastAt: T1.toISOString() }, { actor: null, status: 'OK', count: 1, lastAt: null }]);
  assert.deepEqual(pp.calls[0], { sql: SQL.selectJobPeople(' AND j.started_at < :toTs'), binds: { toTs: T1 } });
  assert.deepEqual(await repo.jobPeople(fakeConn(), {}), []);
});
test('a repository never commits, rolls back or releases', async () => {
  const c = fakeConn(rowsFor(new Map([[SQL.WAIT_JOB_SELECT_RUN_LOG, [['RUNNING', null]]]])));
  await repo.jobStatus(c, 1); await repo.finishDispatched(c, 1, 'COMPLETED', 'x'); await repo.queueAction(c, { actorUserId: 1, targetType: 'SERVER', targetId: 3, actionId: 1, version: 1, paramsJson: '{}' }, null).catch(() => {});
  assert.ok(c.calls.every((x) => x.sql), 'only statements were sent');
});
