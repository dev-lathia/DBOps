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
