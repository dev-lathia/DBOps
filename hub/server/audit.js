// ===========================================================================
// DBOps audit trail (batch 19).
//
// TWO sources, ONE timeline:
//   ACT_RUN_LOG   every queued action (job) — who/what/target/params/output/before-after/Ticket (existing).
//   AUDIT_EVENTS  everything else that matters — logins and failed logins, user & registry changes, agent
//                 enroll/revoke, collector/settings changes, REFUSED actions (new, migration 026, insert-only).
//
// Events are recorded by ONE central hook on every mutating /api route (see ROUTES): a new route that is not in
// the table is still recorded as category OTHER, so a gap is visible instead of silent.
// Secrets never enter the trail: bodies are never stored wholesale — only whitelisted, non-secret fields,
// scrubbed of user/password@ patterns and length-bounded.
// ===========================================================================
import { currentCtx } from './reqctx.js';

let getPool = null;
export function init(poolFn) { getPool = poolFn; }

const CAP_FIELD = 200;
const scrub = (v) => {
  if (v == null) return v;
  if (typeof v === 'object') return Array.isArray(v) ? v.slice(0, 10).map(scrub) : String(JSON.stringify(v)).slice(0, CAP_FIELD);
  const s = String(v).replace(/\/[^@\s/]+@/g, '/***@');
  return s.length > CAP_FIELD ? s.slice(0, CAP_FIELD) + '…' : s;
};
const dig = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
const pick = (body, fields) => {
  const out = {};
  if (!body || typeof body !== 'object' || body.__raw) return out;
  for (const f of fields || []) { const v = dig(body, f); if (v !== undefined && v !== null && v !== '') out[f] = scrub(v); }
  return out;
};

// outcome from the HTTP status: OK / DENIED (not authenticated, not allowed, throttled) / FAILED (anything else)
export const outcomeOf = (code) => (code < 400 ? 'OK' : (code === 401 || code === 403 || code === 429) ? 'DENIED' : 'FAILED');

// Noise: high-frequency agent plumbing and read-like POSTs. Everything else that mutates is audited.
const NOISE = [
  /^\/api\/agent\/(telemetry|db-telemetry|poll-jobs|job-result|update-package)$/,
  /^\/api\/notifications\/read$/, /^\/api\/atp\/test$/, /^\/api\/atp\/stage\//,
  // these queue agent jobs, which ACT_RUN_LOG already records in full (params, output, result)
  /^\/api\/registry\/servers\/\d+\/(detect-database|provision-database)$/, /^\/api\/registry\/databases\/\d+\/(verify|sync-pdbs)$/,
];

