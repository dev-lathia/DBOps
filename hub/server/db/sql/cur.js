// db/sql/cur.js — SQL catalogue: current state (latest collected values). Code reform D3c (Batch 50).
// Each statement was moved VERBATIM from its call site (line breaks and indentation included), so the text sent to
// Oracle is unchanged. One constant per distinct statement; the comment above it names who uses it.
// Statements built at run time (variable WHERE clauses, IN lists, column lists) stay at their call sites for now (D3c2).
// A new fixed statement for these tables goes HERE, not inline.
// Tables: cur_arch_status, cur_db_status, cur_filesystem_status, cur_pdb_status, cur_rman_status, cur_server_status, cur_session_status, cur_tablespace_status, reg_databases, reg_pdbs, reg_servers
import { STALE_AGENT_SERVERS } from './agt.js';   // D3c2: shared fragment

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

// ---- Built at run time (D3c2, Batch 51), or fixed text assembled from parts. Each makes exactly the text (and binds) its
// call site made before. Builders are lowerCamel; fixed statements are UPPER.

// auth.js listCurDb — the CUR_DB_STATUS columns: base (always there) and ext (batch 12, migration 020). The same arrays
// name the fields of the result object, so they are exported and used by the call site too.
export const CUR_DB_BASE_COLS = ['db_id','db_name','instance_status','open_mode','log_mode','status','listener_status','uptime'];
export const CUR_DB_EXT_COLS = ['db_role','db_version','is_cdb','db_unique_name','host_name','startup_time','db_size_gb','pdb_count','status_detail','down_since'];
export const selectCurDb = (base, ext) => `SELECT ${base.join(', ')}, ${ext.slice(0, 9).join(', ')}, TO_CHAR(down_since,'YYYY-MM-DD"T"HH24:MI:SS'),
                TO_CHAR(collected_at,'YYYY-MM-DD"T"HH24:MI:SS') FROM dbops_admin.cur_db_status WHERE db_id = :1`;
export const selectCurDbBase = (base) => `SELECT ${base.join(', ')}, TO_CHAR(collected_at,'YYYY-MM-DD"T"HH24:MI:SS') FROM dbops_admin.cur_db_status WHERE db_id = :1`;

// auth.js collectorsStatus — latest collected_at of one CUR_ table for one id (t and idcol are fixed names from the
// call site; idval goes through Number()).
export const selectLatestCollected = (t, idcol, idval) => `SELECT MAX(TO_CHAR(collected_at, 'HH24:MI:SS')), MAX(collected_at) FROM dbops_admin.` + t + ` WHERE ` + idcol + ` = ` + Number(idval) + ``;

// services/collectorsConfig.js listCollectors — last report, count and "heard from within thr seconds" of one CUR_ table
// (tbl: cur_server_status | cur_db_status; thr: a number computed from the interval).
export const selectCollectorFreshness = (tbl, thr) => `SELECT MAX(collected_at), COUNT(*), NVL(SUM(CASE WHEN collected_at > SYSTIMESTAMP - NUMTODSINTERVAL(${thr}, 'SECOND') THEN 1 ELSE 0 END), 0) FROM dbops_admin.${tbl}`;

// services/ingest.js ingestTelemetry — drop the file systems the server no longer reports. Returns { sql, binds }.
export function deleteFilesystemsNotReported(sid, fsList) {
  const keep = fsList.map((f, i) => ':m' + i);
  const kb = { sid }; fsList.forEach((f, i) => { kb['m' + i] = f.mount; });
  return { sql: `DELETE FROM dbops_admin.cur_filesystem_status WHERE server_id = :sid` + (keep.length ? ` AND mount_point NOT IN (` + keep.join(',') + `)` : ''), binds: kb };
}

// services/ingest.js ingestOneDb — drop the PDB rows the CDB no longer reports (seen is not empty). Returns { sql, binds }.
export function deletePdbStatusNotReported(did, seen) {
  const ph = seen.map((_, i) => ':p' + i).join(',');
  const b = { d: did }; seen.forEach((x, i) => { b['p' + i] = x; });
  return { sql: `DELETE FROM dbops_admin.cur_pdb_status WHERE db_id = :d AND pdb_name NOT IN (${ph})`, binds: b };
}

