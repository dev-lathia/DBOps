// db/repositories/alr.js — alert lifecycle rows (ALR_ALERTS, migration 047). Batch 54.
// A repository function takes an open connection, runs its catalogue statement(s), and turns rows into plain objects (and
// objects into binds, cut to the column sizes). It does NOT open, commit or release connections, and it does not decide
// what a missing table means: errors go back to the caller.
// Unit tests: server/test/repositories/alr.test.mjs (node --test).
import * as SQL from '../sql/alr.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);
const rowOf = (r) => ({ id: Number(r[0]), key: r[1], kind: r[2], sev: r[3], peak_sev: r[4], entity_type: r[5], entity_id: r[6] != null ? Number(r[6]) : null,
  source: r[7], host: r[8], env: r[9], msg: r[10], first_seen: iso(r[11]), last_seen: iso(r[12]), clear_since: iso(r[13]), resolved_at: iso(r[14]),
  resolve_note: r[15] || null, reopen_count: Number(r[16] || 0) });
const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
// the columns every write sets from a live alert (a = { key, kind, sev, entity_type, entity_id, source, host, env, msg })
const fields = (a, peak) => ({ kind: clip(a.kind, 40), sev: a.sev, peak, src: clip(a.source, 200), host: clip(a.host, 200), env: clip(a.env, 30), msg: clip(a.msg, 1000) });

export async function listOpen(conn) {
  return (await conn.execute(SQL.SELECT_OPEN_ALERTS)).rows.map(rowOf);
}
// Resolved within the last `minutes` minutes, newest first.
export async function listRecentlyResolved(conn, minutes) {
  return (await conn.execute(SQL.SELECT_RECENTLY_RESOLVED, { m: minutes })).rows.map(rowOf);
}
// Resolved within the last `days` days, newest first (200 at most).
export async function listResolved(conn, days) {
  return (await conn.execute(SQL.SELECT_RESOLVED, { d: days })).rows.map(rowOf);
}
export async function insertOpen(conn, a) {
  const f = fields(a, a.sev);
  await conn.execute(SQL.INSERT_ALERT, { k: clip(a.key, 300), kind: f.kind, sev: f.sev, peak: f.peak, et: a.entity_type, eid: a.entity_id, src: f.src, host: f.host, env: f.env, msg: f.msg });
}
// Still present: refresh severity, peak, message, last seen; stop any resolve-after clock.
export async function touch(conn, id, a, peak) {
  await conn.execute(SQL.UPDATE_ALERT_SEEN, { ...fields(a, peak), id });
}
// Not seen any more: start the resolve-after clock (no change when it already runs). Returns rows changed (0/1).
export async function markClearing(conn, id) {
  return (await conn.execute(SQL.UPDATE_ALERT_CLEARING, { id })).rowsAffected || 0;
}
// Resolve when it has been clear for `minutes`. Returns rows changed (0 = not yet).
export async function resolveIfClear(conn, id, minutes) {
  return (await conn.execute(SQL.UPDATE_ALERT_RESOLVE_IF_CLEAR, { id, m: minutes })).rowsAffected || 0;
}
// Resolve now, with a reason ('target_removed').
export async function resolveNow(conn, id, note) {
  return (await conn.execute(SQL.UPDATE_ALERT_RESOLVE_NOW, { note: clip(note, 40), id })).rowsAffected || 0;
}
// It came back within the re-open window: re-open the same row.
export async function reopen(conn, id, a, peak) {
  await conn.execute(SQL.UPDATE_ALERT_REOPEN, { ...fields(a, peak), id });
}

// ---- Batch 74 (migration 050): workflow columns and the timeline. Callers treat ORA-00904 / ORA-00942 as "not yet migrated".
const wfOf = (r, o) => ({ alert_class: r[o] || 'A', ack_by: r[o + 1] || null, ack_at: iso(r[o + 2]), assigned_to: r[o + 3] || null,
  snoozed_until: iso(r[o + 4]), snooze_sev: r[o + 5] || null, closed_by: r[o + 6] || null, close_reason: r[o + 7] || null });
