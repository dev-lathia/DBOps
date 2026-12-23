// services/reports.js — Batch 77 (feature plan 1.5, 10.5, D10, DD1): the daily / weekly / monthly report.
//   * reportTick()     runs every ~60 s (index.js, after the notification check): sends a report when it is due and was not yet
//                      sent for this period (the period key is kept in NTF_SETTINGS, so a hub restart never sends twice).
//   * the Admin page   (routes/notifyAdmin.js): settings per report, "Preview now", "Send now".
//   * the report page  (routes/reports.js, /reports in the app): the same report, live, for anyone signed in — scoped to the
//                      environments the person may see. DD1: the daily report is the morning check.
// Settings live in NTF_SETTINGS (report_daily / report_weekly / report_monthly, JSON) and every report sent is logged in
// NTF_DELIVERIES (event 'report'): migration 052 is all this needs. Every read below is optional: a missing table or a failed
// read leaves its section out (listed in `gaps`), the report still goes out.
import { getPool } from '../db/pool.js';
import * as rptRepo from '../db/repositories/rpt.js';
import * as regRepo from '../db/repositories/reg.js';
import * as curRepo from '../db/repositories/cur.js';
import { ENVIRONMENTS } from '../config/constants.js';
import { DEFAULTS, KINDS, KIND_LABEL, buildReport, isDue, nextRun, periodKey, periodOf, validateReportSettings } from '../lib/reportBuild.js';
import { reportEmail } from '../lib/reportEmail.js';
import { classOfKind } from '../lib/oraEvents.js';   // Batch 78
import { listCapacityTablespaces } from './capacity.js';
import { annotateMaintenance, listWindows, wasPlanned } from './maintenance.js';
import { notifyConfig, reportLinkBase, saveSettingValue, sendReport } from './notifyOut.js';

const DAY = 86400000;
const err = (msg, status) => Object.assign(new Error(msg), { status });
const SYSTEM = { envs: ['ALL'] };   // the scheduler sees the whole fleet; each report then keeps its own environments
async function withConn(fn) { const conn = await (await getPool()).getConnection(); try { return await fn(conn); } finally { conn.release(); } }
const parse = (v, d) => { try { const x = JSON.parse(v); return x && typeof x === 'object' ? x : d; } catch (_) { return d; } };

// ---- settings
function settingsOf(cfg, kind) { const raw = cfg.raw || {}; return { ...DEFAULTS[kind], ...parse(raw['report_' + kind] && raw['report_' + kind].value, {}) }; }
function lastOf(cfg, kind) { const raw = cfg.raw || {}; return parse(raw['report_' + kind + '_last'] && raw['report_' + kind + '_last'].value, null); }

// ---- the facts (one read of everything a report may need; `days` = how far back, incl. the period before for comparisons)
export async function gatherFacts(days, now = new Date(), plannedDays = 1) {
  const gaps = [];
  const opt = async (name, fn, dflt) => { try { return await fn(); } catch (e) { gaps.push(name); console.warn(`[reports] ${name} not read:`, String(e.message).slice(0, 160)); return dflt; } };
  const f = await withConn(async (conn) => {
    let databases;
    try { databases = await regRepo.fleetDatabases(conn); } catch (_) { databases = await regRepo.fleetDatabasesBase(conn); }
    databases = databases.map((d) => ({ id: d.id, name: d.name, env: d.env, host: d.host, server_id: d.server_id, status: d.instance_status || d.status }));
    const servers = (await regRepo.fleetServers(conn)).map((x) => ({ id: x.id, hostname: x.hostname, env: x.env, status: x.agent }));
    let alerts = await rptRepo.alertsInPeriod(conn, days);
    const wf = await opt('alert workflow (migration 050)', () => rptRepo.workflowInPeriod(conn, days), new Map());
    alerts = alerts.map((a) => ({ ...a, alert_class: (wf.get(a.id) || {}).alert_class || classOfKind(a.kind), ack_by: (wf.get(a.id) || {}).ack_by || null }));
    const accounts = await opt('accounts', () => regRepo.alertAccounts(conn, 14), []);
    const rman = await opt('backups (current)', async () => (await curRepo.alertRmanStatus(conn)).map((r) => ({ db_id: Number(r.db_id), name: r.name, env: r.env, db_age_h: r.db_age_h == null ? null : Number(r.db_age_h), role: r.role })), []);
    const rmanJobs = await opt('backup jobs', () => rptRepo.rmanJobsInPeriod(conn, days / 2), []);
    const transitions = await opt('status changes', () => rptRepo.transitionsInPeriod(conn, days / 2), []);
    const registry = await opt('registry changes', () => rptRepo.registryChangesInPeriod(conn, days / 2), []);
    return { databases, servers, alerts, accounts, rman, rmanJobs, transitions, registry };
  });
  // open alerts inside a maintenance window right now; outages covered by a planned window
  const open = await opt('maintenance (open alerts)', () => annotateMaintenance(f.alerts.filter((a) => !a.resolved_at), now), []);
  const mById = new Map(open.map((a) => [a.id, a.maintenance || null]));
  for (const a of f.alerts) {
    if (!a.resolved_at) a.maintenance = mById.get(a.id) || null;
    if (a.kind === 'db_down' || a.kind === 'server_offline') a.planned = await opt('planned windows', () => wasPlanned(a, new Date(a.first_seen), a.resolved_at ? new Date(a.resolved_at) : now), null);
  }
  f.tablespaces = await opt('space forecast', () => listCapacityTablespaces(), []);
  const names = { db: new Map(f.databases.map((d) => [d.id, d])), srv: new Map(f.servers.map((s) => [s.id, s])) };
  f.planned = await opt('planned downtime', async () => {
    const w = await listWindows({ from: now, to: new Date(now.getTime() + plannedDays * DAY) }, SYSTEM);
    return (w.windows || []).flatMap((x) => (x.occurrences || []).map((o) => ({ reason: x.reason, status: x.status, env: x.env || x.environment || null, start: o.start, end: o.end,
      scope: x.scope_type === 'DATABASE' ? (names.db.get(x.scope_id) || {}).name || 'Database ' + x.scope_id : x.scope_type === 'SERVER' ? (names.srv.get(x.scope_id) || {}).hostname || 'Server ' + x.scope_id : 'All of ' + x.environment })))
      .sort((a, b) => new Date(a.start) - new Date(b.start));
  }, []);
  f.gaps = [...new Set(gaps)];
  return f;
}
const lookback = (kind, now) => { const p = periodOf(kind, now); return Math.ceil((now - p.prevFrom) / DAY) + 1; };

