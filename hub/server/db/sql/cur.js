// db/sql/cur.js — SQL catalogue: current state (latest collected values). Code reform D3c (Batch 50).
// Each statement was moved VERBATIM from its call site (line breaks and indentation included), so the text sent to
// Oracle is unchanged. One constant per distinct statement; the comment above it names who uses it.
// Statements built at run time (variable WHERE clauses, IN lists, column lists) stay at their call sites for now (D3c2).
// A new fixed statement for these tables goes HERE, not inline.
// Tables: cur_arch_status, cur_db_status, cur_filesystem_status, cur_pdb_status, cur_rman_status, cur_server_status, cur_session_status, cur_tablespace_status, reg_databases, reg_pdbs, reg_servers

// auth.js listCurServer
export const LIST_CUR_SERVER_SELECT_SERVER_STATUS = `SELECT server_id, hostname, os, cpu_pct, mem_used_pct, mem_used_gb, mem_total_gb,
              load_avg_1m, load_avg_5m, load_avg_15m, disk_root_pct, disk_u01_pct, uptime, status,
              TO_CHAR(collected_at,'HH24:MI:SS') FROM dbops_admin.cur_server_status WHERE server_id = :1`;

// auth.js listCurServer
export const LIST_CUR_SERVER_SELECT_FILESYSTEM_STATUS = `SELECT mount_point, device, fstype, size_gb, used_gb, used_pct FROM dbops_admin.cur_filesystem_status
         WHERE server_id = :1 ORDER BY mount_point`;

// auth.js listCurDb
export const LIST_CUR_DB_SELECT_DB_STATUS = `SELECT dg_configured FROM dbops_admin.cur_db_status WHERE db_id = :1`;

// auth.js listCurPdbs
export const LIST_CUR_PDBS_SELECT_PDB_STATUS = `SELECT p.pdb_name, p.con_id, p.open_mode, p.restricted, p.open_since, p.size_gb, p.recovery_status,
              TO_CHAR(p.collected_at,'YYYY-MM-DD"T"HH24:MI:SS'), g.id
         FROM dbops_admin.cur_pdb_status p LEFT JOIN dbops_admin.reg_pdbs g ON g.database_id = p.db_id AND UPPER(g.pdb_name) = p.pdb_name
        WHERE p.db_id = :1 ORDER BY p.con_id`;

// auth.js listCurTablespaces
export const LIST_CUR_TABLESPACES_SELECT_TABLESPACE_STATUS = `SELECT db_id, ts_name, ts_type, size_mb, used_mb, used_pct, autoextensible, free_gb, status,
              TO_CHAR(collected_at,'HH24:MI:SS') FROM dbops_admin.cur_tablespace_status WHERE db_id = :1 ORDER BY ts_name`;

// auth.js listCurSessions
export const LIST_CUR_SESSIONS_SELECT_SESSION_STATUS = `SELECT db_id, total_sessions, active_sessions, inactive_sessions, status,
              TO_CHAR(collected_at,'HH24:MI:SS') FROM dbops_admin.cur_session_status WHERE db_id = :1`;

// services/alerts.js buildAlerts
export const BUILD_ALERTS_SELECT_TABLESPACE_STATUS = `SELECT t.db_id, d.db_name, d.environment, s.hostname, t.ts_name, t.used_pct
       FROM dbops_admin.cur_tablespace_status t JOIN dbops_admin.reg_databases d ON d.id = t.db_id
       JOIN dbops_admin.reg_servers s ON s.id = d.server_id WHERE t.used_pct >= :w ORDER BY t.used_pct DESC`;

// services/alerts.js buildAlerts
export const BUILD_ALERTS_SELECT_ARCH_STATUS = `SELECT a.db_id, d.db_name, d.environment, s.hostname, a.archiving, a.fra_pct, a.fra_used_gb, a.fra_limit_gb, a.unarchived_inactive,
              a.dest_errors, a.avg_interval_min, a.switches_24h, c.db_role
         FROM dbops_admin.cur_arch_status a JOIN dbops_admin.reg_databases d ON d.id = a.db_id
         JOIN dbops_admin.reg_servers s ON s.id = d.server_id JOIN dbops_admin.cur_db_status c ON c.db_id = d.id
        WHERE UPPER(c.instance_status) = 'OPEN'`;

