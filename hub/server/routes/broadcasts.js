// routes/broadcasts.js — Batch 80 (feature plan §13): team broadcasts (migration 056). Everyone signed in may send and read their own.
//   GET  /api/broadcasts                    the bell / banner: received (not expired), sent (not expired), unseen count
//   GET  /api/broadcasts/directory          who can be @mentioned (names only), groups (names, people, Chat spaces), templates
//   GET  /api/broadcasts/history?q=         everything this person sent or received, searchable
//   POST /api/broadcasts                    { body, level, reply_needed, gchat, view, template_id } — send (audited, label = the @ list)
//   GET  /api/broadcasts/:id                one broadcast with who saw / answered (its sender and recipients only)
//   POST /api/broadcasts/:id/seen           "Seen"
//   POST /api/broadcasts/:id/reply          { text } — the short reply
//   GET  /api/broadcasts/templates          the templates (everyone); POST / PUT /:id / DELETE /:id   (manage.settings; audited)
import { requirePerm } from '../http/helpers.js';
import * as audit from '../audit.js';
import { NOT_HANDLED } from './notHandled.js';
import { broadcastDetail, deleteTemplate, directory, history, inbox, listTemplates, markSeen, reply, saveTemplate, sendBroadcast } from '../services/broadcasts.js';
import { mentionsIn } from '../lib/broadcasts.js';

export async function broadcastRoutes({ req, pathname, body, send }) {
  if (!pathname.startsWith('/api/broadcasts')) return NOT_HANDLED;
  const run = async (perm, fn) => {
    const guard = requirePerm(req, perm);
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await fn(guard.user)); } catch (e) { if (!e.status) console.error('[broadcasts]', e.message); return send(e.status || 500, { error: e.message }); }
  };
  const M = req.method; let m;
  if (pathname === '/api/broadcasts' && M === 'GET') return run('view.dashboards', (u) => inbox(u));
  if (pathname === '/api/broadcasts/directory' && M === 'GET') return run('view.dashboards', (u) => directory(u));
  if (pathname === '/api/broadcasts/history' && M === 'GET') return run('view.dashboards', (u) => history(u, new URL(req.url, 'http://x').searchParams.get('q')));
  if (pathname === '/api/broadcasts' && M === 'POST') {
    return run('view.dashboards', (u) => { audit.annotate({ label: ('to ' + mentionsIn(body && body.body).map((t) => '@' + t).join(' ')).slice(0, 200) }); return sendBroadcast(body || {}, u); });
  }
  if (pathname === '/api/broadcasts/templates' && M === 'GET') return run('view.dashboards', () => listTemplates());
  if (pathname === '/api/broadcasts/templates' && M === 'POST') return run('manage.settings', (u) => saveTemplate(null, body || {}, u));
  if ((m = /^\/api\/broadcasts\/templates\/(\d+)$/.exec(pathname))) {
    if (M === 'PUT') return run('manage.settings', (u) => saveTemplate(m[1], body || {}, u));
    if (M === 'DELETE') return run('manage.settings', (u) => deleteTemplate(m[1], u));
  }
  if ((m = /^\/api\/broadcasts\/(\d+)$/.exec(pathname)) && M === 'GET') return run('view.dashboards', (u) => broadcastDetail(m[1], u));
  if ((m = /^\/api\/broadcasts\/(\d+)\/seen$/.exec(pathname)) && M === 'POST') return run('view.dashboards', (u) => markSeen(m[1], u));
  if ((m = /^\/api\/broadcasts\/(\d+)\/reply$/.exec(pathname)) && M === 'POST') return run('view.dashboards', (u) => reply(m[1], body && body.text, u));
  return NOT_HANDLED;
}
