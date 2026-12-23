// db/repositories/act.js — actions: the catalogue ACT_CATALOG and the job log ACT_RUN_LOG (queue, claim, results, sweeps,
// the hub's own ATP reads, and the job side of the audit timeline).
// Code reform D3c3 (Batch 56). A repository function takes an open connection, runs its catalogue statement(s), and turns
// rows into plain objects (and objects into binds). It does NOT open, commit or release connections, and it does not
// decide what a missing table or column means: errors go back to the caller.
// The RULES stay in the services: the atomic claim's "exactly one row changed" check, one WRITE at a time per server,
// which job belongs to which agent (identity binding), RBAC / environment scope, parameter validation, output clipping.
// clientIp (the inserts): the caller's address when ACT_RUN_LOG has CLIENT_IP (migration 026), otherwise null — the
// services decide that (agentBus.runLogClientIp); SQL.runLogIpParts turns it into the optional column.
// Unit tests: server/test/repositories/act.test.mjs (node --test).
import oracledb from 'oracledb';
import * as SQL from '../sql/act.js';
import * as AUDIT from '../sql/audit.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);
const OUT_TEXT = () => ({ fetchInfo: { OUTPUT: { type: oracledb.STRING } } });   // the OUTPUT CLOB as text
const newId = () => ({ type: oracledb.NUMBER, dir: oracledb.BIND_OUT });          // RETURNING id INTO :rid

// ---- the catalogue (ACT_CATALOG)
// Every ACTIVE action, shaped for the agent's local catalogue sync.
export async function activeCatalog(conn) {
  const r = await conn.execute(SQL.ACTIVE_CATALOG_SELECT_CATALOG);
  return (r.rows || []).map((row) => ({ name: row[0], version: Number(row[1]), script_ref: row[2] || null, parameters_schema: row[3] || null, lane: row[4] }));
}
// { count, max_version } of the ACTIVE rows (both must match the agent's copy for it to be current).
export async function catalogStats(conn) {
  const r = await conn.execute(SQL.CATALOG_STATS_SELECT_CATALOG);
  const cnt = r.rows[0][0];
  const mx = r.rows[0][1];
  return { count: cnt == null ? 0 : Number(cnt), max_version: mx == null ? 0 : Number(mx) };
}
// The latest ACTIVE version of an action, by name (any lane): { id, version, lane, isActive, parametersSchema } or null.
export async function latestAction(conn, name) {
  const a = await conn.execute(SQL.TRIGGER_ACTION_SELECT_CATALOG, { n: name });
  const x = a.rows[0];
  return x ? { id: Number(x[0]), version: Number(x[1]), lane: x[2], isActive: x[3], parametersSchema: x[4] } : null;
}
// The latest ACTIVE READ-lane version of an action: { id, version } or null.
// (forAtp: the same question as worded by the ATP branch of runRead; the two texts differ only in layout.)
export async function latestReadAction(conn, name, forAtp = false) {
  const a = await conn.execute(forAtp ? SQL.RUN_READ_SELECT_CATALOG : SQL.RUN_READ_SELECT_CATALOG_2, { n: name });
  return a.rows.length ? { id: Number(a.rows[0][0]), version: Number(a.rows[0][1]) } : null;
}
// The ATP bucket listing action (read_atp_bucket), or an ATP monitoring pack (read_atp_<pack>, lower case): { id, version } or null.
export async function atpBucketAction(conn) {
  const a = await conn.execute(SQL.READ_ATP_BUCKET_SELECT_CATALOG);
  return a.rows.length ? { id: Number(a.rows[0][0]), version: Number(a.rows[0][1]) } : null;
}
export async function atpPackAction(conn, actionName) {
  const a = await conn.execute(SQL.READ_ATP_PACK_SELECT_CATALOG, { n: actionName });
  return a.rows.length ? { id: Number(a.rows[0][0]), version: Number(a.rows[0][1]) } : null;
}