// services/alerts.js buildAlerts
export const BUILD_ALERTS_SELECT_RMAN_STATUS = `SELECT r.db_id, d.db_name, d.environment, s.hostname, r.jobs_90d,
              ROUND((SYSDATE - CAST(r.last_db_ok_at AS DATE)) * 24, 1), ROUND((SYSDATE - CAST(r.last_arch_ok_at AS DATE)) * 24, 1),
              r.last_type, r.last_status, ROUND((SYSDATE - CAST(r.last_job_at AS DATE)) * 24, 1), c.db_role
         FROM dbops_admin.cur_rman_status r JOIN dbops_admin.reg_databases d ON d.id = r.db_id
         JOIN dbops_admin.reg_servers s ON s.id = d.server_id JOIN dbops_admin.cur_db_status c ON c.db_id = d.id
        WHERE UPPER(c.instance_status) = 'OPEN'`;

// services/alerts.js fleetOverview
export const FLEET_OVERVIEW_SELECT_FILESYSTEM_STATUS = `SELECT server_id, MAX(used_pct) FROM dbops_admin.cur_filesystem_status GROUP BY server_id`;

// services/alerts.js fleetOverview
export const FLEET_OVERVIEW_SELECT_PDB_STATUS = `SELECT p.db_id, p.pdb_name, p.open_mode, p.restricted, p.size_gb, g.id
           FROM dbops_admin.cur_pdb_status p LEFT JOIN dbops_admin.reg_pdbs g ON g.database_id = p.db_id AND UPPER(g.pdb_name) = p.pdb_name
          WHERE p.pdb_name <> 'PDB$SEED' ORDER BY p.con_id`;

// services/alerts.js fleetOverview
export const FLEET_OVERVIEW_SELECT_TABLESPACE_STATUS = `SELECT t.db_id, d.db_name, t.ts_name, t.used_pct, t.size_mb, t.used_mb, t.free_gb
         FROM dbops_admin.cur_tablespace_status t JOIN dbops_admin.reg_databases d ON d.id = t.db_id
        WHERE t.used_pct IS NOT NULL ORDER BY t.used_pct DESC FETCH FIRST 8 ROWS ONLY`;

// services/ingest.js ingestTelemetry
export const INGEST_TELEMETRY_MERGE_SERVER_STATUS = `MERGE INTO dbops_admin.cur_server_status c
       USING (SELECT :sid AS server_id, :st AS status, :cpu AS cpu_pct, :mem AS mem_used_pct,
                    :megb AS mem_used_gb, :mtgb AS mem_total_gb, :l1 AS load_avg_1m,
                    :l5 AS load_avg_5m, :l15 AS load_avg_15m, :dr AS disk_root_pct,
                    :du AS disk_u01_pct, :up AS uptime FROM dual) src
       ON (c.server_id = src.server_id)
       WHEN MATCHED THEN UPDATE SET
         c.cpu_pct = src.cpu_pct, c.mem_used_pct = src.mem_used_pct,
         c.mem_used_gb = src.mem_used_gb, c.mem_total_gb = src.mem_total_gb,
         c.load_avg_1m = src.load_avg_1m, c.load_avg_5m = src.load_avg_5m,
         c.load_avg_15m = src.load_avg_15m, c.disk_root_pct = src.disk_root_pct,
         c.disk_u01_pct = src.disk_u01_pct, c.uptime = src.uptime,
         c.status = src.status, c.collected_at = SYSTIMESTAMP
       WHEN NOT MATCHED THEN INSERT (server_id, status, cpu_pct, mem_used_pct,
         mem_used_gb, mem_total_gb, load_avg_1m, load_avg_5m, load_avg_15m,
         disk_root_pct, disk_u01_pct, uptime, collected_at)
         VALUES (src.server_id, src.status, src.cpu_pct, src.mem_used_pct,
           src.mem_used_gb, src.mem_total_gb, src.load_avg_1m, src.load_avg_5m,
           src.load_avg_15m, src.disk_root_pct, src.disk_u01_pct, src.uptime, SYSTIMESTAMP)`;