// services/ingest.js ingestOneDb — "p hours ago" as a timestamp, NULL when the bind is NULL (RMAN status and jobs).
export const hoursAgo = (p) => `CASE WHEN :${p} IS NULL THEN NULL ELSE SYSTIMESTAMP - NUMTODSINTERVAL(:${p}, 'HOUR') END`;
const ago = hoursAgo;
export const INGEST_ONE_DB_MERGE_RMAN_STATUS = `MERGE INTO dbops_admin.cur_rman_status c USING (SELECT :d AS db_id FROM dual) src ON (c.db_id = src.db_id)
         WHEN MATCHED THEN UPDATE SET c.jobs_90d = :jobs, c.last_db_ok_at = ${ago('dbh')}, c.last_full_ok_at = ${ago('fh')}, c.last_incr_ok_at = ${ago('ih')},
           c.last_arch_ok_at = ${ago('ah')}, c.failed_7d = :f7, c.warned_7d = :w7, c.running_jobs = :run, c.last_type = :lt, c.last_status = :ls,
           c.last_job_at = ${ago('lh')}, c.collected_at = SYSTIMESTAMP
         WHEN NOT MATCHED THEN INSERT (db_id, jobs_90d, last_db_ok_at, last_full_ok_at, last_incr_ok_at, last_arch_ok_at, failed_7d, warned_7d, running_jobs,
           last_type, last_status, last_job_at, collected_at)
         VALUES (:d, :jobs, ${ago('dbh')}, ${ago('fh')}, ${ago('ih')}, ${ago('ah')}, :f7, :w7, :run, :lt, :ls, ${ago('lh')}, SYSTIMESTAMP)`;

// services/agentBus.js sweepOffline — current state of servers whose agent went silent (bind :secs).
export const SWEEP_OFFLINE_UPDATE_SERVER_STATUS = `UPDATE dbops_admin.cur_server_status SET status = 'OFFLINE'
       WHERE status <> 'OFFLINE' AND server_id IN (` + STALE_AGENT_SERVERS + `)`;

// services/capacity.js listCapacityTablespaces — current tablespace state, for one database (bind :id, positional) or all.
export const CAPACITY_SELECT_TABLESPACE_STATUS_BY_DB = `SELECT c.db_id, c.ts_name, c.ts_type, c.size_mb, c.used_mb, c.used_pct,
                c.autoextensible, c.free_gb, c.status,
                TO_CHAR(c.collected_at,'YYYY-MM-DD HH24:MI:SS')
         FROM dbops_admin.cur_tablespace_status c
         WHERE c.db_id = :id ORDER BY c.ts_name`;
export const CAPACITY_SELECT_TABLESPACE_STATUS_ALL = `SELECT c.db_id, c.ts_name, c.ts_type, c.size_mb, c.used_mb, c.used_pct,
                c.autoextensible, c.free_gb, c.status,
                TO_CHAR(c.collected_at,'YYYY-MM-DD HH24:MI:SS')
         FROM dbops_admin.cur_tablespace_status c ORDER BY c.db_id, c.ts_name`;

// ---- Batch 85 (migration 059): CUR_ATP_ACCOUNT — the DBOps account on each ATP database, and its wallet
// services/atpAccess.js saveCheck — the result of one grant check (binds: d u adm svc st exp rok rtot xp js ok msg by)
export const ATP_ACCOUNT_MERGE_CHECK = `MERGE INTO dbops_admin.cur_atp_account c USING (SELECT :d AS database_id FROM dual) s ON (c.database_id = s.database_id)
         WHEN MATCHED THEN UPDATE SET c.username = :u, c.is_admin = :adm, c.service_alias = :svc, c.account_status = :st,
           c.expiry_date = TO_TIMESTAMP(:exp, 'YYYY-MM-DD"T"HH24:MI:SS'), c.reads_ok = :rok, c.reads_total = :rtot, c.extra_privs = :xp,
           c.result_json = :js, c.check_ok = :ok, c.check_message = :msg, c.checked_at = SYSTIMESTAMP, c.checked_by = :by, c.updated_at = SYSTIMESTAMP
         WHEN NOT MATCHED THEN INSERT (database_id, username, is_admin, service_alias, account_status, expiry_date, reads_ok, reads_total, extra_privs,
           result_json, check_ok, check_message, checked_at, checked_by)
         VALUES (:d, :u, :adm, :svc, :st, TO_TIMESTAMP(:exp, 'YYYY-MM-DD"T"HH24:MI:SS'), :rok, :rtot, :xp, :js, :ok, :msg, SYSTIMESTAMP, :by)`;
