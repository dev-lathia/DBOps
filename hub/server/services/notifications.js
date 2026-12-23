// services/notifications.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// In-app notifications: emit (with de-duplication), list, mark read, purge.
// D3c3 (Batch 52): the reads and writes go through db/repositories/ntf.js; this file keeps the rules (severity
// default, de-duplication window, missing-table behaviour, limits) and the connection handling.
import { getPool } from '../db/pool.js';
import { NOTIF_SEV } from '../config/constants.js';
import * as ntfRepo from '../db/repositories/ntf.js';

export async function emitNotification(conn, ev) {
  try {
    const sev = NOTIF_SEV.includes(ev.severity) ? ev.severity : 'info';
    if (ev.dedupeKey) {
      if (await ntfRepo.hasRecent(conn, ev.dedupeKey, ev.dedupeSecs || 300)) return false;
    }
    await ntfRepo.insert(conn, ev, sev);
    return true;
  } catch (e) {
    if (!/ORA-00942/.test(String(e.message))) console.error('[notify]', e.message);
    return false;
  }
}
// For callers that have no open transaction (routes, sweeps).
export async function notifyEvent(ev) {
  let conn;
  try { conn = await (await getPool()).getConnection(); const ok = await emitNotification(conn, ev); await conn.commit(); return ok; }
  catch (_) { return false; }
  finally { if (conn) conn.release(); }
}
// Who may see an event: environment-scoped like everything else. Events with no environment (admin/system
// events such as "invite sent") are for users who hold manage.users.
export function notifVisibility(user) {
  return ntfRepo.visibility(user);
}
export async function listNotifications(user, opts = {}) {
  const uid = Number(user.userId != null ? user.userId : user.id);
  const lim = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
  const vis = notifVisibility(user);
  const conn = await (await getPool()).getConnection();
  try {
    let seen = 0;
    try { seen = await ntfRepo.lastSeenId(conn, uid); }
    catch (e) { if (/ORA-00942/.test(String(e.message))) return { items: [], unread: 0, lastSeen: 0, ready: false }; throw e; }
    const bySev = !!(opts.severity && NOTIF_SEV.includes(opts.severity));
    const items = await ntfRepo.listVisible(conn, vis, { limit: lim, severity: bySev ? opts.severity : null });
    const unread = await ntfRepo.countUnread(conn, vis, seen);
    return { ready: true, lastSeen: seen, unread, items };
  } finally { conn.release(); }
}
export async function markNotificationsRead(user) {
  const uid = Number(user.userId != null ? user.userId : user.id);
  const conn = await (await getPool()).getConnection();
  try {
    await ntfRepo.markAllRead(conn, uid);
    await conn.commit();
    return { ok: true };
  } finally { conn.release(); }
}
// Retention: events older than 30 days are dropped (they are a feed, not the audit trail — ACT_RUN_LOG is the record).
export async function purgeNotifications() {
  const conn = await (await getPool()).getConnection();
  try {
    const n = await ntfRepo.purgeExpired(conn);
    await conn.commit(); return n;
  } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; return 0; }
  finally { conn.release(); }
}