// m=method re=path regex  cat=category  action=name (or fn(outcome))  tt=target type  label(body,obj,m)=display name
// fields = whitelist of body fields to keep (dotted paths ok)  failOnly = record only when the request did not succeed
const ROUTES = [
  // ---- authentication
  { m: 'POST', re: /^\/api\/auth\/login$/, cat: 'AUTH', action: (o) => (o === 'OK' ? 'login' : 'login_failed'), label: (b) => b && b.username, fields: [] },
  { m: 'POST', re: /^\/api\/auth\/logout$/, cat: 'AUTH', action: 'logout' },
  { m: 'POST', re: /^\/api\/auth\/password$/, cat: 'AUTH', action: 'password_changed' },
  { m: 'POST', re: /^\/api\/auth\/set-password$/, cat: 'AUTH', action: 'password_set_via_link' },
  // ---- users (manage.users)
  { m: 'POST', re: /^\/api\/admin\/users$/, cat: 'USER', action: 'user_created', tt: 'USER', label: (b) => b && b.name, fields: ['name', 'email', 'roles', 'envs'] },
  { m: 'POST', re: /^\/api\/admin\/users\/(\d+)\/reset-link$/, cat: 'USER', action: 'reset_link_sent', tt: 'USER', id: 1 },
  { m: 'PUT', re: /^\/api\/admin\/users\/(\d+)$/, cat: 'USER', action: 'user_updated', tt: 'USER', id: 1, fields: ['roles', 'envs', 'status', 'name', 'email'] },
  { m: 'DELETE', re: /^\/api\/admin\/users\/(\d+)$/, cat: 'USER', action: 'user_deleted', tt: 'USER', id: 1 },
  // ---- registry
  { m: 'POST', re: /^\/api\/registry\/servers$/, cat: 'REGISTRY', action: 'server_added', tt: 'SERVER', label: (b) => b && b.hostname, fields: ['hostname', 'environment', 'ip', 'os', 'isOci'] },
  { m: 'POST', re: /^\/api\/registry\/servers\/quick$/, cat: 'REGISTRY', action: 'server_added_quick', tt: 'SERVER', fields: ['hostname', 'environment'] },
  { m: 'POST', re: /^\/api\/registry\/databases$/, cat: 'REGISTRY', action: 'database_added', tt: 'DATABASE', label: (b) => b && b.name, fields: ['serverId', 'name', 'environment', 'version', 'cdbMode', 'role'] },
  { m: 'POST', re: /^\/api\/registry\/databases\/(\d+)\/sid$/, cat: 'REGISTRY', action: 'database_sid_set', tt: 'DATABASE', id: 1, fields: ['sid'] },
  { m: 'DELETE', re: /^\/api\/registry\/servers\/(\d+)$/, cat: 'REGISTRY', action: 'server_removed', tt: 'SERVER', id: 1 },
  { m: 'POST', re: /^\/api\/registry\/pdbs$/, cat: 'REGISTRY', action: 'pdb_added', tt: 'DATABASE', fields: ['databaseId', 'name'] },
  { m: 'POST', re: /^\/api\/registry\/databases\/(\d+)\/logtables\/resolve$/, cat: 'REGISTRY', action: 'logtables_resolved', tt: 'DATABASE', id: 1, fields: ['pdb_id'] },
  { m: 'DELETE', re: /^\/api\/registry\/databases\/(\d+)$/, cat: 'REGISTRY', action: 'database_removed', tt: 'DATABASE', id: 1 },
  { m: 'POST', re: /^\/api\/atp\/wallet$/, cat: 'REGISTRY', action: 'atp_wallet_uploaded', fields: [] },
  { m: 'POST', re: /^\/api\/atp\/databases$/, cat: 'REGISTRY', action: 'atp_database_added', tt: 'DATABASE', fields: ['alias', 'name', 'environment'] },
  // ---- agents
  { m: 'POST', re: /^\/api\/agent\/enroll$/, cat: 'AGENT', action: 'agent_enrolled', tt: 'SERVER', label: (b) => dig(b, 'host.hostname'), fields: ['host.hostname', 'host.install_dir', 'version'] },
  { m: 'POST', re: /^\/api\/registry\/servers\/(\d+)\/(regenerate|revoke|setup)$/, cat: 'AGENT', action: (o, m) => 'agent_' + m[2], tt: 'SERVER', id: 1 },
  { m: 'POST', re: /^\/api\/registry\/servers\/(\d+)\/generate-install$/, cat: 'AGENT', action: 'install_command_generated', tt: 'SERVER', id: 1 },
  // ---- settings
  { m: 'PUT', re: /^\/api\/admin\/collectors\/([a-z]+)$/, cat: 'SETTINGS', action: 'collector_changed', label: (b, o, m) => m && m[1], fields: ['key', 'enabled', 'interval', 'interval_sec', 'preset'] },
  // ---- actions: ACT_RUN_LOG already records every queued job; here we record only the ones refused BEFORE a job existed
  { m: 'POST', re: /^\/api\/actions\/trigger$/, cat: 'ACTION', action: 'action_refused', tt: 'ACTION', label: (b) => b && b.action_name, failOnly: true, fields: ['action_name', 'server_id', 'database_id'] },
  // ---- DBOps database accounts (Phase C2, batch 42). The agent job itself is also in ACT_RUN_LOG; this records the decision.
  { m: 'POST', re: /^\/api\/credentials\/action$/, cat: 'ACTION', tt: 'DATABASE', label: (b, o) => (o && o.db_name) || (b && 'database ' + b.db_id),
    action: (o) => (o === 'OK' ? 'db_accounts_action' : 'db_accounts_action_failed'), fields: ['db_id', 'kind', 'dry_run'] },
  { m: 'POST', re: /^\/api\/credentials\/approve$/, cat: 'ACTION', tt: 'DATABASE', label: (b, o) => o && o.db_name,
    action: (o) => (o === 'OK' ? 'password_rotation_approved' : 'password_rotation_approve_failed'), fields: ['request_id'] },
  { m: 'POST', re: /^\/api\/credentials\/cancel$/, cat: 'ACTION', tt: 'DATABASE', label: (b, o) => o && o.db_name,
    action: 'password_rotation_cancelled', fields: ['request_id'] },
];

// DETAIL is VARCHAR2(2000): never cut the JSON in half (an unparsable record is useless) — drop the bulkiest optional
// parts first, then keys from the end.
function fitDetail(d) {
  let t = JSON.stringify(d);
  if (t.length <= 2000) return t;
  const c = { ...d }; delete c.before; t = JSON.stringify(c);
  while (t.length > 2000 && Object.keys(c).length > 1) { const ks = Object.keys(c); delete c[ks[ks.length - 1]]; t = JSON.stringify(c); }
  return t.length <= 2000 ? t : JSON.stringify({ truncated: true });
}