// services/atpAccess.js saveWallet — when the wallet expires (binds: d at src nm)
export const ATP_ACCOUNT_MERGE_WALLET = `MERGE INTO dbops_admin.cur_atp_account c USING (SELECT :d AS database_id FROM dual) s ON (c.database_id = s.database_id)
         WHEN MATCHED THEN UPDATE SET c.wallet_expires_at = TO_TIMESTAMP(:at, 'YYYY-MM-DD"T"HH24:MI:SS'), c.wallet_source = :src, c.wallet_name = :nm, c.updated_at = SYSTIMESTAMP
         WHEN NOT MATCHED THEN INSERT (database_id, wallet_expires_at, wallet_source, wallet_name) VALUES (:d, TO_TIMESTAMP(:at, 'YYYY-MM-DD"T"HH24:MI:SS'), :src, :nm)`;
const ATP_ACCOUNT_COLS = `a.database_id, a.username, a.is_admin, a.service_alias, a.account_status, a.expiry_date, a.reads_ok, a.reads_total, a.extra_privs,
                a.result_json, a.check_ok, a.check_message, a.checked_at, a.checked_by, a.wallet_expires_at, a.wallet_source, a.wallet_name`;
// services/atpAccess.js — one database's row (bind :d)
export const ATP_ACCOUNT_SELECT_ONE = `SELECT ${ATP_ACCOUNT_COLS} FROM dbops_admin.cur_atp_account a WHERE a.database_id = :d`;
// services/alerts.js + the ATP node page — every ATP database's row, with its name and environment
export const ATP_ACCOUNT_SELECT_ALL = `SELECT ${ATP_ACCOUNT_COLS}, d.db_name, d.environment
         FROM dbops_admin.cur_atp_account a JOIN dbops_admin.reg_databases d ON d.id = a.database_id WHERE d.db_type = 'ATP' ORDER BY d.id`;

// ---- Batch 86 (migration 060): CUR_ATP_FINDINGS (what the ATP checks found) and CUR_ATP_SWEEP (the nightly check)
// services/atpFindings.js record — one finding (binds: d f src tn tt dt): first_seen kept, last_seen now
export const ATP_FINDING_MERGE = `MERGE INTO dbops_admin.cur_atp_findings f USING (SELECT :d AS database_id, :f AS finding_id FROM dual) s
         ON (f.database_id = s.database_id AND f.finding_id = s.finding_id)
         WHEN MATCHED THEN UPDATE SET f.source = :src, f.tone = :tn, f.title = :tt, f.detail = :dt, f.last_seen = SYSTIMESTAMP
         WHEN NOT MATCHED THEN INSERT (database_id, finding_id, source, tone, title, detail) VALUES (:d, :f, :src, :tn, :tt, :dt)`;
export const ATP_FINDING_DELETE = `DELETE FROM dbops_admin.cur_atp_findings WHERE database_id = :d AND finding_id = :f`;
const ATP_FINDING_COLS = `f.database_id, f.finding_id, f.source, f.tone, f.title, f.detail, f.first_seen, f.last_seen`;
export const ATP_FINDINGS_SELECT_ONE = `SELECT ${ATP_FINDING_COLS} FROM dbops_admin.cur_atp_findings f WHERE f.database_id = :d ORDER BY f.first_seen`;
// services/alerts.js (atp_finding) — every ATP database's findings
export const ATP_FINDINGS_SELECT_ALL = `SELECT ${ATP_FINDING_COLS} FROM dbops_admin.cur_atp_findings f
         JOIN dbops_admin.reg_databases d ON d.id = f.database_id WHERE d.db_type = 'ATP' ORDER BY f.database_id, f.first_seen`;
// services/atpFindings.js sweep — how the last check of one database went (binds: d by ok msg n)
export const ATP_SWEEP_MERGE = `MERGE INTO dbops_admin.cur_atp_sweep w USING (SELECT :d AS database_id FROM dual) s ON (w.database_id = s.database_id)
         WHEN MATCHED THEN UPDATE SET w.run_at = SYSTIMESTAMP, w.run_by = :by, w.ok = :ok, w.message = :msg, w.findings = :n
         WHEN NOT MATCHED THEN INSERT (database_id, run_at, run_by, ok, message, findings) VALUES (:d, SYSTIMESTAMP, :by, :ok, :msg, :n)`;
export const ATP_SWEEP_SELECT_ALL = `SELECT w.database_id, w.run_at, w.run_by, w.ok, w.message, w.findings FROM dbops_admin.cur_atp_sweep w`;
