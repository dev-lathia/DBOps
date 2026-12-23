// services/agentBus.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Jobs between hub and agents: catalog, queue, claim, results, sweeps, triggering actions.
import { currentCtx } from '../reqctx.js';
import { runLogHasIp } from '../audit.js';
import { getPool } from '../db/pool.js';
import { httpErr, safeHexEqual, sha256hex, sleep } from '../lib/util.js';
import { DB_AWARE_ACTIONS, DSN_RE, JOB_TIMEOUT_S, OFFLINE_AFTER_S, PENDING_TTL_S, POLL_CEILING_MS, POLL_POLL_MS, REDO_ACTIONS, SID_RE } from '../config/constants.js';
import { emitNotification } from './notifications.js';
import { agentConfig, loadSchedule } from './collectorsConfig.js';
import * as actRepo from '../db/repositories/act.js';   // D3c3: repository
import * as agtRepo from '../db/repositories/agt.js';   // D3c3: repository
import * as regRepo from '../db/repositories/reg.js';   // D3c3: repository
import * as curRepo from '../db/repositories/cur.js';   // D3c3: repository
import * as evtRepo from '../db/repositories/evt.js';   // Batch 78b: the ORA ignore table of a database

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
    const cred = await agtRepo.activeCredential(conn, sid);   // D3c3
    if (!cred || !safeHexEqual(cred.hash, credHash))
      throw Object.assign(new Error('unauthorized'), { status: 401 });
    if (Number(cred.serverId) !== sid)                     // hard identity binding
      throw Object.assign(new Error('unauthorized'), { status: 401 });
    if (!(await regRepo.serverRowExists(conn, sid))) throw Object.assign(new Error('unknown server'), { status: 400 });   // D3c3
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
    return await actRepo.activeCatalog(conn);   // D3c3
  } finally { conn.release(); }
}
// Max catalog version across active rows (for the version-check comparison).
// Catalog stats: the COUNT of active rows and the MAX version. Both must match the
// agent's local catalog for the agent to be considered current. (Max-version alone
// can't detect a NEW action added at the same version — the count catches that.)
export async function catalogStats() {
  const conn = await (await getPool()).getConnection();
  try {
    return await actRepo.catalogStats(conn);   // D3c3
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
  const writeBlocked = (await actRepo.writesInFlight(conn, serverId)) > 0;   // D3c3: db/repositories/act.js

  // 2. pick the next candidate atomically (READ first, then created_at; skip locked)
  //    while a WRITE is in flight, only READ-lane jobs are offered
  const jobId = await actRepo.nextPendingJobId(conn, serverId, writeBlocked);
  if (jobId == null) return null;

  // 3. claim it: flip PENDING -> DISPATCHED; row-count check for the race
  if ((await actRepo.markDispatched(conn, jobId)) !== 1) return null;  // a concurrent poll claimed it; discard

  // 4. fetch the job details to return
  const job = await actRepo.claimedJob(conn, jobId);
  let params = null;
  try { params = job.paramsText ? JSON.parse(job.paramsText) : null; } catch (_) { params = job.paramsText; }
  return {
    id: Number(job.id),
    action_name: job.actionName,
    action_version: Number(job.version),
    lane: job.lane,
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
    const j = await actRepo.jobForNotice(conn, jobId);   // D3c3
    if (!j || j.lane !== 'WRITE') return;
    const { name, targetType: tt, targetId: tid, actorUserId: actor, environment: env, targetLabel: label, serverId: srv, paramsText: pj } = j;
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
    const j = await actRepo.jobOwner(conn, jobId);   // D3c3
    if (!j)
      throw Object.assign(new Error('unknown job'), { status: 404 });
    if (Number(j.ownerServerId) !== sid)
      throw Object.assign(new Error('job does not belong to this server'), { status: 400 });
    // only accept from a non-terminal state (DISPATCHED or RUNNING)
    const curStatus = j.status;
    if (curStatus !== 'DISPATCHED' && curStatus !== 'RUNNING')
      throw Object.assign(new Error('job already in terminal state: ' + curStatus), { status: 400 });

    // output: combine output + error if present (bounded)
    let out = String(p.output != null ? p.output : '');
    if (p.error != null && p.error !== '') out += (out ? '\n' : '') + '[error] ' + p.error;
    const changed = await actRepo.finishDispatched(conn, jobId, status, out || null);
    if (changed !== 1) {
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
      ids = await actRepo.overdueJobIds(conn, JOB_TIMEOUT_S);   // D3c3
    } catch (_) { ids = []; }
    const n = await actRepo.markOverdueTimedOut(conn, JOB_TIMEOUT_S);
    for (const id of ids) await notifyJobFinished(conn, id, 'TIMED_OUT');
    await conn.commit();
    return n || 0;
  } finally { conn.release(); }
}
// PENDING jobs that no agent claimed (server has no live agent) would otherwise sit
// in ACT_RUN_LOG forever and could fire unexpectedly if an agent shows up much later.
export async function sweepExpiredPending() {
  const conn = await (await getPool()).getConnection();
  try {
    // PENDING_TTL_S is a module constant (not user input), so it is inlined rather than
    // bound twice - keeps to the single-use-per-placeholder convention noted in the header.
    const n = await actRepo.expirePending(conn, PENDING_TTL_S);   // D3c3
    await conn.commit();
    return n || 0;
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
    // D3c2: the three statements (and their shared "silent agent" sub-query) are fixed text in the catalogue
    const flipping = await regRepo.serversGoingOffline(conn, OFFLINE_SECS);   // D3c3
    for (const x of flipping) await emitNotification(conn, { severity: 'crit', category: 'server', title: 'Server offline: ' + x.hostname,
      message: 'No agent heartbeat for over ' + OFFLINE_SECS + ' s — the server is down or the agent stopped.', env: x.environment, serverId: Number(x.id),
      dedupeKey: 'srv-down-' + x.id, dedupeSecs: 120 });
    const u = { rowsAffected: await regRepo.markSilentServersOffline(conn, OFFLINE_SECS) };
    // reflect it in current-state too, so the UI stops showing a stale 'OK'
    await curRepo.markServersOffline(conn, OFFLINE_SECS);   // D3c3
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
      // Batch 78b: a schema may allow a longer string with "max" (capped at 30000; ora_ignore_write's change list), default 1000
      const max = Number.isInteger(def.max) && def.max > 0 ? Math.min(def.max, 30000) : 1000;
      if (typeof v !== 'string' || v.length > max) throw bad(k + ' must be a string (max ' + max + ' chars)');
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
export const INSTANCE_INTERNAL = Symbol('instance-control');   // Batch 81: only services/instanceControl.js holds it
export function envScoped(user, env) {
  if (!user || !user.envs || user.envs.length === 0) return false;   // fail-closed
  if (user.envs.includes('ALL')) return true;                        // explicit wildcard grant
  return env != null && user.envs.includes(env);
}
// TRIGGER (Part A.4): a UI/admin action creates a PENDING job. RBAC-gated on the
// string permission 'run.actions' (checked in the route). Env-scoped: the target
// server must be in an environment the caller is scoped to.
export async function triggerAction({ serverId, databaseId, actionName, parameters, internal }, user) {   // internal: Batch 81 (instance_control only via its own service)
  const conn = await (await getPool()).getConnection();
  try {
    if (!actionName) throw Object.assign(new Error('action_name required'), { status: 400 });
    // resolve target (server and/or database). The proof-of-concept action targets a
    // DATABASE; the job is claimed by the SERVER that owns the target.
    let targetType, targetId, ownerServerId, targetEnv;
    if (databaseId != null) {
      const d = await regRepo.databaseOwner(conn, Number(databaseId));   // D3c3
      if (!d) throw Object.assign(new Error('unknown database'), { status: 404 });
      targetType = 'DATABASE'; targetId = Number(d.id);
      ownerServerId = Number(d.serverId);
      targetEnv = d.environment;
      // env scope: the database's environment must be one the caller is scoped to
      if (!envScoped(user, d.environment))
        throw Object.assign(new Error('not scoped to this environment'), { status: 403 });
    } else if (serverId != null) {
      const s = await regRepo.serverEnv(conn, Number(serverId));
      if (!s) throw Object.assign(new Error('unknown server'), { status: 404 });
      targetType = 'SERVER'; targetId = Number(s.id);
      ownerServerId = Number(s.id);
      targetEnv = s.environment;
      if (!envScoped(user, s.environment))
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
    const action = await actRepo.latestAction(conn, actionName);   // D3c3
    if (!action)
      throw Object.assign(new Error('unknown or inactive action: ' + actionName), { status: 404 });
    parameters = validateParams(action.parametersSchema, parameters, actionName);
    if (targetType === 'DATABASE' && DB_AWARE_ACTIONS.has(String(actionName).toLowerCase())) {
      // this database's own write account + connect string, from the registry (validated; not user input)
      try {
        const dr = await regRepo.databaseSidDsn(conn, targetId);
        const dsid = dr && dr.sid, ddsn = dr && dr.connectionRef && String(dr.connectionRef).trim();
        parameters = { ...parameters };
        if (dsid && SID_RE.test(dsid)) parameters.dbsid = dsid;
        if (ddsn && DSN_RE.test(ddsn)) parameters.dsn = ddsn;
      } catch (_) { /* registry columns not migrated yet: per-box credential behaviour */ }
    }
    if (REDO_ACTIONS.has(lcName)) {
      const dr = await regRepo.databaseSidType(conn, targetId);
      if (dr && String(dr.dbType || '') === 'ATP') throw Object.assign(new Error('not available for an ATP database (Oracle manages redo and archiving)'), { status: 400 });
      const dsid = dr && dr.sid ? String(dr.sid) : '';
      if (!SID_RE.test(dsid)) throw Object.assign(new Error('this database has no SID in the registry yet — set it first (Admin → Registry)'), { status: 409 });
      parameters = { ...parameters, dbsid: dsid };      // overrides anything the caller sent
    }
    if (lcName === 'ora_ignore_write') {
      // Batch 78b (D13): the change goes into the database's OWN ignore table, whose owner / table the log-table registry resolved,
      // through local sysdba on its own server. Owner, table and SID are always taken from the registry here (whatever the caller sent).
      if (targetType !== 'DATABASE') throw Object.assign(new Error('ora_ignore_write needs a database target (database_id)'), { status: 400 });
      const it = await evtRepo.ignoreTableFor(conn, targetId);
      if (!it) throw Object.assign(new Error('no ignore table is known for this database (Log tables: ORA_ERROR_IGNORE_LIST not resolved)'), { status: 409 });
      const dr = await regRepo.databaseSidType(conn, targetId);
      if (dr && String(dr.dbType || '') === 'ATP') throw Object.assign(new Error('not available for an ATP database'), { status: 400 });
      const dsid = dr && dr.sid ? String(dr.sid) : '';
      if (!SID_RE.test(dsid)) throw Object.assign(new Error('this database has no SID in the registry yet — set it first (Admin → Registry)'), { status: 409 });
      parameters = { ...parameters, owner: String(it.owner), table: String(it.table), dbsid: dsid };
    }
    if (lcName === 'instance_control' || lcName === 'instance_state') {
      // Batch 81 (feature plan 6.6): start / stop steps of a running instance. A database target only (never a PDB row, never ATP); the SID
      // always from the registry. instance_control is queued only by services/instanceControl.js (the PROD typed name, ABORT for admins,
      // the planned-downtime window); the generic /api/actions/trigger cannot reach it.
      if (lcName === 'instance_control' && internal !== INSTANCE_INTERNAL) throw Object.assign(new Error('instance_control runs from the database page (Start / stop), not as a free action'), { status: 403 });
      if (targetType !== 'DATABASE') throw Object.assign(new Error(actionName + ' needs a database target (database_id)'), { status: 400 });
      const dr = await regRepo.databaseSidType(conn, targetId);
      if (dr && String(dr.dbType || '') === 'ATP') throw Object.assign(new Error('an Autonomous Database is started and stopped in the OCI console, not from DBOps'), { status: 400 });
      const dsid = dr && dr.sid ? String(dr.sid) : '';
      if (!SID_RE.test(dsid)) throw Object.assign(new Error('this database has no SID in the registry yet — set it first (Admin → Registry)'), { status: 409 });
      parameters = { ...parameters, dbsid: dsid };
      if (lcName === 'instance_control') {
        const op = String(parameters.op || ''); const mode = parameters.shutdown_mode == null ? null : String(parameters.shutdown_mode);
        if (!['mount', 'open', 'open_read_only', 'shutdown'].includes(op)) throw Object.assign(new Error('op must be mount, open, open_read_only or shutdown'), { status: 400 });
        if (op === 'shutdown' && !['immediate', 'transactional', 'normal', 'abort'].includes(mode || '')) throw Object.assign(new Error('shutdown_mode must be immediate, transactional, normal or abort'), { status: 400 });
        if (op !== 'shutdown' && mode != null) throw Object.assign(new Error('shutdown_mode is only for op shutdown'), { status: 400 });
        if (mode === 'abort' && !(user.roles || []).some((r) => String(r).toLowerCase() === 'admin')) throw Object.assign(new Error('SHUTDOWN ABORT is for admins only'), { status: 403 });
      }
    }
    if (String(actionName).toLowerCase() === 'startup_database') {
      // only an instance REGISTERED on this very server can be started (the SID never comes from free text)
      const sidp = String((parameters && parameters.dbsid) || '');
      const ok = SID_RE.test(sidp) && (await regRepo.sidRegisteredOnServer(conn, ownerServerId, sidp));
      if (!ok) throw Object.assign(new Error('dbsid is not a database registered on this server'), { status: 400 });
      if (parameters.mode != null && !['open', 'mount', 'nomount'].includes(String(parameters.mode))) throw Object.assign(new Error('mode must be open, mount or nomount'), { status: 400 });
    }
    // the owner server must be VERIFIED (agent enrolled) before a job can be queued
    const sv = await regRepo.ownerServerState(conn, ownerServerId);
    if (!sv || sv.status !== 'VERIFIED')
      throw Object.assign(new Error('owner server not verified (agent not enrolled)'), { status: 409 });

    // WRITE-lane serialization guard at queue time too (defense in depth): reject
    // queueing a WRITE if another WRITE is already in-flight for the owner server.
    if (action.lane === 'WRITE') {
      if ((await actRepo.writesQueuedOrRunning(conn, ownerServerId)) > 0)
        throw Object.assign(new Error('a write action is already in progress for this server'), { status: 409 });
    }

    const paramsJson = JSON.stringify(parameters || {});
    // NOTE: the live ACT_RUN_LOG has no triggered_by column (it's a Phase-0-spec
    // field not present on this box), so we omit it. triggered_by is implied by
    // actor_user_id being a real dashboard user (dashboard_manual by definition).
    // Sequence-backed ID: use RETURNING id INTO a typed OUT bind.
    const cip = await runLogClientIp(conn);
    const newId = await actRepo.queueAction(conn, { actorUserId: (user.userId != null ? user.userId : user.id), targetType, targetId,
      actionId: action.id, version: action.version, paramsJson }, cip);
    await conn.commit();
    return { job_id: newId, status: 'PENDING', action: actionName, action_version: action.version };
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
    return await actRepo.recentJobs(conn, limit);   // D3c3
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
      row = await actRepo.jobStatus(c2, t.job_id);   // D3c3
    } finally { c2.release(); }
    if (row && ['COMPLETED', 'FAILED', 'TIMED_OUT'].includes(row.status)) {
      const raw = String(row.output || ''); const cut = raw.indexOf('\n[error] ');
      let data = null; try { data = JSON.parse((cut >= 0 ? raw.slice(0, cut) : raw).trim().split('\n').pop() || 'null'); } catch (_) {}
      return { job_id: t.job_id, status: row.status, data, raw: raw.slice(0, 600) };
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
    const job = await actRepo.jobForViewer(conn, id);   // D3c3
    if (!job) throw httpErr('unknown job', 404);
    if (!envScoped(user, job.environment)) throw httpErr('not scoped to this environment', 403);
    const perms = user.perms || [];
    const mayRead = job.lane === 'READ' || perms.includes('run.actions') || perms.includes('view.audit');
    const out = mayRead && job.output ? String(job.output).slice(0, 20000) : null;
    return { id: Number(job.id), action_name: job.actionName, lane: job.lane, status: job.status,
             finished: ['COMPLETED', 'FAILED', 'TIMED_OUT'].includes(job.status), output: out };
  } finally { conn.release(); }
}
// Batch 19: where an action was requested from. Only used once migration 026 has added ACT_RUN_LOG.CLIENT_IP.
// Returns the caller's address for a new ACT_RUN_LOG row, or null (no address, or no CLIENT_IP column yet).
// Batch 56 (D3c3): was ipParts(), which returned the SQL fragments; db/repositories/act.js builds those now.
export async function runLogClientIp(conn) {
  const ip = currentCtx().ip;
  if (!ip || !(await runLogHasIp(conn))) return null;
  return ip;
}
