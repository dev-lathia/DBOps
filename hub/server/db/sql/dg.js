// db/sql/dg.js — SQL catalogue: Data Guard groups (REG_DG_GROUPS, REG_DG_MEMBERS, MET_DG_ROLE_CHANGES; migration 049, Batch 72).
// A new fixed statement for these tables goes HERE, not inline.

export const FIND_GROUP = `SELECT group_id FROM dbops_admin.reg_dg_groups WHERE dbid = :dbid AND db_name = :n`;
export const INSERT_GROUP = `INSERT INTO dbops_admin.reg_dg_groups (dbid, db_name) VALUES (:dbid, :n) RETURNING group_id INTO :gid`;
export const TOUCH_GROUP = `UPDATE dbops_admin.reg_dg_groups SET updated_at = SYSTIMESTAMP WHERE group_id = :g`;
export const GROUP_MEMBERS = `SELECT db_unique_name, database_id, role, parent_unique_name, first_seen_at, last_seen_at, role_changed_at
  FROM dbops_admin.reg_dg_members WHERE group_id = :g ORDER BY db_unique_name`;
export const INSERT_MEMBER = `INSERT INTO dbops_admin.reg_dg_members (group_id, db_unique_name, database_id, role, parent_unique_name) VALUES (:g, :u, :d, :r, :p)`;
export const UPDATE_MEMBER = `UPDATE dbops_admin.reg_dg_members SET database_id = NVL(:d, database_id), role = NVL(:r, role), parent_unique_name = NVL(:p, parent_unique_name),
  last_seen_at = SYSTIMESTAMP, role_changed_at = CASE WHEN :chg = 1 THEN SYSTIMESTAMP ELSE role_changed_at END WHERE group_id = :g AND db_unique_name = :u`;
export const INSERT_ROLE_CHANGE = `INSERT INTO dbops_admin.met_dg_role_changes (group_id, db_unique_name, database_id, old_role, new_role) VALUES (:g, :u, :d, :o, :n)`;
export const GROUP_OF_DATABASE = `SELECT g.group_id, g.dbid, g.db_name, g.updated_at FROM dbops_admin.reg_dg_groups g
  WHERE g.group_id = (SELECT MAX(m.group_id) FROM dbops_admin.reg_dg_members m WHERE m.database_id = :d)`;
export const RECENT_ROLE_CHANGES = `SELECT db_unique_name, database_id, old_role, new_role, changed_at FROM dbops_admin.met_dg_role_changes
  WHERE group_id = :g ORDER BY changed_at DESC FETCH FIRST 20 ROWS ONLY`;
// the registered databases by their LIVE DB_UNIQUE_NAME (CUR_DB_STATUS), to link members to the registry
export const DATABASES_BY_UNIQUE_NAME = `SELECT d.id, UPPER(c.db_unique_name), d.db_name, d.environment FROM dbops_admin.reg_databases d
  JOIN dbops_admin.cur_db_status c ON c.db_id = d.id WHERE c.db_unique_name IS NOT NULL`;
// the daily refresh: databases whose collector says Data Guard is configured
export const DG_CONFIGURED_DATABASES = `SELECT db_id FROM dbops_admin.cur_db_status WHERE dg_configured = 1`;
