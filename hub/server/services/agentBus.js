// services/agentBus.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Jobs between hub and agents: catalog, queue, claim, results, sweeps, triggering actions.
import oracledb from 'oracledb';
import { currentCtx } from '../reqctx.js';
import { runLogHasIp } from '../audit.js';
import { getPool } from '../db/pool.js';
import { httpErr, safeHexEqual, sha256hex, sleep } from '../lib/util.js';
import { DB_AWARE_ACTIONS, DSN_RE, JOB_TIMEOUT_S, OFFLINE_AFTER_S, PENDING_TTL_S, POLL_CEILING_MS, POLL_POLL_MS, REDO_ACTIONS, SID_RE } from '../config/constants.js';
import { emitNotification } from './notifications.js';
import { agentConfig, loadSchedule } from './collectorsConfig.js';

// Shared credential-auth helper (Phase 1/2 pattern). Returns { conn, serverId } or
// throws with .status (401/400). Caller owns the connection (release in finally).
// Returns the authenticated connection (the caller OWNS it and must release it in
// a finally). Throws on auth failure (no conn to release in that case — the conn is
// released before the throw). Callers that do NOT need the conn afterwards (pollJobs)
// must release it immediately to avoid a pool leak.
export async function authenticateAgent(credential, rawSid) {
  const sid = Number(rawSid);
  if (!credential || !sid) throw Object.assign(new Error('unauthorized'), { status: 401 });
  const credHash = sha256hex(credential);
  const conn = await (await getPool()).getConnection();
  try {
    const c = await conn.execute(
      `SELECT id, server_id, credential_hash FROM dbops_admin.agt_credentials
       WHERE server_id = :sid AND status = 'ACTIVE'`, { sid: sid });
    const credRow = c.rows[0];
    if (!credRow || !safeHexEqual(credRow[2], credHash))
      throw Object.assign(new Error('unauthorized'), { status: 401 });
    if (Number(credRow[1]) !== sid)                     // hard identity binding
      throw Object.assign(new Error('unauthorized'), { status: 401 });
    const s = await conn.execute(`SELECT id FROM dbops_admin.reg_servers WHERE id = :sid`, { sid: sid });
    if (s.rows.length === 0) throw Object.assign(new Error('unknown server'), { status: 400 });
    return conn;   // caller owns + releases
  } catch (e) {
    conn.release();   // auth failed -> release before rethrowing
    throw e;
  }
}
// The full set of ACTIVE catalog rows, shaped for the agent's local sync. Used by
// the poll response to piggyback a catalog_delta when the agent is out of date.
// Parse the agent-reported catalog version. Accepts the new {count,max_version}
// JSON form, or a legacy bare integer (treated as {count:0, max_version:N} so a
// stale agent gets a fresh full catalog).
export function tryParseCatalogVersion(s) {
  try {
    const o = JSON.parse(s);
    return { count: Number(o.count || 0), max_version: Number(o.max_version || 0) };
  } catch (_) {
    const n = Number(s);
    return { count: 0, max_version: Number.isFinite(n) ? n : 0 };
  }
}
export async function activeCatalog() {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT name, version, TO_CHAR(script_ref_body), TO_CHAR(parameters), lane
       FROM dbops_admin.act_catalog WHERE is_active = 1 ORDER BY name, version`);
    const rows = (r.rows || []).map((row) => ({
      name: row[0], version: Number(row[1]),
      script_ref: row[2] || null,
      parameters_schema: row[3] || null,
      lane: row[4],
    }));
    return rows;
  } finally { conn.release(); }
}
// Max catalog version across active rows (for the version-check comparison).
// Catalog stats: the COUNT of active rows and the MAX version. Both must match the
// agent's local catalog for the agent to be considered current. (Max-version alone
// can't detect a NEW action added at the same version — the count catches that.)
export async function catalogStats() {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT COUNT(*), MAX(version) FROM dbops_admin.act_catalog WHERE is_active = 1`);
    const cnt = r.rows[0][0];
    const mx = r.rows[0][1];
    return { count: cnt == null ? 0 : Number(cnt), max_version: mx == null ? 0 : Number(mx) };
  } finally { conn.release(); }
}
// ATOMIC CLAIM (hard rule #1): pick the next PENDING candidate (lane priority:
// READ before WRITE, then oldest-first), then a CONDITIONAL UPDATE ... WHERE id=X
// AND status='PENDING' with a row-count check. That conditional UPDATE is the atomic
// claim — if two near-simultaneous polls select the same row, only ONE flip to
// DISPATCHED succeeds (the other's UPDATE affects 0 rows and is discarded). No
// select-then-update race. READ-lane jobs may be handed out even if a WRITE job is
// in-flight; WRITE jobs are never handed out if another WRITE for the same server is
// already DISPATCHED/RUNNING (hard rule #4).
export async function claimNextJob(conn, serverId) {
  // 1. is a WRITE lane job already in flight for this server?
  const inFlight = await conn.execute(
    `SELECT COUNT(*) FROM dbops_admin.act_run_log j
     JOIN dbops_admin.act_catalog a ON a.id = j.action_id
     LEFT JOIN dbops_admin.reg_databases d ON d.id = j.target_id AND j.target_type = 'DATABASE'
     WHERE a.lane = 'WRITE' AND j.status IN ('DISPATCHED','RUNNING')
       AND ( (j.target_type = 'SERVER' AND j.target_id = :sid)
          OR (j.target_type = 'DATABASE' AND d.server_id = :sid) )`,
    { sid: serverId });
  const writeBlocked = (inFlight.rows[0][0] || 0) > 0;

  // 2. pick the next candidate atomically (READ first, then created_at; skip locked)
  let cand;
  if (writeBlocked) {
    // only offer READ-lane jobs right now
    const r = await conn.execute(
      `SELECT id FROM (
         SELECT j.id FROM dbops_admin.act_run_log j
         JOIN dbops_admin.act_catalog a ON a.id = j.action_id AND a.is_active = 1
         LEFT JOIN dbops_admin.reg_databases d ON d.id = j.target_id AND j.target_type = 'DATABASE'
         WHERE j.status = 'PENDING' AND a.lane = 'READ'
           AND ( (j.target_type = 'SERVER' AND j.target_id = :sid)
              OR (j.target_type = 'DATABASE' AND d.server_id = :sid) )
         ORDER BY j.started_at
       ) WHERE ROWNUM = 1`,
      { sid: serverId });
    cand = r.rows[0];
  } else {
    const r = await conn.execute(
      `SELECT id FROM (
         SELECT j.id FROM dbops_admin.act_run_log j
         JOIN dbops_admin.act_catalog a ON a.id = j.action_id AND a.is_active = 1
         LEFT JOIN dbops_admin.reg_databases d ON d.id = j.target_id AND j.target_type = 'DATABASE'
         WHERE j.status = 'PENDING'
           AND ( (j.target_type = 'SERVER' AND j.target_id = :sid)
              OR (j.target_type = 'DATABASE' AND d.server_id = :sid) )
         ORDER BY CASE a.lane WHEN 'READ' THEN 0 ELSE 1 END, j.started_at
       ) WHERE ROWNUM = 1`,
      { sid: serverId });
    cand = r.rows[0];
  }
  if (!cand) return null;
  const jobId = cand[0];

  // 3. claim it: flip PENDING -> DISPATCHED; row-count check for the race
  const u = await conn.execute(
    `UPDATE dbops_admin.act_run_log
     SET status = 'DISPATCHED', dispatched_at = SYSTIMESTAMP
     WHERE id = :id AND status = 'PENDING'`, { id: jobId });
  if (u.rowsAffected !== 1) return null;  // a concurrent poll claimed it; discard

  // 4. fetch the job details to return
  const d = await conn.execute(
    `SELECT j.id, a.name, j.action_version, a.lane, TO_CHAR(j.parameters_used)
     FROM dbops_admin.act_run_log j
     JOIN dbops_admin.act_catalog a ON a.id = j.action_id
     WHERE j.id = :id`, { id: jobId });
  const row = d.rows[0];
  let params = null;
  try { params = row[4] ? JSON.parse(row[4]) : null; } catch (_) { params = row[4]; }
  return {
    id: Number(row[0]),
    action_name: row[1],
    action_version: Number(row[2]),
    lane: row[3],
    parameters: params,
  };
}
// LONG-POLL: wait up to the ceiling, re-checking the DB every POLL_POLL_MS, until a
// job is claimed for this server. Returns the claimed job object, or null at the
// ceiling (the route responds 204 so the agent reconnects).
//
// CONNECTION DISCIPLINE (fix for pool exhaustion at fleet scale): the credential is
// authenticated ONCE at the top (a short acquire/release), then each poll-tick
// acquires a fresh connection, attempts the atomic claim, and RELEASES it — it does
// NOT hold a connection open for the whole 25s wait. This decouples "how many agents
// can be waiting at once" (cheap: open HTTP connections, no DB conn held) from "how
// many DB connections are needed at any instant" (stays tiny: a claim attempt is a
// sub-100ms query). With the shared poolMax (5), 5-6 agents long-polling can no longer
// consume the whole pool and starve telemetry/other endpoints.
export async function pollJobs(credential, rawSid, catalogVersion) {
  const sid = Number(rawSid);
  // Authenticate once. authenticateAgent returns the conn it used; pollJobs does
  // NOT need it afterwards (it uses fresh per-tick conns), so release it here to
  // avoid leaking a pool connection (this was the Phase-3 pool-exhaustion leak).
  const authConn = await authenticateAgent(credential, rawSid);
  authConn.release();
  const deadline = Date.now() + POLL_CEILING_MS;
  while (true) {
    // Per-tick claim on a FRESH, short-lived connection.
    const conn = await (await getPool()).getConnection();
    let job = null;
    try {
      job = await claimNextJob(conn, sid);
      if (job) {
        await conn.commit();           // the claim is durable before we return it
      } else {
        await conn.rollback();         // no-op, but keeps the conn clean
      }
    } catch (e) {
      try { await conn.rollback(); } catch (_) {}
      throw e;
    } finally { conn.release(); }      // released on every path — never held across ticks

    if (job) {
      // freshness check: the agent is current only if its local catalog's COUNT and
      // MAX VERSION both match the hub. If either differs, send the full set.
      const stats = await catalogStats();
      let catalog_delta = null;
      const rep = (typeof catalogVersion === 'string' && catalogVersion.startsWith('{'))
        ? tryParseCatalogVersion(catalogVersion) : { count: 0, max_version: 0 };
      if (rep.count !== stats.count || rep.max_version < stats.max_version) {
        catalog_delta = await activeCatalog();
      }
      return { job, catalog_delta, catalog_version: stats, ...(await agentConfig(sid)) };
    }
    if (Date.now() >= deadline) {
      // Idle: if the agent's catalog is stale, still deliver the full set so newly
      // seeded actions are picked up even when no job is pending right now.
      const stats = await catalogStats();
      const rep = (typeof catalogVersion === 'string' && catalogVersion.startsWith('{'))
        ? tryParseCatalogVersion(catalogVersion) : { count: 0, max_version: 0 };
      let catalog_delta = null;
      if (rep.count !== stats.count || rep.max_version < stats.max_version) {
        catalog_delta = await activeCatalog();
      }
      return { job: null, catalog_version: stats, catalog_delta, ...(await agentConfig(sid)) };
    }
    await new Promise((r) => setTimeout(r, POLL_POLL_MS));
  }
}
// JOB-RESULT (Part A.2): agent reports COMPLETED/FAILED. Identity-bound; only
// accepts a transition from DISPATCHED/RUNNING to a terminal state (no
// double-reporting). Writes output + finished_at.
// A finished WRITE job is an event worth telling people about (reads are routine and would be noise).
export async function notifyJobFinished(conn, jobId, status) {
  try {
    const r = await conn.execute(
      `SELECT a.name, a.lane, j.target_type, j.target_id, j.actor_user_id,
              CASE j.target_type WHEN 'SERVER' THEN s.environment ELSE d.environment END,
              CASE j.target_type WHEN 'SERVER' THEN s.hostname ELSE d.db_name END,
              CASE j.target_type WHEN 'SERVER' THEN s.id ELSE d.server_id END,
              TO_CHAR(SUBSTR(j.parameters_used, 1, 2000))
       FROM dbops_admin.act_run_log j JOIN dbops_admin.act_catalog a ON a.id = j.action_id
       LEFT JOIN dbops_admin.reg_servers s ON j.target_type = 'SERVER' AND s.id = j.target_id
       LEFT JOIN dbops_admin.reg_databases d ON j.target_type = 'DATABASE' AND d.id = j.target_id
       WHERE j.id = :id`, { id: jobId });
    if (!r.rows.length || r.rows[0][1] !== 'WRITE') return;
    const [name, , tt, tid, actor, env, label, srv, pj] = r.rows[0];
    // a dry run changes nothing and its result is shown in the dialog that asked for it — no bell entry (batch 20)
    try { if (pj && JSON.parse(pj).dry_run === true) return; } catch (_) { /* not JSON: notify as usual */ }
    await emitNotification(conn, {
      severity: status === 'COMPLETED' ? 'ok' : 'crit', category: 'job',
      title: (status === 'COMPLETED' ? 'Action completed: ' : 'Action failed: ') + name,
      message: 'Target ' + (label || tt + ' ' + tid) + ' · job #' + jobId, env, serverId: srv != null ? Number(srv) : null,
      databaseId: tt === 'DATABASE' ? Number(tid) : null, actorUserId: actor });
  } catch (_) { /* best effort */ }
}
export async function reportJobResult(p) {
  const { credential, server_id: sidIn } = p || {};
  const rawSid = p ? (p.server_id != null ? p.server_id : p.serverId) : null;
  const sid = Number(rawSid);
  const conn = await authenticateAgent(credential, rawSid);
  try {
    const jobId = Number(p.job_id);
    const status = p.status;
    if (!jobId) throw Object.assign(new Error('job_id required'), { status: 400 });
    if (status !== 'COMPLETED' && status !== 'FAILED')
      throw Object.assign(new Error("status must be COMPLETED or FAILED"), { status: 400 });
    // identity binding: the job's OWNING server must be THIS server (resolve the
    // owner for DATABASE-target jobs via REG_DATABASES.server_id, same as the poll).
    const j = await conn.execute(
      `SELECT j.status, j.target_type,
              CASE j.target_type WHEN 'SERVER' THEN j.target_id
                   ELSE d.server_id END AS owner_server_id
       FROM dbops_admin.act_run_log j
       LEFT JOIN dbops_admin.reg_databases d ON d.id = j.target_id AND j.target_type = 'DATABASE'
       WHERE j.id = :id`,
      { id: jobId });
    if (j.rows.length === 0)
      throw Object.assign(new Error('unknown job'), { status: 404 });
    if (Number(j.rows[0][2]) !== sid)
      throw Object.assign(new Error('job does not belong to this server'), { status: 400 });
    // only accept from a non-terminal state (DISPATCHED or RUNNING)
    const curStatus = j.rows[0][0];
    if (curStatus !== 'DISPATCHED' && curStatus !== 'RUNNING')
      throw Object.assign(new Error('job already in terminal state: ' + curStatus), { status: 400 });

    // output: combine output + error if present (bounded)
    let out = String(p.output != null ? p.output : '');
    if (p.error != null && p.error !== '') out += (out ? '\n' : '') + '[error] ' + p.error;
    const u = await conn.execute(
      `UPDATE dbops_admin.act_run_log
       SET status = :st, output = :out, finished_at = SYSTIMESTAMP
       WHERE id = :id AND status IN ('DISPATCHED','RUNNING')`,
      { st: status, out: out || null, id: jobId });
    if (u.rowsAffected !== 1) {
      throw Object.assign(new Error('job already in terminal state'), { status: 400 });
    }
    await notifyJobFinished(conn, jobId, status);
    await conn.commit();
    return { ok: true, job_id: jobId, status };
  } catch (e) {
    try { await conn.rollback(); } catch (_) {}
    throw e;
  } finally { conn.release(); }
}
// HUB-SIDE SWEEP (Part A.3): flip any job DISPATCHED/RUNNING past JOB_TIMEOUT_S to
// TIMED_OUT. Simple fixed timeout (per-action timeout is a later refinement).
// Called on a schedule from index.js (no HTTP endpoint).
export async function sweepTimedOut() {
  const conn = await (await getPool()).getConnection();
  try {
    let ids = [];
    try {
      ids = (await conn.execute(
        `SELECT j.id FROM dbops_admin.act_run_log j WHERE j.status IN ('DISPATCHED','RUNNING') AND j.dispatched_at < SYSTIMESTAMP - :secs/86400`,
        { secs: JOB_TIMEOUT_S })).rows.map((x) => Number(x[0]));
    } catch (_) { ids = []; }
    const u = await conn.execute(
      `UPDATE dbops_admin.act_run_log
       SET status = 'TIMED_OUT', finished_at = SYSTIMESTAMP
       WHERE status IN ('DISPATCHED','RUNNING')
         AND dispatched_at < SYSTIMESTAMP - :secs/86400`,
      { secs: JOB_TIMEOUT_S });
    for (const id of ids) await notifyJobFinished(conn, id, 'TIMED_OUT');
    await conn.commit();
    return u.rowsAffected || 0;
  } finally { conn.release(); }
}
// PENDING jobs that no agent claimed (server has no live agent) would otherwise sit
// in ACT_RUN_LOG forever and could fire unexpectedly if an agent shows up much later.
export async function sweepExpiredPending() {
  const conn = await (await getPool()).getConnection();
  try {
    // PENDING_TTL_S is a module constant (not user input), so it is inlined rather than
    // bound twice - keeps to the single-use-per-placeholder convention noted in the header.
    const u = await conn.execute(
      `UPDATE dbops_admin.act_run_log
       SET status = 'TIMED_OUT', finished_at = SYSTIMESTAMP,
           output = 'expired: no agent claimed this job within ${PENDING_TTL_S}s'
       WHERE status = 'PENDING' AND started_at < SYSTIMESTAMP - ${PENDING_TTL_S}/86400`);
    await conn.commit();
    return u.rowsAffected || 0;
  } finally { conn.release(); }
}
// OFFLINE detection (design §5.3: missed-heartbeat threshold). The recovery half
// (OFFLINE -> VERIFIED on next telemetry) already lives in ingestTelemetry.
export async function sweepOffline() {
  const sch = await loadSchedule();
  const osIv = (sch.os && sch.os.interval) || 20;
  const OFFLINE_SECS = Math.max(OFFLINE_AFTER_S, 3 * osIv + 30);     // a slower heartbeat must not read as 'offline'
  const conn = await (await getPool()).getConnection();
  try {
    const stale = `SELECT c.server_id FROM dbops_admin.agt_credentials c
                   WHERE c.status = 'ACTIVE' AND c.last_heartbeat_at IS NOT NULL
                     AND c.last_heartbeat_at < SYSTIMESTAMP - :secs/86400`;
    const flipping = await conn.execute(
      `SELECT id, hostname, environment FROM dbops_admin.reg_servers WHERE verification_status = 'VERIFIED' AND id IN (` + stale + `)`, { secs: OFFLINE_SECS });
    for (const x of flipping.rows) await emitNotification(conn, { severity: 'crit', category: 'server', title: 'Server offline: ' + x[1],
      message: 'No agent heartbeat for over ' + OFFLINE_SECS + ' s — the server is down or the agent stopped.', env: x[2], serverId: Number(x[0]),
      dedupeKey: 'srv-down-' + x[0], dedupeSecs: 120 });
    const u = await conn.execute(
      `UPDATE dbops_admin.reg_servers SET verification_status = 'OFFLINE'
       WHERE verification_status = 'VERIFIED' AND id IN (` + stale + `)`, { secs: OFFLINE_SECS });
    // reflect it in current-state too, so the UI stops showing a stale 'OK'
    await conn.execute(
      `UPDATE dbops_admin.cur_server_status SET status = 'OFFLINE'
       WHERE status <> 'OFFLINE' AND server_id IN (` + stale + `)`, { secs: OFFLINE_SECS });
    await conn.commit();
    return u.rowsAffected || 0;
  } finally { conn.release(); }
}
// Validate job parameters against the action's parameters_schema BEFORE queueing.
// Schema shape (ACT_CATALOG.PARAMETERS): { name: {type, required, default?} }.
// Rejects unknown keys, wrong types, missing required, and control chars in strings
// (a newline in cron_line would otherwise inject extra crontab lines).
export function validateParams(schemaJson, params, actionName) {
  let schema = {};
  try { schema = schemaJson ? JSON.parse(schemaJson) : {}; } catch (_) { schema = {}; }
  const p = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
  const bad = (m) => Object.assign(new Error('invalid parameters for ' + actionName + ': ' + m), { status: 400 });
  for (const k of Object.keys(p)) if (!(k in schema)) throw bad('unknown parameter ' + k);
  for (const [k, def] of Object.entries(schema)) {
    const v = p[k];
    if (v === undefined || v === null || v === '') { if (def.required) throw bad(k + ' is required'); continue; }
    if (def.type === 'integer') {
      if (!Number.isInteger(v) || v <= 0 || v > 2147483647) throw bad(k + ' must be a positive integer');
    } else if (def.type === 'string') {
      if (typeof v !== 'string' || v.length > 1000) throw bad(k + ' must be a string (max 1000 chars)');
      if (/[\x00-\x08\x0a-\x1f\x7f]/.test(v)) throw bad(k + ' contains control characters');
    } else if (def.type === 'boolean') {
      if (typeof v !== 'boolean') throw bad(k + ' must be true or false');
    } else throw bad('unsupported type for ' + k);
  }
  return p;
}
// Env-scope check: a user is allowed to touch a target in environment `env` ONLY
// if their envs include the wildcard 'ALL' (the explicit, deliberate grant of
// everything) OR the specific env. FAIL-CLOSED: a user with no env scope configured
// has NO access (empty scope = no environments), not unrestricted. This is a gate
// in front of WRITE actions, so it must fail-closed — absence of a scope row is not
// a grant. (The live admin user carries an explicit 'ALL' scope, so it is unaffected.)
export function envScoped(user, env) {
  if (!user || !user.envs || user.envs.length === 0) return false;   // fail-closed
  if (user.envs.includes('ALL')) return true;                        // explicit wildcard grant
  return env != null && user.envs.includes(env);
}
// TRIGGER (Part A.4): a UI/admin action creates a PENDING job. RBAC-gated on the
// string permission 'run.actions' (checked in the route). Env-scoped: the target
// server must be in an environment the caller is scoped to.
export async function triggerAction({ serverId, databaseId, actionName, parameters }, user) {
  const conn = await (await getPool()).getConnection();
  try {
    if (!actionName) throw Object.assign(new Error('action_name required'), { status: 400 });
    // resolve target (server and/or database). The proof-of-concept action targets a
    // DATABASE; the job is claimed by the SERVER that owns the target.
    let targetType, targetId, ownerServerId, targetEnv;
    if (databaseId != null) {
      const d = await conn.execute(
        `SELECT id, server_id, environment FROM dbops_admin.reg_databases WHERE id = :id`,
        { id: Number(databaseId) });
      if (d.rows.length === 0) throw Object.assign(new Error('unknown database'), { status: 404 });
      targetType = 'DATABASE'; targetId = Number(d.rows[0][0]);
      ownerServerId = Number(d.rows[0][1]);
      targetEnv = d.rows[0][2];
      // env scope: the database's environment must be one the caller is scoped to
      if (!envScoped(user, d.rows[0][2]))
        throw Object.assign(new Error('not scoped to this environment'), { status: 403 });
    } else if (serverId != null) {
      const s = await conn.execute(
        `SELECT id, environment FROM dbops_admin.reg_servers WHERE id = :id`, { id: Number(serverId) });
      if (s.rows.length === 0) throw Object.assign(new Error('unknown server'), { status: 404 });
      targetType = 'SERVER'; targetId = Number(s.rows[0][0]);
      ownerServerId = Number(s.rows[0][0]);
      targetEnv = s.rows[0][1];
      if (!envScoped(user, s.rows[0][1]))
        throw Object.assign(new Error('not scoped to this environment'), { status: 403 });
    } else {
      throw Object.assign(new Error('server_id or database_id required'), { status: 400 });
    }

    // NO PRODUCTION-ONLY RESTRICTIONS (decision 2026-10-25, batch 20.1): every action is available in every environment.
    // What differs for PROD is the human step, not the functionality: the UI asks for an extra confirmation (acknowledge
    // "this is PRODUCTION" + type the name) before any state-changing action. RBAC (run.actions) and the caller's
    // environment scope (checked above) remain the access control, and every action is audited with its target.
    // (Removed here: the PROD crontab rejection, the PROD provision/deprovision rejection, the DBOPS_PROD_STARTUP gate and
    // the DBOPS_PROD_STRUCTURAL gate.)

    // Redo / archivelog / FRA actions (batch 20) target a DATABASE (the CDB or non-CDB instance), never a PDB and never
    // ATP. The SID comes from the registry (below), never from the caller.
    const lcName = String(actionName).toLowerCase();
    if (REDO_ACTIONS.has(lcName)) {
      if (targetType !== 'DATABASE') throw Object.assign(new Error(actionName + ' needs a database target (database_id)'), { status: 400 });
    }
    // resolve the action: active, latest version, by name
    const a = await conn.execute(
      `SELECT id, version, lane, is_active, TO_CHAR(parameters) FROM dbops_admin.act_catalog
       WHERE lower(name) = lower(:n) AND is_active = 1
         AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog
                        WHERE lower(name) = lower(:n) AND is_active = 1)`,
      { n: actionName });
    if (a.rows.length === 0)
      throw Object.assign(new Error('unknown or inactive action: ' + actionName), { status: 404 });
    const action = a.rows[0];
    parameters = validateParams(action[4], parameters, actionName);
    if (targetType === 'DATABASE' && DB_AWARE_ACTIONS.has(String(actionName).toLowerCase())) {
      // this database's own write account + connect string, from the registry (validated; not user input)
      try {
        const dr = await conn.execute(`SELECT sid, connection_ref FROM dbops_admin.reg_databases WHERE id = :1`, [targetId]);
        const dsid = dr.rows[0] && dr.rows[0][0], ddsn = dr.rows[0] && dr.rows[0][1] && String(dr.rows[0][1]).trim();
        parameters = { ...parameters };
        if (dsid && SID_RE.test(dsid)) parameters.dbsid = dsid;
        if (ddsn && DSN_RE.test(ddsn)) parameters.dsn = ddsn;
      } catch (_) { /* registry columns not migrated yet: per-box credential behaviour */ }
    }
    if (REDO_ACTIONS.has(lcName)) {
      const dr = await conn.execute(`SELECT sid, db_type FROM dbops_admin.reg_databases WHERE id = :1`, [targetId]);
      if (dr.rows[0] && String(dr.rows[0][1] || '') === 'ATP') throw Object.assign(new Error('not available for an ATP database (Oracle manages redo and archiving)'), { status: 400 });
      const dsid = dr.rows[0] && dr.rows[0][0] ? String(dr.rows[0][0]) : '';
      if (!SID_RE.test(dsid)) throw Object.assign(new Error('this database has no SID in the registry yet — set it first (Admin → Registry)'), { status: 409 });
      parameters = { ...parameters, dbsid: dsid };      // overrides anything the caller sent
    }
    if (String(actionName).toLowerCase() === 'startup_database') {
      // only an instance REGISTERED on this very server can be started (the SID never comes from free text)
      const sidp = String((parameters && parameters.dbsid) || '');
      const ok = SID_RE.test(sidp) && (await conn.execute(
        `SELECT 1 FROM dbops_admin.reg_databases WHERE server_id = :s AND sid = :x`, { s: ownerServerId, x: sidp })).rows.length > 0;
      if (!ok) throw Object.assign(new Error('dbsid is not a database registered on this server'), { status: 400 });
      if (parameters.mode != null && !['open', 'mount', 'nomount'].includes(String(parameters.mode))) throw Object.assign(new Error('mode must be open, mount or nomount'), { status: 400 });
    }
    // the owner server must be VERIFIED (agent enrolled) before a job can be queued
    const sv = await conn.execute(
      `SELECT verification_status FROM dbops_admin.reg_servers WHERE id = :id`, { id: ownerServerId });
    if (sv.rows.length === 0 || sv.rows[0][0] !== 'VERIFIED')
      throw Object.assign(new Error('owner server not verified (agent not enrolled)'), { status: 409 });

    // WRITE-lane serialization guard at queue time too (defense in depth): reject
    // queueing a WRITE if another WRITE is already in-flight for the owner server.
    if (action[2] === 'WRITE') {
      const wf = await conn.execute(
        `SELECT COUNT(*) FROM dbops_admin.act_run_log j
         JOIN dbops_admin.act_catalog a ON a.id = j.action_id
         WHERE ((j.target_type = 'SERVER' AND j.target_id = :sid)
             OR (j.target_type = 'DATABASE' AND j.target_id IN
                   (SELECT id FROM dbops_admin.reg_databases WHERE server_id = :sid)))
           AND a.lane = 'WRITE'
           AND j.status IN ('PENDING','DISPATCHED','RUNNING')`, { sid: ownerServerId });
      if ((wf.rows[0][0] || 0) > 0)
        throw Object.assign(new Error('a write action is already in progress for this server'), { status: 409 });
    }

    const paramsJson = JSON.stringify(parameters || {});
    // NOTE: the live ACT_RUN_LOG has no triggered_by column (it's a Phase-0-spec
    // field not present on this box), so we omit it. triggered_by is implied by
    // actor_user_id being a real dashboard user (dashboard_manual by definition).
    // Sequence-backed ID: use RETURNING id INTO a typed OUT bind.
    const ipp = await ipParts(conn);
    const ins = await conn.execute(
      `INSERT INTO dbops_admin.act_run_log
         (actor_user_id, target_type, target_id, action_id, action_version,
          parameters_used, status, started_at${ipp.col})
       VALUES (:actor, :tt, :tid, :aid, :ver, :params, 'PENDING', SYSTIMESTAMP${ipp.val})
       RETURNING id INTO :rid`,
      { actor: (user.userId != null ? user.userId : user.id), tt: targetType, tid: targetId, aid: Number(action[0]),
        ver: Number(action[1]), params: paramsJson, ...ipp.binds,
        rid: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT } });
    const newId = Number(ins.outBinds.rid);
    await conn.commit();
    return { job_id: newId, status: 'PENDING', action: actionName, action_version: Number(action[1]) };
  } catch (e) {
    try { await conn.rollback(); } catch (_) {}
    throw e;
  } finally { conn.release(); }
}
// Read current job statuses for the UI (poll the status of a job / recent jobs).
export async function listRecentJobs(limit = 50) {
  const conn = await (await getPool()).getConnection();
  try {
    // Live ACT_RUN_LOG has no created_at; STARTED_AT is when it was queued.
    const r = await conn.execute(
      `SELECT j.id, a.name, j.target_type, j.target_id, j.status, j.actor_user_id,
              u.name, j.started_at, j.dispatched_at, j.finished_at
       FROM dbops_admin.act_run_log j
       LEFT JOIN dbops_admin.act_catalog a ON a.id = j.action_id
       LEFT JOIN dbops_admin.sec_users u ON u.id = j.actor_user_id
       ORDER BY j.id DESC FETCH FIRST :n ROWS ONLY`,
      { n: Number(limit) });
    return (r.rows || []).map((row) => ({
      id: Number(row[0]), action_name: row[1], target_type: row[2], target_id: Number(row[3]),
      status: row[4], actor_user_id: row[5] ? Number(row[5]) : null, actor_name: row[6] || null,
      created_at: row[7] ? new Date(row[7]).toISOString() : null,
      dispatched_at: row[8] ? new Date(row[8]).toISOString() : null,
      finished_at: row[9] ? new Date(row[9]).toISOString() : null,
    }));
  } finally { conn.release(); }
}
// ---- Onboarding: provision accounts, verify, remove ----------------------------------------
// WRITE jobs go through triggerAction (RBAC, env scope, one-write-at-a-time, audit) and we wait for them here.
export async function runWriteAndWait(actionName, serverId, parameters, user, waitMs) {
  const t = await triggerAction({ serverId: Number(serverId), actionName, parameters }, user);
  const deadline = Date.now() + (waitMs || 190000);
  while (Date.now() < deadline) {
    const c2 = await (await getPool()).getConnection();
    let row;
    try {
      row = (await c2.execute(`SELECT status, output AS "OUTPUT" FROM dbops_admin.act_run_log WHERE id = :id`, { id: t.job_id },
        { fetchInfo: { OUTPUT: { type: oracledb.STRING } } })).rows[0];
    } finally { c2.release(); }
    if (row && ['COMPLETED', 'FAILED', 'TIMED_OUT'].includes(row[0])) {
      const raw = String(row[1] || ''); const cut = raw.indexOf('\n[error] ');
      let data = null; try { data = JSON.parse((cut >= 0 ? raw.slice(0, cut) : raw).trim().split('\n').pop() || 'null'); } catch (_) {}
      return { job_id: t.job_id, status: row[0], data, raw: raw.slice(0, 600) };
    }
    await sleep(700);
  }
  throw httpErr('the agent did not finish within ' + Math.round((waitMs || 190000) / 1000) + 's', 504);
}
// One job's status (+ output when the caller may see it) — the UI polls this after a write.
export async function getJob(jobId, user) {
  const id = Number(jobId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid job id', 400);
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT j.id, a.name, a.lane, j.status, j.output AS "OUTPUT", j.finished_at,
              CASE j.target_type WHEN 'SERVER' THEN s.environment ELSE d.environment END
       FROM dbops_admin.act_run_log j
       JOIN dbops_admin.act_catalog a ON a.id = j.action_id
       LEFT JOIN dbops_admin.reg_servers   s ON j.target_type = 'SERVER'   AND s.id = j.target_id
       LEFT JOIN dbops_admin.reg_databases d ON j.target_type = 'DATABASE' AND d.id = j.target_id
       WHERE j.id = :id`, { id }, { fetchInfo: { OUTPUT: { type: oracledb.STRING } } });
    if (!r.rows.length) throw httpErr('unknown job', 404);
    const row = r.rows[0];
    if (!envScoped(user, row[6])) throw httpErr('not scoped to this environment', 403);
    const perms = user.perms || [];
    const mayRead = row[2] === 'READ' || perms.includes('run.actions') || perms.includes('view.audit');
    const out = mayRead && row[4] ? String(row[4]).slice(0, 20000) : null;
    return { id: Number(row[0]), action_name: row[1], lane: row[2], status: row[3],
             finished: ['COMPLETED', 'FAILED', 'TIMED_OUT'].includes(row[3]), output: out };
  } finally { conn.release(); }
}
// Batch 19: where an action was requested from. Only used once migration 026 has added ACT_RUN_LOG.CLIENT_IP.
export async function ipParts(conn) {
  const ip = currentCtx().ip;
  if (!ip || !(await runLogHasIp(conn))) return { col: '', val: '', binds: {} };
  return { col: ', client_ip', val: ', :cip', binds: { cip: String(ip).slice(0, 64) } };
}
