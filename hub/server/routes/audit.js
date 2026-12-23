// routes/audit.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside auditRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// The audit log (view.audit).
import { requirePerm } from '../http/helpers.js';
import * as audit from '../audit.js';
import * as auth from '../auth.js';
import { NOT_HANDLED } from './notHandled.js';

export async function auditRoutes({ req, res, pathname, body, sess0, send }) {
  // ===== Audit viewer (batch 19): one merged timeline of actions (ACT_RUN_LOG) + security/admin events (AUDIT_EVENTS) =====
  // shared by every audit read: range + the Batch-23 filters, parsed from the query string
  const auditOpts = (sp) => ({ limit: sp.get('limit'), before: sp.get('before'), from: sp.get('from'), to: sp.get('to'),
    cats: (sp.get('cat') || '').split(',').filter(Boolean), includeReads: sp.get('reads') === '1', q: sp.get('q'),
    actor: sp.get('actor'), outcome: sp.get('outcome'), action: sp.get('action'), ip: sp.get('ip'), targetType: sp.get('tt'), targetId: sp.get('tid') });
  const auditRoute = async (name, fn) => {
    const guard = requirePerm(req, 'view.audit');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await fn(new URL(req.url, 'http://x').searchParams, guard.user)); } catch (e) { return send(e.status || 500, { error: e.message }); }
  };
  if (req.method === 'GET' && pathname === '/api/audit') return auditRoute('list', (sp) => audit.list(auditOpts(sp)));
  if (req.method === 'GET' && pathname === '/api/audit/summary') return auditRoute('summary', () => audit.summary());
  if (req.method === 'GET' && pathname === '/api/audit/entry') return auditRoute('entry', (sp) => audit.getEntry(sp.get('key')));
  if (req.method === 'GET' && pathname === '/api/audit/facets') return auditRoute('facets', (sp) => audit.facets(auditOpts(sp)));
  if (req.method === 'GET' && pathname === '/api/audit/people') return auditRoute('people', (sp) => audit.people(auditOpts(sp)));
  if (req.method === 'GET' && pathname === '/api/audit/signins') return auditRoute('signins', (sp) => audit.signins(auditOpts(sp)));
  if (req.method === 'GET' && pathname === '/api/audit/sessions') return auditRoute('sessions', () => ({ sessions: auth.listSessions() }));
  if (req.method === 'GET' && pathname === '/api/audit/export') {
    const guard = requirePerm(req, 'view.audit');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const sp = new URL(req.url, 'http://x').searchParams;
      const opts = auditOpts(sp); const r = await audit.exportRows(opts);
      // exporting the trail is itself recorded (who took a copy, of what, how many rows)
      audit.record({ category: 'AUDIT', action: 'audit_exported', outcome: 'OK', actorUserId: guard.user.userId != null ? Number(guard.user.userId) : null, actorName: guard.user.username,
        targetType: null, targetId: null, targetLabel: null, detail: JSON.stringify({ rows: r.rows.length, capped: r.capped, from: opts.from || null, to: opts.to || null, cats: opts.cats.join(',') || null, actor: opts.actor || null, outcome: opts.outcome || null, q: opts.q ? String(opts.q).slice(0, 80) : null }),
        ip: req.socket && req.socket.remoteAddress, ua: String(req.headers['user-agent'] || '').slice(0, 200) });
      const csv = audit.toCsv(r.rows, r.capped);
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="dbops-audit.csv"', 'Cache-Control': 'no-store' });
      return res.end(csv);
    } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  return NOT_HANDLED;
}
