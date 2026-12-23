// credentials.js — Phase C2 (batch 42): DBOps database accounts — listing, rotation (manual, scheduled, PROD approval),
// migration to the approved names and retirement of legacy accounts. No secret ever passes through the hub: every change
// runs as an audited WRITE action on the database's own server (agent 1.22.0 scripts), and the hub only keeps state
// (REG_DB_CREDENTIAL_META from migration 045, SEC_CRED_ROTATIONS from 046).
//
// Policy (CFG_CREDENTIAL_POLICY): passwords expire at 180 days; rotation is due at 150. Environments in AUTO_ROTATE_ENVS
// (RND, DEV, TEST) are rotated by the hub on its own, as the `dbops-scheduler` identity (a DISABLED SEC_USERS row, so the
// audit trail never names a person for automatic work). PROD (PROD_REQUIRES_APPROVAL = 1) and any environment not listed
// wait in AWAITING_APPROVAL until a person with run.actions in that environment approves.
import * as agent from './agent.js';
import * as actRepo from './db/repositories/act.js';   // D3c3: repository
import * as cfgRepo from './db/repositories/cfg.js';   // D3c3: repository
import * as regRepo from './db/repositories/reg.js';   // D3c3: repository
import * as secRepo from './db/repositories/sec.js';   // D3c3: repository