// ---- queueing (new ACT_RUN_LOG rows; each returns the new job id)
// A queued action (PENDING): { actorUserId, targetType, targetId, actionId, version, paramsJson }.
export async function queueAction(conn, j, clientIp) {
  const ipp = SQL.runLogIpParts(clientIp);
  const ins = await conn.execute(SQL.insertRunLogAction(ipp),
    { actor: j.actorUserId, tt: j.targetType, tid: j.targetId, aid: j.actionId, ver: j.version, params: j.paramsJson, ...ipp.binds, rid: newId() });
  return Number(ins.outBinds.rid);
}
// A queued READ for an agent (PENDING): same fields.
export async function queueRead(conn, j, clientIp) {
  const ipp = SQL.runLogIpParts(clientIp);
  const ins = await conn.execute(SQL.insertRunLogRead(ipp),
    { actor: j.actorUserId, tt: j.targetType, tid: j.targetId, aid: j.actionId, ver: j.version, pj: j.paramsJson, ...ipp.binds, rid: newId() });
  return Number(ins.outBinds.rid);
}
// An ATP read the hub runs itself (RUNNING): { actorUserId, databaseId, actionId, version }.
export async function startAtpRead(conn, j, clientIp) {
  const ipp = SQL.runLogIpParts(clientIp);
  const ins = await conn.execute(SQL.insertRunLogAtpRead(ipp),
    { actor: j.actorUserId, tid: j.databaseId, aid: j.actionId, ver: j.version, ...ipp.binds, rid: newId() });
  return Number(ins.outBinds.rid);
}
// An ATP bucket / pack read the hub runs itself (RUNNING), with its parameters: { actorUserId, databaseId, actionId, version, paramsJson }.
export async function startAtpJob(conn, j, clientIp) {
  const ipp = SQL.runLogIpParts(clientIp);
  const ins = await conn.execute(SQL.insertRunLogAtpJob(ipp),
    { actor: j.actorUserId, tid: j.databaseId, aid: j.actionId, ver: j.version, pj: j.paramsJson, ...ipp.binds, rid: newId() });
  return Number(ins.outBinds.rid);
}

// ---- in flight
// WRITE jobs DISPATCHED / RUNNING for a server (its own and its databases') — the claim's one-write-at-a-time check.
export async function writesInFlight(conn, serverId) {
  const r = await conn.execute(SQL.CLAIM_NEXT_JOB_SELECT_RUN_LOG, { sid: serverId });
  return r.rows[0][0] || 0;
}
// WRITE jobs PENDING / DISPATCHED / RUNNING for a server — the same check at queue time.
export async function writesQueuedOrRunning(conn, serverId) {
  const r = await conn.execute(SQL.TRIGGER_ACTION_SELECT_RUN_LOG, { sid: serverId });
  return r.rows[0][0] || 0;
}
// Jobs on the SERVER itself still PENDING / RUNNING from the last 10 minutes (server removal waits for them).
export async function recentOpenServerJobs(conn, serverId) {
  const r = await conn.execute(SQL.REMOVE_SERVER_SELECT_RUN_LOG, [serverId]);
  return Number(r.rows[0][0]) || 0;
}

// ---- the claim (services/agentBus.js claimNextJob keeps the rules)
// The next PENDING job id for a server, or null. readOnly: READ-lane only (a WRITE is in flight); otherwise READ first.
export async function nextPendingJobId(conn, serverId, readOnly) {
  const r = await conn.execute(readOnly ? SQL.CLAIM_NEXT_JOB_SELECT_RUN_LOG_2 : SQL.CLAIM_NEXT_JOB_SELECT_RUN_LOG_3, { sid: serverId });
  const cand = r.rows[0];
  return cand ? cand[0] : null;
}
// PENDING -> DISPATCHED for one job; returns the rows changed (the caller accepts only exactly 1).
export async function markDispatched(conn, jobId) {
  return (await conn.execute(SQL.CLAIM_NEXT_JOB_UPDATE_RUN_LOG, { id: jobId })).rowsAffected;
}
// What the agent gets for a claimed job: { id, actionName, version, lane, paramsText } (params as stored), or null.
export async function claimedJob(conn, jobId) {
  const d = await conn.execute(SQL.CLAIM_NEXT_JOB_SELECT_RUN_LOG_4, { id: jobId });
  const row = d.rows[0];
  return row ? { id: row[0], actionName: row[1], version: row[2], lane: row[3], paramsText: row[4] } : null;
}

