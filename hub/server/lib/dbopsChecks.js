// lib/dbopsChecks.js — Batch 79 (feature plan 1.7 #7): alerts on DBOps ITSELF. When the watcher is broken, every other alert
// goes quiet — so DBOps also watches the pieces it is made of. Pure functions (no database, no clock of their own).
// Tests: test/alerts/dbopsChecks.test.mjs.
//
// Kind `dbops_health`, category "DBOps itself", target "DBOps" (no database / server: entity OTHER), one alert per area:
//   collector:<key>  a collector (OS / database) that has servers or databases to read, and none of them reported within
//                    three of its intervals — the per-target "stale" alerts say WHICH; this says the whole collector stopped
//   space:<TS>       DBOps' own database filling up (DBOPS_SPACE_V, migration 055) — the tablespace thresholds apply
//   notify:<ch>:<id> the latest message to an email / Google Chat / webhook channel failed (NTF_DELIVERIES)
//   maint            the hourly clean-up job (DBOPS_MAINT_HOURLY): paused, late, or its last run failed (DBOPS_JOBS_V, DBOPS_MAINT_LOG)
// An agent that went silent is already the server's "offline" alert, so it is not repeated here.
const H = 3600000;
const key = (area) => 'dbops_health:' + area;
const base = { source: 'DBOps', host: 'hub', env: null, kind: 'dbops_health', since: null };
// Text that leaves the hub (alert message, email, Chat) never carries an address: a URL in an error text becomes [link].
export const scrubText = (s, n = 200) => String(s || '').replace(/https?:\/\/\S+/gi, '[link]').replace(/\s+/g, ' ').trim().slice(0, n);
const hAgo = (ms) => { const h = ms / H; return h < 1 ? Math.max(1, Math.round(h * 60)) + ' min' : h < 48 ? Math.round(h) + ' h' : Math.round(h / 24) + ' days'; };

// collectors: services/collectorsConfig listCollectors() rows { key, label, enabled, reporting, total, last_run, interval_seconds }
export function collectorAlerts(collectors, now = new Date()) {
  const out = [];
  for (const c of collectors || []) {
    if (!c || c.enabled === false || !(Number(c.total) > 0) || Number(c.reporting) > 0) continue;
    const last = c.last_run ? new Date(c.last_run) : null;
    out.push({ ...base, key: key('collector:' + c.key), sev: 'crit',
      msg: `${c.label || c.key} collector: none of its ${c.total} target${Number(c.total) === 1 ? '' : 's'} reported${last ? ' for ' + hAgo(now - last) : ''} — check the agents and the hub's ingest` });
  }
  return out;
}
// space: DBOPS_SPACE_V rows { tablespace_name, used_mb, max_mb, used_pct, basis }; t = the global thresholds
export function spaceAlerts(space, t) {
  const out = [];
  for (const s of space || []) {
    const pct = s.used_pct == null ? null : Number(s.used_pct);
    if (pct == null || !Number.isFinite(pct) || pct < t.ts_warn_pct) continue;
    const of = s.basis === 'quota' ? 'of its quota' : 'of what it can grow to';
    out.push({ ...base, key: key('space:' + s.tablespace_name), sev: pct >= t.ts_crit_pct ? 'crit' : 'warn',
      msg: `DBOps' own database: tablespace ${s.tablespace_name} is ${Math.round(pct * 10) / 10}% full (${Math.round(Number(s.used_mb) || 0)} MB ${of}) — when it fills, DBOps stops recording` });
  }
  return out;
}
// last: ntoRepo.lastResults() rows { channel, dest_id, status, error, sent_at }; dests: Map(id -> { name, active })
export function notifyAlerts(last, dests = new Map(), now = new Date()) {
  const out = [];
  for (const r of last || []) {
    if (String(r.status).toUpperCase() !== 'FAILED') continue;
    if (r.sent_at && now - new Date(r.sent_at) > 7 * 24 * H) continue;          // not used for a week: no longer news
    const d = r.dest_id != null ? dests.get(Number(r.dest_id)) : null;
    if (r.dest_id != null && (!d || d.active === 0 || d.active === false)) continue;   // removed or switched off
    const what = r.channel === 'EMAIL' ? 'email' : `${r.channel === 'GCHAT' ? 'Google Chat' : 'webhook'} "${scrubText(d && d.name, 60)}"`;
    out.push({ ...base, key: key('notify:' + String(r.channel).toLowerCase() + ':' + (r.dest_id ?? 0)), sev: 'warn',
      msg: `Notifications by ${what} are failing: ${scrubText(r.error, 160) || 'no reason given'} — see Admin › External notifications › Delivery log` });
  }
  return out;
}
// job: DBOPS_JOBS_V row for DBOPS_MAINT_HOURLY { enabled, state, last_start, last_status, failure_count } or null (view missing / no job)
// log: { last_at, failed: [{ step, table_name, message }] } from DBOPS_MAINT_LOG (the latest hour), or null; t.dbops_job_late_h
export function maintAlerts(job, log, t, now = new Date()) {
  const late = (Number(t.dbops_job_late_h) || 3) * H; const why = [];
  let sev = 'warn';
  if (job) {
    if (String(job.enabled).toUpperCase() === 'FALSE') why.push('it is paused (disabled)');
    else if (job.last_start && now - new Date(job.last_start) > late) why.push(`it last ran ${hAgo(now - new Date(job.last_start))} ago`);
    else if (!job.last_start) why.push('it has never run');
    if (String(job.last_status || '').toUpperCase() === 'FAILED') why.push('its last run failed');
  } else if (log && log.last_at && now - new Date(log.last_at) > late) why.push(`its log is ${hAgo(now - new Date(log.last_at))} old`);
  const failed = (log && log.failed) || [];
  if (failed.length) why.push(`${failed.length} step${failed.length === 1 ? '' : 's'} failed (${scrubText(failed.map((f) => [f.step, f.table_name].filter(Boolean).join(' ')).join(', '), 80)}${failed[0].message ? ': ' + scrubText(failed[0].message, 100) : ''})`);
  if (!why.length) return [];
  if (job && String(job.enabled).toUpperCase() === 'FALSE' && why.length === 1) sev = 'info';   // paused on purpose is worth knowing, not paging
  return [{ ...base, key: key('maint'), sev, msg: `DBOps' hourly clean-up job (DBOPS_MAINT_HOURLY): ${why.join('; ')} — history is not rolled up or trimmed while it does not run` }];
}
// Everything, in a fixed order.
export function dbopsAlerts({ collectors, space, last, dests, job, log, t, now = new Date() }) {
  return [...collectorAlerts(collectors, now), ...spaceAlerts(space, t), ...notifyAlerts(last, dests, now), ...maintAlerts(job, log, t, now)];
}
