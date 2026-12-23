// db/sql/rpt.js — SQL catalogue: report emails (Batch 77, feature plan 1.5 / 10.5). Read-only; no table of its own.
// The report settings live in NTF_SETTINGS (keys report_daily / report_weekly / report_monthly, migration 052) and every report
// sent is a row in NTF_DELIVERIES (event 'report'), so this batch needs no migration.
// Times are compared in SQL against SYSTIMESTAMP; the period length is bound in days (:d, may be fractional).
// Tables: alr_alerts, met_status_transitions, met_rman_jobs, audit_events

// every alert that overlaps the period: raised in it, resolved in it, or still open (3000 at most, newest first)
export const ALERTS_IN_PERIOD = `SELECT id, alert_key, kind, sev, peak_sev, entity_type, entity_id, source, host, environment, msg, first_seen, last_seen, clear_since,
       resolved_at, resolve_note, reopen_count
  FROM dbops_admin.alr_alerts
 WHERE resolved_at IS NULL OR resolved_at >= SYSTIMESTAMP - :d OR first_seen >= SYSTIMESTAMP - :d2
 ORDER BY first_seen DESC FETCH FIRST 3000 ROWS ONLY`;

// the people side of the same alerts (migration 050; the caller falls back to "kind A" before it)
export const ALERT_WORKFLOW_IN_PERIOD = `SELECT id, alert_class, ack_by, close_reason
  FROM dbops_admin.alr_alerts
 WHERE resolved_at IS NULL OR resolved_at >= SYSTIMESTAMP - :d OR first_seen >= SYSTIMESTAMP - :d2
 FETCH FIRST 3000 ROWS ONLY`;

// state changes seen by the hub (database status, Data Guard role), newest first
export const TRANSITIONS_IN_PERIOD = `SELECT entity_type, entity_id, entity_name, from_status, to_status, detail, changed_at
  FROM dbops_admin.met_status_transitions WHERE changed_at >= SYSTIMESTAMP - :d ORDER BY changed_at DESC FETCH FIRST 300 ROWS ONLY`;

// RMAN jobs per database and status in the period
export const RMAN_JOBS_IN_PERIOD = `SELECT database_id, UPPER(status), COUNT(*), MAX(start_time)
  FROM dbops_admin.met_rman_jobs WHERE start_time >= SYSTIMESTAMP - :d GROUP BY database_id, UPPER(status)`;

// registry changes (databases / servers / PDBs added or removed), from the audit trail
export const REGISTRY_CHANGES_IN_PERIOD = `SELECT event_at, action, target_type, target_id, target_label, actor_name
  FROM dbops_admin.audit_events
 WHERE category = 'REGISTRY' AND outcome = 'OK' AND event_at >= SYSTIMESTAMP - :d
   AND action IN ('server_added', 'server_added_quick', 'server_removed', 'database_added', 'database_removed', 'pdb_added')
 ORDER BY event_at DESC FETCH FIRST 100 ROWS ONLY`;