const ACTIONS = { rotate: 'rotate_db_credential', migrate: 'migrate_db_accounts', retire: 'retire_legacy_accounts' };
const SID_RE = /^[A-Za-z0-9_+#.$\-]{1,64}$/;          // same as agent.js
const WAIT_MS = 200000;                               // the agent's own timeouts are 120-230 s
const DEFAULT_POLICY = { expiry_days: 180, rotate_after_days: 150, warn_days: 14, auto_envs: ['RND', 'DEV', 'TEST'], prod_requires_approval: true };
const httpErr = (m, s) => Object.assign(new Error(m), { status: s });
const iso = (d) => (d ? new Date(d).toISOString() : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withConn(fn) {
  const conn = await (await agent.getPool()).getConnection();
  try { return await fn(conn); } finally { conn.release(); }
}

export async function loadPolicy(conn) {
  try {
    const p = await cfgRepo.readCredentialPolicy(conn);   // D3c3: read + mapping in the repository
    if (!p) return { ...DEFAULT_POLICY };
    return p;
  } catch (_) { return { ...DEFAULT_POLICY }; }
}

// Does this environment rotate without a person? PROD never does while PROD_REQUIRES_APPROVAL = 1.
export function autoRotates(policy, env) {
  const e = String(env || '').toUpperCase();
  if (e === 'PROD' && policy.prod_requires_approval) return false;
  return policy.auto_envs.includes(e);
}

async function dbRow(conn, id) {
  const db = await regRepo.databaseBrief(conn, id);   // D3c3
  if (!db) throw httpErr('unknown database', 404);
  return db;
}

// The outcome of a finished job: the script's last JSON line (its {ok, steps}), or the raw tail.
function parseOutput(raw) {
  const s = String(raw || ''); const cut = s.indexOf('\n[error] ');
  try { return JSON.parse((cut >= 0 ? s.slice(0, cut) : s).trim().split('\n').pop() || 'null'); } catch (_) { return null; }
}
function summarize(status, data, raw) {
  if (data && Array.isArray(data.steps)) {
    const bad = data.steps.filter((x) => x.status === 'error');
    if (bad.length) return bad.map((x) => x.name + ': ' + x.detail).join(' · ').slice(0, 900);
    const done = data.steps.filter((x) => /^rotate_|^lock:|^switch$/.test(x.name)).map((x) => x.detail);
    return (done.join(' · ') || (data.ok ? 'ok' : 'failed')).slice(0, 900);
  }
  return (status + ': ' + String(raw || '').slice(0, 400)).slice(0, 900);
}

async function waitJob(jobId, ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const row = await withConn(async (c) => actRepo.jobStatus(c, jobId));   // D3c3
    if (row && ['COMPLETED', 'FAILED', 'TIMED_OUT'].includes(row.status)) return { status: row.status, raw: String(row.output || '') };
    await sleep(800);
  }
  return null;                          // still running: the scheduler's reconcile step finishes the record later
}

// Record a finished rotation on the request row and on the database's accounts (the agent's next hourly report then
// brings the exact new expiry and set time).
async function finishRotation(conn, reqId, dbId, ok, result, policy) {
  await secRepo.finishRotationRequest(conn, reqId, ok ? 'DONE' : 'FAILED', result);   // D3c3
  try {
    await regRepo.updateCredentialMetaAfterRotation(conn,
      { result: (ok ? 'OK ' : 'FAILED ') + new Date().toISOString().slice(0, 16) + ' — ' + String(result || '').slice(0, 300), ok, rotateAfterDays: policy.rotate_after_days, databaseId: dbId });
  } catch (_) { /* 045 not applied */ }
  await conn.commit();
}

// Queue a rotation job and record it. Returns { reqId, jobId }.
async function queueRotation(db, user, reason, approvedBy, existingReqId) {
  const t = await agent.triggerAction({ serverId: db.serverId, actionName: ACTIONS.rotate, parameters: { dbsid: db.sid } }, user);
  const jobId = Number(t.job_id);
  return withConn(async (conn) => {
    let reqId = existingReqId;
    if (reqId) {
      await secRepo.markRotationQueued(conn, reqId, jobId, approvedBy);   // D3c3
    } else {
      reqId = await secRepo.insertQueuedRotation(conn, { databaseId: db.id, reason, requestedBy: user.name || user.username || '', approvedBy, jobId });
    }
    await conn.commit();
    return { reqId, jobId };
  });
}

// ---------------------------------------------------------------------------------------------------------------- read
export async function listCredentials(user) {
  return withConn(async (conn) => {
    const policy = await loadPolicy(conn);
    const dbs = await regRepo.credentialDatabases(conn);   // D3c3
    let meta = [], reqs = [];
    try {
      meta = await regRepo.credentialMeta(conn);
    } catch (_) { /* 045 not applied */ }
    try {
      reqs = await secRepo.recentRotationRequests(conn);   // D3c3
    } catch (_) { /* 046 not applied */ }
    const byDb = {};
    for (const m of meta) (byDb[m.databaseId] = byDb[m.databaseId] || []).push({
      username: m.username, kind: m.kind, legacy: Number(m.isLegacy) === 1, in_use: Number(m.inUse) === 1, status: m.accountStatus, profile: m.profile,
      created: iso(m.createdAt), expires: iso(m.expiryDate), locked: iso(m.lockDate), last_rotated: iso(m.lastRotatedAt), next_due: iso(m.nextDue), last_result: m.lastResult, reported: iso(m.reportedAt) });
    const reqBy = {};
    for (const q of reqs) (reqBy[q.databaseId] = reqBy[q.databaseId] || []).push({
      id: Number(q.id), reason: q.reason, status: q.status, requested_at: iso(q.requestedAt), requested_by: q.requestedBy, approved_by: q.approvedBy, approved_at: iso(q.approvedAt), job_id: q.jobId != null ? Number(q.jobId) : null, result: q.result });
    const databases = dbs.filter((d) => agent.envScoped(user, d.env)).map((d) => {
      const id = Number(d.id); const rq = reqBy[id] || [];
      return { id, name: d.name, env: d.env, host: d.host, sid: d.sid, type: d.type, accounts: byDb[id] || [],
               auto_rotates: autoRotates(policy, d.env), open_request: rq.find((x) => x.status === 'AWAITING_APPROVAL' || x.status === 'QUEUED') || null, history: rq.slice(0, 5) };
    });
    return { policy, databases };
  });
}

// --------------------------------------------------------------------------------------------------------------- write
// kind: rotate | migrate | retire. A person clicking "Rotate now" IS the approval (the UI asks the PROD confirmation).
export async function runCredentialAction(kind, dbId, dryRun, user) {
  const action = ACTIONS[kind];
  if (!action) throw httpErr('kind must be rotate, migrate or retire', 400);
  const db = await withConn((c) => dbRow(c, dbId));
  if (db.type === 'ATP') throw httpErr('ATP accounts are managed on the ATP side (ADMIN); DBOps does not rotate them yet', 400);
  if (!SID_RE.test(String(db.sid || ''))) throw httpErr('this database has no SID in the registry — set it first (Admin → Registry)', 409);
  if (!agent.envScoped(user, db.env)) throw httpErr('not scoped to this environment', 403);
  const who = String(user.name || user.username || '');
  if (kind === 'rotate' && !dryRun) {
    const open = await withConn(async (c) => secRepo.queuedRotationIds(c, db.id));   // D3c3
    if (open.length) throw httpErr('a rotation for this database is already running', 409);
    const awaitingId = await withConn(async (c) => secRepo.awaitingRotationId(c, db.id));
    const { reqId, jobId } = await queueRotation(db, user, awaitingId != null ? 'DUE' : 'MANUAL', who, awaitingId);
    return finishAndReport(db, reqId, jobId, 'rotate');
  }
  const params = { dbsid: db.sid }; if (dryRun) params.dry_run = true;
  const t = await agent.triggerAction({ serverId: db.serverId, actionName: action, parameters: params }, user);
  const done = await waitJob(Number(t.job_id), WAIT_MS);
  if (!done) return { ok: null, db_name: db.name, kind, job_id: Number(t.job_id), status: 'RUNNING', steps: [] };
  const data = parseOutput(done.raw);
  return { ok: !!(data && data.ok) && done.status === 'COMPLETED', db_name: db.name, kind, dry_run: !!dryRun, job_id: Number(t.job_id), status: done.status, steps: (data && data.steps) || [], raw: data ? undefined : done.raw.slice(0, 600) };
}

async function finishAndReport(db, reqId, jobId, kind) {
  const done = await waitJob(jobId, WAIT_MS);
  if (!done) return { ok: null, db_name: db.name, kind, job_id: jobId, request_id: reqId, status: 'RUNNING', steps: [] };
  const data = parseOutput(done.raw);
  const ok = !!(data && data.ok) && done.status === 'COMPLETED';
  await withConn(async (c) => finishRotation(c, reqId, db.id, ok, summarize(done.status, data, done.raw), await loadPolicy(c)));
  return { ok, db_name: db.name, kind, job_id: jobId, request_id: reqId, status: done.status, steps: (data && data.steps) || [] };
}

export async function approveRotation(reqId, user) {
  const row = await withConn(async (c) => secRepo.rotationRequest(c, reqId));   // D3c3
  if (!row) throw httpErr('unknown rotation request', 404);
  if (row.status !== 'AWAITING_APPROVAL') throw httpErr('this request is ' + String(row.status).toLowerCase().replace('_', ' ') + ', not awaiting approval', 409);
  const db = await withConn((c) => dbRow(c, row.databaseId));
  if (!agent.envScoped(user, db.env)) throw httpErr('not scoped to this environment', 403);
  const { jobId } = await queueRotation(db, user, 'DUE', String(user.name || user.username || ''), Number(row.id));
  return finishAndReport(db, Number(row.id), jobId, 'rotate');
}

export async function cancelRotation(reqId, user) {
  return withConn(async (conn) => {
    const row = await secRepo.rotationRequestForCancel(conn, reqId);   // D3c3
    if (!row) throw httpErr('unknown rotation request', 404);
    if (row.status !== 'AWAITING_APPROVAL') throw httpErr('only a request awaiting approval can be cancelled', 409);
    const db = await dbRow(conn, row.databaseId);
    if (!agent.envScoped(user, db.env)) throw httpErr('not scoped to this environment', 403);
    await secRepo.cancelRotationRequest(conn, reqId, 'cancelled by ' + String(user.name || user.username || ''));
    await conn.commit();
    return { ok: true, db_name: db.name, request_id: Number(reqId) };
  });
}

// ----------------------------------------------------------------------------------------------------------- scheduler
async function schedulerUser(conn) {
  const a = await secRepo.schedulerAccount(conn);   // D3c3
  if (!a) return null;
  return { id: a.id, userId: a.id, name: a.name, username: a.name, envs: ['ALL'], perms: ['run.actions'], roles: [] };
}

// One pass: finish records of jobs that completed, then open new rotations for accounts that are due.
export async function rotationTick() {
  const out = { finished: 0, queued: 0, awaiting: 0, errors: [] };
  await withConn(async (conn) => {
    const policy = await loadPolicy(conn);
    // 1) reconcile QUEUED requests with their jobs
    let open = [];
    try {
      open = await secRepo.queuedRotationsWithJobs(conn);   // D3c3
    } catch (e) { if (/ORA-00942/.test(String(e.message))) return; throw e; }
    for (const { id, databaseId: dbId, jobId, jobStatus: st, output, ageHours: ageH } of open) {
      if (st && ['COMPLETED', 'FAILED', 'TIMED_OUT'].includes(st)) {
        const data = parseOutput(output);
        await finishRotation(conn, Number(id), Number(dbId), !!(data && data.ok) && st === 'COMPLETED', summarize(st, data, output), policy);
        out.finished++;
      } else if (jobId == null && Number(ageH) > 1) {
        await finishRotation(conn, Number(id), Number(dbId), false, 'the job was never queued', policy);
        out.finished++;
      }
    }
    // 2) due accounts: password set (or, before C2, derived from the expiry) at least ROTATE_AFTER_DAYS ago
    const due = await regRepo.dueCredentialDatabases(conn);   // D3c3
    if (!due.length) return;
    const sched = await schedulerUser(conn);
    for (const { id, name, env, serverId, sid, type, nextDue } of due) {
      const db = { id: Number(id), name, env, serverId: Number(serverId), sid, type };
      if (type === 'ATP' || !SID_RE.test(String(sid || ''))) continue;
      if (autoRotates(policy, env) && sched) {
        try { await queueRotation(db, sched, 'DUE', 'policy: automatic for ' + env, null); out.queued++; }
        catch (e) { out.errors.push(name + ': ' + e.message); }      // e.g. another write in progress: tried again next hour
      } else {
        await secRepo.insertAwaitingRotation(conn, db.id, 'due since ' + iso(nextDue).slice(0, 10) + (autoRotates(policy, env) ? '' : (String(env).toUpperCase() === 'PROD' ? ' — PROD needs an approval' : ' — ' + env + ' is not set to rotate automatically')));
        await conn.commit();
        out.awaiting++;
        try {
          await agent.emitNotification(conn, { severity: 'warn', category: 'security', title: 'Password rotation needs approval: ' + name,
            message: 'The DBOps account passwords of ' + name + ' (' + env + ') are due for rotation. Approve it in Admin → Database accounts.',
            env, databaseId: db.id, dedupeKey: 'rot-approve-' + db.id, dedupeSecs: 86400 });
        } catch (_) { /* best effort */ }
      }
    }
  });
  if (out.finished || out.queued || out.awaiting || out.errors.length)
    console.log('[credentials] rotation pass: %d finished, %d queued, %d awaiting approval%s', out.finished, out.queued, out.awaiting, out.errors.length ? '; ' + out.errors.join(' | ') : '');
  return out;
}

export function startCredentialScheduler() {
  const run = () => rotationTick().catch((e) => console.error('[credentials] rotation pass error:', e.message));
  setTimeout(run, 2 * 60 * 1000).unref();          // shortly after start, then hourly
  setInterval(run, 60 * 60 * 1000).unref();
}
