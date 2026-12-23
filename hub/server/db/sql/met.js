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

// ---- Batch 86 (migration 060): ATP samples and roll-ups. Times are UTC, bound and returned as text ('YYYY-MM-DD HH24:MI').
// services/atpHistory.js sampleOnce — one minute (binds: d t cpu lim run q cw io cc nc su sl tg ss ac sj). A minute that is read again
// keeps the storage / sessions it had when the bind is empty (only the newest minute of a read carries them).
export const ATP_RAW_MERGE = `MERGE INTO dbops_admin.met_atp_raw r
         USING (SELECT :d AS database_id, TO_TIMESTAMP(:t, 'YYYY-MM-DD HH24:MI') AS sample_time FROM dual) s
         ON (r.database_id = s.database_id AND r.sample_time = s.sample_time)
         WHEN MATCHED THEN UPDATE SET r.cpu_pct = NVL(:cpu, r.cpu_pct), r.cpu_limit_pct = NVL(:lim, r.cpu_limit_pct), r.running = NVL(:run, r.running),
           r.queued = NVL(:q, r.queued), r.cpu_wait_s = NVL(:cw, r.cpu_wait_s), r.io_throttle_ms = NVL(:io, r.io_throttle_ms), r.cpu_count = NVL(:cc, r.cpu_count),
           r.num_cpus = NVL(:nc, r.num_cpus), r.storage_used_gb = NVL(:su, r.storage_used_gb), r.storage_limit_gb = NVL(:sl, r.storage_limit_gb),
           r.temp_gb = NVL(:tg, r.temp_gb), r.sessions = NVL(:ss, r.sessions), r.active = NVL(:ac, r.active), r.services_json = NVL(:sj, r.services_json),
           r.collected_at = SYSTIMESTAMP
         WHEN NOT MATCHED THEN INSERT (database_id, sample_time, cpu_pct, cpu_limit_pct, running, queued, cpu_wait_s, io_throttle_ms, cpu_count, num_cpus,
           storage_used_gb, storage_limit_gb, temp_gb, sessions, active, services_json)
         VALUES (:d, TO_TIMESTAMP(:t, 'YYYY-MM-DD HH24:MI'), :cpu, :lim, :run, :q, :cw, :io, :cc, :nc, :su, :sl, :tg, :ss, :ac, :sj)`;
const ATP_RAW_COLS = `TO_CHAR(r.sample_time, 'YYYY-MM-DD HH24:MI'), r.cpu_pct, r.cpu_limit_pct, r.running, r.queued, r.cpu_wait_s, r.io_throttle_ms,
                r.cpu_count, r.num_cpus, r.storage_used_gb, r.storage_limit_gb, r.temp_gb, r.sessions, r.active, r.services_json`;
// services/atpHistory.js — one database's minutes from :f (inclusive) to :u (exclusive)
export const ATP_RAW_SELECT_RANGE = `SELECT ${ATP_RAW_COLS} FROM dbops_admin.met_atp_raw r
         WHERE r.database_id = :d AND r.sample_time >= TO_TIMESTAMP(:f, 'YYYY-MM-DD HH24:MI') AND r.sample_time < TO_TIMESTAMP(:u, 'YYYY-MM-DD HH24:MI')
         ORDER BY r.sample_time`;
// services/alerts.js (atp_load) — every ATP database's minutes from :f
export const ATP_RAW_SELECT_RECENT_ALL = `SELECT r.database_id, ${ATP_RAW_COLS} FROM dbops_admin.met_atp_raw r
         WHERE r.sample_time >= TO_TIMESTAMP(:f, 'YYYY-MM-DD HH24:MI') ORDER BY r.database_id, r.sample_time`;
// services/atpHistory.js rollUp — one hour (binds: d h n cc ra rm qa qm pa pm ms mc ce mq su sl tm sm)
export const ATP_1H_MERGE = `MERGE INTO dbops_admin.met_atp_1h h
         USING (SELECT :d AS database_id, TO_TIMESTAMP(:h, 'YYYY-MM-DD HH24:MI') AS hour_start FROM dual) s
         ON (h.database_id = s.database_id AND h.hour_start = s.hour_start)
         WHEN MATCHED THEN UPDATE SET h.samples = :n, h.cpu_count = :cc, h.running_avg = :ra, h.running_max = :rm, h.queued_avg = :qa, h.queued_max = :qm,
           h.cpu_pct_avg = :pa, h.cpu_pct_max = :pm, h.min_scaled = :ms, h.min_ceiling = :mc, h.ceil_episodes = :ce, h.min_queued = :mq,
           h.storage_used_gb = :su, h.storage_limit_gb = :sl, h.temp_max_gb = :tm, h.sessions_max = :sm, h.updated_at = SYSTIMESTAMP
         WHEN NOT MATCHED THEN INSERT (database_id, hour_start, samples, cpu_count, running_avg, running_max, queued_avg, queued_max, cpu_pct_avg, cpu_pct_max,
           min_scaled, min_ceiling, ceil_episodes, min_queued, storage_used_gb, storage_limit_gb, temp_max_gb, sessions_max)
         VALUES (:d, TO_TIMESTAMP(:h, 'YYYY-MM-DD HH24:MI'), :n, :cc, :ra, :rm, :qa, :qm, :pa, :pm, :ms, :mc, :ce, :mq, :su, :sl, :tm, :sm)`;