// Map id -> workflow for every open alert
export async function openWorkflow(conn) {
  const m = new Map();
  for (const r of (await conn.execute(SQL.SELECT_WORKFLOW_OPEN)).rows) m.set(Number(r[0]), wfOf(r, 1));
  return m;
}
export async function alertById(conn, id) {
  const r = (await conn.execute(SQL.SELECT_ALERT_BY_ID, { id })).rows[0];
  return r ? { ...rowOf(r), ...wfOf(r, 17) } : null;
}
export async function insertReview(conn, x) {
  await conn.execute(SQL.INSERT_REVIEW, { k: clip(x.key, 300), et: x.entity_type, eid: x.entity_id, src: clip(x.source, 200), host: clip(x.host, 200), env: clip(x.env, 30), msg: clip(x.msg, 1000) });
}
export async function expireReviews(conn, days) { return (await conn.execute(SQL.EXPIRE_REVIEWS, { d: days })).rowsAffected || 0; }
export async function ack(conn, id, user) { return (await conn.execute(SQL.ACK_ALERT, { u: clip(user, 100), id })).rowsAffected || 0; }
export async function unack(conn, id) { return (await conn.execute(SQL.UNACK_ALERT, { id })).rowsAffected || 0; }
export async function assign(conn, id, user) { return (await conn.execute(SQL.ASSIGN_ALERT, { u: clip(user, 100), id })).rowsAffected || 0; }
export async function snooze(conn, id, minutes) { return (await conn.execute(SQL.SNOOZE_ALERT, { m: minutes, id })).rowsAffected || 0; }
export async function unsnooze(conn, id) { return (await conn.execute(SQL.UNSNOOZE_ALERT, { id })).rowsAffected || 0; }
export async function closeEvent(conn, id, user, reason) { return (await conn.execute(SQL.CLOSE_EVENT_ALERT, { u: clip(user, 100), r: clip(reason, 20), id })).rowsAffected || 0; }
export async function clearWorkflow(conn, id) { await conn.execute(SQL.CLEAR_WORKFLOW, { id }); }
export async function addEvent(conn, id, user, action, text) { await conn.execute(SQL.INSERT_ALERT_EVENT, { id, u: clip(user, 100), a: action, t: clip(text, 1000) }); }
export async function events(conn, id) {
  return (await conn.execute(SQL.SELECT_ALERT_EVENTS, { id })).rows.map(([at, by, a, t]) => ({ at: iso(at), by: by || null, action: a, text: t || null }));
}

// ---- Batch 78 (migration 053): event alerts from the alert log. Callers treat ORA-00904 / ORA-00942 as "not yet migrated".
// Map(key -> { id, occurrences, first_seen, sev, peak_sev }) of one database's open ora_error alerts
export async function openEventsForDb(conn, dbId) {
  const m = new Map();
  for (const [id, k, n, first, sev, peak] of (await conn.execute(SQL.SELECT_OPEN_EVENTS_FOR_DB, { d: dbId })).rows)
    m.set(k, { id: Number(id), occurrences: Number(n || 1), first_seen: iso(first), sev, peak_sev: peak });
  return m;
}
// x = { key, kind, sev, msg, n } + the target { db_id, source, host, env } -> the new id
export async function insertEventAlert(conn, x, t) {
  const r = await conn.execute(SQL.INSERT_EVENT_ALERT, { k: clip(x.key, 300), kind: clip(x.kind, 40), sev: x.sev, peak: x.sev, eid: t.db_id, src: clip(t.source, 200), host: clip(t.host, 200),
    env: clip(t.env, 30), msg: clip(x.msg, 1000), n: x.n, id: { dir: 3003, type: 2010 } });   // oracledb.BIND_OUT / NUMBER (kept numeric: this repository has no driver import)
  return Number(r.outBinds.id[0]);
}
export async function touchEventAlert(conn, id, sev, peak, msg, n) {
  return (await conn.execute(SQL.UPDATE_EVENT_SEEN, { sev, peak, msg: clip(msg, 1000), n, id })).rowsAffected || 0;
}
export async function occurrences(conn, id) {
  const r = (await conn.execute(SQL.SELECT_OCCURRENCES, { id })).rows[0];
  return r ? Number(r[0] || 1) : null;
}
