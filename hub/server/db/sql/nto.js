// db/sql/nto.js — SQL catalogue: external notifications (migration 052, Batch 76). "nto" = notifications out (ntf.js is the bell).
// Tables: ntf_settings, ntf_destinations, ntf_groups, ntf_group_members, ntf_rules, ntf_alert_state, ntf_deliveries

export const SELECT_SETTINGS = `SELECT skey, svalue, updated_by, updated_at FROM dbops_admin.ntf_settings`;
export const MERGE_SETTING = `MERGE INTO dbops_admin.ntf_settings t USING (SELECT :k AS skey FROM dual) s ON (t.skey = s.skey)
       WHEN MATCHED THEN UPDATE SET t.svalue = :v, t.updated_by = :u, t.updated_at = SYSTIMESTAMP
       WHEN NOT MATCHED THEN INSERT (skey, svalue, updated_by) VALUES (:k2, :v2, :u2)`;

export const SELECT_DESTINATIONS = `SELECT id, dtype, name, masked, header_name, active, created_by, created_at, updated_by, updated_at FROM dbops_admin.ntf_destinations ORDER BY name`;
export const INSERT_DESTINATION = `INSERT INTO dbops_admin.ntf_destinations (dtype, name, masked, header_name, active, created_by)
       VALUES (:t, :n, :m, :h, :a, :u) RETURNING id INTO :id`;
export const UPDATE_DESTINATION = `UPDATE dbops_admin.ntf_destinations SET name = NVL(:n, name), masked = NVL(:m, masked), header_name = :h, active = NVL(:a, active),
       updated_by = :u, updated_at = SYSTIMESTAMP WHERE id = :id`;
export const DELETE_DESTINATION = `DELETE FROM dbops_admin.ntf_destinations WHERE id = :id`;
export const DELETE_DEST_MEMBERS = `DELETE FROM dbops_admin.ntf_group_members WHERE member_type = 'DEST' AND dest_id = :id`;

export const SELECT_GROUPS = `SELECT id, name, note, created_by, created_at, updated_by, updated_at FROM dbops_admin.ntf_groups ORDER BY name`;
export const SELECT_MEMBERS = `SELECT group_id, member_type, email, dest_id FROM dbops_admin.ntf_group_members ORDER BY group_id, member_type, email`;
export const INSERT_GROUP = `INSERT INTO dbops_admin.ntf_groups (name, note, created_by) VALUES (:n, :note, :u) RETURNING id INTO :id`;
export const UPDATE_GROUP = `UPDATE dbops_admin.ntf_groups SET name = :n, note = :note, updated_by = :u, updated_at = SYSTIMESTAMP WHERE id = :id`;
export const DELETE_GROUP = `DELETE FROM dbops_admin.ntf_groups WHERE id = :id`;
export const DELETE_GROUP_MEMBERS = `DELETE FROM dbops_admin.ntf_group_members WHERE INSTR(',' || group_ids || ',', ',' || TO_CHAR(:id) || ',') > 0`;   // a rule can name several groups
export const INSERT_MEMBER = `INSERT INTO dbops_admin.ntf_group_members (group_id, member_type, email, dest_id) VALUES (:g, :t, :e, :d)`;
export const COUNT_RULES_FOR_GROUP = `SELECT COUNT(*) FROM dbops_admin.ntf_rules WHERE INSTR(',' || group_ids || ',', ',' || TO_CHAR(:id) || ',') > 0`;   // a rule can name several groups

export const SELECT_RULES = `SELECT id, position, name, active, environments, min_sev, categories, group_ids, via, on_raise, on_worse, on_resolve, remind_min, remind_max,
       created_by, created_at, updated_by, updated_at FROM dbops_admin.ntf_rules ORDER BY position, id`;
export const INSERT_RULE = `INSERT INTO dbops_admin.ntf_rules (position, name, active, environments, min_sev, categories, group_ids, via, on_raise, on_worse, on_resolve, remind_min, remind_max, created_by)
       VALUES (:p, :n, :a, :env, :sev, :cat, :g, :via, :r1, :r2, :r3, :rm, :rx, :u) RETURNING id INTO :id`;
export const UPDATE_RULE = `UPDATE dbops_admin.ntf_rules SET position = :p, name = :n, active = :a, environments = :env, min_sev = :sev, categories = :cat, group_ids = :g, via = :via,
       on_raise = :r1, on_worse = :r2, on_resolve = :r3, remind_min = :rm, remind_max = :rx, updated_by = :u, updated_at = SYSTIMESTAMP WHERE id = :id`;
export const DELETE_RULE = `DELETE FROM dbops_admin.ntf_rules WHERE id = :id`;

export const SELECT_STATE = `SELECT alert_id, sent_sev, raised_sent, resolved_sent, reopen_seen, reminders, last_sent_at FROM dbops_admin.ntf_alert_state`;
export const COUNT_STATE = `SELECT COUNT(*) FROM dbops_admin.ntf_alert_state`;
export const MERGE_STATE = `MERGE INTO dbops_admin.ntf_alert_state t USING (SELECT :id AS alert_id FROM dual) s ON (t.alert_id = s.alert_id)
       WHEN MATCHED THEN UPDATE SET t.sent_sev = :sev, t.raised_sent = :rs, t.resolved_sent = :rv, t.reopen_seen = :ro, t.reminders = :rm, t.last_sent_at = :ls, t.updated_at = SYSTIMESTAMP
       WHEN NOT MATCHED THEN INSERT (alert_id, sent_sev, raised_sent, resolved_sent, reopen_seen, reminders, last_sent_at) VALUES (:id2, :sev2, :rs2, :rv2, :ro2, :rm2, :ls2)`;
// keeps the state of alerts that stay open a long time (the 30-day retention cleanup must not forget them)
export const KEEP_OPEN_STATE = `UPDATE dbops_admin.ntf_alert_state s SET s.updated_at = SYSTIMESTAMP
       WHERE s.updated_at < SYSTIMESTAMP - 1 AND EXISTS (SELECT 1 FROM dbops_admin.alr_alerts a WHERE a.id = s.alert_id AND a.resolved_at IS NULL)`;

export const INSERT_DELIVERY = `INSERT INTO dbops_admin.ntf_deliveries (event, alert_id, rule_id, channel, dest_id, target, status, error, title)
       VALUES (:ev, :aid, :rid, :ch, :did, :tg, :st, :er, :ti)`;
export const SELECT_DELIVERIES = `SELECT id, sent_at, event, alert_id, rule_id, channel, dest_id, target, status, error, title FROM dbops_admin.ntf_deliveries
       WHERE sent_at >= SYSTIMESTAMP - :d AND (:st IS NULL OR status = :st2) ORDER BY sent_at DESC, id DESC FETCH FIRST 300 ROWS ONLY`;
// the latest result per destination / per email channel (red badge on the page)
export const LAST_RESULTS = `SELECT channel, dest_id, status, error, sent_at FROM (
         SELECT channel, dest_id, status, error, sent_at, ROW_NUMBER() OVER (PARTITION BY channel, NVL(dest_id, 0) ORDER BY sent_at DESC, id DESC) rn
         FROM dbops_admin.ntf_deliveries WHERE sent_at >= SYSTIMESTAMP - 30) WHERE rn = 1`;
