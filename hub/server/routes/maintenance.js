// routes/maintenance.js — Batch 75 (feature plan 1.3): planned downtime.
//   GET  /api/maintenance?days_back=&days_ahead=&database_id=&server_id=   windows + occurrences (view.details)
//   POST /api/maintenance                    plan a window (one-off or repeating; status TENTATIVE or CONFIRMED)   (manage.maintenance)
//   POST /api/maintenance/now                "start maintenance now" { scope_type, scope_id | environment, minutes, reason }
//   POST /api/maintenance/:id/confirm        a tentative window becomes the real one
//   POST /api/maintenance/:id/end            end now / cancel
//   POST /api/alerts/:id/planned             "this was planned" on an outage review
// Every write is in the audit trail.
import { requirePerm } from '../http/helpers.js';
import { confirmWindowNow, endWindowNow, listWindows, markPlanned, planWindow, startNow } from '../services/maintenance.js';
import { NOT_HANDLED } from './notHandled.js';

const day = 86400000;
const clampDays = (v, d, max) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : d; };
export async function maintenanceRoutes({ req, pathname, body, send }) {
  if (pathname === '/api/maintenance' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const sp = new URL(req.url, 'http://x').searchParams;
    const back = clampDays(sp.get('days_back'), 30, 400), ahead = clampDays(sp.get('days_ahead'), 30, 400);
    const dbId = Number(sp.get('database_id')) || null, serverId = Number(sp.get('server_id')) || null;
    try { return send(200, await listWindows({ from: new Date(Date.now() - back * day), to: new Date(Date.now() + ahead * day), dbId, serverId }, guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  const write = async (fn) => {
    const guard = requirePerm(req, 'manage.maintenance');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await fn(guard.user)); } catch (e) { return send(e.status || 500, { error: e.message }); }
  };
  if (pathname === '/api/maintenance' && req.method === 'POST') return write((u) => planWindow(body || {}, u));
  if (pathname === '/api/maintenance/now' && req.method === 'POST') return write((u) => startNow(body || {}, u));
  let m;
  if ((m = /^\/api\/maintenance\/(\d{1,12})\/(confirm|end)$/.exec(pathname)) && req.method === 'POST')
    return write((u) => (m[2] === 'confirm' ? confirmWindowNow(m[1], u) : endWindowNow(m[1], u)));
  if ((m = /^\/api\/alerts\/(\d{1,12})\/planned$/.exec(pathname)) && req.method === 'POST') return write((u) => markPlanned(m[1], body || {}, u));
  return NOT_HANDLED;
}
