// lib/maintenance.js — Batch 75 (feature plan 1.3): planned-downtime windows as pure functions (no database; the caller passes
// `now`). Unit tests: test/alerts/maintenance.test.mjs. Times are the hub's local clock (the hub and the DBOps database run on
// the same host), so "every Sunday 01:00" means 01:00 where the team is.
export const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
export const OVERRUN_GRACE_MIN = 5;
const MIN = 60000;

// Every occurrence { start, end } of window w that overlaps [from, to]. A cancelled / ended-early window stops at ended_at.
export function occurrences(w, from, to) {
  const s0 = new Date(w.starts_at), e0 = new Date(w.ends_at);
  const dur = e0 - s0; if (!(dur > 0)) return [];
  const stop = w.ended_at ? new Date(w.ended_at) : null;
  const clip = (o) => { const end = stop && stop < o.end ? stop : o.end; return end > o.start ? { start: o.start, end } : null; };
  const out = [];
  if (!w.recur || w.recur === 'NONE') { const o = clip({ start: s0, end: e0 }); if (o && o.end > from && o.start < to) out.push(o); return out; }
  const until = w.recur_until ? new Date(w.recur_until) : null;
  const days = String(w.recur_days || '').toUpperCase().split(',').map((x) => x.trim()).filter((x) => DAYS.includes(x));
  const d = new Date(Math.max(s0.getTime(), from.getTime() - dur));
  d.setHours(s0.getHours(), s0.getMinutes(), 0, 0); if (d - from > 0) d.setDate(d.getDate() - 1);
  for (let i = 0; i < 400 && d < to; i++, d.setDate(d.getDate() + 1)) {
    if (d < s0) continue;
    if (until && d > until) break;
    if (stop && d >= stop) break;
    if (w.recur === 'WEEKLY' && !days.includes(DAYS[d.getDay()])) continue;
    const o = clip({ start: new Date(d), end: new Date(d.getTime() + dur) });
    if (o && o.end > from && o.start < to) out.push(o);
  }
  return out;
}
// Does window w cover target t = { db_id, server_id, env }? (A server window covers its databases; an environment window covers
// everything in it.) A TENTATIVE (proposed) window covers nothing until it is confirmed.
export function covers(w, t) {
  if (w.status === 'TENTATIVE') return false;
  if (w.scope_type === 'DATABASE') return t.db_id != null && Number(w.scope_id) === Number(t.db_id);
  if (w.scope_type === 'SERVER') return t.server_id != null && Number(w.scope_id) === Number(t.server_id);
  if (w.scope_type === 'ENVIRONMENT') return !!t.env && String(w.environment || '').toUpperCase() === String(t.env).toUpperCase();
  return false;
}
// The window occurrence covering target t at `now`, or null.
export function activeFor(windows, t, now) {
  for (const w of windows || []) {
    if (!covers(w, t)) continue;
    const o = occurrences(w, new Date(now.getTime() - 1), new Date(now.getTime() + 1)).find((x) => x.start <= now && now < x.end);
    if (o) return { id: w.id, reason: w.reason, start: o.start, end: o.end, scope_type: w.scope_type, source: w.source };
  }
  return null;
}
// Was the span [from, to] (an outage) mostly inside planned windows for t? -> the covering window or null. "Mostly" = at least
// half of it, so an outage that ran a little past its window still counts as planned, one that began well before does not.
export function plannedSpan(windows, t, from, to) {
  const len = Math.max(1, to - from);
  for (const w of windows || []) {
    if (!covers(w, t)) continue;
    let inside = 0;
    for (const o of occurrences(w, from, to)) inside += Math.max(0, Math.min(o.end, to) - Math.max(o.start, from));
    if (inside * 2 >= len) return { id: w.id, reason: w.reason };
  }
  return null;
}
// A window that ended within the last 24 h while t is still down -> "planned window ended at HH:MM, still down".
export function overrun(windows, t, now) {
  let best = null;
  for (const w of windows || []) {
    if (!covers(w, t)) continue;
    for (const o of occurrences(w, new Date(now.getTime() - 24 * 60 * MIN), now)) {
      if (o.end <= new Date(now.getTime() - OVERRUN_GRACE_MIN * MIN) && (!best || o.end > best.end)) best = { id: w.id, reason: w.reason, end: o.end };
    }
  }
  return best;
}
// Check a new window from the form. -> { ok, w } or { ok: false, error }
export function validateWindow(b, now = new Date()) {
  const scope = String((b && b.scope_type) || '').toUpperCase();
  if (!['DATABASE', 'SERVER', 'ENVIRONMENT'].includes(scope)) return { ok: false, error: 'choose a database, a server or an environment' };
  const sid = scope === 'ENVIRONMENT' ? null : Number(b.scope_id);
  if (scope !== 'ENVIRONMENT' && !(Number.isInteger(sid) && sid > 0)) return { ok: false, error: 'choose what the window is for' };
  const env = scope === 'ENVIRONMENT' ? String(b.environment || '').toUpperCase() : null;
  if (scope === 'ENVIRONMENT' && !/^[A-Z][A-Z0-9_]{0,15}$/.test(env)) return { ok: false, error: 'choose an environment' };
  const reason = String(b.reason || '').trim().slice(0, 300);
  if (!reason) return { ok: false, error: 'say why (e.g. OS patch)' };
  const s = new Date(b.starts_at), e = new Date(b.ends_at);
  if (isNaN(s) || isNaN(e) || !(e > s)) return { ok: false, error: 'the end must be after the start' };
  if (e - s > 7 * 24 * 60 * MIN) return { ok: false, error: 'a window can last at most 7 days' };
  const recur = String(b.recur || 'NONE').toUpperCase();
  if (!['NONE', 'DAILY', 'WEEKLY'].includes(recur)) return { ok: false, error: 'repeat: none, daily or weekly' };
  const days = recur === 'WEEKLY' ? String(b.recur_days || '').toUpperCase().split(',').map((x) => x.trim()).filter((x) => DAYS.includes(x)) : [];
  if (recur === 'WEEKLY' && !days.length) return { ok: false, error: 'choose the days of the week' };
  if (recur !== 'NONE' && e - s > 24 * 60 * MIN) return { ok: false, error: 'a repeating window can last at most 24 hours' };
  if (recur === 'NONE' && e < now) return { ok: false, error: 'this window is already over' };
  const until = b.recur_until ? new Date(b.recur_until) : null;
  if (until && isNaN(until)) return { ok: false, error: 'bad "repeat until" date' };
  const status = String(b.status || 'CONFIRMED').toUpperCase() === 'TENTATIVE' ? 'TENTATIVE' : 'CONFIRMED';
  return { ok: true, w: { scope_type: scope, scope_id: sid, environment: env, reason, starts_at: s, ends_at: e, recur, recur_days: days.join(',') || null, recur_until: until, status } };
}

