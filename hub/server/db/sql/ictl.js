// db/sql/ictl.js — SQL catalogue: database start / stop buttons (Batch 81, feature plan 6.6; migration 057).
// Tables: reg_databases, reg_servers, mnt_windows

// the database the buttons act on: its name, environment, SID, type and server
export const SELECT_DB = `SELECT d.id, d.db_name, d.environment, d.sid, d.db_type, d.server_id, s.hostname
       FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id WHERE d.id = :id`;
// the planned-downtime windows a shutdown from DBOps opened that are still running on this database
export const SELECT_SHUTDOWN_WINDOWS = `SELECT id FROM dbops_admin.mnt_windows WHERE scope_type = 'DATABASE' AND scope_id = :id AND source = 'SHUTDOWN'
       AND ended_at IS NULL AND starts_at <= SYSTIMESTAMP AND ends_at > SYSTIMESTAMP ORDER BY id`;
