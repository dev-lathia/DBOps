// lib/instanceControl.js — Batch 81 (feature plan 6.6): the rules of the database start / stop buttons. Pure (no database, no I/O).
//   steps     which steps a state offers: down -> Start (open / mount / nomount); NOMOUNT -> Mount; MOUNT -> Open (primary) or
//             Open read only (standby; also offered to a primary); any running state -> Shut down
//   validate  one request from the page: the step, the shutdown mode (ABORT = admins), PROD's typed name, the planned-downtime window
//   command   the exact words that run on the server ("SHUTDOWN IMMEDIATE", "STARTUP MOUNT", …), shown before and logged after
// The agent checks the state again on the box (scripts/_instctl.py) — the state may have changed since the page was drawn.
export const OPS = ['start', 'mount', 'open', 'open_read_only', 'shutdown'];
export const START_MODES = ['open', 'mount', 'nomount'];
export const SHUTDOWN_MODES = ['immediate', 'transactional', 'normal', 'abort'];
export const PLAN_MIN = 5;
export const PLAN_MAX = 1440;

const isStandby = (s) => /STANDBY/i.test(String((s && s.role) || ''));
// status: null / 'DOWN' = not running · 'STARTED' = NOMOUNT · 'MOUNTED' · 'OPEN…'
export function phaseOf(s) {
  const st = String((s && s.status) || '').toUpperCase();
  if (!st || st === 'DOWN' || st === 'IDLE') return 'down';
  if (st === 'STARTED') return 'nomount';
  if (st === 'MOUNTED') return 'mounted';
  if (st.startsWith('OPEN')) return 'open';
  return 'unknown';
}
export function steps(s) {
  const ph = phaseOf(s);
  if (ph === 'down') return ['start'];
  if (ph === 'nomount') return ['mount', 'shutdown'];
  if (ph === 'mounted') return isStandby(s) ? ['open_read_only', 'shutdown'] : ['open', 'open_read_only', 'shutdown'];
  if (ph === 'open') return ['shutdown'];
  return [];
}
export function command(op, mode) {
  if (op === 'start') return mode === 'mount' ? 'STARTUP MOUNT' : mode === 'nomount' ? 'STARTUP NOMOUNT' : 'STARTUP';
  if (op === 'mount') return 'ALTER DATABASE MOUNT';
  if (op === 'open') return 'ALTER DATABASE OPEN';
  if (op === 'open_read_only') return 'ALTER DATABASE OPEN READ ONLY';
  if (op === 'shutdown') return 'SHUTDOWN ' + String(mode || 'immediate').toUpperCase();
  return '';
}
const LABEL = { start: 'Start', mount: 'Mount', open: 'Open', open_read_only: 'Open read only', shutdown: 'Shut down' };
export const labelOf = (op) => LABEL[op] || op;

// b = { op, mode, confirm_name, confirm_abort, planned: { minutes, reason } | null }
// ctx = { db: { name, environment }, isAdmin, canMaint }   ->  { ok, status?, error?, value: { op, mode, planned } }
export function validate(b, ctx) {
  const no = (error, status = 400) => ({ ok: false, status, error });
  const op = String((b && b.op) || '');
  if (!OPS.includes(op)) return no('choose a step: ' + OPS.join(', '));
  let mode = null;
  if (op === 'start') { mode = String((b && b.mode) || 'open'); if (!START_MODES.includes(mode)) return no('start mode must be open, mount or nomount'); }
  if (op === 'shutdown') {
    mode = String((b && b.mode) || 'immediate');
    if (!SHUTDOWN_MODES.includes(mode)) return no('shutdown mode must be immediate, transactional, normal or abort');
    if (mode === 'abort' && !ctx.isAdmin) return no('SHUTDOWN ABORT is for admins only', 403);
    if (mode === 'abort' && b.confirm_abort !== true) return no('confirm that you understand what ABORT does (instance recovery at the next start)');
  }
  const env = String((ctx.db && ctx.db.environment) || '').toUpperCase();
  if (env === 'PROD' && String((b && b.confirm_name) || '').trim().toUpperCase() !== String((ctx.db && ctx.db.name) || '').toUpperCase())
    return no('this is a PRODUCTION database: type its name (' + (ctx.db && ctx.db.name) + ') to confirm');
  let planned = null;
  if (b && b.planned) {
    if (op !== 'shutdown') return no('planned downtime goes with a shutdown');
    if (!ctx.canMaint) return no('planned downtime needs the manage.maintenance permission (or shut down without it)', 403);
    const minutes = b.planned.minutes;
    if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < PLAN_MIN || minutes > PLAN_MAX) return no(`planned downtime: choose ${PLAN_MIN} minutes to 24 hours`);
    const reason = String(b.planned.reason || '').trim();
    if (reason.length > 200 || /[\r\n\t]/.test(reason)) return no('the reason is one line of up to 200 characters');
    planned = { minutes, reason };
  }
  return { ok: true, value: { op, mode, planned } };
}
// The window a planned shutdown opens (SOURCE 'SHUTDOWN'), as services/maintenance inserts it.
export function shutdownWindow(dbId, mode, planned, now = new Date()) {
  return { scope_type: 'DATABASE', scope_id: Number(dbId), environment: null,
    reason: ('Shutdown from DBOps (' + String(mode).toUpperCase() + ')' + (planned.reason ? ': ' + planned.reason : '')).slice(0, 300),
    starts_at: now, ends_at: new Date(now.getTime() + planned.minutes * 60000), recur: 'NONE', status: 'CONFIRMED' };
}
// The agent's answer: the last JSON line of the job output (before an "[error]" tail). -> object or null
export function jobResult(raw) {
  const s = String(raw || ''); const cut = s.indexOf('\n[error] ');
  const lines = (cut >= 0 ? s.slice(0, cut) : s).trim().split('\n').reverse();
  for (const l of lines) { const t = l.trim(); if (t.startsWith('{')) { try { return JSON.parse(t); } catch (_) { /* next */ } } }
  return null;
}
// After the job: what happens to the planned-downtime windows. -> 'end_this' | 'end_shutdown_windows' | 'keep'
//   a shutdown that did not finish ends the window it opened (the database is still up: alerts must not be silenced);
//   a start / open that worked ends the SHUTDOWN windows still running on that database (it is back).
export function afterJob(op, status, data) {
  const okRun = status === 'COMPLETED' && data && data.ok === true;
  if (op === 'shutdown') return okRun ? 'keep' : 'end_this';
  if (['start', 'open', 'open_read_only'].includes(op) && okRun) {
    if (op === 'start' && data.instance_status && !/^OPEN/i.test(String(data.instance_status))) return 'keep';   // started mount / nomount: not back yet
    return 'end_shutdown_windows';
  }
  return 'keep';
}
// The audit label: "SHUTDOWN IMMEDIATE · APPDB9 · planned 60 min"
export function auditLabel(dbName, v) {
  return (command(v.op, v.mode) + ' · ' + dbName + (v.planned ? ' · planned ' + v.planned.minutes + ' min' : '')).slice(0, 200);
}