// Batch 78 (feature plan 1.3 way 3): a request from scripts/dbops_maint.py on a server, sent with that server's agent identity.
// -> { ok, action, scope, db, minutes, reason, by } or { ok: false, error }
export function validateCommand(b) {
  const x = b || {};
  const action = String(x.action || '');
  if (!['start', 'stop', 'status'].includes(action)) return { ok: false, error: 'action: start, stop or status' };
  const scope = x.scope == null ? null : String(x.scope).toUpperCase();
  if (scope != null && !['DATABASE', 'SERVER'].includes(scope)) return { ok: false, error: 'say which: --db NAME or --server' };
  if (action !== 'status' && !scope) return { ok: false, error: 'say which: --db NAME or --server' };
  const db = scope === 'DATABASE' ? String(x.db || '').trim() : null;
  if (scope === 'DATABASE' && !/^[A-Za-z][A-Za-z0-9_$#.-]{0,63}$/.test(db)) return { ok: false, error: '--db: not a database name' };
  const by = String(x.by || 'unknown').replace(/[^A-Za-z0-9_.@-]/g, '').slice(0, 80) || 'unknown';
  if (action !== 'start') return { ok: true, action, scope, db, minutes: null, reason: null, by };
  const minutes = Number(x.minutes);
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) return { ok: false, error: '--for: 5 minutes to 24 hours' };
  const reason = String(x.reason || '').replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, 280);
  if (reason.length < 3) return { ok: false, error: '--reason: say why (e.g. "OS patch")' };
  return { ok: true, action, scope, db, minutes, reason, by };
}