// ---- results and sweeps
// The job's state and owning server (DATABASE jobs: the database's server): { status, targetType, ownerServerId } or null.
export async function jobOwner(conn, jobId) {
  const j = await conn.execute(SQL.REPORT_JOB_RESULT_SELECT_RUN_LOG, { id: jobId });
  const x = j.rows[0];
  return x ? { status: x[0], targetType: x[1], ownerServerId: x[2] } : null;
}
// DISPATCHED / RUNNING -> status (COMPLETED / FAILED) with its output; returns the rows changed.
export async function finishDispatched(conn, jobId, status, output) {
  return (await conn.execute(SQL.REPORT_JOB_RESULT_UPDATE_RUN_LOG, { st: status, out: output, id: jobId })).rowsAffected;
}
// What a "job finished" notification needs: { name, lane, targetType, targetId, actorUserId, environment, targetLabel,
// serverId, paramsText } or null.
export async function jobForNotice(conn, jobId) {
  const r = await conn.execute(SQL.NOTIFY_JOB_FINISHED_SELECT_RUN_LOG, { id: jobId });
  if (!r.rows.length) return null;
  const [name, lane, targetType, targetId, actorUserId, environment, targetLabel, serverId, paramsText] = r.rows[0];
  return { name, lane, targetType, targetId, actorUserId, environment, targetLabel, serverId, paramsText };
}
// Ids of DISPATCHED / RUNNING jobs dispatched more than secs ago, and the flip of those to TIMED_OUT (rows changed).
export async function overdueJobIds(conn, secs) {
  return (await conn.execute(SQL.SWEEP_TIMED_OUT_SELECT_RUN_LOG, { secs })).rows.map((x) => Number(x[0]));
}
export async function markOverdueTimedOut(conn, secs) {
  return (await conn.execute(SQL.SWEEP_TIMED_OUT_UPDATE_RUN_LOG, { secs })).rowsAffected;
}
// PENDING jobs nobody claimed within ttlS seconds -> TIMED_OUT; returns the rows changed.
export async function expirePending(conn, ttlS) {
  return (await conn.execute(SQL.expirePendingJobs(ttlS))).rowsAffected;
}

// ---- status for waiters and the UI
// { status, output } of one job (output as text), or null — the read / write waiters poll this.
export async function jobStatus(conn, jobId) {
  const row = (await conn.execute(SQL.WAIT_JOB_SELECT_RUN_LOG, { id: jobId }, OUT_TEXT())).rows[0];
  return row ? { status: row[0], output: row[1] } : null;
}
// One job for the UI: { id, actionName, lane, status, output, finishedAt, environment } or null.
export async function jobForViewer(conn, jobId) {
  const r = await conn.execute(SQL.GET_JOB_SELECT_RUN_LOG, { id: jobId }, OUT_TEXT());
  const x = r.rows[0];
  return x ? { id: x[0], actionName: x[1], lane: x[2], status: x[3], output: x[4], finishedAt: x[5], environment: x[6] } : null;
}
// The newest jobs (summary, for the live status view).
export async function recentJobs(conn, limit) {
  const r = await conn.execute(SQL.LIST_RECENT_JOBS_SELECT_RUN_LOG, { n: Number(limit) });
  return (r.rows || []).map((row) => ({
    id: Number(row[0]), action_name: row[1], target_type: row[2], target_id: Number(row[3]),
    status: row[4], actor_user_id: row[5] ? Number(row[5]) : null, actor_name: row[6] || null,
    created_at: row[7] ? new Date(row[7]).toISOString() : null,
    dispatched_at: row[8] ? new Date(row[8]).toISOString() : null,
    finished_at: row[9] ? new Date(row[9]).toISOString() : null,
  }));
}
// The newest jobs with every detail (the Auditor's log), optionally for one database. CLOB columns come back as the
// driver gives them (the caller reads and clips them).
export async function recentJobsFull(conn, limit, databaseId) {
  const params = { n: Number(limit) };
  if (databaseId) { params.db = Number(databaseId); }
  const r = await conn.execute(SQL.selectRunLogRecent(!!databaseId), params);
  return (r.rows || []).map((row) => ({
    id: row[0], actionName: row[1], actionVersion: row[2], targetType: row[3], targetId: row[4], status: row[5], actorUserId: row[6], actorName: row[7],
    startedAt: row[8], dispatchedAt: row[9], finishedAt: row[10], ticket: row[11], params: row[12], output: row[13], before: row[14], after: row[15] }));
}