// services/ingest.js ingestTelemetry
export const INGEST_TELEMETRY_MERGE_FILESYSTEM_STATUS = `MERGE INTO dbops_admin.cur_filesystem_status c
             USING (SELECT :sid AS server_id, :mp AS mount_point FROM dual) s
             ON (c.server_id = s.server_id AND c.mount_point = s.mount_point)
             WHEN MATCHED THEN UPDATE SET c.device = :dev, c.fstype = :ft, c.size_gb = :sz, c.used_gb = :ug, c.used_pct = :up, c.collected_at = SYSTIMESTAMP
             WHEN NOT MATCHED THEN INSERT (server_id, mount_point, device, fstype, size_gb, used_gb, used_pct, collected_at)
               VALUES (s.server_id, s.mount_point, :dev2, :ft2, :sz2, :ug2, :up2, SYSTIMESTAMP)`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_SELECT_DB_STATUS = `SELECT status, instance_status FROM dbops_admin.cur_db_status WHERE db_id = :d`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_MERGE_DB_STATUS = `MERGE INTO dbops_admin.cur_db_status c
       USING (SELECT :dbid AS db_id FROM dual) src ON (c.db_id = src.db_id)
       WHEN MATCHED THEN UPDATE SET
         c.status = :st, c.instance_status = :istat, c.open_mode = :om, c.listener_status = :ls, c.uptime = :up,
         c.log_mode = NVL(:lm, c.log_mode), c.db_unique_name = NVL(:nm, c.db_unique_name), c.db_role = NVL(:role, c.db_role),
         c.db_version = NVL(:ver, c.db_version), c.is_cdb = NVL(:cdb, c.is_cdb), c.host_name = NVL(:host, c.host_name),
         c.startup_time = :su, c.db_size_gb = NVL(:sz, c.db_size_gb), c.pdb_count = NVL(:pc, c.pdb_count),
         c.status_detail = :det,
         c.down_since = CASE WHEN :down = 1 THEN NVL(c.down_since, SYSTIMESTAMP) ELSE NULL END,
         c.collected_at = SYSTIMESTAMP
       WHEN NOT MATCHED THEN INSERT (db_id, status, instance_status, open_mode, listener_status, uptime, log_mode,
         db_unique_name, db_role, db_version, is_cdb, host_name, startup_time, db_size_gb, pdb_count, status_detail, down_since, collected_at)
         VALUES (:dbid, :st, :istat, :om, :ls, :up, :lm, :nm, :role, :ver, :cdb, :host, :su, :sz, :pc, :det,
                 CASE WHEN :down = 1 THEN SYSTIMESTAMP END, SYSTIMESTAMP)`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_MERGE_DB_STATUS_2 = `MERGE INTO dbops_admin.cur_db_status c
       USING (SELECT :dbid AS db_id, :st AS status, :istat AS instance_status, :om AS open_mode, :ls AS listener_status, :up AS uptime FROM dual) src
       ON (c.db_id = src.db_id)
       WHEN MATCHED THEN UPDATE SET c.instance_status = src.instance_status, c.open_mode = src.open_mode,
         c.listener_status = src.listener_status, c.uptime = src.uptime, c.status = src.status, c.collected_at = SYSTIMESTAMP
       WHEN NOT MATCHED THEN INSERT (db_id, status, instance_status, open_mode, listener_status, uptime, collected_at)
         VALUES (src.db_id, src.status, src.instance_status, src.open_mode, src.listener_status, src.uptime, SYSTIMESTAMP)`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_UPDATE_DB_STATUS = `UPDATE dbops_admin.cur_db_status SET dg_configured = :dg WHERE db_id = :d`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_MERGE_PDB_STATUS = `MERGE INTO dbops_admin.cur_pdb_status c USING (SELECT :d AS db_id, :n AS pdb_name FROM dual) s
           ON (c.db_id = s.db_id AND c.pdb_name = s.pdb_name)
           WHEN MATCHED THEN UPDATE SET c.con_id = :cid, c.open_mode = :om, c.restricted = :rs, c.open_since = :os,
             c.size_gb = :sz, c.recovery_status = :rec, c.collected_at = SYSTIMESTAMP
           WHEN NOT MATCHED THEN INSERT (db_id, pdb_name, con_id, open_mode, restricted, open_since, size_gb, recovery_status, collected_at)
             VALUES (:d, :n, :cid, :om, :rs, :os, :sz, :rec, SYSTIMESTAMP)`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_DELETE_PDB_STATUS = `DELETE FROM dbops_admin.cur_pdb_status WHERE db_id = :d`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_MERGE_TABLESPACE_STATUS = `MERGE INTO dbops_admin.cur_tablespace_status c
       USING (SELECT :dbid AS db_id, :tsn AS ts_name, :st AS status, :pct AS used_pct, :umb AS used_mb, :smb AS size_mb,
                     :ae AS autoextensible, :fgb AS free_gb FROM dual) src
       ON (c.db_id = src.db_id AND c.ts_name = src.ts_name)
       WHEN MATCHED THEN UPDATE SET c.used_pct = src.used_pct, c.used_mb = src.used_mb, c.size_mb = src.size_mb,
         c.autoextensible = src.autoextensible, c.free_gb = src.free_gb, c.status = src.status, c.collected_at = SYSTIMESTAMP
       WHEN NOT MATCHED THEN INSERT (db_id, ts_name, ts_type, used_pct, used_mb, size_mb, autoextensible, free_gb, status, collected_at)
         VALUES (src.db_id, src.ts_name, 'PERMANENT', src.used_pct, src.used_mb, src.size_mb, src.autoextensible, src.free_gb, src.status, SYSTIMESTAMP)`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_MERGE_ARCH_STATUS = `MERGE INTO dbops_admin.cur_arch_status c USING (SELECT :d AS db_id FROM dual) src ON (c.db_id = src.db_id)
         WHEN MATCHED THEN UPDATE SET c.archiving = :ar, c.fra_location = NVL(:loc, c.fra_location), c.fra_limit_gb = NVL(:lim, c.fra_limit_gb),
           c.fra_used_gb = NVL(:used, c.fra_used_gb), c.fra_reclaimable_gb = NVL(:rec, c.fra_reclaimable_gb), c.fra_pct = NVL(:pct, c.fra_pct),
           c.arch_logs = NVL(:al, c.arch_logs), c.arch_gb = NVL(:ag, c.arch_gb), c.arch_not_backed_up = NVL(:anb, c.arch_not_backed_up),
           c.redo_groups = NVL(:rg, c.redo_groups), c.redo_min_groups = NVL(:rmg, c.redo_min_groups), c.redo_single_member = NVL(:rsm, c.redo_single_member),
           c.unarchived_inactive = NVL(:ui, c.unarchived_inactive), c.switches_24h = NVL(:sw, c.switches_24h), c.avg_interval_min = NVL(:ai, c.avg_interval_min),
           c.dest_errors = NVL(:de, c.dest_errors), c.collected_at = SYSTIMESTAMP
         WHEN NOT MATCHED THEN INSERT (db_id, archiving, fra_location, fra_limit_gb, fra_used_gb, fra_reclaimable_gb, fra_pct, arch_logs, arch_gb, arch_not_backed_up,
           redo_groups, redo_min_groups, redo_single_member, unarchived_inactive, switches_24h, avg_interval_min, dest_errors, collected_at)
         VALUES (:d, :ar, :loc, :lim, :used, :rec, :pct, :al, :ag, :anb, :rg, :rmg, :rsm, :ui, :sw, :ai, :de, SYSTIMESTAMP)`;

