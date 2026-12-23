// db/sql/ntf.js — SQL catalogue: notifications. Code reform D3c (Batch 50).
// Each statement was moved VERBATIM from its call site (line breaks and indentation included), so the text sent to
// Oracle is unchanged. One constant per distinct statement; the comment above it names who uses it.
// Statements built at run time (variable WHERE clauses, IN lists, column lists) stay at their call sites for now (D3c2).
// A new fixed statement for these tables goes HERE, not inline.
// Tables: notification_state, notifications

// services/notifications.js emitNotification
export const EMIT_NOTIFICATION_SELECT_NOTIFICATIONS = `SELECT 1 FROM dbops_admin.notifications WHERE dedupe_key = :k AND created_at > SYSTIMESTAMP - :s/86400 FETCH FIRST 1 ROW ONLY`;

// services/notifications.js emitNotification
export const EMIT_NOTIFICATION_INSERT_NOTIFICATIONS = `INSERT INTO dbops_admin.notifications (severity, category, title, message, environment, server_id, database_id, actor_user_id, dedupe_key)
       VALUES (:sev, :cat, :t, :m, :env, :sid, :did, :auid, :dk)`;

// services/notifications.js listNotifications
export const LIST_NOTIFICATIONS_SELECT_STATE = `SELECT last_seen_id FROM dbops_admin.notification_state WHERE user_id = :u`;

// services/notifications.js markNotificationsRead
export const MARK_NOTIFICATIONS_READ_MERGE_STATE = `MERGE INTO dbops_admin.notification_state s
       USING (SELECT :u AS user_id, NVL((SELECT MAX(id) FROM dbops_admin.notifications), 0) AS mx FROM dual) x
       ON (s.user_id = x.user_id)
       WHEN MATCHED THEN UPDATE SET s.last_seen_id = x.mx, s.updated_at = SYSTIMESTAMP
       WHEN NOT MATCHED THEN INSERT (user_id, last_seen_id, updated_at) VALUES (x.user_id, x.mx, SYSTIMESTAMP)`;

// services/notifications.js purgeNotifications
export const PURGE_NOTIFICATIONS_DELETE_NOTIFICATIONS = `DELETE FROM dbops_admin.notifications WHERE created_at < SYSTIMESTAMP - 30`;

// ---- Built at run time (D3c2, Batch 51). Each builder makes exactly the text (and binds) its call site made before.

// services/notifications.js notifVisibility — which notifications a user may see: environment-scoped; events with no
// environment are for users who hold manage.users. envs / perms = the user's environments and permissions. Returns { sql, binds }.
export function notificationVisibility(envs, perms) {
  if (!envs || !envs.length) return { sql: '1 = 0', binds: {} };
  const mgr = (perms || []).includes('manage.users');
  if (envs.includes('ALL')) return { sql: mgr ? '1 = 1' : 'environment IS NOT NULL', binds: {} };
  const binds = {}; const names = envs.map((e, i) => { binds['ve' + i] = e; return ':ve' + i; });
  return { sql: '(environment IN (' + names.join(',') + ')' + (mgr ? ' OR environment IS NULL' : '') + ')', binds };
}

// services/notifications.js listNotifications — the newest visible ones (bySeverity: bind :sv), and how many are unread.
export const selectNotifications = (vis, bySeverity) => `SELECT id, created_at, severity, category, title, message, environment, server_id, database_id
       FROM dbops_admin.notifications WHERE ${vis.sql}${bySeverity ? ' AND severity = :sv' : ''} ORDER BY id DESC FETCH FIRST :n ROWS ONLY`;
export const countUnreadNotifications = (vis) => `SELECT COUNT(*) FROM dbops_admin.notifications WHERE ${vis.sql} AND id > :seen`;