// ---- reads: reuse and results
// An identical agent read in flight, or COMPLETED within cacheS seconds (unless fresh): its id, or null.
// r = { actionId, targetType, targetId, paramsJson, cacheS, fresh }
export async function reusableRead(conn, r) {
  const x = await conn.execute(SQL.RUN_READ_SELECT_RUN_LOG,
    { aid: r.actionId, tt: r.targetType, tid: r.targetId, pj: r.paramsJson, cs: r.cacheS, fresh: r.fresh ? 1 : 0 });
  return x.rows.length ? Number(x.rows[0][0]) : null;
}
// The newest COMPLETED ATP read of this action on this database within cacheS seconds: { id, output } or null.
export async function cachedAtpRead(conn, actionId, databaseId, cacheS) {
  const r = await conn.execute(SQL.RUN_READ_ATP_SELECT_RUN_LOG, { aid: actionId, tid: databaseId, cs: cacheS });
  return r.rows.length ? { id: r.rows[0][0], output: r.rows[0][1] } : null;
}
// Close a hub-run ATP read: COMPLETED with its (already clipped) output, or FAILED with the reason.
export async function completeAtpRead(conn, jobId, outputText) {
  await conn.execute(SQL.RUN_READ_ATP_UPDATE_RUN_LOG, { o: { val: outputText, type: oracledb.STRING }, id: jobId });
}
export async function failAtpRead(conn, jobId, why) {
  await conn.execute(SQL.RUN_READ_ATP_UPDATE_RUN_LOG_2, { o: why, id: jobId });
}
// Close a hub-run ATP bucket / pack read with its status and SUMMARY text (never the listing itself).
export async function finishAtpJob(conn, jobId, status, summaryText) {
  await conn.execute(SQL.READ_ATP_BUCKET_UPDATE_RUN_LOG, { st: status, o: { val: summaryText, type: oracledb.STRING }, id: jobId });
}

// ---- the audit timeline's job side (audit.js keeps the paging, merging and the CLOB reading)
// One page of jobs as timeline entries (kind 'job'). args: { before, limit, from, to, f, q, hasIp, includeReads,
// jobOutcome } — see SQL.selectJobsPage; jobOutcome maps a job status to the timeline's outcome.
export async function listJobsPage(conn, args) {
  const jb = SQL.selectJobsPage(args);
  const r = await conn.execute(jb.sql, jb.binds);
  const JO = args.jobOutcome;
  return r.rows.map((x) => {
    const dur = x[9] && x[10] ? Math.max(0, new Date(x[10]) - new Date(x[9])) : null;
    return { key: 'job-' + x[0], kind: 'job', at: iso(x[9]), category: 'ACTION', action: x[1] || 'action #' + x[0], lane: x[2], version: x[3] != null ? Number(x[3]) : null,
      outcome: JO[x[6]] || x[6], status: x[6], actorId: x[7] != null ? Number(x[7]) : null, actor: x[8] || (x[7] != null ? 'user #' + x[7] : 'system'),
      targetType: x[4], targetId: x[5] != null ? Number(x[5]) : null, target: x[14] || (x[5] != null ? (x[4] || '').toLowerCase() + ' #' + x[5] + ' (removed)' : null),
      ticket: x[11] || null, summary: x[12], ip: x[13], durationMs: dur };
  });
}
// One job with its full detail (CLOB columns as the driver gives them), or null.
export async function getJobEntry(conn, jobId, hasIp) {
  const r = await conn.execute(SQL.selectJobEntry(hasIp), { id: jobId });
  if (!r.rows.length) return null;
  const x = r.rows[0];
  return { id: x[0], action: x[1], lane: x[2], version: x[3], targetType: x[4], targetId: x[5], status: x[6], actorId: x[7], actor: x[8],
    queuedAt: x[9], dispatchedAt: x[10], finishedAt: x[11], ticket: x[12], params: x[13], output: x[14], before: x[15], after: x[16], ip: x[17], target: x[18] };
}
// Jobs of the last 24 h per lane and status: [{ lane, status, count }]
export async function jobCountsLastDay(conn) {
  const j = await conn.execute(SQL.SUMMARY_SELECT_RUN_LOG);
  return j.rows.map(([lane, status, n]) => ({ lane, status, count: Number(n) }));
}
// WRITE jobs in the range (range = { from?, to? }, see AUDIT.rangeWhere): distinct [{ actor, action }]
export async function jobFacets(conn, range) {
  const b = {}; const r = AUDIT.rangeWhere(range, 'j.started_at', b);
  const j = await conn.execute(SQL.selectJobFacets(r), b);
  return j.rows.map(([actor, action]) => ({ actor, action }));
}
// WRITE jobs in the range per person and status: [{ actor, status, count, lastAt }]
export async function jobPeople(conn, range) {
  const b = {}; const r = AUDIT.rangeWhere(range, 'j.started_at', b);
  const j = await conn.execute(SQL.selectJobPeople(r), b);
  return j.rows.map(([actor, status, n, at]) => ({ actor, status, count: Number(n), lastAt: iso(at) }));
}
