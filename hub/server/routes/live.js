// routes/live.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside liveRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// Live tab reads and the server crontab.
import { cleanBackupPageParams, cleanDgParams, requirePerm } from '../http/helpers.js';
import * as agent from '../agent.js';
import { cleanPrivParams } from '../privparams.js';
import { cleanAlertParams } from '../alertparams.js';
import { cleanRelParams } from '../relparams.js';
import { NOT_HANDLED } from './notHandled.js';

export async function liveRoutes({ req, res, pathname, body, sess0, send }) {
  // ===== Live DB-detail reads — routed THROUGH THE AGENT (read-lane jobs) =====
  // The hub never connects into a monitored DB. database_id is required; the job
  // runs on the agent of the server that owns it and is env-scoped + audited.
  const LIVE_KEYS = { sessions: 'sessions', objects: 'objects', users: 'users',
                      fragmentation: 'fragmentation', dataguard: 'dataguard', dggroup: 'dggroup', datafiles: 'datafiles', tablespaces: 'tablespaces', health: 'health', pdbs: 'pdbs', archivelog: 'archivelog', redo: 'redo', backups: 'backups',
                      logicalbackups: 'logicalbackups', instance: 'instance', parameters: 'parameters', privileges: 'privileges', alerthistory: 'alerthistory', alerttail: 'alerttail', profiles: 'profiles', downtime: 'downtime', relations: 'relations' };
  const liveMatch = pathname.match(/^\/api\/cur\/live\/([a-z]+)$/);
  if (liveMatch && LIVE_KEYS[liveMatch[1]] && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const sp = new URL(req.url, 'http://x').searchParams;
      const r = await agent.readLive(liveMatch[1], sp.get('database_id'), guard.user, { fresh: sp.get('fresh') === '1', pdbId: sp.get('pdb_id'),
        params: liveMatch[1] === 'privileges' ? cleanPrivParams(Object.fromEntries(sp)) : (liveMatch[1] === 'alerthistory' || liveMatch[1] === 'alerttail') ? cleanAlertParams(liveMatch[1], Object.fromEntries(sp)) : liveMatch[1] === 'logicalbackups' ? cleanBackupPageParams(Object.fromEntries(sp)) : (liveMatch[1] === 'dataguard' || liveMatch[1] === 'dggroup') ? cleanDgParams(Object.fromEntries(sp)) : (liveMatch[1] === 'relations') ? cleanRelParams(Object.fromEntries(sp)) : undefined });
      return send(200, { [liveMatch[1]]: r.data, job_id: r.job_id });
    } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // Server cron inventory (agent-run `crontab -l`). Requires view.crontab.
  const cronMatch = pathname.match(/^\/api\/servers\/(\d+)\/cron$/);
  if (cronMatch && req.method === 'GET') {
    const guard = requirePerm(req, 'view.crontab');
    if (guard.err) return send(guard.err.code, guard.err);
    try { const r = await agent.readCron(cronMatch[1], guard.user); return send(200, { entries: (r.data && r.data.entries) || [], job_id: r.job_id }); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // The script a cron line runs (agent reads it; the line must exist in the crontab, secrets are masked on the box).
  // Scripts can contain sensitive detail, so this needs manage.crontab (user/admin), not just view.crontab.
  const cronScriptMatch = pathname.match(/^\/api\/servers\/(\d+)\/cron\/script$/);
  if (cronScriptMatch && req.method === 'GET') {
    const guard = requirePerm(req, 'manage.crontab');
    if (guard.err) return send(guard.err.code, guard.err);
    const line = new URL(req.url, 'http://x').searchParams.get('line') || '';
    if (!line.trim() || line.length > 1000 || /[\x00-\x1f\x7f]/.test(line)) return send(400, { error: 'invalid cron line' });
    try { const r = await agent.readCronScript(cronScriptMatch[1], line, guard.user); return send(200, { ...(r.data || {}), job_id: r.job_id }); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  return NOT_HANDLED;
}
