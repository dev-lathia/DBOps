// routes/current.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside currentRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// Current state reads: database, tablespaces, backup and archivelog history.
import { requirePerm } from '../http/helpers.js';
import * as auth from '../auth.js';
import * as agent from '../agent.js';
import { NOT_HANDLED } from './notHandled.js';

export async function currentRoutes({ req, res, pathname, body, sess0, send }) {
  // ===== Phase 2: DB current-state reads (frontend Database Health + Tablespace) =====
  // GET /api/cur/database?id=  -> { db: {...} }   (matches listCurDb shape the UI uses)
  if (pathname === '/api/cur/database' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    if (!id) return send(400, { error: 'id required' });
    try { return send(200, { db: await auth.listCurDb(id) }); }
    catch (e) { return send(500, { error: e.message }); }
  }
  // GET /api/cur/tablespaces?database_id= -> { tablespaces: [...] } (listCurTablespaces shape)
  if (pathname === '/api/cur/tablespaces' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const id = new URL(req.url, 'http://x').searchParams.get('database_id');
    if (!id) return send(400, { error: 'database_id required' });
    try { return send(200, { tablespaces: await auth.listCurTablespaces(id) }); }
    catch (e) { return send(500, { error: e.message }); }
  }

  // GET /api/cur/backup-history?database_id=&days= -> { days, jobs:[...], current, missing } (batch 22)
  if (pathname === '/api/cur/backup-history' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const q = new URL(req.url, 'http://x').searchParams;
    try { return send(200, await agent.backupHistory(q.get('database_id'), q.get('days'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  // GET /api/cur/arch-history?database_id=&days= -> { days, points:[{t,fra_pct,...}], current, missing } (batch 21)
  if (pathname === '/api/cur/arch-history' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const q = new URL(req.url, 'http://x').searchParams;
    try { return send(200, await agent.archHistory(q.get('database_id'), q.get('days'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  return NOT_HANDLED;
}
