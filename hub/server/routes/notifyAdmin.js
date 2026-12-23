// routes/notifyAdmin.js — Batch 76 (feature plan 1.4): Admin › External notifications. Everything here needs manage.settings (admins).
//   GET    /api/admin/notify                         settings, destinations (masked), groups, rules, last results
//   PUT    /api/admin/notify/settings                { email_from, email_name, reply_to, link_base, group_min }
//   POST   /api/admin/notify/destinations            { dtype: GCHAT|WEBHOOK, name, url, header_name, header_value }
//   PUT    /api/admin/notify/destinations/:id        { name, url (only to replace it), header_name, header_value, active }
//   DELETE /api/admin/notify/destinations/:id
//   POST   /api/admin/notify/destinations/:id/test   one test message
//   POST   /api/admin/notify/test-email              { to } one test email
//   POST   /api/admin/notify/groups · PUT|DELETE /api/admin/notify/groups/:id      { name, note, emails, dest_ids }
//   POST   /api/admin/notify/rules  · PUT|DELETE /api/admin/notify/rules/:id       { name, environments, min_sev, categories, group_ids: [..], via, on_*, remind_* }
//   GET    /api/admin/notify/log?days=&status=SENT|FAILED
//   GET    /api/admin/notify/preview?type=raise|worse|resolve|remind|review|group|test&format=email|chat|webhook
//   GET    /api/admin/notify/reports                 Batch 77: the three reports, their settings, last and next send
//   PUT    /api/admin/notify/reports/:kind           { on, at, weekday, monthday, envs, groups, chat }   kind = daily | weekly | monthly
//   GET    /api/admin/notify/reports/:kind/preview   the report as it would go out now (real data; nothing sent)
//   POST   /api/admin/notify/reports/:kind/send      "Send now" to its groups (does not use up the scheduled one)
//   GET    /api/admin/notify/reach-tests             Batch 82: the reachability tests (acknowledge from Chat / email: try first)
//   POST   /api/admin/notify/reach-test              { channel: GCHAT|EMAIL, dest_id | to } send one
// Writes are audited (audit.js); webhook addresses and header values are never part of an audit record or an answer.
import { requirePerm } from '../http/helpers.js';
import { addDestination, adminOverview, changeDestination, listDeliveries, preview, removeDestination, removeGroup, removeRule, saveGroup, saveRule, saveSettings,
  testDestination, testEmail } from '../services/notifyOut.js';
import { previewReport, reportsOverview, saveReportSettings, sendReportNow } from '../services/reports.js';   // Batch 77
import { NOT_HANDLED } from './notHandled.js';
import { listReachTests, sendReachTestFor } from '../services/reachTest.js';   // Batch 82

const TYPES = ['raise', 'worse', 'resolve', 'remind', 'review', 'group', 'test'];
export async function notifyAdminRoutes({ req, pathname, body, send }) {
  if (!pathname.startsWith('/api/admin/notify')) return NOT_HANDLED;
  const guard = requirePerm(req, 'manage.settings');
  if (guard.err) return send(guard.err.code, guard.err);
  const u = guard.user; const b = body || {}; const M = req.method;
  const run = async (fn) => { try { return send(200, await fn()); } catch (e) { return send(e.status || 500, { error: e.message }); } };
  const sp = () => new URL(req.url, 'http://x').searchParams;
  let m;
  if (pathname === '/api/admin/notify' && M === 'GET') return run(() => adminOverview());
  if (pathname === '/api/admin/notify/settings' && M === 'PUT') return run(() => saveSettings(b, u));
  if (pathname === '/api/admin/notify/reach-tests' && M === 'GET') return run(() => listReachTests());            // Batch 82
  if (pathname === '/api/admin/notify/reach-test' && M === 'POST') return run(() => sendReachTestFor(b, u));        // Batch 82
  if (pathname === '/api/admin/notify/destinations' && M === 'POST') return run(() => addDestination(b, u));
  if ((m = /^\/api\/admin\/notify\/destinations\/(\d{1,12})$/.exec(pathname))) {
    if (M === 'PUT') return run(() => changeDestination(m[1], b, u));
    if (M === 'DELETE') return run(() => removeDestination(m[1]));
  }
  if ((m = /^\/api\/admin\/notify\/destinations\/(\d{1,12})\/test$/.exec(pathname)) && M === 'POST') return run(() => testDestination(m[1], u));
  if (pathname === '/api/admin/notify/test-email' && M === 'POST') return run(() => testEmail(b.to, u));
  if (pathname === '/api/admin/notify/groups' && M === 'POST') return run(() => saveGroup(null, b, u));
  if ((m = /^\/api\/admin\/notify\/groups\/(\d{1,12})$/.exec(pathname))) {
    if (M === 'PUT') return run(() => saveGroup(m[1], b, u));
    if (M === 'DELETE') return run(() => removeGroup(m[1]));
  }
  if (pathname === '/api/admin/notify/rules' && M === 'POST') return run(() => saveRule(null, b, u));
  if ((m = /^\/api\/admin\/notify\/rules\/(\d{1,12})$/.exec(pathname))) {
    if (M === 'PUT') return run(() => saveRule(m[1], b, u));
    if (M === 'DELETE') return run(() => removeRule(m[1]));
  }
  if (pathname === '/api/admin/notify/log' && M === 'GET') return run(() => listDeliveries(sp().get('days'), sp().get('status')));
  if (pathname === '/api/admin/notify/preview' && M === 'GET') {
    const t = TYPES.includes(sp().get('type')) ? sp().get('type') : 'raise'; const f = ['email', 'chat', 'webhook'].includes(sp().get('format')) ? sp().get('format') : 'email';
    return run(() => preview(t, f));
  }
  if (pathname === '/api/admin/notify/reports' && M === 'GET') return run(() => reportsOverview());
  if ((m = /^\/api\/admin\/notify\/reports\/(daily|weekly|monthly)$/.exec(pathname)) && M === 'PUT') return run(() => saveReportSettings(m[1], b, u));
  if ((m = /^\/api\/admin\/notify\/reports\/(daily|weekly|monthly)\/preview$/.exec(pathname)) && M === 'GET') return run(() => previewReport(m[1]));
  if ((m = /^\/api\/admin\/notify\/reports\/(daily|weekly|monthly)\/send$/.exec(pathname)) && M === 'POST') return run(() => sendReportNow(m[1], u));
  return NOT_HANDLED;
}
