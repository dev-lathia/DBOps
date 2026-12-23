// lib/reportBuild.js — Batch 77 (feature plan 1.5, 10.5, D10): the daily / weekly / monthly report as a plain model.
// Pure: the service (services/reports.js) reads the facts and passes them in with `now`; this file decides what the report
// says. The same model feeds the email, the Google Chat summary and the "View in browser" page (DD1: the daily report IS the
// morning check), so they can never disagree. Unit tests: test/alerts/reports.test.mjs.
//
// facts = {
//   databases: [{ id, name, env, host, server_id, status, open_mode }],   servers: [{ id, hostname, env, status }]
//   alerts:    alert rows over this period AND the one before (for "vs last week"), each with alert_class, ack_by, planned
//              (for outages: the covering planned window or null), maintenance (open alerts inside a window now)
//   tablespaces: [{ database_id, tablespace_name, used_pct, size_mb, growth_pct_per_day, predicted_full_date }]
//   accounts:  [{ databaseId, dbName, env, username, accountStatus, daysLeft }]
//   rman:      [{ db_id, name, env, db_age_h, last_status, last_type }]      rmanJobs: [{ db_id, status, count }]
//   transitions: [{ entity_type, entity_id, name, from, to, at }]           registry: [{ at, action, label, by }]
//   planned:   [{ reason, status, scope, env, start, end }]  (occurrences that touch the report day / the next week)
// }
import { categoryOf, duration } from './notifyMessage.js';

