// services/instanceControl.js — Batch 81 (feature plan 6.6): the database start / stop buttons.
//   liveState(dbId, user)        the instance's state right now (agent action instance_state, READ): what the dialog shows
//   control(dbId, body, user)    one step: Start (startup_database) / Mount / Open / Open read only / Shut down (instance_control)
// The rules are in lib/instanceControl.js (PROD typed name, ABORT = admins, planned downtime = manage.maintenance). A planned shutdown first
// opens a planned-downtime window (MNT_WINDOWS, SOURCE 'SHUTDOWN'), so the outage raises no outside message and needs no review.
// When the job ends (followed here, in the hub): a shutdown that failed ends its window again (the database is still up); a start / open
// that worked ends the SHUTDOWN windows still running on that database. If the hub restarts meanwhile, the window simply ends at its time.
import { getPool } from '../db/pool.js';
import * as ictlRepo from '../db/repositories/ictl.js';
import * as mntRepo from '../db/repositories/mnt.js';
import * as actRepo from '../db/repositories/act.js';
import * as audit from '../audit.js';
import { INSTANCE_INTERNAL, envScoped, triggerAction } from './agentBus.js';
import { invalidateMaintenance } from './maintenance.js';
import { afterJob, auditLabel, command, jobResult, shutdownWindow, steps, validate } from '../lib/instanceControl.js';

const err = (msg, status) => Object.assign(new Error(msg), { status });
const who = (user) => String((user && (user.username || user.name || user.userId)) || 'unknown').slice(0, 100);
const isAdmin = (user) => ((user && user.roles) || []).some((r) => String(r).toLowerCase() === 'admin');
const notMigrated = (e) => /ORA-00904|ORA-00942|ORA-02290/.test(String(e && e.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const idle = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); });   // the follow-up never keeps the process alive on its own
async function withConn(fn) { const conn = await (await getPool()).getConnection(); try { return await fn(conn); } finally { conn.release(); } }

async function target(dbId, user) {
  const id = Number(dbId); if (!Number.isInteger(id) || id <= 0) throw err('database id required', 400);
  const db = await withConn((conn) => ictlRepo.database(conn, id));
  if (!db) throw err('unknown database', 404);
  if (!envScoped(user, db.environment)) throw err('not scoped to this environment', 403);
  if (String(db.dbType || '') === 'ATP') throw err('an Autonomous Database is started and stopped in the OCI console, not from DBOps', 400);
  return db;
}
// Wait for a job to finish (or the time to pass). -> { status, data, raw } ; status 'RUNNING' when still going
export async function waitJob(jobId, ms, step = 700, _deps = { withConn, sleep }) {
  const end = Date.now() + ms;
  for (;;) {
    const row = await _deps.withConn((conn) => actRepo.jobStatus(conn, jobId));
    if (row && ['COMPLETED', 'FAILED', 'TIMED_OUT'].includes(row.status)) return { status: row.status, data: jobResult(row.output), raw: String(row.output || '').slice(0, 2000) };
    if (Date.now() >= end) return { status: (row && row.status) || 'PENDING', data: null, raw: '' };
    await _deps.sleep(step);
  }
}

export async function liveState(dbId, user) {
  const db = await target(dbId, user);
  const t = await triggerAction({ databaseId: db.id, actionName: 'instance_state', parameters: {} }, user);
  const r = await waitJob(t.job_id, 55000);
  if (r.status === 'PENDING' || r.status === 'DISPATCHED' || r.status === 'RUNNING') throw err('the agent did not answer within a minute — is it running on ' + (db.hostname || 'the server') + '?', 504);
  if (!r.data || r.data.ok !== true) throw err('could not read the instance: ' + ((r.data && r.data.error) || r.status), 502);
  const s = r.data.state || {};
  return { db: { id: db.id, name: db.name, environment: db.environment, hostname: db.hostname }, state: s, steps: steps(s), read_at: new Date().toISOString(), job_id: t.job_id };
}

// What to do with the windows once the job is over (run in the background; also called directly by the tests).
export async function settle(op, dbId, windowId, result, by = 'dbops', _deps = { withConn }) {
  const what = afterJob(op, result.status, result.data);
  if (what === 'keep') return { what, ended: [] };
  return _deps.withConn(async (conn) => {
    const ids = what === 'end_this' ? (windowId ? [windowId] : []) : await ictlRepo.shutdownWindows(conn, dbId);
    const ended = [];
    for (const id of ids) if (await mntRepo.endWindow(conn, id, by)) ended.push(id);
    await conn.commit();
    if (ended.length) invalidateMaintenance();
    return { what, ended };
  });
}
async function follow(op, dbId, windowId, jobId) {
  try {
    const r = await waitJob(jobId, 270000, 2000, { withConn, sleep: idle });
    if (['COMPLETED', 'FAILED', 'TIMED_OUT'].includes(r.status)) {
      const s = await settle(op, dbId, windowId, r);
      if (s.ended.length) console.log(`[instance] job ${jobId} (${op}) ${r.status}: ended planned-downtime window ${s.ended.join(', ')}`);
    }
  } catch (e) { console.error('[instance] follow-up of job', jobId, 'failed:', e.message); }
}

export async function control(dbId, body, user) {
  const db = await target(dbId, user);
  const perms = (user && user.perms) || [];
  const v = validate(body || {}, { db: { name: db.name, environment: db.environment }, isAdmin: isAdmin(user), canMaint: perms.includes('manage.maintenance') });
  if (!v.ok) throw err(v.error, v.status);
  const { op, mode, planned } = v.value;
  if (op === 'start' && !db.sid) throw err('this database has no SID in the registry yet — set it first (Admin → Registry)', 409);
  audit.annotate({ label: auditLabel(db.name, v.value) });
  let windowId = null;
  if (planned) {
    try {
      windowId = await withConn(async (conn) => { const id = await mntRepo.insertWindow(conn, shutdownWindow(db.id, mode, planned), 'SHUTDOWN', who(user)); await conn.commit(); return id; });
      invalidateMaintenance();
    } catch (e) { if (notMigrated(e)) throw err('apply migration 057 first (start / stop buttons)', 409); throw e; }
  }
  let t;
  try {
    t = op === 'start'
      ? await triggerAction({ serverId: db.serverId, actionName: 'startup_database', parameters: { dbsid: db.sid, mode } }, user)
      : await triggerAction({ databaseId: db.id, actionName: 'instance_control', parameters: op === 'shutdown' ? { op, shutdown_mode: mode } : { op }, internal: INSTANCE_INTERNAL }, user);
  } catch (e) {
    if (windowId) await settle('shutdown', db.id, windowId, { status: 'FAILED', data: null }).catch(() => {});
    if (e.status === 404 && /unknown or inactive action/.test(e.message)) throw err('apply migration 057 first (start / stop buttons)', 409);
    throw e;
  }
  follow(op, db.id, windowId, t.job_id);   // in the background
  return { ok: true, job_id: t.job_id, op, mode, command: command(op, mode), window_id: windowId,
    window_until: planned ? new Date(Date.now() + planned.minutes * 60000).toISOString() : null };
}
