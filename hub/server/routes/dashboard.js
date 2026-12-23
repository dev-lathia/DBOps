// routes/dashboard.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside dashboardRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// Recent jobs, capacity, overview, alerts, PDB list.
import { requirePerm } from '../http/helpers.js';
import * as agent from '../agent.js';
import * as auth from '../auth.js';
import { NOT_HANDLED } from './notHandled.js';

export async function dashboardRoutes({ req, res, pathname, body, sess0, send }) {
  // (4) RECENT JOBS — the UI polls this to display action history + live status.
  if (pathname === '/api/actions/recent' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const url = new URL(req.url, 'http://x');
      const limit = Number(url.searchParams.get('limit') || 50);
      return send(200, { jobs: await agent.listRecentJobs(limit) });
    } catch (e) { return send(500, { error: e.message }); }
  }

  // ===== PHASE 5: capacity planning (Layer 2 rollups) =====
  // (B) TABLESPACE CAPACITY — current state (CUR_TABLESPACE_STATUS) + latest
  //     day's growth/prediction (MET_TABLESPACE_DAILY_MV). Auth: view.details
  //     (same as the other current-state reads). database_id is optional: omit
  //     it to get the whole fleet.
  if (pathname === '/api/capacity/tablespaces' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const id = new URL(req.url, 'http://x').searchParams.get('database_id');
    try {
      const rows = await agent.listCapacityTablespaces(id ? Number(id) : null);
      return send(200, { tablespaces: rows });
    } catch (e) { return send(500, { error: e.message }); }
  }



  // ===== Batch 12: fleet overview, derived alerts, PDB inventory =====
  if (pathname === '/api/overview' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.fleetOverview()); } catch (e) { return send(500, { error: e.message }); }
  }
  if (pathname === '/api/alerts' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.listAlerts()); } catch (e) { return send(500, { error: e.message }); }
  }
  if (pathname === '/api/cur/pdbs' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const id = new URL(req.url, 'http://x').searchParams.get('database_id');
    if (!id) return send(400, { error: 'database_id required' });
    try { return send(200, { pdbs: await auth.listCurPdbs(id) }); } catch (e) { return send(500, { error: e.message }); }
  }

  return NOT_HANDLED;
}