export const KINDS = ['daily', 'weekly', 'monthly'];
export const KIND_LABEL = { daily: 'Daily report', weekly: 'Weekly summary', monthly: 'Monthly report' };
const DAY = 86400000; const MIN = 60000;
const SEV_RANK = { crit: 3, warn: 2, info: 1 };
const ENV_ORDER = ['PROD', 'TEST', 'DEV', 'RND'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n) => String(n).padStart(2, '0');
export const hm = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
export const dmy = (d) => `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
const dayName = (d) => `${DOW[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
const t = (v) => (v ? new Date(v).getTime() : null);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
const envRank = (e) => { const i = ENV_ORDER.indexOf(String(e || '').toUpperCase()); return i < 0 ? 99 : i; };

// The period a report covers, ending at `now` (the send time). Monthly = the previous calendar month.
export function periodOf(kind, now) {
  if (kind === 'monthly') {
    const to = new Date(now.getFullYear(), now.getMonth(), 1); const from = new Date(to.getFullYear(), to.getMonth() - 1, 1);
    const prevFrom = new Date(from.getFullYear(), from.getMonth() - 1, 1);
    return { from, to, prevFrom, label: `${MONTHS[from.getMonth()]} ${from.getFullYear()}`, short: `${MONTHS[from.getMonth()].slice(0, 3)} ${from.getFullYear()}`, unit: 'month', days: Math.round((to - from) / DAY) };
  }
  if (kind === 'weekly') {   // the 7 full days before today (sent on Monday: Monday to Sunday of last week)
    const to = new Date(now.getFullYear(), now.getMonth(), now.getDate()); const from = new Date(to.getFullYear(), to.getMonth(), to.getDate() - 7);
    const prevFrom = new Date(from.getFullYear(), from.getMonth(), from.getDate() - 7);
    return { from, to, prevFrom, label: `${dayName(from)} – ${dayName(new Date(to.getTime() - 1))}`, short: `week of ${from.getDate()} ${MONTHS[from.getMonth()].slice(0, 3)}`, unit: 'week', days: 7 };
  }
  const to = new Date(now.getTime()); const from = new Date(to.getTime() - DAY); const prevFrom = new Date(from.getTime() - DAY);   // daily: the last 24 hours
  return { from, to, prevFrom, label: `${dayName(to)}, last 24 hours`, short: dayName(to), unit: 'day', days: 1 };
}
// The key that makes a report go out once per period ("2026-12-02", "2026-W49" style by Monday date, "2026-11").
export function periodKey(kind, now) {
  if (kind === 'monthly') return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
// Is the report due at `now`? s = { on, at: 'HH:MM', weekday: 'MON', monthday: 1 }; lastKey = the period it last went out for.
export function isDue(kind, s, now, lastKey) {
  if (!s || !s.on) return false;
  const [h, m] = String(s.at || '08:00').split(':').map(Number);
  if (now.getHours() * 60 + now.getMinutes() < h * 60 + m) return false;
  if (kind === 'weekly' && DOW[now.getDay()].toUpperCase() !== String(s.weekday || 'MON').toUpperCase()) return false;
  if (kind === 'monthly' && now.getDate() !== Math.min(28, Math.max(1, Number(s.monthday) || 1))) return false;
  return lastKey !== periodKey(kind, now);
}

const overlapMin = (a, from, to) => {
  const s = Math.max(t(a.first_seen), from.getTime()); const e = Math.min(a.resolved_at ? t(a.resolved_at) : to.getTime(), to.getTime());
  return e > s ? (e - s) / MIN : 0;
};
const raisedIn = (a, from, to) => { const x = t(a.first_seen); return x >= from.getTime() && x < to.getTime(); };
const resolvedIn = (a, from, to) => { const x = t(a.resolved_at); return x != null && x >= from.getTime() && x < to.getTime(); };
const isOutage = (a) => a.kind === 'db_down' || a.kind === 'server_offline';
const where = (a) => [a.source, a.host && a.host !== a.source ? a.host : null].filter(Boolean).join(' · ');

// Availability per database over [from, to): unplanned down minutes from the database's "down" alerts (a planned window
// covering most of an outage makes it planned, as the alert lifecycle decides). Minutes are what DBOps saw (checked every
// minute); the Downtime tab keeps showing the database's own log.
export function availability(databases, alerts, from, to) {
  const span = (to - from) / MIN;
  return databases.map((d) => {
    let unplanned = 0, planned = 0, outages = 0;
    for (const a of alerts) {
      if (a.kind !== 'db_down' || !(a.entity_type === 'DATABASE' && Number(a.entity_id) === d.id)) continue;
      const m = overlapMin(a, from, to); if (!m) continue;
      if (a.planned) planned += m; else { unplanned += m; outages++; }
    }
    return { id: d.id, name: d.name, env: d.env, host: d.host, pct: Math.max(0, 100 * (1 - unplanned / span)), unplanned_min: unplanned, planned_min: planned, outages };
  });
}
export const slaTone = (pct) => (pct >= 99.9 ? 'ok' : pct >= 99 ? 'warn' : 'crit');
export const fmtPct = (pct) => (pct >= 99.995 ? '100' : pct >= 99 ? pct.toFixed(2) : pct.toFixed(1));

function mttr(alerts, from, to) {
  const xs = alerts.filter((a) => a.alert_class !== 'B' && resolvedIn(a, from, to) && a.first_seen).map((a) => (t(a.resolved_at) - t(a.first_seen)) / MIN);
  return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
}
// compact duration for a KPI tile: 47m, 3h 27m, 2d 4h
export const short = (min) => { const m = Math.round(min); return m < 60 ? m + 'm' : m < 1440 ? Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '') : Math.floor(m / 1440) + 'd' + (Math.floor((m % 1440) / 60) ? ' ' + Math.floor((m % 1440) / 60) + 'h' : ''); };
const delta = (cur, prev) => (cur == null || prev == null ? null : cur - prev);

// What changed in the period (feature plan 10.5): restarts and status changes, Data Guard role changes, registry changes.
// Patches, parameters and new users join when the History & notes timeline exists (Phase 4).
function changesOf(f, from, to, base) {
  const out = [];
  for (const x of f.transitions || []) {
    if (!(t(x.at) >= from.getTime() && t(x.at) < to.getTime())) continue;
    if (x.entity_type === 'DG_ROLE') out.push({ at: x.at, tone: 'info', title: `${x.name || 'Database'}: Data Guard role ${x.from || '?'} → ${x.to || '?'}`, href: link(base, x.entity_id ? '/db/' + x.entity_id + '/dataguard' : '') });
    else if (x.entity_type === 'DATABASE') {
      const back = /OPEN/i.test(String(x.to || '')) && !/OPEN/i.test(String(x.from || ''));
      out.push({ at: x.at, tone: back ? 'ok' : 'warn', title: `${x.name || 'Database'}: ${String(x.from || '?').toUpperCase()} → ${String(x.to || '?').toUpperCase()}`, href: link(base, x.entity_id ? '/db/' + x.entity_id : '') });
    }
  }
  const WORD = { server_added: 'server added', server_added_quick: 'server added', server_removed: 'server removed', database_added: 'database added', database_removed: 'database removed', pdb_added: 'PDB added' };
  for (const r of f.registry || []) {
    if (!(t(r.at) >= from.getTime() && t(r.at) < to.getTime())) continue;
    out.push({ at: r.at, tone: /removed/.test(r.action) ? 'warn' : 'brand', title: `${r.label || 'Registry'}: ${WORD[r.action] || r.action}${r.by ? ' by ' + r.by : ''}`, href: link(base, '/admin/registry') });
  }
  return out.sort((a, b) => t(b.at) - t(a.at)).map((x) => ({ ...x, meta: hm(new Date(x.at)) + (x.at && new Date(x.at).toDateString() !== to.toDateString() ? ' · ' + dayName(new Date(x.at)) : '') }));
}
// When the report goes out next (for the Admin page): null when it is off.
export function nextRun(kind, s, now, lastKey) {
  if (!s || !s.on) return null;
  if (isDue(kind, s, now, lastKey)) return now;
  const [h, m] = String(s.at || '08:00').split(':').map(Number);
  for (let i = 0; i < 70; i++) {
    const c = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, h, m, 0, 0);
    if (c <= now || periodKey(kind, c) === lastKey) continue;
    if (kind === 'weekly' && DOW[c.getDay()].toUpperCase() !== String(s.weekday || 'MON').toUpperCase()) continue;
    if (kind === 'monthly' && c.getDate() !== Math.min(28, Math.max(1, Number(s.monthday) || 1))) continue;
    return c;
  }
  return null;
}
export const DEFAULTS = {
  daily: { on: false, at: '08:00', envs: ['ANY'], groups: [], chat: true },
  weekly: { on: false, at: '08:00', weekday: 'MON', envs: ['ANY'], groups: [], chat: true },
  monthly: { on: false, at: '08:00', monthday: 1, envs: ['PROD'], groups: [], chat: false },
};
// Check what the Admin page sends: { on, at, weekday, monthday, envs, groups, chat } -> { ok, value | errors }
export function validateReportSettings(kind, b, { groupIds, environments }) {
  const e = []; const v = { ...DEFAULTS[kind] };
  if (!KINDS.includes(kind)) return { ok: false, errors: ['unknown report'] };
  v.on = !!b.on; v.chat = b.chat === undefined ? v.chat : !!b.chat;
  if (b.at !== undefined) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.at))) e.push('time must be HH:MM (24 h)'); else v.at = String(b.at); }
  if (kind === 'weekly' && b.weekday !== undefined) { const d = String(b.weekday).toUpperCase(); if (!DOW.map((x) => x.toUpperCase()).includes(d)) e.push('day of the week must be MON … SUN'); else v.weekday = d; }
  if (kind === 'monthly' && b.monthday !== undefined) { const n = Number(b.monthday); if (!Number.isInteger(n) || n < 1 || n > 28) e.push('day of the month must be 1 to 28'); else v.monthday = n; }
  if (b.envs !== undefined) {
    const list = [...new Set((Array.isArray(b.envs) ? b.envs : []).map((x) => String(x).toUpperCase()))];
    if (!list.length || list.includes('ANY')) v.envs = ['ANY'];
    else if (list.some((x) => !environments.includes(x))) e.push('unknown environment'); else v.envs = list;
  }
  if (b.groups !== undefined) {
    const ids = [...new Set((Array.isArray(b.groups) ? b.groups : []).map(Number))];
    if (ids.length > 20) e.push('at most 20 groups'); else if (ids.some((id) => !groupIds.has(id))) e.push('unknown recipient group'); else v.groups = ids;
  }
  if (v.on && !v.groups.length) e.push('choose at least one recipient group before switching the report on');
  return e.length ? { ok: false, errors: e } : { ok: true, value: v };
}
export const link = (base, path) => (base && /^https?:\/\//i.test(base) ? String(base).replace(/\/+$/, '') + (path || '') : '');

// Keep only the environments in scope (null / ['ANY'] = all).
export function scopeFacts(f, envs) {
  if (!envs || !envs.length || envs.includes('ANY') || envs.includes('ALL')) return f;
  const ok = (e) => envs.includes(String(e || '').toUpperCase());
  const dbIds = new Set(f.databases.filter((d) => ok(d.env)).map((d) => d.id));
  return { ...f, databases: f.databases.filter((d) => ok(d.env)), servers: (f.servers || []).filter((s) => ok(s.env)),
    alerts: (f.alerts || []).filter((a) => ok(a.env)), tablespaces: (f.tablespaces || []).filter((x) => dbIds.has(x.database_id)),
    accounts: (f.accounts || []).filter((a) => ok(a.env)), rman: (f.rman || []).filter((r) => ok(r.env)), rmanJobs: (f.rmanJobs || []).filter((j) => dbIds.has(j.db_id)),
    transitions: (f.transitions || []).filter((x) => x.entity_type !== 'DATABASE' && x.entity_type !== 'DG_ROLE' ? false : dbIds.has(Number(x.entity_id))),
    planned: (f.planned || []).filter((p) => !p.env || ok(p.env)), envs };
}

// ---- the sections both reports share
function needsAction(f, base, now) {
  const open = (f.alerts || []).filter((a) => !a.resolved_at && !a.maintenance && (a.alert_class === 'B' || a.sev === 'crit' || a.sev === 'warn'));
  return open.sort((a, b) => (SEV_RANK[b.sev] || 0) - (SEV_RANK[a.sev] || 0) || t(a.first_seen) - t(b.first_seen)).map((a) => ({
    tone: a.alert_class === 'B' ? 'info' : a.sev, title: a.alert_class === 'B' ? 'Please review: ' + a.msg : a.msg, sub: where(a) + (a.env ? ' · ' + a.env : ''),
    meta: 'open ' + duration((now - t(a.first_seen)) / MIN) + (a.ack_by ? ' · ' + a.ack_by + ' is on it' : ''), href: link(base, '/alerts?alert=' + a.id) }));
}
function spaceSoon(f, base, now, days) {
  return (f.tablespaces || []).filter((x) => x.predicted_full_date && t(x.predicted_full_date) - now.getTime() < days * DAY).map((x) => {
    const db = f.databases.find((d) => d.id === x.database_id) || {};
    const left = Math.max(0, Math.round((t(x.predicted_full_date) - now.getTime()) / DAY));
    return { tone: left <= 7 ? 'crit' : 'warn', left, title: `${db.name || 'Database ' + x.database_id} · ${x.tablespace_name}`, sub: `${x.used_pct != null ? Math.round(x.used_pct * 10) / 10 + '% used' : ''}${x.growth_pct_per_day ? ' · +' + (Math.round(x.growth_pct_per_day * 100) / 100) + '% a day' : ''}`,
      meta: left === 0 ? 'full now' : 'full in ' + plural(left, 'day'), pct: x.used_pct, href: link(base, '/db/' + x.database_id + '/tablespaces') };
  }).sort((a, b) => a.left - b.left);
}
function expiring(f, base) {
  return (f.accounts || []).filter((a) => a.inUse !== false && (a.daysLeft != null && Number(a.daysLeft) <= 14 || /EXPIRED|LOCKED/i.test(String(a.accountStatus || '')))).map((a) => {
    const bad = /EXPIRED|LOCKED/i.test(String(a.accountStatus || '')) || Number(a.daysLeft) <= 0;
    return { tone: bad ? 'crit' : Number(a.daysLeft) <= 3 ? 'crit' : 'warn', title: `${a.username} on ${a.dbName}`, sub: a.env || '',
      meta: bad ? String(a.accountStatus || 'expired').toLowerCase() : 'expires in ' + plural(Number(a.daysLeft), 'day'), href: link(base, '/admin/credentials') };
  }).sort((a, b) => (a.tone === 'crit' ? 0 : 1) - (b.tone === 'crit' ? 0 : 1));
}
function agentsDown(f, base) {
  return (f.servers || []).filter((s) => String(s.status || '').toUpperCase() === 'OFFLINE').map((s) => ({
    tone: 'crit', title: `${s.hostname}: agent not reporting`, sub: s.env || '', meta: String(s.status).toLowerCase(), href: link(base, '/server/' + s.id) }));
}
function outagesIn(f, from, to, base, now) {
  return (f.alerts || []).filter((a) => isOutage(a) && overlapMin(a, from, to) > 0).sort((a, b) => t(b.first_seen) - t(a.first_seen)).map((a) => {
    const end = a.resolved_at ? new Date(a.resolved_at) : null; const len = ((end ? end.getTime() : now.getTime()) - t(a.first_seen)) / MIN;
    return { tone: a.planned ? 'info' : end ? 'warn' : 'crit', planned: !!a.planned, open: !end, title: `${where(a) || 'Target'}${a.kind === 'server_offline' ? ': server offline' : ': database down'}`,
      sub: (a.planned ? 'planned — ' + (a.planned.reason || 'maintenance window') : 'unplanned') + (a.env ? ' · ' + a.env : ''),
      meta: `${hm(new Date(a.first_seen))}${end ? '–' + hm(end) : ' – still down'} · ${duration(len)}`, href: link(base, '/alerts?alert=' + a.id) };
  });
}
function backupProblems(f, from, to, base, closedOnly = false) {
  const out = [];
  for (const a of (f.alerts || []).filter((x) => categoryOf(x.kind) === 'backup' && (closedOnly ? resolvedIn(x, from, to) : (!x.resolved_at || raisedIn(x, from, to))))) {
    out.push({ tone: a.resolved_at ? 'warn' : a.sev, title: a.msg, sub: where(a) + (a.env ? ' · ' + a.env : ''), meta: a.resolved_at ? 'fixed ' + hm(new Date(a.resolved_at)) : 'open', href: link(base, a.entity_type === 'DATABASE' ? '/db/' + a.entity_id + '/backups' : '/alerts?alert=' + a.id) });
  }
  const failed = new Map();
  for (const j of f.rmanJobs || []) if (/FAIL|ERROR/.test(j.status)) failed.set(j.db_id, (failed.get(j.db_id) || 0) + j.count);
  for (const [id, n] of failed) {
    const db = f.databases.find((d) => d.id === id); if (!db || out.some((o) => o.title.includes(db.name))) continue;
    out.push({ tone: 'warn', title: `${db.name}: ${plural(n, 'RMAN job')} failed`, sub: db.env || '', meta: 'in this period', href: link(base, '/db/' + id + '/backups') });
  }
  return out;
}
function plannedList(f, base) {
  return (f.planned || []).map((p) => ({ tone: p.status === 'TENTATIVE' ? 'none' : 'info', title: p.scope + (p.reason ? ': ' + p.reason : ''), sub: (p.status === 'TENTATIVE' ? 'tentative · ' : '') + (p.env || ''),
    meta: `${dayName(new Date(p.start))} ${hm(new Date(p.start))}–${hm(new Date(p.end))}`, href: link(base, '/maintenance') }));
}
// The fleet at a glance: every database as one cell in its environment's row, coloured by its worst open problem.
function fleetOf(f) {
  const byDb = new Map();
  for (const a of f.alerts || []) {
    if (a.resolved_at || a.alert_class === 'B') continue;
    const id = a.entity_type === 'DATABASE' ? Number(a.entity_id) : null; if (id == null) continue;
    const st = a.maintenance ? 'maint' : a.kind === 'db_down' ? 'down' : a.sev;
    const cur = byDb.get(id); const rank = { down: 5, crit: 4, warn: 3, maint: 2, info: 1 };
    if (!cur || rank[st] > rank[cur]) byDb.set(id, st);
  }
  const envs = new Map();
  for (const d of [...f.databases].sort((a, b) => String(a.name).localeCompare(String(b.name)))) {
    let st = byDb.get(d.id) || 'ok'; if (st === 'info') st = 'ok';
    if (!envs.has(d.env || '—')) envs.set(d.env || '—', []);
    envs.get(d.env || '—').push({ id: d.id, name: d.name, state: st });
  }
  return [...envs.entries()].sort((a, b) => envRank(a[0]) - envRank(b[0])).map(([env, dbs]) => ({ env, dbs }));
}
// 24 one-hour cells (daily) — the worst alert raised in each hour, and red when an unplanned outage was running.
function hoursOf(f, from) {
  const cells = [];
  for (let i = 0; i < 24; i++) {
    const s = new Date(from.getTime() + i * 3600000), e = new Date(s.getTime() + 3600000);
    let worst = null, raised = 0;
    for (const a of f.alerts || []) {
      if (raisedIn(a, s, e)) { raised++; if (!worst || (SEV_RANK[a.sev] || 0) > (SEV_RANK[worst] || 0)) worst = a.sev; }
      if (a.kind === 'db_down' && !a.planned && overlapMin(a, s, e) > 0) worst = 'down';
    }
    cells.push({ hour: s.getHours(), state: worst || 'ok', raised });
  }
  return cells;
}
// one bar per day (weekly: 7, monthly: the days of the month): alerts raised, coloured by the worst one
function daysOf(f, from, to) {
  const out = [];
  for (let s = new Date(from); s < to; s = new Date(s.getFullYear(), s.getMonth(), s.getDate() + 1)) {
    const e = new Date(s.getFullYear(), s.getMonth(), s.getDate() + 1);
    const xs = (f.alerts || []).filter((a) => raisedIn(a, s, e < to ? e : to));
    const w = xs.some((a) => a.sev === 'crit') ? 'crit' : xs.some((a) => a.sev === 'warn') ? 'warn' : xs.length ? 'info' : 'ok';
    out.push({ label: out.length === 0 || s.getDate() === 1 || to - from <= 8 * DAY ? (to - from <= 8 * DAY ? DOW[s.getDay()] : String(s.getDate())) : String(s.getDate()), count: xs.length, worst: w });
    if (out.length > 31) break;
  }
  return out;
}
function noisiest(f, from, to) {
  const m = new Map();
  for (const a of f.alerts || []) {
    if (!raisedIn(a, from, to) && !(a.reopen_count && resolvedIn(a, from, to))) continue;
    const k = a.kind + '|' + (a.source || a.host); const cur = m.get(k) || { title: a.msg, sub: where(a), count: 0, sev: a.sev };
    cur.count += 1 + Number(a.reopen_count || 0); m.set(k, cur);
  }
  return [...m.values()].filter((x) => x.count >= 2).sort((a, b) => b.count - a.count).slice(0, 5).map((x) => ({ tone: x.sev, title: x.title, sub: x.sub, meta: plural(x.count, 'time') }));
}
function growthOf(f, base, days = 7) {
  const by = new Map();
  for (const x of f.tablespaces || []) {
    if (x.growth_pct_per_day == null || x.size_mb == null) continue;
    by.set(x.database_id, (by.get(x.database_id) || 0) + (x.growth_pct_per_day / 100) * x.size_mb * days / 1024);
  }
  const list = [...by.entries()].filter(([, gb]) => gb > 0.05).sort((a, b) => b[1] - a[1]).slice(0, 6); const top = list.length ? list[0][1] : 1;
  return list.map(([id, gb]) => {
    const db = f.databases.find((d) => d.id === id) || {};
    return { tone: 'brand', title: db.name || 'Database ' + id, sub: db.env || '', meta: `+${gb >= 10 ? Math.round(gb) : Math.round(gb * 10) / 10} GB a ${days === 7 ? 'week' : 'month'}`, gb, pct: (100 * gb) / top, href: link(base, '/db/' + id + '/tablespaces') };
  });
}
function backupRate(f) {
  let ok = 0, all = 0;
  for (const j of f.rmanJobs || []) { if (/RUNNING/.test(j.status)) continue; all += j.count; if (/COMPLETED$/.test(j.status) || j.status === 'COMPLETED') ok += j.count; }
  return all ? { pct: (100 * ok) / all, ok, all } : null;
}
function longestGap(f) {
  const xs = (f.rman || []).filter((r) => r.db_age_h != null && !/STANDBY/i.test(String(r.role || ''))).sort((a, b) => b.db_age_h - a.db_age_h);
  return xs[0] || null;
}

// ---- the report
export function buildReport(kind, facts, now, opts = {}) {
  const base = opts.base || ''; const p = periodOf(kind, now);
  const f = scopeFacts(facts, opts.envs);
  const cur = { ...f, alerts: (f.alerts || []).filter((a) => !a.first_seen || t(a.first_seen) < p.to.getTime()) };
  const scopeText = opts.envs && opts.envs.length && !opts.envs.includes('ANY') ? opts.envs.join(' · ') : 'All environments';
  const dbCount = f.databases.length;
  const sections = [];
  const sec = (id, title, items, o = {}) => sections.push({ id, title, items: items || [], ...o });
  const r = { kind, label: KIND_LABEL[kind], period: p, scopeText, generated: now.toISOString(), dbCount };

  if (kind === 'daily') {
    const needs = needsAction(cur, base, now);
    const outages = outagesIn(cur, p.from, p.to, base, now);
    const backups = backupProblems(cur, p.from, p.to, base, true);   // open ones are already under Needs action
    const space = spaceSoon(f, base, now, 30); const exp = expiring(f, base); const agents = agentsDown(f, base);
    const raised = cur.alerts.filter((a) => raisedIn(a, p.from, p.to)).length; const resolved = cur.alerts.filter((a) => resolvedIn(a, p.from, p.to)).length;
    const crit = needs.filter((x) => x.tone === 'crit').length; const warn = needs.filter((x) => x.tone === 'warn').length;
    const unplanned = outages.filter((o) => !o.planned).length;
    const action = needs.length + agents.length;
    r.tone = crit || unplanned || agents.length ? 'crit' : warn || space.some((x) => x.tone === 'crit') ? 'warn' : 'ok';
    r.headline = action ? `${plural(action, 'thing needs', 'things need')} action` : `All clear across ${plural(dbCount, 'database')}`;
    if (action === 1) r.headline = '1 thing needs action';
    r.intro = action ? `${crit ? plural(crit, 'critical problem') + ', ' : ''}${warn ? plural(warn, 'warning') + ', ' : ''}${unplanned ? plural(unplanned, 'unplanned outage') + ' in the last 24 hours, ' : ''}${space.length ? plural(space.length, 'tablespace') + ' filling up within 30 days.' : 'nothing filling up soon.'}`.replace(/, $/, '.').replace(/^./, (c) => c.toUpperCase())
      : `No open problems, ${unplanned ? plural(unplanned, 'unplanned outage') : 'no unplanned outages'} in the last 24 hours${space.length ? ', and ' + plural(space.length, 'tablespace') + ' to keep an eye on' : ''}.`;
    const fleet = fleetOf(cur); const fine = fleet.reduce((s, e) => s + e.dbs.filter((d) => d.state === 'ok').length, 0);
    const review = needs.filter((x) => x.tone === 'info').length;
    r.spotlight = { value: `${fine}/${dbCount}`, caption: 'Databases with no open problem', pct: dbCount ? (100 * fine) / dbCount : 100,
      side: action ? [['Critical', String(crit)], ['Warning', String(warn)], ['To review', String(review)], ['Agents silent', String(agents.length)]].filter(([, v], i) => i < 2 || v !== '0')
        : [['Raised · 24 h', String(raised)], ['Resolved · 24 h', String(resolved)]] };
    r.kpis = [{ label: 'Raised', value: String(raised), hint: 'last 24 h' }, { label: 'Resolved', value: String(resolved), hint: 'last 24 h' },
      { label: 'Outages', value: String(unplanned), hint: 'unplanned', tone: unplanned ? 'crit' : 'ok' }, { label: 'Open', value: String(cur.alerts.filter((a) => !a.resolved_at).length), hint: 'right now' }];
    r.fleet = fleet; r.hours = hoursOf(cur, p.from);
    sec('needs', 'Needs action', needs, { tone: crit ? 'crit' : 'warn', limit: 12, more: link(base, '/alerts') });
    sec('outages', 'Outages · last 24 hours', outages, { tone: unplanned ? 'crit' : 'info' });
    sec('backups', 'Backups', backups, { tone: 'warn' });
    sec('space', 'Filling up within 30 days', space, { tone: 'warn', limit: 8, more: link(base, '/capacity') });
    sec('expiring', 'Passwords & accounts · next 14 days', exp, { tone: 'warn' });
    sec('agents', 'Agents not reporting', agents, { tone: 'crit' });
    sec('planned', 'Planned downtime · next 24 hours', plannedList(f, base), { tone: 'info' });
    sec('changes', 'What changed · last 24 hours', changesOf(f, p.from, p.to, base), { tone: 'brand', limit: 10 });
    r.cta = { text: 'Open the morning check', href: link(base, '/reports?kind=daily'), sub: 'The same report, live, inside DBOps' };
  } else {
    const prev = { from: p.prevFrom, to: p.from };
    const av = availability(f.databases, cur.alerts, p.from, p.to);
    const span = (p.to - p.from) / MIN;
    const fleetPct = av.length ? 100 * (1 - av.reduce((s, x) => s + x.unplanned_min, 0) / (span * av.length)) : 100;
    const prevAv = availability(f.databases, cur.alerts, prev.from, prev.to);
    const prevPct = prevAv.length ? 100 * (1 - prevAv.reduce((s, x) => s + x.unplanned_min, 0) / (((prev.to - prev.from) / MIN) * prevAv.length)) : null;
    const raised = cur.alerts.filter((a) => raisedIn(a, p.from, p.to)).length; const raisedPrev = cur.alerts.filter((a) => raisedIn(a, prev.from, prev.to)).length;
    const m = mttr(cur.alerts, p.from, p.to); const mPrev = mttr(cur.alerts, prev.from, prev.to);
    const outages = outagesIn(cur, p.from, p.to, base, now);
    const unplanned = outages.filter((o) => !o.planned).length;
    const br = backupRate(f); const gap = longestGap(f);
    const down = av.filter((x) => x.unplanned_min > 0).sort((a, b) => a.pct - b.pct);
    r.tone = slaTone(fleetPct) === 'crit' ? 'crit' : slaTone(fleetPct) === 'warn' || unplanned ? 'warn' : 'ok';
    r.headline = unplanned ? `${fmtPct(fleetPct)}% available, ${plural(unplanned, 'unplanned outage')}` : `${fmtPct(fleetPct)}% available, no unplanned outages`;
    r.intro = `${plural(raised, 'alert')} raised this ${p.unit}${raisedPrev || raised ? ` (${raised === raisedPrev ? 'same as' : raised < raisedPrev ? (raisedPrev - raised) + ' fewer than' : (raised - raisedPrev) + ' more than'} the ${p.unit} before)` : ''}`
      + `${m != null ? ', fixed in ' + duration(m) + ' on average' : ''}${br ? ', backups ' + Math.round(br.pct) + '% successful' : ''}.`;
    r.spotlight = { value: fmtPct(fleetPct), unit: '%', caption: `Availability · ${plural(dbCount, 'database')} · unplanned`, side: [['Unplanned down', duration(av.reduce((s, x) => s + x.unplanned_min, 0))], ['Planned work', duration(av.reduce((s, x) => s + x.planned_min, 0))], [`${p.unit === 'week' ? 'Last week' : 'Month before'}`, prevPct == null ? '' : fmtPct(prevPct) + '%']] };
    r.kpis = [
      { label: 'Alerts raised', value: String(raised), delta: delta(raised, raisedPrev), better: 'down' },
      { label: 'Time to fix', value: m == null ? '—' : short(m), hint: 'on average', delta: m != null && mPrev != null ? Math.round(m - mPrev) : null, better: 'down', unit: 'min' },
      { label: 'Backups OK', value: br ? Math.round(br.pct) + '%' : '—', hint: br ? `${br.ok} of ${br.all} jobs` : 'no jobs seen', tone: br ? (br.pct >= 99 ? 'ok' : br.pct >= 95 ? 'warn' : 'crit') : null },
      { label: 'Outages', value: String(unplanned), hint: 'unplanned', tone: unplanned ? 'crit' : 'ok' }];
    r.days = daysOf(cur, p.from, p.to);
    r.availability = { rows: down.slice(0, 10), perfect: av.length - down.length, total: av.length };
    sec('outages', `Outages · this ${p.unit}`, outages, { tone: unplanned ? 'crit' : 'info', limit: 10 });
    sec('noisy', 'Noisiest alerts', noisiest(cur, p.from, p.to), { tone: 'warn' });
    sec('growth', 'Growth · estimated from the 90-day trend', growthOf(f, base, kind === 'monthly' ? 30 : 7), { tone: 'brand' });
    sec('space', kind === 'monthly' ? 'Capacity outlook · full within 90 days' : 'Filling up within 30 days', spaceSoon(f, base, now, kind === 'monthly' ? 90 : 30), { tone: 'warn', limit: 8, more: link(base, '/capacity') });
    sec('backups', 'Backups', [
      ...(gap ? [{ tone: gap.db_age_h >= 48 ? 'warn' : 'ok', title: `Longest gap: ${gap.name}`, sub: gap.env || '', meta: 'last good backup ' + duration(gap.db_age_h * 60) + ' ago', href: link(base, '/db/' + gap.db_id + '/backups') }] : []),
      ...backupProblems(cur, p.from, p.to, base)], { tone: 'warn' });
    sec('expiring', 'Passwords & accounts · next 14 days', expiring(f, base), { tone: 'warn' });
    sec('changes', `What changed · this ${p.unit}`, changesOf(f, p.from, p.to, base), { tone: 'brand', limit: 12 });
    r.cta = { text: kind === 'monthly' ? 'Open the monthly report' : 'Open the weekly summary', href: link(base, '/reports?kind=' + kind), sub: 'The same report, live, inside DBOps' };
  }
  r.sections = sections.filter((s) => s.items.length);
  r.quiet = sections.filter((s) => !s.items.length).map((s) => s.title.replace(/ · .*$/, ''));
  r.subject = `[${kind === 'daily' ? 'DAILY' : kind === 'weekly' ? 'WEEKLY' : 'MONTHLY'}] ${r.headline} · ${p.short}${opts.envs && opts.envs.length && !opts.envs.includes('ANY') ? ' · ' + opts.envs.join('/') : ''}`;
  return r;
}
