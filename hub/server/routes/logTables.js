// routes/logTables.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside logTableRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
import { requirePerm } from '../http/helpers.js';
import * as agent from '../agent.js';
import { NOT_HANDLED } from './notHandled.js';

export async function logTableRoutes({ req, res, pathname, body, sess0, send }) {
  // batch 24: where does each of the DBA's own log tables live on this database? (owner differs per database; stored per database)
  if (pathname === '/api/cur/logtables' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { const sp = new URL(req.url, 'http://x').searchParams; return send(200, await agent.listLogTables(sp.get('database_id'), sp.get('pdb_id'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  const logtMatch = pathname.match(/^\/api\/registry\/databases\/(\d+)\/logtables\/resolve$/);
  if (logtMatch && req.method === 'POST') {
    const guard = requirePerm(req, 'run.actions');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.resolveLogTables(logtMatch[1], body && body.pdb_id ? Number(body.pdb_id) : null, guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  const syncMatch = pathname.match(/^\/api\/registry\/databases\/(\d+)\/sync-pdbs$/);
  if (syncMatch && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.syncPdbs(syncMatch[1], guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  return NOT_HANDLED;
}
