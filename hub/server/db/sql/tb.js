// db/sql/tb.js — SQL catalogue: team broadcasts (migration 056, Batch 80).
// Tables: tb_broadcasts, tb_recipients, tb_templates

const BC_COLS = `b.id, b.sender, b.body, b.lvl, b.reply_needed, b.view_id, b.view_label, b.entity_type, b.entity_id, b.environment,
       b.rcpt_spec, b.gchat, b.sent_at, b.expires_at`;

export const INSERT_BROADCAST = `INSERT INTO dbops_admin.tb_broadcasts (sender, body, lvl, reply_needed, view_id, view_label, entity_type, entity_id, environment,
       rcpt_spec, template_id, gchat, expires_at)
       VALUES (:snd, :body, :lvl, :rn, :vid, :vlab, :et, :eid, :env, :spec, :tid, :gc, SYSTIMESTAMP + NUMTODSINTERVAL(:days, 'DAY'))
       RETURNING id INTO :id`;
export const INSERT_RECIPIENT = `INSERT INTO dbops_admin.tb_recipients (broadcast_id, user_name) VALUES (:id, :u)`;

// What a person received: still in the bell (not expired) — or everything when :all = 1 (the history), newest first.
export const SELECT_RECEIVED = `SELECT ${BC_COLS}, r.seen_at, r.reply_text, r.replied_at
       FROM dbops_admin.tb_broadcasts b JOIN dbops_admin.tb_recipients r ON r.broadcast_id = b.id
       WHERE r.user_name = :u AND (:all = 1 OR b.expires_at > SYSTIMESTAMP)
       ORDER BY b.sent_at DESC FETCH FIRST 200 ROWS ONLY`;
// What a person sent, with how many it reached / saw / answered.
export const SELECT_SENT = `SELECT ${BC_COLS},
       (SELECT COUNT(*) FROM dbops_admin.tb_recipients r WHERE r.broadcast_id = b.id) AS n_all,
       (SELECT COUNT(*) FROM dbops_admin.tb_recipients r WHERE r.broadcast_id = b.id AND r.seen_at IS NOT NULL) AS n_seen,
       (SELECT COUNT(*) FROM dbops_admin.tb_recipients r WHERE r.broadcast_id = b.id AND r.replied_at IS NOT NULL) AS n_replied
       FROM dbops_admin.tb_broadcasts b WHERE b.sender = :u AND (:all = 1 OR b.expires_at > SYSTIMESTAMP)
       ORDER BY b.sent_at DESC FETCH FIRST 200 ROWS ONLY`;
export const SELECT_BROADCAST = `SELECT ${BC_COLS} FROM dbops_admin.tb_broadcasts b WHERE b.id = :id`;
export const SELECT_RECIPIENTS = `SELECT user_name, seen_at, reply_text, replied_at FROM dbops_admin.tb_recipients WHERE broadcast_id = :id ORDER BY user_name`;
export const IS_RECIPIENT = `SELECT COUNT(*) FROM dbops_admin.tb_recipients WHERE broadcast_id = :id AND user_name = :u`;
export const MARK_SEEN = `UPDATE dbops_admin.tb_recipients SET seen_at = NVL(seen_at, SYSTIMESTAMP) WHERE broadcast_id = :id AND user_name = :u`;
export const SET_REPLY = `UPDATE dbops_admin.tb_recipients SET reply_text = :t, replied_at = SYSTIMESTAMP, seen_at = NVL(seen_at, SYSTIMESTAMP)
       WHERE broadcast_id = :id AND user_name = :u`;

const TPL_COLS = `id, name, body, rcpt_spec, lvl, reply_needed, gchat, sort_no, updated_by, updated_at`;
export const SELECT_TEMPLATES = `SELECT ${TPL_COLS} FROM dbops_admin.tb_templates ORDER BY sort_no, UPPER(name)`;
export const INSERT_TEMPLATE = `INSERT INTO dbops_admin.tb_templates (name, body, rcpt_spec, lvl, reply_needed, gchat, sort_no, updated_by)
       VALUES (:n, :b, :spec, :lvl, :rn, :gc, :so, :u) RETURNING id INTO :id`;
export const UPDATE_TEMPLATE = `UPDATE dbops_admin.tb_templates SET name = :n, body = :b, rcpt_spec = :spec, lvl = :lvl, reply_needed = :rn, gchat = :gc,
       sort_no = :so, updated_by = :u, updated_at = SYSTIMESTAMP WHERE id = :id`;
export const DELETE_TEMPLATE = `DELETE FROM dbops_admin.tb_templates WHERE id = :id`;
