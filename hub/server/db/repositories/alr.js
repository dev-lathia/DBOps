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