// Build one report (email + chat + webhook bodies). envs = the report's environments (null = all).
export async function makeReport(kind, now, envs, cfg, groupNames = []) {
  const facts = await gatherFacts(lookback(kind, now), now, kind === 'daily' ? 1 : 7);
  const base = reportLinkBase(cfg);
  const r = buildReport(kind, facts, now, { base, envs });
  const m = reportEmail(r, { base, groups: groupNames });
  return { r, m, gaps: facts.gaps };
}

// ---- the scheduler
let running = false;
export const lastReports = { at: null, error: null };
export async function reportTick(now = new Date()) {
  if (running) return null;
  running = true;
  try {
    const cfg = await notifyConfig(); if (!cfg.ready) return null;
    const sent = [];
    for (const kind of KINDS) {
      const s = settingsOf(cfg, kind); const last = lastOf(cfg, kind);
      if (!isDue(kind, s, now, last && last.period)) continue;
      // remember the period first: a crash while sending loses one report rather than sending it every minute
      await saveSettingValue('report_' + kind + '_last', JSON.stringify({ period: periodKey(kind, now), at: now.toISOString(), state: 'sending' }), { username: 'dbops' });
      const out = await sendNow(kind, cfg, s, now, 'scheduled');
      sent.push({ kind, ...out });
    }
    Object.assign(lastReports, { at: now.toISOString(), error: null });
    return sent;
  } catch (e) {
    Object.assign(lastReports, { at: now.toISOString(), error: String(e.message).slice(0, 300) });
    throw e;
  } finally { running = false; }
}
async function sendNow(kind, cfg, s, now, why) {
  const groups = s.groups.map((id) => cfg.groups.find((g) => g.id === id)).filter(Boolean);
  let res;
  try {
    if (!groups.length) throw new Error('no recipient group (a group was deleted?): choose one on the Reports tab');
    const { r, m, gaps } = await makeReport(kind, now, s.envs, cfg, groups.map((g) => g.name));
    const d = await sendReport(m, groups, cfg, why === 'scheduled' ? '' : 'sent now');
    res = { ok: d.failed === 0, sent: d.sent, failed: d.failed, emails: d.emails, spaces: d.spaces, subject: r.subject, gaps, error: d.errors.join('; ').slice(0, 200) };
  } catch (e) { res = { ok: false, sent: 0, failed: 1, error: String(e.message).slice(0, 200) }; }
  await saveSettingValue('report_' + kind + '_last', JSON.stringify({ period: periodKey(kind, now), at: now.toISOString(), ok: res.ok, sent: res.sent, failed: res.failed, emails: res.emails, spaces: res.spaces, why, error: res.error || '' }).slice(0, 500), { username: 'dbops' });
  return res;
}