// Turn one finished request into an audit event (or null). Pure — easy to test.
export function eventFor(req, pathname, body, code, obj, sess) {
  if (!pathname.startsWith('/api/') || !['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) return null;
  if (NOISE.some((r) => r.test(pathname))) return null;
  const outcome = outcomeOf(code);
  let route = null, m = null;
  for (const r of ROUTES) { if (r.m === req.method) { const mm = pathname.match(r.re); if (mm) { route = r; m = mm; break; } } }
  if (route && route.failOnly && outcome === 'OK') return null;
  const ctx = currentCtx();
  const o = obj && typeof obj === 'object' ? obj : {};
  const detail = route ? pick(body, route.fields) : {};
  if (outcome !== 'OK' && o.error) detail.error = scrub(o.error);
  if (!route) detail.path = pathname.replace(/\d+/g, ':id');
  let targetId = route && route.id ? Number(m[route.id]) : null;
  if (targetId == null) { const cand = o.id != null ? o.id : (o.user && o.user.id != null ? o.user.id : (o.server_id != null ? o.server_id : (o.serverId != null ? o.serverId : null))); if (cand != null && Number.isFinite(Number(cand))) targetId = Number(cand); }
  const ann = (ctx && ctx.audit) || {};
  if (ann.before !== undefined) detail.before = typeof ann.before === 'object' ? JSON.parse(JSON.stringify(ann.before, (k, v) => (typeof v === 'string' ? scrub(v) : v))) : scrub(ann.before);
  if (ann.flags) for (const k of Object.keys(ann.flags)) detail[k] = ann.flags[k];
  const label = ann.label || (route && route.label ? route.label(body, o, m) : null);
  const actorName = ann.actor ? ann.actor : sess ? sess.username : (route && route.cat === 'AUTH' && body && body.username ? String(body.username) : (route && route.cat === 'AGENT' ? 'agent' : null));
  return {
    category: route ? route.cat : 'OTHER',
    action: route ? (typeof route.action === 'function' ? route.action(outcome, m) : route.action) : req.method.toLowerCase() + ' ' + pathname.replace(/\d+/g, ':id'),
    outcome,
    actorUserId: sess && sess.userId != null ? Number(sess.userId) : null,
    actorName: actorName ? String(actorName).slice(0, 100) : null,
    targetType: route && route.tt ? route.tt : null,
    targetId,
    targetLabel: label ? String(label).slice(0, 200) : null,
    detail: Object.keys(detail).length ? fitDetail(detail) : null,
    ip: ctx.ip || (req.socket && req.socket.remoteAddress) || null,
    ua: ctx.ua || null,
  };
}

// A route handler can enrich the event for ITS OWN request (e.g. snapshot a user's name and old roles before they are
// changed or deleted). Stored on the per-request context, so concurrent requests never mix. Values are scrubbed.
export function annotate(info) {
  const ctx = currentCtx();
  if (!ctx || typeof ctx !== 'object') return;
  ctx.audit = Object.assign(ctx.audit || {}, info || {});
}

let warned = false;
export async function record(ev) {
  if (!ev || !getPool) return false;
  let conn;
  try {
    conn = await (await getPool()).getConnection();
    await conn.execute(
      `INSERT INTO dbops_admin.audit_events (category, action, outcome, actor_user_id, actor_name, target_type, target_id, target_label, detail, client_ip, user_agent)
       VALUES (:cat, :act, :out, :auid, :un, :tt, :tid, :tl, :d, :ip, :ua)`,
      { cat: ev.category, act: String(ev.action).slice(0, 64), out: ev.outcome, auid: ev.actorUserId, un: ev.actorName, tt: ev.targetType, tid: ev.targetId,
        tl: ev.targetLabel, d: ev.detail, ip: ev.ip ? String(ev.ip).slice(0, 64) : null, ua: ev.ua ? String(ev.ua).slice(0, 200) : null });
    await conn.commit();
    return true;
  } catch (e) {
    if (/ORA-00942/.test(String(e.message))) { if (!warned) { warned = true; console.warn('[audit] AUDIT_EVENTS missing — apply migration 026 (only action jobs are audited until then)'); } }
    else console.error('[audit] could not record event:', e.message);
    return false;
  } finally { if (conn) conn.release(); }
}
// Flood protection: a password-guessing loop or a script hammering a forbidden route must not be able to grow the audit
// table without bound. Failed/denied events from the same source+person+action are recorded once per window; the next
// recorded one says how many were folded into it ("similar_suppressed"). Successful events are never suppressed.
const SUPPRESS_MS = 30000;
const seenFail = new Map();
export function _resetSuppression() { seenFail.clear(); }
export function suppressRepeat(ev, now = Date.now()) {
  if (ev.outcome === 'OK') return false;
  const k = [ev.ip, ev.actorName, ev.action, ev.outcome].join('|');
  const prev = seenFail.get(k);
  if (prev && now - prev.t < SUPPRESS_MS) { prev.n++; return true; }
  if (seenFail.size > 5000) for (const [kk, v] of seenFail) if (now - v.t > SUPPRESS_MS) seenFail.delete(kk);
  if (prev && prev.n > 0) { let d = {}; try { d = ev.detail ? JSON.parse(ev.detail) : {}; } catch (_) { d = {}; } d.similar_suppressed = prev.n; ev.detail = JSON.stringify(d).slice(0, 2000); }
  seenFail.set(k, { t: now, n: 0 });
  return false;
}
// Called from the response path of every API request; never throws, never delays the response.
export function hook(req, pathname, body, code, obj, sess) {
  try { const ev = eventFor(req, pathname, body, code, obj, sess); if (ev && !suppressRepeat(ev)) record(ev); } catch (e) { console.error('[audit] hook:', e.message); }
}

// ---------------------------------------------------------------------------
// Reading: one merged, newest-first timeline.
// ---------------------------------------------------------------------------
const JOB_OUTCOME = { COMPLETED: 'OK', FAILED: 'FAILED', TIMED_OUT: 'FAILED', REJECTED: 'DENIED', PENDING: 'RUNNING', DISPATCHED: 'RUNNING', RUNNING: 'RUNNING' };
const iso = (d) => (d ? new Date(d).toISOString() : null);
const CATS = ['AUTH', 'USER', 'REGISTRY', 'AGENT', 'SETTINGS', 'ACTION', 'AUDIT', 'OTHER'];
export const CATEGORIES = CATS;

async function runLogHasIp(conn) {
  if (runLogHasIp.v === true) return true;
  if (runLogHasIp.t && Date.now() - runLogHasIp.t < 300000) return false;     // re-check every 5 min so the migration can land later
  runLogHasIp.t = Date.now();
  try {
    const r = await conn.execute(`SELECT COUNT(*) FROM all_tab_columns WHERE owner = 'DBOPS_ADMIN' AND table_name = 'ACT_RUN_LOG' AND column_name = 'CLIENT_IP'`);
    runLogHasIp.v = Number(r.rows[0][0]) > 0;
  } catch (_) { runLogHasIp.v = false; }
  return runLogHasIp.v === true;
}
export { runLogHasIp };

const OUTCOMES = ['OK', 'FAILED', 'DENIED'];
const TARGET_TYPES = ['USER', 'SERVER', 'DATABASE', 'ACTION'];
// Whitelist every filter value (they are bound, never concatenated, but a clean contract is easier to test + document).
export function cleanFilters(o = {}) {
  const str = (v, n) => { const t = v == null ? '' : String(v).trim(); return t && t.length <= n ? t : null; };
  const tid = o.targetId != null && o.targetId !== '' && Number.isFinite(Number(o.targetId)) ? Number(o.targetId) : null;
  const oc = str(o.outcome, 8); const tt = str(o.targetType, 16);
  return { actor: str(o.actor, 100), outcome: oc && OUTCOMES.includes(oc.toUpperCase()) ? oc.toUpperCase() : null, action: str(o.action, 64),
    ip: str(o.ip, 64), targetType: tt && TARGET_TYPES.includes(tt.toUpperCase()) ? tt.toUpperCase() : null, targetId: tid };
}
const likeOf = (q) => '%' + String(q).toLowerCase().replace(/[%_\\]/g, (c) => '\\' + c) + '%';

export async function list(opts = {}) {
  const limit = Math.min(Math.max(Number(opts.limit) || 100, 1), 500);
  const before = opts.before ? new Date(opts.before) : new Date(Date.now() + 60000);
  const from = opts.from ? new Date(opts.from) : null;
  const to = opts.to ? new Date(opts.to) : null;
  const cats = (opts.cats || []).filter((c) => CATS.includes(c));
  const wantJobs = !cats.length || cats.includes('ACTION');
  const wantEvents = !cats.length || cats.some((c) => c !== 'ACTION');
  const q = opts.q ? likeOf(opts.q) : null;
  const f = cleanFilters(opts);
  // Oracle keeps microseconds, JS Date keeps milliseconds: a "before = last row's time" cursor would silently skip rows
  // that share the same millisecond. We ask for everything up to the end of that millisecond; the page dedupes by key.
  if (opts.before) before.setTime(before.getTime() + 1);
  const conn = await (await getPool()).getConnection();
  try {
    const out = [];
    if (wantEvents) {
      const b = { before, n: limit + 1 };
      let w = 'event_at < :before';
      if (from) { w += ' AND event_at >= :fromTs'; b.fromTs = from; }
      if (to) { w += ' AND event_at < :toTs'; b.toTs = to; }
      if (f.actor) { w += ' AND LOWER(actor_name) = :actor'; b.actor = f.actor.toLowerCase(); }
      if (f.outcome) { w += ' AND outcome = :outc'; b.outc = f.outcome; }
      if (f.action) { w += ' AND action = :actn'; b.actn = f.action; }
      if (f.ip) { w += ' AND client_ip = :cip'; b.cip = f.ip; }
      if (f.targetType) { w += ' AND target_type = :ttype'; b.ttype = f.targetType; }
      if (f.targetId != null) { w += ' AND target_id = :tid'; b.tid = f.targetId; }
      const ec = cats.filter((c) => c !== 'ACTION');
      if (ec.length) { w += ' AND category IN (' + ec.map((c, i) => { b['c' + i] = c; return ':c' + i; }).join(',') + ')'; }
      if (q) { w += ` AND LOWER(action || ' ' || NVL(target_label, '') || ' ' || NVL(actor_name, '') || ' ' || NVL(detail, '')) LIKE :q ESCAPE '\\'`; b.q = q; }
      try {
        const r = await conn.execute(
          `SELECT id, event_at, category, action, outcome, actor_user_id, actor_name, target_type, target_id, target_label, detail, client_ip, user_agent
           FROM dbops_admin.audit_events WHERE ${w} ORDER BY event_at DESC, id DESC FETCH FIRST :n ROWS ONLY`, b);
        for (const x of r.rows) out.push({ key: 'evt-' + x[0], kind: 'event', at: iso(x[1]), category: x[2], action: x[3], outcome: x[4], actorId: x[5] != null ? Number(x[5]) : null,
          actor: x[6], targetType: x[7], targetId: x[8] != null ? Number(x[8]) : null, target: x[9], summary: x[10], ip: x[11], userAgent: x[12], durationMs: null });
      } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; }
    }
    if (wantJobs) {
      const hasIp = await runLogHasIp(conn);
      const b = { before, n: limit + 1 };
      let w = 'j.started_at < :before';
      if (from) { w += ' AND j.started_at >= :fromTs'; b.fromTs = from; }
      if (to) { w += ' AND j.started_at < :toTs'; b.toTs = to; }
      if (f.actor) { w += ' AND LOWER(u.name) = :actor'; b.actor = f.actor.toLowerCase(); }
      if (f.outcome) { const sts = Object.keys(JOB_OUTCOME).filter((k) => JOB_OUTCOME[k] === f.outcome); w += ' AND j.status IN (' + sts.map((x, i) => { b['js' + i] = x; return ':js' + i; }).join(',') + ')'; }
      if (f.action) { w += ' AND a.name = :actn'; b.actn = f.action; }
      if (f.targetType) { w += ' AND j.target_type = :ttype'; b.ttype = f.targetType; }
      if (f.targetId != null) { w += ' AND j.target_id = :tid'; b.tid = f.targetId; }
      if (f.ip) { if (hasIp) { w += ' AND j.client_ip = :cip'; b.cip = f.ip; } else w += ' AND 1 = 0'; }
      if (!opts.includeReads) w += " AND a.lane = 'WRITE'";
      if (q) { w += ` AND LOWER(NVL(a.name, '') || ' ' || NVL(u.name, '') || ' ' || NVL(s.hostname, '') || ' ' || NVL(d.db_name, '') || ' ' || NVL(DBMS_LOB.SUBSTR(j.parameters_used, 300, 1), '')) LIKE :q ESCAPE '\\'`; b.q = q; }
      const r = await conn.execute(
        `SELECT j.id, a.name, a.lane, j.action_version, j.target_type, j.target_id, j.status, j.actor_user_id, u.name, j.started_at, j.finished_at,
                j.ticket_ref, DBMS_LOB.SUBSTR(j.parameters_used, 300, 1), ${hasIp ? 'j.client_ip' : 'CAST(NULL AS VARCHAR2(64))'},
                CASE j.target_type WHEN 'SERVER' THEN s.hostname WHEN 'DATABASE' THEN d.db_name END
         FROM dbops_admin.act_run_log j
         LEFT JOIN dbops_admin.act_catalog a ON a.id = j.action_id
         LEFT JOIN dbops_admin.sec_users u ON u.id = j.actor_user_id
         LEFT JOIN dbops_admin.reg_servers s ON j.target_type = 'SERVER' AND s.id = j.target_id
         LEFT JOIN dbops_admin.reg_databases d ON j.target_type = 'DATABASE' AND d.id = j.target_id
         WHERE ${w} ORDER BY j.started_at DESC, j.id DESC FETCH FIRST :n ROWS ONLY`, b);
      for (const x of r.rows) {
        const dur = x[9] && x[10] ? Math.max(0, new Date(x[10]) - new Date(x[9])) : null;
        out.push({ key: 'job-' + x[0], kind: 'job', at: iso(x[9]), category: 'ACTION', action: x[1] || 'action #' + x[0], lane: x[2], version: x[3] != null ? Number(x[3]) : null,
          outcome: JOB_OUTCOME[x[6]] || x[6], status: x[6], actorId: x[7] != null ? Number(x[7]) : null, actor: x[8] || (x[7] != null ? 'user #' + x[7] : 'system'),
          targetType: x[4], targetId: x[5] != null ? Number(x[5]) : null, target: x[14] || (x[5] != null ? (x[4] || '').toLowerCase() + ' #' + x[5] + ' (removed)' : null),
          ticket: x[11] || null, summary: x[12], ip: x[13], durationMs: dur });
      }
    }
    out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    const page = out.slice(0, limit);
    return { entries: page, hasMore: out.length > limit, next: page.length ? page[page.length - 1].at : null, categories: CATS };
  } finally { conn.release(); }
}

// Everything about ONE entry (full CLOBs), for the detail drawer.
export async function getEntry(key) {
  const m = String(key || '').match(/^(job|evt)-(\d+)$/);
  if (!m) throw Object.assign(new Error('invalid entry key'), { status: 400 });
  const conn = await (await getPool()).getConnection();
  try {
    const text = async (v) => { if (v == null) return null; let s; if (typeof v === 'string') s = v; else if (Buffer.isBuffer(v)) s = v.toString('utf8'); else if (typeof v.getData === 'function') s = await v.getData(); else s = String(v); return s.length > 60000 ? s.slice(0, 60000) + '…[truncated]' : s; };
    if (m[1] === 'evt') {
      const r = await conn.execute(`SELECT id, event_at, category, action, outcome, actor_user_id, actor_name, target_type, target_id, target_label, detail, client_ip, user_agent FROM dbops_admin.audit_events WHERE id = :id`, { id: Number(m[2]) });
      if (!r.rows.length) throw Object.assign(new Error('not found'), { status: 404 });
      const x = r.rows[0];
      return { key, kind: 'event', id: Number(x[0]), at: iso(x[1]), category: x[2], action: x[3], outcome: x[4], actorId: x[5], actor: x[6], targetType: x[7], targetId: x[8], target: x[9], detail: x[10], ip: x[11], userAgent: x[12] };
    }
    const hasIp = await runLogHasIp(conn);
    const r = await conn.execute(
      `SELECT j.id, a.name, a.lane, j.action_version, j.target_type, j.target_id, j.status, j.actor_user_id, u.name, j.started_at, j.dispatched_at, j.finished_at, j.ticket_ref,
              j.parameters_used, j.output, j.before_state, j.after_state, ${hasIp ? 'j.client_ip' : 'CAST(NULL AS VARCHAR2(64))'},
              CASE j.target_type WHEN 'SERVER' THEN s.hostname WHEN 'DATABASE' THEN d.db_name END
       FROM dbops_admin.act_run_log j LEFT JOIN dbops_admin.act_catalog a ON a.id = j.action_id LEFT JOIN dbops_admin.sec_users u ON u.id = j.actor_user_id
       LEFT JOIN dbops_admin.reg_servers s ON j.target_type = 'SERVER' AND s.id = j.target_id LEFT JOIN dbops_admin.reg_databases d ON j.target_type = 'DATABASE' AND d.id = j.target_id
       WHERE j.id = :id`, { id: Number(m[2]) });
    if (!r.rows.length) throw Object.assign(new Error('not found'), { status: 404 });
    const x = r.rows[0];
    return { key, kind: 'job', id: Number(x[0]), category: 'ACTION', action: x[1], lane: x[2], version: x[3], targetType: x[4], targetId: x[5], target: x[18], status: x[6], outcome: JOB_OUTCOME[x[6]] || x[6],
      actorId: x[7], actor: x[8], queuedAt: iso(x[9]), dispatchedAt: iso(x[10]), finishedAt: iso(x[11]), at: iso(x[9]), ticket: x[12],
      params: await text(x[13]), output: await text(x[14]), before: await text(x[15]), after: await text(x[16]), ip: x[17],
      durationMs: x[9] && x[11] ? Math.max(0, new Date(x[11]) - new Date(x[9])) : null };
  } finally { conn.release(); }
}

// Headline numbers for the last 24 h (the tiles on top of the page).
export async function summary() {
  const conn = await (await getPool()).getConnection();
  const s = { writes: 0, reads: 0, failed: 0, denied: 0, loginOk: 0, loginFailed: 0, adminChanges: 0, actors: 0, eventsReady: true };
  try {
    const j = await conn.execute(
      `SELECT a.lane, j.status, COUNT(*) FROM dbops_admin.act_run_log j JOIN dbops_admin.act_catalog a ON a.id = j.action_id
       WHERE j.started_at >= SYSTIMESTAMP - 1 GROUP BY a.lane, j.status`);
    for (const [lane, st, n] of j.rows) { if (lane === 'WRITE') s.writes += Number(n); else s.reads += Number(n); if (st === 'FAILED' || st === 'TIMED_OUT') s.failed += Number(n); if (st === 'REJECTED') s.denied += Number(n); }
    try {
      const e = await conn.execute(`SELECT category, action, outcome, COUNT(*) FROM dbops_admin.audit_events WHERE event_at >= SYSTIMESTAMP - 1 GROUP BY category, action, outcome`);
      for (const [cat, act, out, n] of e.rows) {
        const c = Number(n);
        if (out === 'FAILED') s.failed += c; if (out === 'DENIED') s.denied += c;
        if (cat === 'AUTH' && act === 'login') s.loginOk += c;
        if (cat === 'AUTH' && act === 'login_failed') s.loginFailed += c;
        if (['USER', 'REGISTRY', 'AGENT', 'SETTINGS'].includes(cat) && out === 'OK') s.adminChanges += c;
      }
      const a = await conn.execute(
        `SELECT COUNT(DISTINCT n) FROM (SELECT actor_name n FROM dbops_admin.audit_events WHERE event_at >= SYSTIMESTAMP - 1 AND actor_name IS NOT NULL
           UNION SELECT u.name FROM dbops_admin.act_run_log j JOIN dbops_admin.sec_users u ON u.id = j.actor_user_id WHERE j.started_at >= SYSTIMESTAMP - 1)`);
      s.actors = Number(a.rows[0][0]);
    } catch (e) { if (/ORA-00942/.test(String(e.message))) s.eventsReady = false; else throw e; }
    return s;
  } finally { conn.release(); }
}

// ---------------------------------------------------------------------------
// Batch 23 — admin views: facets (filter dropdowns), people, sign-ins, CSV export.
// All read-only over AUDIT_EVENTS / ACT_RUN_LOG; nothing new is written except the export's own audit record.
// ---------------------------------------------------------------------------
const rangeBind = (opts, col, b) => { let w = ''; if (opts.from) { w += ` AND ${col} >= :fromTs`; b.fromTs = new Date(opts.from); } if (opts.to) { w += ` AND ${col} < :toTs`; b.toTs = new Date(opts.to); } return w; };
const isMissing = (e) => /ORA-00942/.test(String(e && e.message));

// Distinct values for the filter dropdowns (people, actions, sources) within the chosen range.
export async function facets(opts = {}) {
  const conn = await (await getPool()).getConnection();
  try {
    const actors = new Set(), actions = new Set(), ips = new Set();
    try {
      const b = {}; const r = rangeBind(opts, 'event_at', b);
      const e = await conn.execute(`SELECT DISTINCT actor_name, action, client_ip FROM dbops_admin.audit_events WHERE 1 = 1${r} FETCH FIRST 2000 ROWS ONLY`, b);
      for (const [a, act, ip] of e.rows) { if (a) actors.add(a); if (act) actions.add(act); if (ip) ips.add(ip); }
    } catch (e) { if (!isMissing(e)) throw e; }
    const b2 = {}; const r2 = rangeBind(opts, 'j.started_at', b2);
    const j = await conn.execute(`SELECT DISTINCT u.name, a.name FROM dbops_admin.act_run_log j LEFT JOIN dbops_admin.act_catalog a ON a.id = j.action_id LEFT JOIN dbops_admin.sec_users u ON u.id = j.actor_user_id WHERE a.lane = 'WRITE'${r2} FETCH FIRST 2000 ROWS ONLY`, b2);
    for (const [u, a] of j.rows) { if (u) actors.add(u); if (a) actions.add(a); }
    const sort = (x) => [...x].sort((p, q) => String(p).localeCompare(String(q)));
    return { actors: sort(actors), actions: sort(actions), ips: sort(ips) };
  } finally { conn.release(); }
}

// One row per person: what they did in the range. Answers "what did user X do?" at a glance.
export async function people(opts = {}) {
  const conn = await (await getPool()).getConnection();
  try {
    const map = new Map();
    const get = (n) => { const k = String(n || 'system'); if (!map.has(k)) map.set(k, { actor: k, signIns: 0, signInsFailed: 0, changes: 0, actions: 0, failed: 0, denied: 0, lastAt: null, lastIp: null }); return map.get(k); };
    const bump = (r, at, ip) => { if (at && (!r.lastAt || at > r.lastAt)) { r.lastAt = at; if (ip) r.lastIp = ip; } };
    try {
      const b = {}; const rr = rangeBind(opts, 'event_at', b);
      const e = await conn.execute(`SELECT actor_name, category, action, outcome, COUNT(*), MAX(event_at) FROM dbops_admin.audit_events WHERE 1 = 1${rr} GROUP BY actor_name, category, action, outcome`, b);
      for (const [name, cat, act, out, n, at] of e.rows) {
        const r = get(name); const c = Number(n);
        if (cat === 'AUTH' && act === 'login') r.signIns += c; else if (cat === 'AUTH' && act === 'login_failed') r.signInsFailed += c;
        else if (out === 'OK' && cat !== 'AUTH') r.changes += c;
        if (out === 'FAILED') r.failed += c; if (out === 'DENIED' && act !== 'login_failed') r.denied += c;
        bump(r, iso(at));
      }
      // last source IP per person (one cheap query over the newest rows of each person in range)
      const l = await conn.execute(`SELECT actor_name, client_ip, MAX(event_at) FROM dbops_admin.audit_events WHERE actor_name IS NOT NULL${rr} GROUP BY actor_name, client_ip`, b);
      for (const [name, ip, at] of l.rows) { const r = get(name); const t = iso(at); if (ip && (!r._ipAt || t > r._ipAt)) { r._ipAt = t; r.lastIp = ip; } }
    } catch (e) { if (!isMissing(e)) throw e; }
    const b2 = {}; const r2 = rangeBind(opts, 'j.started_at', b2);
    const j = await conn.execute(`SELECT u.name, j.status, COUNT(*), MAX(j.started_at) FROM dbops_admin.act_run_log j JOIN dbops_admin.act_catalog a ON a.id = j.action_id LEFT JOIN dbops_admin.sec_users u ON u.id = j.actor_user_id WHERE a.lane = 'WRITE'${r2} GROUP BY u.name, j.status`, b2);
    for (const [name, st, n, at] of j.rows) { const r = get(name); const c = Number(n); r.actions += c; if (st === 'FAILED' || st === 'TIMED_OUT') r.failed += c; if (st === 'REJECTED') r.denied += c; bump(r, iso(at)); }
    const rows = [...map.values()].map((r) => { delete r._ipAt; return r; });
    rows.sort((a, b) => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0));
    return { people: rows };
  } finally { conn.release(); }
}

