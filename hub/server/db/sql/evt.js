// db/sql/evt.js — SQL catalogue: what the agent reads from a database's alert log, and block corruption (migration 053, Batch 78).
// A new fixed statement goes HERE, not inline. Times from the agent arrive as bound timestamps; "now" is SYSTIMESTAMP.
// Tables: cur_db_status (STOP_*, CORRUPT_*, ALOG_* columns), cur_ora_ignore, reg_db_logtables, reg_dg_members, reg_databases, reg_servers

// how the instance last went down (the agent's latest reading; overwritten)
export const UPDATE_STOP_HINT = `UPDATE dbops_admin.cur_db_status SET stop_kind = :k, stop_mode = :m, stop_at = :a, stop_started = :s, stop_evidence = :e, stop_complete = :c
       WHERE db_id = :d`;

// block corruption (NULL = not known; the agent never sends a guess)
export const UPDATE_CORRUPTION = `UPDATE dbops_admin.cur_db_status SET corrupt_ranges = :r, corrupt_blocks = :b, corrupt_files = :f, nologging_blocks = :n, corrupt_via = :v,
       corrupt_at = SYSTIMESTAMP WHERE db_id = :d`;

// is the agent watching this database's alert log, and whose ignore list does it apply
export const UPDATE_ALOG_STATE = `UPDATE dbops_admin.cur_db_status SET alog_watching = :w, alog_rules_from = :rf, alog_error = :e, alog_at = SYSTIMESTAMP WHERE db_id = :d`;

// DBOps' copy of a database's own ignore rules (each bind once, in the USING select: thin-mode safe)
export const MERGE_ORA_IGNORE = `MERGE INTO dbops_admin.cur_ora_ignore x
       USING (SELECT :d database_id, :o src_owner, :t src_table, :r rules, :n rule_count, :e read_error FROM dual) s
          ON (x.database_id = s.database_id)
        WHEN MATCHED THEN UPDATE SET x.src_owner = s.src_owner, x.src_table = s.src_table, x.rules = CASE WHEN s.read_error IS NULL THEN s.rules ELSE x.rules END,
             x.rule_count = CASE WHEN s.read_error IS NULL THEN s.rule_count ELSE x.rule_count END, x.read_error = s.read_error, x.read_at = SYSTIMESTAMP
        WHEN NOT MATCHED THEN INSERT (database_id, src_owner, src_table, rules, rule_count, read_error, read_at)
             VALUES (s.database_id, s.src_owner, s.src_table, s.rules, s.rule_count, s.read_error, SYSTIMESTAMP)`;

// one database's copy (the Alert log tab)
export const SELECT_ORA_IGNORE = `SELECT src_owner, src_table, rules, rule_count, read_error, read_at FROM dbops_admin.cur_ora_ignore WHERE database_id = :d`;

// for an agent's configuration: each of its databases' own ignore table (resolved by the log-table registry)
export const SELECT_IGNORE_TABLES_FOR_SERVER = `SELECT l.database_id, l.owner, l.table_name FROM dbops_admin.reg_db_logtables l
       JOIN dbops_admin.reg_databases d ON d.id = l.database_id
      WHERE d.server_id = :s AND l.table_kind = 'ORA_ERROR_IGNORE_LIST' AND l.pdb_name = '-' AND l.resolved = 1`;

// ... and, for a database in a Data Guard group, its primary's rules (a mounted standby cannot read its own table)
export const SELECT_PRIMARY_RULES_FOR_SERVER = `SELECT m.database_id, p.database_id, d.db_name, oi.rules
       FROM dbops_admin.reg_dg_members m
       JOIN dbops_admin.reg_dg_members p ON p.group_id = m.group_id AND UPPER(p.role) = 'PRIMARY' AND p.database_id IS NOT NULL AND p.database_id <> m.database_id
       JOIN dbops_admin.cur_ora_ignore oi ON oi.database_id = p.database_id AND oi.rules IS NOT NULL
       JOIN dbops_admin.reg_databases d ON d.id = p.database_id
      WHERE m.database_id IN (SELECT id FROM dbops_admin.reg_databases WHERE server_id = :s)`;

// every database's stop hint (the alert evaluator and the outage review)
export const SELECT_STOP_HINTS = `SELECT db_id, stop_kind, stop_mode, stop_at, stop_started, stop_evidence, stop_complete FROM dbops_admin.cur_db_status WHERE stop_kind IS NOT NULL`;

// databases with known corruption figures (the alert evaluator)
export const SELECT_CORRUPTION = `SELECT d.id, d.db_name, d.environment, s.hostname, c.corrupt_ranges, c.corrupt_blocks, c.corrupt_files, c.nologging_blocks, c.corrupt_via
       FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
       JOIN dbops_admin.cur_db_status c ON c.db_id = d.id WHERE c.corrupt_blocks IS NOT NULL`;

// one database's alert-log watch state and stop hint (the database page)
export const SELECT_WATCH_STATE = `SELECT alog_watching, alog_rules_from, alog_error, alog_at, stop_kind, stop_mode, stop_at, stop_started, stop_evidence, stop_complete,
       corrupt_ranges, corrupt_blocks, corrupt_files, nologging_blocks, corrupt_via, corrupt_at FROM dbops_admin.cur_db_status WHERE db_id = :d`;

// a database of this server by name (dbops_maint.py --db): registered name, live unique name or SID
export const SELECT_SERVER_DATABASE_BY_NAME = `SELECT d.id, d.db_name, d.environment FROM dbops_admin.reg_databases d LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id
      WHERE d.server_id = :s AND (UPPER(d.db_name) = :n OR UPPER(c.db_unique_name) = :n2 OR UPPER(d.sid) = :n3) ORDER BY d.id`;

// a server's name and environment (dbops_maint.py --server)
export const SELECT_SERVER = `SELECT id, hostname, environment FROM dbops_admin.reg_servers WHERE id = :s`;

// the name, environment and server of a database (the source / env / host of its event alerts)
export const SELECT_DB_TARGET = `SELECT d.db_name, d.environment, s.hostname FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id WHERE d.id = :d`;

// ---- Batch 78b: the ORA ignore-list editor (D13) ----
// every database, its own ignore table (if the log-table registry resolved one), DBOps' copy of its rules, whose list it applies, its role
export const SELECT_IGNORE_OVERVIEW = `SELECT d.id, d.db_name, d.environment, s.hostname, l.owner, l.table_name, oi.rules, oi.rule_count, oi.read_error, oi.read_at,
              c.alog_rules_from, c.db_role, c.open_mode
       FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
       LEFT JOIN dbops_admin.reg_db_logtables l ON l.database_id = d.id AND l.table_kind = 'ORA_ERROR_IGNORE_LIST' AND l.pdb_name = '-' AND l.resolved = 1
       LEFT JOIN dbops_admin.cur_ora_ignore oi ON oi.database_id = d.id
       LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id
      ORDER BY d.environment, d.db_name`;

// one database's own ignore table (the write action's owner / table come from here, never from the caller)
export const SELECT_IGNORE_TABLE_FOR_DB = `SELECT l.owner, l.table_name FROM dbops_admin.reg_db_logtables l
      WHERE l.database_id = :d AND l.table_kind = 'ORA_ERROR_IGNORE_LIST' AND l.pdb_name = '-' AND l.resolved = 1`;
