// db/sql/intel.js — SQL catalogue: what the forecast and the DBOps-itself checks read (Batch 79).
// The daily PEAK of the FRA and of the filesystems over the last 7 days (MET_ARCH_RAW, MET_SERVER_RAW); the tablespace forecast
// comes from MET_TABLESPACE_CAPACITY_V (db/sql/met.js selectCapacityGrowthView). DBOPS_SPACE_V / DBOPS_JOBS_V: migration 055.

export const FRA_DAILY_PEAKS = `SELECT database_id, TRUNC(metric_time) AS day, MAX(fra_pct)
       FROM dbops_admin.met_arch_raw WHERE metric_time >= TRUNC(SYSDATE) - 6 AND fra_pct IS NOT NULL
       GROUP BY database_id, TRUNC(metric_time)`;
export const DISK_DAILY_PEAKS = `SELECT server_id, TRUNC(metric_time) AS day, MAX(disk_root_pct), MAX(disk_u01_pct)
       FROM dbops_admin.met_server_raw WHERE metric_time >= TRUNC(SYSDATE) - 6
       GROUP BY server_id, TRUNC(metric_time)`;
export const SELECT_DBOPS_SPACE = `SELECT tablespace_name, used_mb, max_mb, used_pct, basis FROM dbops_admin.dbops_space_v`;
export const SELECT_MAINT_JOB = `SELECT job_name, enabled, state, last_start, next_run, failure_count, last_status FROM dbops_admin.dbops_jobs_v WHERE job_name = 'DBOPS_MAINT_HOURLY'`;
// the clean-up job's own log: when it last wrote, and the steps that did not end OK in its latest hour
export const MAINT_LOG_LAST = `SELECT MAX(logged_at) FROM dbops_admin.dbops_maint_log`;
export const MAINT_LOG_FAILED = `SELECT step, table_name, SUBSTR(message, 1, 300) FROM dbops_admin.dbops_maint_log
       WHERE logged_at >= (SELECT MAX(logged_at) FROM dbops_admin.dbops_maint_log) - INTERVAL '1' HOUR AND (UPPER(outcome) LIKE 'FAIL%' OR UPPER(outcome) LIKE 'ERR%')
       ORDER BY id DESC FETCH FIRST 5 ROWS ONLY`;
