// db/sql/alr.js — SQL catalogue: alert lifecycle (ALR_ALERTS, migration 047). Batch 54.
// Times are compared in SQL against SYSTIMESTAMP (the same clock that wrote them), never against the hub's clock.
// Minutes are bound and turned into days with :m/1440, as the other sweeps do (no INTERVAL literal in DML: ORA-01873 quirk).
// Tables: alr_alerts

const COLS = `id, alert_key, kind, sev, peak_sev, entity_type, entity_id, source, host, environment, msg, first_seen, last_seen, clear_since, resolved_at, resolve_note, reopen_count`;

// every open alert (at most one per key)
export const SELECT_OPEN_ALERTS = `SELECT ${COLS} FROM dbops_admin.alr_alerts WHERE resolved_at IS NULL`;

// alerts resolved within the last :m minutes, newest first (a problem that returns within this window re-opens its row)
export const SELECT_RECENTLY_RESOLVED = `SELECT ${COLS} FROM dbops_admin.alr_alerts WHERE resolved_at IS NOT NULL AND resolved_at >= SYSTIMESTAMP - :m/1440 ORDER BY resolved_at DESC`;

// resolved within the last :d days, newest first, 200 at most (the "Resolved" list)
export const SELECT_RESOLVED = `SELECT ${COLS} FROM dbops_admin.alr_alerts WHERE resolved_at IS NOT NULL AND resolved_at >= SYSTIMESTAMP - :d ORDER BY resolved_at DESC FETCH FIRST 200 ROWS ONLY`;

// a new open alert
export const INSERT_ALERT = `INSERT INTO dbops_admin.alr_alerts (alert_key, kind, sev, peak_sev, entity_type, entity_id, source, host, environment, msg)
       VALUES (:k, :kind, :sev, :peak, :et, :eid, :src, :host, :env, :msg)`;

// still there: latest severity / message, last seen now, no longer clearing
export const UPDATE_ALERT_SEEN = `UPDATE dbops_admin.alr_alerts SET kind = :kind, sev = :sev, peak_sev = :peak, source = :src, host = :host, environment = :env, msg = :msg,
       last_seen = SYSTIMESTAMP, clear_since = NULL WHERE id = :id AND resolved_at IS NULL`;

// not seen any more: start the resolve-after clock (only once)
export const UPDATE_ALERT_CLEARING = `UPDATE dbops_admin.alr_alerts SET clear_since = SYSTIMESTAMP WHERE id = :id AND resolved_at IS NULL AND clear_since IS NULL`;

// resolve once it has stayed clear for :m minutes (no row changes while the time has not passed)
export const UPDATE_ALERT_RESOLVE_IF_CLEAR = `UPDATE dbops_admin.alr_alerts SET resolved_at = SYSTIMESTAMP, resolve_note = 'cleared'
       WHERE id = :id AND resolved_at IS NULL AND clear_since IS NOT NULL AND clear_since <= SYSTIMESTAMP - :m/1440`;

// resolve now with a reason (the database or server is no longer registered)
export const UPDATE_ALERT_RESOLVE_NOW = `UPDATE dbops_admin.alr_alerts SET resolved_at = SYSTIMESTAMP, resolve_note = :note WHERE id = :id AND resolved_at IS NULL`;

// it came back within the re-open window: open the same row again and count it
export const UPDATE_ALERT_REOPEN = `UPDATE dbops_admin.alr_alerts SET resolved_at = NULL, resolve_note = NULL, clear_since = NULL, reopen_count = reopen_count + 1,
       kind = :kind, sev = :sev, peak_sev = :peak, source = :src, host = :host, environment = :env, msg = :msg, last_seen = SYSTIMESTAMP
       WHERE id = :id AND resolved_at IS NOT NULL`;

