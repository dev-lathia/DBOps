// db/sql/mnt.js — SQL catalogue: planned downtime (MNT_WINDOWS, migration 051, Batch 75). A new fixed statement goes HERE, not inline.
const COLS = `id, scope_type, scope_id, environment, reason, starts_at, ends_at, recur, recur_days, recur_until, source, created_by, created_at, ended_at, ended_by, status, confirmed_by, confirmed_at`;
// windows that can still matter: one-offs that ended within :d days, repeating ones not finished more than :d2 days ago
export const SELECT_WINDOWS = `SELECT ${COLS} FROM dbops_admin.mnt_windows
  WHERE (recur = 'NONE' AND ends_at >= SYSTIMESTAMP - :d) OR (recur <> 'NONE' AND (recur_until IS NULL OR recur_until >= SYSTIMESTAMP - :d2))`;
export const SELECT_WINDOW = `SELECT ${COLS} FROM dbops_admin.mnt_windows WHERE id = :id`;
export const INSERT_WINDOW = `INSERT INTO dbops_admin.mnt_windows (scope_type, scope_id, environment, reason, starts_at, ends_at, recur, recur_days, recur_until, source, created_by, status, confirmed_by, confirmed_at)
  VALUES (:st, :sid, :env, :r, :s, :e, :rc, :rd, :ru, :src, :u, :stat, CASE WHEN :stat2 = 'CONFIRMED' THEN :u2 END, CASE WHEN :stat3 = 'CONFIRMED' THEN SYSTIMESTAMP END) RETURNING id INTO :id`;
// a tentative (proposed) window becomes the real planned window
export const CONFIRM_WINDOW = `UPDATE dbops_admin.mnt_windows SET status = 'CONFIRMED', confirmed_by = :u, confirmed_at = SYSTIMESTAMP WHERE id = :id AND status = 'TENTATIVE' AND ended_at IS NULL`;
export const END_WINDOW = `UPDATE dbops_admin.mnt_windows SET ended_at = SYSTIMESTAMP, ended_by = :u WHERE id = :id AND ended_at IS NULL`;
// which server and environment each database belongs to (a server / environment window covers its databases)
export const DATABASE_TARGETS = `SELECT d.id, d.server_id, NVL(d.environment, s.environment) FROM dbops_admin.reg_databases d LEFT JOIN dbops_admin.reg_servers s ON s.id = d.server_id`;
export const SERVER_TARGETS = `SELECT id, environment FROM dbops_admin.reg_servers`;
// Batch 78 (dbops_maint.py stop): one-off windows on this target that are running now, opened by the command or "start now"
export const SELECT_RUNNING_FOR_SCOPE = `SELECT ${COLS} FROM dbops_admin.mnt_windows WHERE scope_type = :st AND scope_id = :sid AND recur = 'NONE' AND ended_at IS NULL
  AND status = 'CONFIRMED' AND source IN ('COMMAND', 'NOW') AND starts_at <= SYSTIMESTAMP AND ends_at > SYSTIMESTAMP ORDER BY id`;
