// db/sql/met.js — SQL catalogue: metrics (history, roll-ups). Code reform D3c (Batch 50).
// Each statement was moved VERBATIM from its call site (line breaks and indentation included), so the text sent to
// Oracle is unchanged. One constant per distinct statement; the comment above it names who uses it.
// Statements built at run time (variable WHERE clauses, IN lists, column lists) stay at their call sites for now (D3c2).
// A new fixed statement for these tables goes HERE, not inline.
// Tables: met_arch_raw, met_db_raw, met_rman_jobs, met_server_raw, met_status_transitions, met_tablespace_raw, reg_databases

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
