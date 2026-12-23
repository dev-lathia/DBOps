// routes/jobs.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside jobRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// One job's detail, the actions audit.
import { requirePerm } from '../http/helpers.js';
import * as agent from '../agent.js';
import { NOT_HANDLED } from './notHandled.js';

export async function jobRoutes({ req, res, pathname, body, sess0, send }) {
  // One job's status/output — the UI polls this after triggering a write.
  if (pathname === '/api/actions/job' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.getJob(new URL(req.url, 'http://x').searchParams.get('id'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  // ===== PHASE 5 (Part C): full audit log — for the Auditor role =====
  // Full ACT_RUN_LOG detail (actor, timestamps, parameters, output, before/
  // after state, action version, Ticket). Auth: view.audit — a DEDICATED
  // permission held only by admin + auditor (NOT readonly/user). This is what
  // makes the Auditor role meaningful: the full action trail is visible to a
  // compliance viewer without giving them Admin power or trigger ability.
  // (The trimmed /api/actions/recent stays on view.details for all roles.)
  // database_id + limit are optional filters.
  if (pathname === '/api/actions/audit' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.audit');
    if (guard.err) return send(guard.err.code, guard.err);
    const url = new URL(req.url, 'http://x');
    const limit = Number(url.searchParams.get('limit') || 100);
    const dbId = url.searchParams.get('database_id');
    try {
      const rows = await agent.listAuditLog(limit, dbId ? Number(dbId) : null);
      return send(200, { entries: rows });
    } catch (e) { return send(500, { error: e.message }); }
  }



  return NOT_HANDLED;
}