// Sign-in picture: per source address and per account — failed bursts and spraying stand out.
export async function signins(opts = {}) {
  const conn = await (await getPool()).getConnection();
  try {
    const out = { byIp: [], byUser: [], ready: true };
    try {
      const b = {}; const rr = rangeBind(opts, 'event_at', b);
      const ip = await conn.execute(`SELECT client_ip, SUM(CASE WHEN action = 'login' THEN 1 ELSE 0 END), SUM(CASE WHEN action = 'login_failed' THEN 1 ELSE 0 END), COUNT(DISTINCT CASE WHEN action = 'login_failed' THEN actor_name END), MAX(event_at)
        FROM dbops_admin.audit_events WHERE category = 'AUTH' AND action IN ('login', 'login_failed')${rr} GROUP BY client_ip ORDER BY 3 DESC, 5 DESC FETCH FIRST 100 ROWS ONLY`, b);
      out.byIp = ip.rows.map((x) => ({ ip: x[0], ok: Number(x[1]), failed: Number(x[2]), accounts: Number(x[3]), lastAt: iso(x[4]) }));
      const us = await conn.execute(`SELECT actor_name, SUM(CASE WHEN action = 'login' THEN 1 ELSE 0 END), SUM(CASE WHEN action = 'login_failed' THEN 1 ELSE 0 END), COUNT(DISTINCT client_ip), MAX(event_at),
          MAX(CASE WHEN action = 'login' THEN event_at END)
        FROM dbops_admin.audit_events WHERE category = 'AUTH' AND action IN ('login', 'login_failed') AND actor_name IS NOT NULL${rr} GROUP BY actor_name ORDER BY 3 DESC, 5 DESC FETCH FIRST 200 ROWS ONLY`, b);
      out.byUser = us.rows.map((x) => ({ actor: x[0], ok: Number(x[1]), failed: Number(x[2]), ips: Number(x[3]), lastAt: iso(x[4]), lastOkAt: iso(x[5]) }));
    } catch (e) { if (isMissing(e)) out.ready = false; else throw e; }
    return out;
  } finally { conn.release(); }
}

