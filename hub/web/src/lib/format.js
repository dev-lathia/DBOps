// lib/format.js — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// Number / date / duration / size formatting (DD-MM-YYYY, 12-hour time). Pure, no React.

export function matchesSearch(obj, fields, q) {
  if (!q) return true;
  const s = q.toLowerCase();
  return fields.some((f) => String(obj[f] || '').toLowerCase().includes(s));
}
// Batch: unambiguous DB identity — a DB name is not unique across servers (IDEN on two
// hosts, DTPSSCDB on two hosts). Always show "NAME (host)" so no DB reference is ever
// ambiguous. The DB id is the true key; this is the human label. Host = the server
// hostname verbatim from the registry.
export function dbLabel(db) { if (!db) return ''; const h = db.host || db.hostname; const n = db.name || db.source || ''; if (!h) return n; if (!n) return h; return n + ' (' + h + ')'; }
export const fmtSince = (iso) => (iso ? fmtDateTime(iso) : '—');   // date+time: DD-MM-YYYY HH:MI:SS AM
export const timeOnly = (iso) => (iso ? fmtTime(iso) : '—');   // time-only: HH:MI:SS AM
// Friendly text for the raw agent/Oracle error that used to be dumped on every tab of a down database
export function friendlyDbError(msg) {
  const m = String(msg || '');
  if (/ORA-01034|ORA-27101|shared memory realm|ORACLE not available/i.test(m)) return { title: 'The database instance is not running', hint: 'ORA-01034 / ORA-27101 — start the instance (Health tab → Start database), then this view loads by itself.' };
  if (/DPY-6005|timed out|ORA-12170|Errno 110|Errno 113/i.test(m)) return { title: 'The database cannot be reached from here', hint: 'Network timeout — for an ATP database check the VPC route / firewall / DNS between the hub and the ATP endpoint.' };
  if (/ORA-12541|ORA-12514|ORA-12505|ORA-12528|Connection refused/i.test(m)) return { title: 'Cannot reach the database listener', hint: 'The listener is down or the service is not registered. Check lsnrctl status on the server.' };
  if (/ORA-01017|ORA-28000|ORA-28001/i.test(m)) return { title: 'The monitoring account cannot log in', hint: 'Password wrong, locked or expired — re-provision the account from Admin → Registry.' };
  if (/ORA-00942/i.test(m)) return { title: 'The monitoring account is missing a privilege', hint: 'Run 021_ro_grants_repair.sql as SYS on this database (or re-provision it from Admin → Registry).' };
  return null;
}
// ---- Backups tab (no live RMAN source -> real empty state) ----
// ===========================================================================
// BATCH 22 — Backups tab (RMAN). Facts come from V$RMAN_BACKUP_JOB_DETAILS through the SAME code the collector uses
// (_backupstat); thresholds and the resulting alerts live in ONE place (the hub alert engine) and are shown here from it.
// ===========================================================================
export const fmtAgeH = (h) => (h == null ? 'never' : h < 1 ? Math.max(1, Math.round(h * 60)) + ' min ago' : h < 48 ? Math.round(h) + ' h ago' : Math.round(h / 24) + ' days ago');
export const fmtSecs = (s) => (s == null ? '—' : s < 90 ? s + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h');
// ================= batch 24: Backups = LOGICAL | PHYSICAL · Instance (SGA/PGA) · Parameters =================
export const fmtB = (b) => { if (b == null || b === '') return '—'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let v = Number(b); let i = 0; while (v >= 1024 && i < 4) { v /= 1024; i++; } return (i === 0 ? String(Math.round(v)) : v.toFixed(v >= 100 ? 0 : 1)) + ' ' + u[i]; };
export const fmtMin = (m) => { if (m == null || m === '') return '—'; const n = Number(m); if (n < 60) return n + ' min'; if (n < 1440) return Math.floor(n / 60) + 'h ' + (n % 60) + 'm'; return Math.floor(n / 1440) + 'd ' + Math.floor((n % 1440) / 60) + 'h'; };
export const fmtNum = (v, d = 1) => (v == null || v === '' ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d }));
// ---- Shared date/time formatters (single source of truth for display format) ----
// Full date+time: DD-MM-YYYY HH:MI:SS AM (12-hour). Time-only: HH:MI:SS AM. Date-only: DD-MM-YYYY.
// Accepts a Date, an ISO string, or the agent's "YYYY-MM-DD HH24:MI:SS" string; returns '—' when empty.
export const _pad2 = (n) => String(n).padStart(2, '0');
export const _toDate = (v) => { if (!v) return null; if (v instanceof Date) return v; if (typeof v === 'number' && isFinite(v)) { const dd0 = new Date(v); return isNaN(dd0) ? null : dd0; } const s = String(v).trim(); if (!s) return null; if (/^\d{12,}$/.test(s)) { const dn = new Date(Number(s)); return isNaN(dn) ? null : dn; }
  const d = new Date(s.replace(' ', 'T')); if (!isNaN(d)) return d;
  const m = s.match(/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(:\d{2})?)?/); if (m) { const dd = new Date(s.slice(0,10)+'T'+(s.slice(11).replace('T','')||'00:00:00')); return isNaN(dd) ? null : dd; }
  return null; };
