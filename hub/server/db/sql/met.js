// db/sql/met.js — SQL catalogue: metrics (history, roll-ups). Code reform D3c (Batch 50).
// Each statement was moved VERBATIM from its call site (line breaks and indentation included), so the text sent to
// Oracle is unchanged. One constant per distinct statement; the comment above it names who uses it.
// Statements built at run time (variable WHERE clauses, IN lists, column lists) stay at their call sites for now (D3c2).
// A new fixed statement for these tables goes HERE, not inline.
// Tables: met_arch_raw, met_db_raw, met_rman_jobs, met_server_raw, met_status_transitions, met_tablespace_raw, reg_databases
import { hoursAgo as ago } from './cur.js';   // D3c2: shared fragment

// services/alerts.js listAlerts
export const LIST_ALERTS_SELECT_STATUS_TRANSITIONS = `SELECT entity_type, entity_id, entity_name, from_status, to_status, detail, changed_at
           FROM dbops_admin.met_status_transitions ORDER BY id DESC FETCH FIRST 40 ROWS ONLY`;

// services/dataguard.js readDgGroup
export const READ_DG_GROUP_INSERT_STATUS_TRANSITIONS = `INSERT INTO dbops_admin.met_status_transitions (entity_type, entity_id, entity_name, from_status, to_status, detail)
           VALUES ('DG_ROLE', :id, :nm, :f, :t, 'detected by DG group poll')`;

// services/ingest.js ingestTelemetry
export const INGEST_TELEMETRY_INSERT_SERVER_RAW = `INSERT INTO dbops_admin.met_server_raw (server_id, metric_time, cpu_pct, mem_used_pct,
         disk_root_pct, disk_u01_pct, load_1, load_5, load_15)
       VALUES (:sid, SYSTIMESTAMP, :cpu, :mem, :dr, :du, :l1, :l5, :l15)`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_INSERT_STATUS_TRANSITIONS = `INSERT INTO dbops_admin.met_status_transitions (entity_type, entity_id, entity_name, from_status, to_status, detail)
         VALUES ('DATABASE', :id, (SELECT db_name FROM dbops_admin.reg_databases WHERE id = :id), :f, :t, :d)`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_INSERT_DB_RAW = `INSERT INTO dbops_admin.met_db_raw (database_id, metric_time, status, open_mode) VALUES (:dbid, SYSTIMESTAMP, :st, :om)`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_INSERT_TABLESPACE_RAW = `INSERT INTO dbops_admin.met_tablespace_raw (database_id, tablespace_name, metric_time, used_pct, free_gb, total_gb)
         VALUES (:dbid, :tsn, SYSTIMESTAMP, :pct, :fgb, :tgb)`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_INSERT_ARCH_RAW = `INSERT INTO dbops_admin.met_arch_raw (database_id, metric_time, fra_pct, fra_used_gb, arch_logs, arch_gb, switches_24h)
           VALUES (:d, SYSTIMESTAMP, :pct, :used, :al, :ag, :sw)`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_DELETE_ARCH_RAW = `DELETE FROM dbops_admin.met_arch_raw WHERE database_id = :d AND metric_time < SYSTIMESTAMP - INTERVAL '90' DAY`;

// services/ingest.js ingestOneDb
export const INGEST_ONE_DB_DELETE_RMAN_JOBS = `DELETE FROM dbops_admin.met_rman_jobs WHERE database_id = :d AND start_time < :cutoff`;

// services/reads.js archHistory
export const ARCH_HISTORY_SELECT_ARCH_RAW = `SELECT metric_time, fra_pct, fra_used_gb, arch_logs, arch_gb, switches_24h FROM dbops_admin.met_arch_raw
          WHERE database_id = :d AND metric_time >= SYSTIMESTAMP - NUMTODSINTERVAL(:n, 'DAY') ORDER BY metric_time`;

// services/reads.js backupHistory
export const BACKUP_HISTORY_SELECT_RMAN_JOBS = `SELECT session_key, input_type, status, start_time, elapsed_s, input_gb, output_gb FROM dbops_admin.met_rman_jobs
          WHERE database_id = :d AND start_time >= SYSTIMESTAMP - NUMTODSINTERVAL(:n, 'DAY') ORDER BY start_time FETCH FIRST 500 ROWS ONLY`;

// ---- Built at run time (D3c2, Batch 51), or fixed text assembled from parts. Each makes exactly the text its call site
// made before. Builders are lowerCamel; fixed statements are UPPER.

// services/ingest.js ingestOneDb — one RMAN job, stored once and updated while it runs.
export const INGEST_ONE_DB_MERGE_RMAN_JOBS = `MERGE INTO dbops_admin.met_rman_jobs t USING (SELECT :d AS database_id, :k AS session_key FROM dual) s
             ON (t.database_id = s.database_id AND t.session_key = s.session_key)
           WHEN MATCHED THEN UPDATE SET t.input_type = :ty, t.status = :st, t.elapsed_s = :el, t.input_gb = :ig, t.output_gb = :og, t.device = :dv, t.updated_at = SYSTIMESTAMP
           WHEN NOT MATCHED THEN INSERT (database_id, session_key, input_type, status, start_time, elapsed_s, input_gb, output_gb, device)
             VALUES (:d, :k, :ty, :st, ${ago('sa')}, :el, :ig, :og, :dv)`;

// services/capacity.js listCapacityTablespaces — growth / prediction per tablespace, for one database (byDb: bind :id) or all.
// From MET_TABLESPACE_CAPACITY_V (migration 044) ...
export const selectCapacityGrowthView = (byDb) => `SELECT m.database_id, m.tablespace_name, m.avg_used_pct, m.avg_free_gb,
                m.avg_total_gb, m.hist_days, m.growth_pct_per_day, m.predicted_full_date
         FROM dbops_admin.met_tablespace_capacity_v m` + (byDb ? ` WHERE m.database_id = :id` : '');
// ... and the older MET_TABLESPACE_DAILY_MV query, used when the view is not there.
export const CAPACITY_SELECT_DAILY_MV_BY_DB = `SELECT m.database_id, m.tablespace_name, m.avg_used_pct, m.avg_free_gb,
                m.avg_total_gb, m.hist_days, m.growth_pct_per_day, m.predicted_full_date
         FROM dbops_admin.met_tablespace_daily_mv m
         WHERE m.database_id = :id
           AND m.day_bucket = (SELECT MAX(m2.day_bucket)
                                FROM dbops_admin.met_tablespace_daily_mv m2
                               WHERE m2.database_id = m.database_id
                                 AND m2.tablespace_name = m.tablespace_name)`;
export const CAPACITY_SELECT_DAILY_MV_ALL = `SELECT m.database_id, m.tablespace_name, m.avg_used_pct, m.avg_free_gb,
                m.avg_total_gb, m.hist_days, m.growth_pct_per_day, m.predicted_full_date
         FROM dbops_admin.met_tablespace_daily_mv m
         WHERE m.day_bucket = (SELECT MAX(m2.day_bucket)
                                FROM dbops_admin.met_tablespace_daily_mv m2
                               WHERE m2.database_id = m.database_id
                                 AND m2.tablespace_name = m.tablespace_name)`;