// CSV of the FULL filtered result (not only the loaded page). Capped; the cap is stated in the file's last line.
export const EXPORT_MAX = 5000;
export async function exportRows(opts = {}) {
  const all = [];
  let before = null; let guard = 0; const seen = new Set();
  while (all.length < EXPORT_MAX && guard++ < 60) {
    const d = await list({ ...opts, limit: 500, before, includeReads: opts.includeReads });
    for (const e of d.entries) if (!seen.has(e.key)) { seen.add(e.key); all.push(e); }
    if (!d.hasMore || !d.next) break;
    before = d.next;
  }
  const capped = all.length >= EXPORT_MAX;
  return { rows: all.slice(0, EXPORT_MAX), capped };
}
export function toCsv(rows, capped) {
  const esc = (v) => { let t = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return '"' + t.replace(/"/g, '""') + '"'; };   // spreadsheet formula injection guard
  const head = ['time', 'category', 'action', 'result', 'who', 'target_type', 'target', 'from', 'took_ms', 'summary'];
  const lines = [head.join(',')].concat(rows.map((e) => [e.at, e.category, e.action, e.outcome, e.actor, e.targetType, e.target, e.ip, e.durationMs, e.summary].map(esc).join(',')));
  if (capped) lines.push(esc('# export stopped at ' + EXPORT_MAX + ' rows — narrow the filters for the rest'));
  return lines.join('\n') + '\n';
}