export const fmtDateTime = (v) => { const d = _toDate(v); if (!d) return '—'; let h = d.getHours(); const ap = h < 12 ? 'AM' : 'PM'; h = h % 12; if (h === 0) h = 12;
  return _pad2(d.getDate()) + '-' + _pad2(d.getMonth()+1) + '-' + d.getFullYear() + ' ' + _pad2(h) + ':' + _pad2(d.getMinutes()) + ':' + _pad2(d.getSeconds()) + ' ' + ap; };
export const fmtTime = (v) => { const d = _toDate(v); if (!d) return '—'; let h = d.getHours(); const ap = h < 12 ? 'AM' : 'PM'; h = h % 12; if (h === 0) h = 12;
  return _pad2(h) + ':' + _pad2(d.getMinutes()) + ':' + _pad2(d.getSeconds()) + ' ' + ap; };
export const fmtDate = (v) => { const d = _toDate(v); if (!d) return '—'; return _pad2(d.getDate()) + '-' + _pad2(d.getMonth()+1) + '-' + d.getFullYear(); };
// Compact chart-axis label: DD-MM (date context); adds HH:MM when the view is intraday (hour-level span).
export const fmtAxis = (v, withTime) => { const d = _toDate(v); if (!d) return ''; let h = d.getHours(); const ap = h < 12 ? 'AM' : 'PM'; h = h % 12; if (h === 0) h = 12;
  return withTime ? _pad2(d.getDate()) + '-' + _pad2(d.getMonth()+1) + ' ' + _pad2(h) + ':' + _pad2(d.getMinutes()) : _pad2(d.getDate()) + '-' + _pad2(d.getMonth()+1); };
export const fmtDur = (sec) => { if (sec == null) return '—'; const s = Math.round(Number(sec)); const sign = s < 0 ? '-' : ''; const a = Math.abs(s); if (a < 60) return sign + a + 's'; if (a < 3600) { const mm = Math.floor(a / 60), ss = a % 60; return sign + mm + 'm' + (ss ? ' ' + ss + 's' : ''); } const hh = Math.floor(a / 3600), mm = Math.floor((a % 3600) / 60); return sign + hh + 'h' + (mm ? ' ' + mm + 'm' : ''); };
export function fmtBytes(b) {
  const n = Number(b); if (!Number.isFinite(n) || n <= 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0, v = n; while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (i === 0 ? String(v) : v.toFixed(v >= 100 ? 0 : 2)) + ' ' + u[i];
}
export const fmtMs = (ms) => (ms == null ? '—' : ms < 1000 ? ms + ' ms' : ms < 60000 ? (ms / 1000).toFixed(1) + ' s' : Math.round(ms / 60000) + ' min');
export const ago = (iso) => { if (!iso) return '—'; const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000); return s < 60 ? Math.round(s) + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago'; };
// ===========================================================================
// Notification & Events center (batch 18). EVENTS (something happened: agent connected, server went offline,
// database down/recovered, a write action finished or failed, invite sent) — distinct from Alerts, which are
// active CONDITIONS derived from current state. Visibility is environment-scoped on the hub.
// ===========================================================================
export const timeAgo = (iso) => { if (!iso) return ''; const sec = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000); if (sec < 60) return 'just now'; if (sec < 3600) return Math.floor(sec / 60) + ' min ago'; if (sec < 86400) return Math.floor(sec / 3600) + ' h ago'; return Math.floor(sec / 86400) + ' d ago'; };