const ATP_ROLL_COLS = `samples, cpu_count, running_avg, running_max, queued_avg, queued_max, cpu_pct_avg, cpu_pct_max,
                min_scaled, min_ceiling, ceil_episodes, min_queued, storage_used_gb, storage_limit_gb, temp_max_gb, sessions_max`;
// services/atpHistory.js — one database's hours from :f (inclusive) to :u (exclusive)
export const ATP_1H_SELECT_RANGE = `SELECT TO_CHAR(hour_start, 'YYYY-MM-DD HH24:MI'), ${ATP_ROLL_COLS} FROM dbops_admin.met_atp_1h
         WHERE database_id = :d AND hour_start >= TO_TIMESTAMP(:f, 'YYYY-MM-DD HH24:MI') AND hour_start < TO_TIMESTAMP(:u, 'YYYY-MM-DD HH24:MI')
         ORDER BY hour_start`;
// the ATP node page (24-hour sparks) — every ATP database's hours from :f
export const ATP_1H_SELECT_RECENT_ALL = `SELECT database_id, TO_CHAR(hour_start, 'YYYY-MM-DD HH24:MI'), ${ATP_ROLL_COLS} FROM dbops_admin.met_atp_1h
         WHERE hour_start >= TO_TIMESTAMP(:f, 'YYYY-MM-DD HH24:MI') ORDER BY database_id, hour_start`;
// the auto-scaling model of every ATP database: its latest CPU_COUNT, and whether any hour since :f ran more sessions on CPU than it
export const ATP_1H_SELECT_SCALE_ALL = `SELECT database_id,
                MAX(cpu_count) KEEP (DENSE_RANK LAST ORDER BY hour_start),
                MAX(CASE WHEN running_max > cpu_count * 1.05 THEN 1 ELSE 0 END)
         FROM dbops_admin.met_atp_1h WHERE hour_start >= TO_TIMESTAMP(:f, 'YYYY-MM-DD HH24:MI') AND cpu_count > 0 GROUP BY database_id`;
// services/atpHistory.js rollUp — one day (binds: d dy n cc ra rm qa qm pa pm ms mc ce mq su sl tm sm)
export const ATP_1D_MERGE = `MERGE INTO dbops_admin.met_atp_1d x
         USING (SELECT :d AS database_id, TO_DATE(:dy, 'YYYY-MM-DD') AS day FROM dual) s
         ON (x.database_id = s.database_id AND x.day = s.day)
         WHEN MATCHED THEN UPDATE SET x.samples = :n, x.cpu_count = :cc, x.running_avg = :ra, x.running_max = :rm, x.queued_avg = :qa, x.queued_max = :qm,
           x.cpu_pct_avg = :pa, x.cpu_pct_max = :pm, x.min_scaled = :ms, x.min_ceiling = :mc, x.ceil_episodes = :ce, x.min_queued = :mq,
           x.storage_used_gb = :su, x.storage_limit_gb = :sl, x.temp_max_gb = :tm, x.sessions_max = :sm, x.updated_at = SYSTIMESTAMP
         WHEN NOT MATCHED THEN INSERT (database_id, day, samples, cpu_count, running_avg, running_max, queued_avg, queued_max, cpu_pct_avg, cpu_pct_max,
           min_scaled, min_ceiling, ceil_episodes, min_queued, storage_used_gb, storage_limit_gb, temp_max_gb, sessions_max)
         VALUES (:d, TO_DATE(:dy, 'YYYY-MM-DD'), :n, :cc, :ra, :rm, :qa, :qm, :pa, :pm, :ms, :mc, :ce, :mq, :su, :sl, :tm, :sm)`;
// services/atpHistory.js + alerts (storage forecast) — one database's days from :f
export const ATP_1D_SELECT_RANGE = `SELECT TO_CHAR(day, 'YYYY-MM-DD'), ${ATP_ROLL_COLS} FROM dbops_admin.met_atp_1d
         WHERE database_id = :d AND day >= TO_DATE(:f, 'YYYY-MM-DD') ORDER BY day`;
export const ATP_1D_SELECT_RECENT_ALL = `SELECT database_id, TO_CHAR(day, 'YYYY-MM-DD'), storage_used_gb, storage_limit_gb FROM dbops_admin.met_atp_1d
         WHERE day >= TO_DATE(:f, 'YYYY-MM-DD') AND storage_used_gb IS NOT NULL ORDER BY database_id, day`;