// ---- Batch 74 (migration 050): alert kinds A / B and the people side (acknowledge, assign, snooze, close, timeline).
// Kept apart from the statements above so the evaluator still runs before migration 050 (these then fail with ORA-00904 / ORA-00942).
const WF = `alert_class, ack_by, ack_at, assigned_to, snoozed_until, snooze_sev, closed_by, close_reason`;
export const SELECT_WORKFLOW_OPEN = `SELECT id, ${WF} FROM dbops_admin.alr_alerts WHERE resolved_at IS NULL`;
export const SELECT_ALERT_BY_ID = `SELECT ${COLS}, ${WF} FROM dbops_admin.alr_alerts WHERE id = :id`;
export const INSERT_REVIEW = `INSERT INTO dbops_admin.alr_alerts (alert_key, kind, sev, peak_sev, entity_type, entity_id, source, host, environment, msg, alert_class)
       VALUES (:k, 'outage_review', 'warn', 'warn', :et, :eid, :src, :host, :env, :msg, 'B')`;
export const EXPIRE_REVIEWS = `UPDATE dbops_admin.alr_alerts SET resolved_at = SYSTIMESTAMP, resolve_note = 'expired', close_reason = 'expired'
       WHERE alert_class = 'B' AND resolved_at IS NULL AND first_seen <= SYSTIMESTAMP - :d`;
export const ACK_ALERT = `UPDATE dbops_admin.alr_alerts SET ack_by = :u, ack_at = SYSTIMESTAMP WHERE id = :id AND resolved_at IS NULL`;
export const UNACK_ALERT = `UPDATE dbops_admin.alr_alerts SET ack_by = NULL, ack_at = NULL WHERE id = :id AND resolved_at IS NULL`;
export const ASSIGN_ALERT = `UPDATE dbops_admin.alr_alerts SET assigned_to = :u WHERE id = :id AND resolved_at IS NULL`;
export const SNOOZE_ALERT = `UPDATE dbops_admin.alr_alerts SET snoozed_until = SYSTIMESTAMP + :m/1440, snooze_sev = sev WHERE id = :id AND resolved_at IS NULL`;
export const UNSNOOZE_ALERT = `UPDATE dbops_admin.alr_alerts SET snoozed_until = NULL, snooze_sev = NULL WHERE id = :id`;
export const CLOSE_EVENT_ALERT = `UPDATE dbops_admin.alr_alerts SET resolved_at = SYSTIMESTAMP, resolve_note = 'closed', closed_by = :u, close_reason = :r
       WHERE id = :id AND resolved_at IS NULL AND alert_class = 'B'`;
export const CLEAR_WORKFLOW = `UPDATE dbops_admin.alr_alerts SET ack_by = NULL, ack_at = NULL, snoozed_until = NULL, snooze_sev = NULL WHERE id = :id`;
export const INSERT_ALERT_EVENT = `INSERT INTO dbops_admin.alr_events (alert_id, by_user, action, text) VALUES (:id, :u, :a, :t)`;
export const SELECT_ALERT_EVENTS = `SELECT at, by_user, action, text FROM dbops_admin.alr_events WHERE alert_id = :id ORDER BY at, id`;

// ---- Batch 78 (migration 053): events from the alert log (kind B, one OPEN row per database and error code, repeats counted)
// the open event alerts of one database (to add repeats to them)
export const SELECT_OPEN_EVENTS_FOR_DB = `SELECT id, alert_key, occurrences, first_seen, sev, peak_sev FROM dbops_admin.alr_alerts
       WHERE resolved_at IS NULL AND entity_type = 'DATABASE' AND entity_id = :d AND kind = 'ora_error'`;
export const INSERT_EVENT_ALERT = `INSERT INTO dbops_admin.alr_alerts (alert_key, kind, sev, peak_sev, entity_type, entity_id, source, host, environment, msg, alert_class, occurrences)
       VALUES (:k, :kind, :sev, :peak, 'DATABASE', :eid, :src, :host, :env, :msg, 'B', :n) RETURNING id INTO :id`;
export const UPDATE_EVENT_SEEN = `UPDATE dbops_admin.alr_alerts SET sev = :sev, peak_sev = :peak, msg = :msg, last_seen = SYSTIMESTAMP, occurrences = occurrences + :n
       WHERE id = :id AND resolved_at IS NULL`;
// the outage review with what the alert log says (replaces INSERT_REVIEW once 053 is there: same columns, the message carries the hint)
export const SELECT_OCCURRENCES = `SELECT occurrences FROM dbops_admin.alr_alerts WHERE id = :id`;
