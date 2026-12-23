// routes/instance.js — Batch 81 (feature plan 6.6): the database start / stop buttons (migration 057, agent 1.32.0).
//   GET  /api/databases/:id/instance    the instance's state right now (live read through the agent)            (view.details)
//   POST /api/databases/:id/instance    { op: start|mount|open|open_read_only|shutdown, mode, confirm_name, confirm_abort,
//                                         planned: { minutes, reason } } — queue one step; audited (ACTION / database_start_stop)   (run.actions)
import { requirePerm } from '../http/helpers.js';
import { NOT_HANDLED } from './notHandled.js';
import { control, liveState } from '../services/instanceControl.js';

export async function instanceRoutes({ req, pathname, body, send }) {
  const m = /^\/api\/databases\/(\d+)\/instance$/.exec(pathname);
  if (!m) return NOT_HANDLED;
  const run = async (perm, fn) => {
    const guard = requirePerm(req, perm);
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await fn(guard.user)); } catch (e) { if (!e.status) console.error('[instance]', e.message); return send(e.status || 500, { error: e.message }); }
  };
  if (req.method === 'GET') return run('view.details', (u) => liveState(m[1], u));
  if (req.method === 'POST') return run('run.actions', (u) => control(m[1], body || {}, u));
  return NOT_HANDLED;
}