// services/ingest.js currentServer
export const CURRENT_SERVER_SELECT_SERVER_STATUS = `SELECT server_id, status, cpu_pct, mem_used_pct, mem_used_gb, mem_total_gb, uptime,
              disk_root_pct, disk_u01_pct, collected_at
       FROM dbops_admin.cur_server_status WHERE server_id = :sid`;

// services/ingest.js currentServer
export const CURRENT_SERVER_SELECT_FILESYSTEM_STATUS = `SELECT mount_point, device, fstype, size_gb, used_gb, used_pct FROM dbops_admin.cur_filesystem_status
         WHERE server_id = :sid ORDER BY mount_point`;

// services/reads.js archHistory
export const ARCH_HISTORY_SELECT_ARCH_STATUS = `SELECT fra_pct, fra_used_gb, fra_limit_gb, arch_logs, arch_gb, arch_not_backed_up, switches_24h, avg_interval_min, collected_at
           FROM dbops_admin.cur_arch_status WHERE db_id = :1`;

// services/reads.js backupHistory
export const BACKUP_HISTORY_SELECT_RMAN_STATUS = `SELECT jobs_90d, ROUND((SYSDATE - CAST(last_db_ok_at AS DATE)) * 24, 1), ROUND((SYSDATE - CAST(last_arch_ok_at AS DATE)) * 24, 1),
                failed_7d, warned_7d, running_jobs, last_type, last_status, collected_at FROM dbops_admin.cur_rman_status WHERE db_id = :1`;
