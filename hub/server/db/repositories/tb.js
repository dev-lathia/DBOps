// db/repositories/tb.js — team broadcasts (migration 056, Batch 80). Takes an open connection; never commits or releases.
// Unit tests: server/test/repositories/tb.test.mjs.
import oracledb from 'oracledb';
import * as SQL from '../sql/tb.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);
const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
const outId = () => ({ dir: oracledb.BIND_OUT, type: oracledb.NUMBER });

const bcOf = (r) => ({ id: Number(r[0]), sender: r[1], body: r[2], level: r[3], reply_needed: Number(r[4]) === 1,
  view: r[5] ? { id: r[5], label: r[6] || r[5], entity_type: r[7] || null, entity_id: r[8] == null ? null : Number(r[8]), environment: r[9] || null } : null,
  rcpt_spec: r[10] || '', gchat: Number(r[11]) === 1, sent_at: iso(r[12]), expires_at: iso(r[13]) });

// One broadcast and its recipients (user names, already expanded and de-duplicated). -> the new id
export async function insertBroadcast(conn, b, recipients, days = 7) {
  const r = await conn.execute(SQL.INSERT_BROADCAST, { snd: clip(b.sender, 100), body: clip(b.body, 2000), lvl: b.level === 'IMPORTANT' ? 'IMPORTANT' : 'INFO',
    rn: b.reply_needed ? 1 : 0, vid: b.view ? clip(b.view.id, 100) : null, vlab: b.view ? clip(b.view.label, 200) : null,
    et: b.view && b.view.entity_type ? clip(b.view.entity_type, 10) : null, eid: b.view && b.view.entity_id != null ? Number(b.view.entity_id) : null,
    env: b.view && b.view.environment ? clip(b.view.environment, 20) : null, spec: clip(b.rcpt_spec, 1000), tid: b.template_id == null ? null : Number(b.template_id),
    gc: b.gchat ? 1 : 0, days, id: outId() });
  const id = Number(r.outBinds.id[0]);
  for (const u of recipients) await conn.execute(SQL.INSERT_RECIPIENT, { id, u: clip(u, 100) });
  return id;
}
export async function received(conn, user, all = false) {
  return (await conn.execute(SQL.SELECT_RECEIVED, { u: user, all: all ? 1 : 0 })).rows.map((r) => ({ ...bcOf(r),
    seen_at: iso(r[14]), reply_text: r[15] || null, replied_at: iso(r[16]) }));
}
export async function sent(conn, user, all = false) {
  return (await conn.execute(SQL.SELECT_SENT, { u: user, all: all ? 1 : 0 })).rows.map((r) => ({ ...bcOf(r),
    counts: { all: Number(r[14]), seen: Number(r[15]), replied: Number(r[16]) } }));
}
export async function broadcast(conn, id) { const r = (await conn.execute(SQL.SELECT_BROADCAST, { id })).rows[0]; return r ? bcOf(r) : null; }
export async function recipients(conn, id) {
  return (await conn.execute(SQL.SELECT_RECIPIENTS, { id })).rows.map(([u, seen, text, at]) => ({ user: u, seen_at: iso(seen), reply_text: text || null, replied_at: iso(at) }));
}
export async function isRecipient(conn, id, user) { return Number((await conn.execute(SQL.IS_RECIPIENT, { id, u: user })).rows[0][0]) > 0; }
export async function markSeen(conn, id, user) { return (await conn.execute(SQL.MARK_SEEN, { id, u: user })).rowsAffected || 0; }
export async function setReply(conn, id, user, text) { return (await conn.execute(SQL.SET_REPLY, { id, u: user, t: clip(text, 500) })).rowsAffected || 0; }

const tplOf = ([id, name, body, spec, lvl, rn, gc, so, by, at]) => ({ id: Number(id), name, body, rcpt_spec: spec || '', level: lvl, reply_needed: Number(rn) === 1,
  gchat: Number(gc) === 1, sort_no: Number(so), updated_by: by || null, updated_at: iso(at) });
export async function templates(conn) { return (await conn.execute(SQL.SELECT_TEMPLATES)).rows.map(tplOf); }
const tplBinds = (t, user) => ({ n: clip(t.name, 60), b: clip(t.body, 2000), spec: clip(t.rcpt_spec, 1000) || null, lvl: t.level === 'IMPORTANT' ? 'IMPORTANT' : 'INFO',
  rn: t.reply_needed ? 1 : 0, gc: t.gchat ? 1 : 0, so: Number.isFinite(Number(t.sort_no)) ? Number(t.sort_no) : 100, u: clip(user, 100) });
export async function insertTemplate(conn, t, user) { const r = await conn.execute(SQL.INSERT_TEMPLATE, { ...tplBinds(t, user), id: outId() }); return Number(r.outBinds.id[0]); }
export async function updateTemplate(conn, id, t, user) { return (await conn.execute(SQL.UPDATE_TEMPLATE, { ...tplBinds(t, user), id })).rowsAffected || 0; }
export async function deleteTemplate(conn, id) { return (await conn.execute(SQL.DELETE_TEMPLATE, { id })).rowsAffected || 0; }