// ---- the Admin page
export async function reportsOverview(now = new Date()) {
  const cfg = await notifyConfig(); if (!cfg.ready) return { ready: false };
  return { ready: true, last_run: lastReports, reports: KINDS.map((kind) => {
    const s = settingsOf(cfg, kind); const last = lastOf(cfg, kind); const nx = nextRun(kind, s, now, last && last.period);
    return { kind, label: KIND_LABEL[kind], settings: s, last, next_at: nx ? nx.toISOString() : null, period_now: periodOf(kind, now).label,
      reach: { emails: [...new Set(s.groups.flatMap((id) => ((cfg.groups.find((g) => g.id === id) || {}).members || []).filter((m) => m.member_type === 'EMAIL').map((m) => m.email)))].length,
        spaces: [...new Set(s.groups.flatMap((id) => ((cfg.groups.find((g) => g.id === id) || {}).members || []).filter((m) => m.member_type === 'DEST').map((m) => m.dest_id)))].length } };
  }) };
}
export async function saveReportSettings(kind, b, user, now = new Date()) {
  if (!KINDS.includes(kind)) throw err('unknown report', 404);
  const cfg = await notifyConfig(); if (!cfg.ready) throw err('apply migration 052 first (external notifications)', 409);
  const v = validateReportSettings(kind, b || {}, { groupIds: new Set(cfg.groups.map((g) => g.id)), environments: ENVIRONMENTS });
  if (!v.ok) throw err(v.errors.join('; '), 400);
  await saveSettingValue('report_' + kind, JSON.stringify(v.value), user);
  // switched on after today's time: the first one goes out next time, not right now
  const last = lastOf(cfg, kind);
  if (v.value.on && isDue(kind, v.value, now, last && last.period)) await saveSettingValue('report_' + kind + '_last', JSON.stringify({ ...(last || {}), period: periodKey(kind, now), skipped: 'switched on after the send time' }), user);
  return reportsOverview(now);
}
export async function previewReport(kind, b = {}, now = new Date()) {
  if (!KINDS.includes(kind)) throw err('unknown report', 404);
  const cfg = await notifyConfig().catch(() => ({ ready: false }));
  const s = cfg.ready ? settingsOf(cfg, kind) : DEFAULTS[kind];
  const envs = Array.isArray(b.envs) ? b.envs : s.envs;
  const groups = cfg.ready ? s.groups.map((id) => cfg.groups.find((g) => g.id === id)).filter(Boolean).map((g) => g.name) : [];
  const { r, m, gaps } = await makeReport(kind, now, envs, cfg.ready ? cfg : { ready: false }, groups);
  return { subject: m.subject, html: m.html, text: m.text, chat: m.chat, gaps, generated: now.toISOString(), headline: r.headline };
}
export async function sendReportNow(kind, user, now = new Date()) {
  if (!KINDS.includes(kind)) throw err('unknown report', 404);
  const cfg = await notifyConfig(); if (!cfg.ready) throw err('apply migration 052 first (external notifications)', 409);
  const last = lastOf(cfg, kind); const s = settingsOf(cfg, kind);
  if (!s.groups.some((id) => cfg.groups.some((g) => g.id === id))) throw err('this report has no recipient group: choose one first', 400);
  const out = await sendNow(kind, cfg, s, now, 'sent now by ' + String((user && (user.username || user.name)) || 'admin').slice(0, 40));
  // "Send now" does not use up today's scheduled report
  await saveSettingValue('report_' + kind + '_last', JSON.stringify({ period: last ? last.period : null, at: now.toISOString(), ok: out.ok, sent: out.sent, failed: out.failed, emails: out.emails, spaces: out.spaces, why: 'sent now', error: out.error || '' }).slice(0, 500), user);
  return out;
}

// ---- the report page: any signed-in user, their environments only
export async function reportForUser(kind, user, wantEnvs, now = new Date()) {
  if (!KINDS.includes(kind)) throw err('unknown report', 404);
  const mine = (user && user.envs) || [];
  if (!mine.length) throw err('not scoped to any environment', 403);
  const all = mine.includes('ALL') ? ENVIRONMENTS : mine;
  let envs = (Array.isArray(wantEnvs) && wantEnvs.length ? wantEnvs.map((x) => String(x).toUpperCase()) : all).filter((e) => all.includes(e));
  if (!envs.length) envs = all;
  const cfg = await notifyConfig().catch(() => ({ ready: false }));
  const { r, m, gaps } = await makeReport(kind, now, mine.includes('ALL') && envs.length === ENVIRONMENTS.length ? null : envs, cfg.ready ? cfg : { ready: false });
  return { kind, subject: m.subject, html: m.html, headline: r.headline, tone: r.tone, generated: now.toISOString(), environments: all, chosen: envs, gaps };
}
