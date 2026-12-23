// services/notifications.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// In-app notifications: emit (with de-duplication), list, mark read, purge.
import { getPool } from '../db/pool.js';
import { NOTIF_SEV } from '../config/constants.js';

export async function emitNotification(conn, ev) {
  try {
    const sev = NOTIF_SEV.includes(ev.severity) ? ev.severity : 'info';
    if (ev.dedupeKey) {
      const d = await conn.execute(
        `SELECT 1 FROM dbops_admin.notifications WHERE dedupe_key = :k AND created_at > SYSTIMESTAMP - :s/86400 FETCH FIRST 1 ROW ONLY`,
        { k: String(ev.dedupeKey).slice(0, 200), s: ev.dedupeSecs || 300 });
      if (d.rows.length) return false;
    }
    await conn.execute(
      `INSERT INTO dbops_admin.notifications (severity, category, title, message, environment, server_id, database_id, actor_user_id, dedupe_key)
       VALUES (:sev, :cat, :t, :m, :env, :sid, :did, :auid, :dk)`,
      { sev, cat: String(ev.category || 'system').slice(0, 32), t: String(ev.title || '').slice(0, 200),
        m: ev.message ? String(ev.message).slice(0, 1000) : null, env: ev.env || null,
        sid: ev.serverId != null ? Number(ev.serverId) : null, did: ev.databaseId != null ? Number(ev.databaseId) : null,
        auid: ev.actorUserId != null ? Number(ev.actorUserId) : null, dk: ev.dedupeKey ? String(ev.dedupeKey).slice(0, 200) : null });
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
  if (!user || !user.envs || !user.envs.length) return { sql: '1 = 0', binds: {} };
  const mgr = (user.perms || []).includes('manage.users');
  if (user.envs.includes('ALL')) return { sql: mgr ? '1 = 1' : 'environment IS NOT NULL', binds: {} };
  const binds = {}; const names = user.envs.map((e, i) => { binds['ve' + i] = e; return ':ve' + i; });
  return { sql: '(environment IN (' + names.join(',') + ')' + (mgr ? ' OR environment IS NULL' : '') + ')', binds };
}
export async function listNotifications(user, opts = {}) {
  const uid = Number(user.userId != null ? user.userId : user.id);
  const lim = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
  const vis = notifVisibility(user);
  const conn = await (await getPool()).getConnection();
  try {
    let seen = 0;
    try { const st = await conn.execute(`SELECT last_seen_id FROM dbops_admin.notification_state WHERE user_id = :u`, { u: uid }); seen = st.rows.length ? Number(st.rows[0][0]) : 0; }
    catch (e) { if (/ORA-00942/.test(String(e.message))) return { items: [], unread: 0, lastSeen: 0, ready: false }; throw e; }
    const sevSql = opts.severity && NOTIF_SEV.includes(opts.severity) ? ' AND severity = :sv' : '';
    const b = { ...vis.binds, n: lim }; if (sevSql) b.sv = opts.severity;
    const r = await conn.execute(
      `SELECT id, created_at, severity, category, title, message, environment, server_id, database_id
       FROM dbops_admin.notifications WHERE ${vis.sql}${sevSql} ORDER BY id DESC FETCH FIRST :n ROWS ONLY`, b);
    const uc = await conn.execute(
      `SELECT COUNT(*) FROM dbops_admin.notifications WHERE ${vis.sql} AND id > :seen`, { ...vis.binds, seen });
    return {
      ready: true, lastSeen: seen, unread: Number(uc.rows[0][0]),
      items: r.rows.map((x) => ({ id: Number(x[0]), at: x[1] ? new Date(x[1]).toISOString() : null, severity: x[2], category: x[3],
        title: x[4], message: x[5], env: x[6], serverId: x[7] != null ? Number(x[7]) : null, databaseId: x[8] != null ? Number(x[8]) : null })),
    };
  } finally { conn.release(); }
}
export async function markNotificationsRead(user) {
  const uid = Number(user.userId != null ? user.userId : user.id);
  const conn = await (await getPool()).getConnection();
  try {
    await conn.execute(
      `MERGE INTO dbops_admin.notification_state s
       USING (SELECT :u AS user_id, NVL((SELECT MAX(id) FROM dbops_admin.notifications), 0) AS mx FROM dual) x
       ON (s.user_id = x.user_id)
       WHEN MATCHED THEN UPDATE SET s.last_seen_id = x.mx, s.updated_at = SYSTIMESTAMP
       WHEN NOT MATCHED THEN INSERT (user_id, last_seen_id, updated_at) VALUES (x.user_id, x.mx, SYSTIMESTAMP)`, { u: uid });
    await conn.commit();
    return { ok: true };
  } finally { conn.release(); }
}
// Retention: events older than 30 days are dropped (they are a feed, not the audit trail — ACT_RUN_LOG is the record).
export async function purgeNotifications() {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(`DELETE FROM dbops_admin.notifications WHERE created_at < SYSTIMESTAMP - 30`);
    await conn.commit(); return r.rowsAffected || 0;
  } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; return 0; }
  finally { conn.release(); }
}
