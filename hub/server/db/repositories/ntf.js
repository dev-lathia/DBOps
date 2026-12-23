// db/repositories/ntf.js — in-app notifications: NOTIFICATIONS and NOTIFICATION_STATE (per-user "seen up to").
// Code reform D3c3 (Batch 52). A repository function takes an open connection, runs its catalogue statement(s), and
// turns rows into plain objects (and objects into binds, cut to the column sizes). It does NOT open, commit or release
// connections, and it does not decide what a missing table means: errors go back to the caller.
// Unit tests: server/test/repositories/ntf.test.mjs (node --test).
import * as SQL from '../sql/ntf.js';

// Which notifications a user may see: { sql, binds } for the WHERE clause (environment scope; see the builder).
export const visibility = (user) => SQL.notificationVisibility(user && user.envs, user && user.perms);

// Is there already a notification with this de-duplication key from the last `secs` seconds?
export async function hasRecent(conn, dedupeKey, secs) {
  const d = await conn.execute(SQL.EMIT_NOTIFICATION_SELECT_NOTIFICATIONS, { k: String(dedupeKey).slice(0, 200), s: secs });
  return d.rows.length > 0;
}
// Store one notification. sev must already be a valid severity; the text fields are cut to their column sizes.
export async function insert(conn, ev, sev) {
  await conn.execute(SQL.EMIT_NOTIFICATION_INSERT_NOTIFICATIONS,
    { sev, cat: String(ev.category || 'system').slice(0, 32), t: String(ev.title || '').slice(0, 200),
      m: ev.message ? String(ev.message).slice(0, 1000) : null, env: ev.env || null,
      sid: ev.serverId != null ? Number(ev.serverId) : null, did: ev.databaseId != null ? Number(ev.databaseId) : null,
      auid: ev.actorUserId != null ? Number(ev.actorUserId) : null, dk: ev.dedupeKey ? String(ev.dedupeKey).slice(0, 200) : null });
}
// The id this user has seen up to (0 when the user never opened the bell).
export async function lastSeenId(conn, userId) {
  const st = await conn.execute(SQL.LIST_NOTIFICATIONS_SELECT_STATE, { u: userId });
  return st.rows.length ? Number(st.rows[0][0]) : 0;
}
// The newest visible notifications, newest first. vis = visibility(user); severity: one of NOTIF_SEV, or null for all.
export async function listVisible(conn, vis, { limit, severity }) {
  const b = { ...vis.binds, n: limit }; if (severity) b.sv = severity;
  const r = await conn.execute(SQL.selectNotifications(vis, !!severity), b);
  return r.rows.map((x) => ({ id: Number(x[0]), at: x[1] ? new Date(x[1]).toISOString() : null, severity: x[2], category: x[3],
    title: x[4], message: x[5], env: x[6], serverId: x[7] != null ? Number(x[7]) : null, databaseId: x[8] != null ? Number(x[8]) : null }));
}
// How many visible notifications are newer than `seen`.
export async function countUnread(conn, vis, seen) {
  const uc = await conn.execute(SQL.countUnreadNotifications(vis), { ...vis.binds, seen });
  return Number(uc.rows[0][0]);
}
// Mark everything as read for this user: "seen up to" becomes the newest notification id (0 when there are none).
export async function markAllRead(conn, userId) {
  await conn.execute(SQL.MARK_NOTIFICATIONS_READ_MERGE_STATE, { u: userId });
}
// Drop the notifications older than 30 days; returns how many.
export async function purgeExpired(conn) {
  const r = await conn.execute(SQL.PURGE_NOTIFICATIONS_DELETE_NOTIFICATIONS);
  return r.rowsAffected || 0;
}
