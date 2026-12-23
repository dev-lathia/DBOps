// db/sql/kb.js — SQL catalogue: the alert knowledge base (migration 055, Batch 79): runbooks, their history, and "what fixed it".
// Tables: alr_runbooks, alr_runbook_hist, alr_fixes

export const SELECT_RUNBOOKS = `SELECT id, kind, environment, title, body, updated_by, updated_at FROM dbops_admin.alr_runbooks ORDER BY kind, environment NULLS FIRST`;
export const UPDATE_RUNBOOK = `UPDATE dbops_admin.alr_runbooks SET title = :t, body = :b, updated_by = :u, updated_at = SYSTIMESTAMP
       WHERE kind = :k AND NVL(environment, '*') = NVL(:e, '*')`;
export const INSERT_RUNBOOK = `INSERT INTO dbops_admin.alr_runbooks (kind, environment, title, body, updated_by) VALUES (:k, :e, :t, :b, :u)`;
export const DELETE_RUNBOOK = `DELETE FROM dbops_admin.alr_runbooks WHERE kind = :k AND NVL(environment, '*') = NVL(:e, '*')`;
export const INSERT_RUNBOOK_HIST = `INSERT INTO dbops_admin.alr_runbook_hist (kind, environment, action, title, body, changed_by) VALUES (:k, :e, :a, :t, :b, :u)`;
export const SELECT_RUNBOOK_HIST = `SELECT id, kind, environment, action, title, body, changed_by, changed_at FROM dbops_admin.alr_runbook_hist
       WHERE kind = :k ORDER BY changed_at DESC, id DESC FETCH FIRST 30 ROWS ONLY`;

export const INSERT_FIX = `INSERT INTO dbops_admin.alr_fixes (alert_id, kind, entity_type, entity_id, environment, source, alert_msg, fix_text, script, by_user)
       VALUES (:aid, :k, :et, :eid, :env, :src, :msg, :tx, :sc, :u)`;
const FIX_COLS = `id, alert_id, kind, entity_type, entity_id, environment, source, alert_msg, fix_text, script, by_user, at`;
// the latest fixes of a kind, the ones on the same target first
export const SELECT_FIXES_FOR = `SELECT ${FIX_COLS}, CASE WHEN entity_type = :et AND entity_id = :eid THEN 1 ELSE 0 END AS same_target
       FROM dbops_admin.alr_fixes WHERE kind = :k ORDER BY same_target DESC, at DESC, id DESC FETCH FIRST 3 ROWS ONLY`;
export const SELECT_FIXES_OF_ALERT = `SELECT ${FIX_COLS}, 1 AS same_target FROM dbops_admin.alr_fixes WHERE alert_id = :id ORDER BY at, id`;
export const SELECT_FIXES_BY_KIND = `SELECT ${FIX_COLS}, 0 AS same_target FROM dbops_admin.alr_fixes WHERE kind = :k ORDER BY at DESC, id DESC FETCH FIRST 20 ROWS ONLY`;
export const SELECT_FIX_COUNTS = `SELECT kind, COUNT(*), MAX(at) FROM dbops_admin.alr_fixes GROUP BY kind`;
