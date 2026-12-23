// lib/instanceSteps.js — Batch 81 (feature plan 6.6): the page's copy of the start / stop rules. The hub decides
// (server/lib/instanceControl.js, kept in step by web/test/instance.test.mjs); this only draws the right buttons and lines.
export const PLAN_MIN = 5;
export const PLAN_MAX = 1440;
export const PLAN_PRESETS = [15, 30, 60, 120];
export const isStandby = (s) => /STANDBY/i.test(String((s && s.role) || ''));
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
// The telemetry row (CUR_DB_STATUS) as a state: what the card draws before the live read.
export const fromTelemetry = (info) => ({ status: info ? (/^(DOWN|LISTENER_DOWN|UNREACHABLE)$/i.test(String(info.instance_status || '')) ? 'DOWN' : info.instance_status) : null, role: info && info.db_role, open_mode: info && info.open_mode });
// Why a shutdown mode is not offered right now (the agent refuses these too: they could wait without end). -> text or null
export function modeRefusal(mode, s, isAdmin) {
  if (mode === 'abort' && !isAdmin) return 'Admins only';
  if (mode === 'normal' && s && s.sessions > 0) return `${s.sessions} user session${s.sessions === 1 ? ' is' : 's are'} connected — NORMAL would wait for every one to log off`;
  if (mode === 'transactional' && s && s.transactions > 0) return `${s.transactions} transaction${s.transactions === 1 ? ' is' : 's are'} open — TRANSACTIONAL would wait for them`;
  return null;
}
// Why the step cannot run at all on this instance (the agent says the same). -> text or null
export function stepRefusal(op, s) {
  if (s && s.cluster) return 'This is a RAC database: start and stop it with srvctl, so the cluster knows.';
  if (op === 'open' && isStandby(s)) return 'A standby is never opened read write — use Open read only, or fail over in Data Guard.';
  if (op === 'open_read_only' && isStandby(s) && s.apply) return 'Managed recovery is applying redo. Opening read only while it applies is Active Data Guard (a separate licence): stop apply first.';
  return null;
}
// The last JSON line of a job's output (before an "[error]" tail). -> object or null
export function jobResult(raw) {
  const s = String(raw || ''); const cut = s.indexOf('\n[error] ');
  const lines = (cut >= 0 ? s.slice(0, cut) : s).trim().split('\n').reverse();
  for (const l of lines) { const t = l.trim(); if (t.startsWith('{')) { try { return JSON.parse(t); } catch (_) { /* next */ } } }
  return null;
}
