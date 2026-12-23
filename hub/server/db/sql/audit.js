// db/sql/audit.js — SQL catalogue: audit trail. Code reform D3c (Batch 50).
// Each statement was moved VERBATIM from its call site (line breaks and indentation included), so the text sent to
// Oracle is unchanged. One constant per distinct statement; the comment above it names who uses it.
// Statements built at run time (variable WHERE clauses, IN lists, column lists) stay at their call sites for now (D3c2).
// A new fixed statement for these tables goes HERE, not inline.
// Tables: act_run_log, audit_events, sec_users

// audit.js record
export const RECORD_INSERT_EVENTS = `INSERT INTO dbops_admin.audit_events (category, action, outcome, actor_user_id, actor_name, target_type, target_id, target_label, detail, client_ip, user_agent)
       VALUES (:cat, :act, :out, :auid, :un, :tt, :tid, :tl, :d, :ip, :ua)`;

// audit.js getEntry
export const GET_ENTRY_SELECT_EVENTS = `SELECT id, event_at, category, action, outcome, actor_user_id, actor_name, target_type, target_id, target_label, detail, client_ip, user_agent FROM dbops_admin.audit_events WHERE id = :id`;

// audit.js summary
export const SUMMARY_SELECT_EVENTS = `SELECT category, action, outcome, COUNT(*) FROM dbops_admin.audit_events WHERE event_at >= SYSTIMESTAMP - 1 GROUP BY category, action, outcome`;

// audit.js summary
export const SUMMARY_SELECT_EVENTS_2 = `SELECT COUNT(DISTINCT n) FROM (SELECT actor_name n FROM dbops_admin.audit_events WHERE event_at >= SYSTIMESTAMP - 1 AND actor_name IS NOT NULL
           UNION SELECT u.name FROM dbops_admin.act_run_log j JOIN dbops_admin.sec_users u ON u.id = j.actor_user_id WHERE j.started_at >= SYSTIMESTAMP - 1)`;
