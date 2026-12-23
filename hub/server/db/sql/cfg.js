// db/sql/cfg.js — SQL catalogue: configuration (collectors, settings). Code reform D3c (Batch 50).
// Each statement was moved VERBATIM from its call site (line breaks and indentation included), so the text sent to
// Oracle is unchanged. One constant per distinct statement; the comment above it names who uses it.
// Statements built at run time (variable WHERE clauses, IN lists, column lists) stay at their call sites for now (D3c2).
// A new fixed statement for these tables goes HERE, not inline.
// Tables: cfg_atp_buckets, cfg_collector_schedule, cfg_credential_policy

// credentials.js loadPolicy
export const LOAD_POLICY_SELECT_CREDENTIAL_POLICY = `SELECT expiry_days, rotate_after_days, warn_days, auto_rotate_envs, prod_requires_approval FROM dbops_admin.cfg_credential_policy WHERE id = 1`;

// services/alerts.js buildAlerts
export const BUILD_ALERTS_SELECT_CREDENTIAL_POLICY = `SELECT warn_days FROM dbops_admin.cfg_credential_policy WHERE id = 1`;

// services/atpHub.js listAtpBuckets
export const LIST_ATP_BUCKETS_SELECT_ATP_BUCKETS = `SELECT id, bucket_name, label FROM dbops_admin.cfg_atp_buckets WHERE is_active = 1 ORDER BY sort_order, id`;

// services/atpHub.js readAtpBucket
export const READ_ATP_BUCKET_SELECT_ATP_BUCKETS = `SELECT id, bucket_name, label, location_uri, credential_name FROM dbops_admin.cfg_atp_buckets WHERE id = :id AND is_active = 1`;

// services/atpHub.js readAtpBucketsAll
export const READ_ATP_BUCKETS_ALL_SELECT_ATP_BUCKETS = `SELECT id, bucket_name, label, location_uri, credential_name FROM dbops_admin.cfg_atp_buckets WHERE is_active = 1 ORDER BY sort_order, id`;

// services/collectorsConfig.js loadSchedule
export const LOAD_SCHEDULE_SELECT_COLLECTOR_SCHEDULE = `SELECT collector_key, interval_seconds, enabled, updated_at, updated_by FROM dbops_admin.cfg_collector_schedule`;

// services/collectorsConfig.js setCollector
export const SET_COLLECTOR_MERGE_COLLECTOR_SCHEDULE = `MERGE INTO dbops_admin.cfg_collector_schedule t USING (SELECT :k k FROM dual) s ON (t.collector_key = s.k)
       WHEN MATCHED THEN UPDATE SET interval_seconds = :iv, enabled = :en, updated_at = SYSTIMESTAMP, updated_by = :byu
       WHEN NOT MATCHED THEN INSERT (collector_key, interval_seconds, enabled, updated_by) VALUES (:k2, :iv2, :en2, :byu2)`;

// services/ingest.js saveDbAccounts
export const SAVE_DB_ACCOUNTS_SELECT_CREDENTIAL_POLICY = `SELECT expiry_days, rotate_after_days FROM dbops_admin.cfg_credential_policy WHERE id = 1`;

// ---- alert thresholds (CFG_ALERT_THRESHOLDS, migration 047; Batch 54): admin overrides only, defaults live in the hub
export const SELECT_ALERT_THRESHOLDS = `SELECT setting_key, setting_value, updated_at, updated_by FROM dbops_admin.cfg_alert_thresholds`;
export const MERGE_ALERT_THRESHOLD = `MERGE INTO dbops_admin.cfg_alert_thresholds t USING (SELECT :k k FROM dual) s ON (t.setting_key = s.k)
       WHEN MATCHED THEN UPDATE SET setting_value = :v, updated_at = SYSTIMESTAMP, updated_by = :byu
       WHEN NOT MATCHED THEN INSERT (setting_key, setting_value, updated_by) VALUES (:k2, :v2, :byu2)`;
export const DELETE_ALERT_THRESHOLD = `DELETE FROM dbops_admin.cfg_alert_thresholds WHERE setting_key = :k`;

// ---- Batch 71 (migration 048): per-environment threshold overrides (CFG_THRESHOLD_ENV)
export const SELECT_THRESHOLD_ENV = `SELECT setting_key, environment, setting_value, updated_at, updated_by FROM dbops_admin.cfg_threshold_env`;
export const MERGE_THRESHOLD_ENV = `MERGE INTO dbops_admin.cfg_threshold_env t USING (SELECT :k k, :e e FROM dual) s ON (t.setting_key = s.k AND t.environment = s.e)
       WHEN MATCHED THEN UPDATE SET setting_value = :v, updated_at = SYSTIMESTAMP, updated_by = :byu
       WHEN NOT MATCHED THEN INSERT (setting_key, environment, setting_value, updated_by) VALUES (:k2, :e2, :v2, :byu2)`;
export const DELETE_THRESHOLD_ENV = `DELETE FROM dbops_admin.cfg_threshold_env WHERE setting_key = :k AND environment = :e`;
// ---- Batch 71 (migrations 044 + 048): the data-retention screen (CFG_RETENTION, CFG_RETENTION_SPACE_V, DBOPS_MAINT_LOG)
export const SELECT_RETENTION = `SELECT table_name, action, time_column, keep_days, is_active, note, updated_at FROM dbops_admin.cfg_retention ORDER BY table_name, action`;
export const SELECT_RETENTION_SPACE = `SELECT table_name, size_mb, num_rows FROM dbops_admin.cfg_retention_space_v`;
export const SELECT_RETENTION_LAST_RUN = `SELECT table_name, step, MAX(logged_at), SUM(CASE WHEN logged_at > SYSTIMESTAMP - INTERVAL '7' DAY AND dry_run = 0 AND outcome = 'OK' THEN rows_affected END)
  FROM dbops_admin.dbops_maint_log WHERE table_name IS NOT NULL AND step IN ('PURGE', 'TRIM_READ_OUTPUT') GROUP BY table_name, step`;
export const UPDATE_RETENTION = `UPDATE dbops_admin.cfg_retention SET keep_days = :d, is_active = :a, updated_at = SYSTIMESTAMP WHERE table_name = :t AND action = :ac`;
