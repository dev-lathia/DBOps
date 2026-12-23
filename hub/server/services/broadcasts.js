// services/broadcasts.js — Batch 80 (feature plan §13): team broadcasts — "Tell the team" from the page you are on (migration 056).
//   * Everyone may send to anyone (TB1): @name, @group (a notification group: its DBOps users by e-mail), @all; Info or Important;
//     optionally "reply needed"; optionally also to the Google Chat spaces of the @groups (TB3).
//   * Each person clicks "Seen" or writes a short reply; the sender sees who did. Out of the bell and banner after 7 days (TB4),
//     kept in the history. A person sees only what they sent or received.
//   * Templates (TB_TEMPLATES) fill a message in one click; admins (manage.settings) edit them.
// Before migration 056 the reads answer { ready: false } and the writes 409 "apply migration 056 first".
import { getPool } from '../db/pool.js';
import * as tbRepo from '../db/repositories/tb.js';
import * as secRepo from '../db/repositories/sec.js';
import { ENVIRONMENTS } from '../config/constants.js';
import { EXPIRE_DAYS, chatCardFor, resolveRecipients, slug, validateBroadcast, validateReply, validateTemplate, viewAccess } from '../lib/broadcasts.js';
import { notifyConfig, reportLinkBase, sendChatCards } from './notifyOut.js';

const notMigrated = (e) => /ORA-00942|ORA-00904/.test(String(e && e.message));
const err = (msg, status) => Object.assign(new Error(msg), { status });
const who = (user) => String((user && (user.username || user.name || user.userId)) || 'unknown').slice(0, 100);
const need056 = () => err('apply migration 056 first (team broadcasts)', 409);
async function withConn(fn) { const conn = await (await getPool()).getConnection(); try { return await fn(conn); } finally { conn.release(); } }
async function write(fn) {
  return withConn(async (conn) => { try { const r = await fn(conn); await conn.commit(); return r; } catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } if (notMigrated(e)) throw need056(); throw e; } });
}
async function read(fn, empty) { try { return await withConn(fn); } catch (e) { if (notMigrated(e)) return { ...empty, ready: false }; throw e; } }

// The people and groups the composer may @mention (names only — no e-mail address leaves the hub), plus the templates.
async function people() {
  const users = await withConn((conn) => secRepo.listUsers(conn));
  const cfg = await notifyConfig().catch(() => ({ ready: false }));
  return { users, groups: cfg && cfg.ready ? cfg.groups : [], cfg };
}
export async function directory(user) {
  const { users, groups, cfg } = await people();
  const me = who(user);
  const active = users.filter((u) => u.status === 'ACTIVE');
  let templates = []; let ready = true;
  try { templates = await withConn((conn) => tbRepo.templates(conn)); } catch (e) { if (notMigrated(e)) ready = false; else throw e; }
  const dests = new Map(((cfg && cfg.dests) || []).map((d) => [d.id, d]));
  return { ready, me, expire_days: EXPIRE_DAYS,
    people: active.filter((u) => u.name !== me).map((u) => ({ name: u.name })),
    groups: groups.map((g) => { const r = resolveRecipients([slug(g.name)], users, [g], me);
      return { token: slug(g.name), name: g.name, people: r.people, chat: (g.members || []).filter((m) => m.member_type === 'DEST' && dests.get(m.dest_id) && dests.get(m.dest_id).active && dests.get(m.dest_id).dtype === 'GCHAT').length }; }),
    all: active.filter((u) => u.name !== me).length, templates };
}

// Send one broadcast. -> { ok, id, reached, chat: { sent, failed, errors } }
export async function sendBroadcast(b, user) {
  const { users, groups, cfg } = await people();
  const v = validateBroadcast(b || {}, { users, groups, sender: who(user), environments: ENVIRONMENTS });
  if (!v.ok) throw err(v.error, 400);
  const val = v.value;
  const id = await write((conn) => tbRepo.insertBroadcast(conn, { ...val, sender: who(user) }, val.recipients.people, EXPIRE_DAYS));
  let chat = { sent: 0, failed: 0, errors: [] };
  if (val.gchat && cfg && cfg.ready) chat = await sendChatCards(val.recipients.chatDests, chatCardFor(val, who(user), reportLinkBase(cfg)), 'Broadcast from ' + who(user), cfg);
  return { ok: true, id, reached: val.recipients.people.length, chat };
}

// The bell and the banner: what this person received (not expired) and what they sent (not expired).
export async function inbox(user) {
  return read(async (conn) => {
    const me = who(user);
    const rec = (await tbRepo.received(conn, me)).map((x) => ({ ...x, view_ok: viewAccess(x.view, user) }));
    const sent = await tbRepo.sent(conn, me);
    return { ready: true, me, received: rec, sent, unseen: rec.filter((x) => !x.seen_at && !x.replied_at).length,
      important: rec.filter((x) => x.level === 'IMPORTANT' && !x.seen_at && !x.replied_at).map((x) => x.id) };
  }, { received: [], sent: [], unseen: 0, important: [] });
}
// The history: everything this person sent or received, newest first; q = words to find (in the text, sender, page or names).
export async function history(user, q) {
  return read(async (conn) => {
    const me = who(user);
    const rec = (await tbRepo.received(conn, me, true)).map((x) => ({ ...x, box: 'received', view_ok: viewAccess(x.view, user) }));
    const snt = (await tbRepo.sent(conn, me, true)).map((x) => ({ ...x, box: 'sent', view_ok: true }));
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    const hit = (x) => words.every((w) => [x.body, x.sender, x.view && x.view.label, x.rcpt_spec].join(' ').toLowerCase().includes(w));
    const items = [...rec, ...snt].filter(hit).sort((a, b) => String(b.sent_at).localeCompare(String(a.sent_at))).slice(0, 300);
    return { ready: true, me, items };
  }, { items: [] });
}
// One broadcast with everyone it reached — for its sender and its recipients only.
export async function broadcastDetail(id, user) {
  const n = Number(id); if (!Number.isInteger(n) || n <= 0) throw err('broadcast id required', 400);
  return withConn(async (conn) => {
    let b; try { b = await tbRepo.broadcast(conn, n); } catch (e) { if (notMigrated(e)) throw need056(); throw e; }
    const me = who(user);
    if (!b || (b.sender !== me && !(await tbRepo.isRecipient(conn, n, me)))) throw err('no such broadcast', 404);
    return { broadcast: { ...b, view_ok: viewAccess(b.view, user) }, recipients: await tbRepo.recipients(conn, n), me };
  });
}
export async function markSeen(id, user) {
  const n = Number(id); if (!Number.isInteger(n) || n <= 0) throw err('broadcast id required', 400);
  const done = await write((conn) => tbRepo.markSeen(conn, n, who(user)));
  if (!done) throw err('no such broadcast for you', 404);
  return broadcastDetail(n, user);
}
export async function reply(id, text, user) {
  const n = Number(id); if (!Number.isInteger(n) || n <= 0) throw err('broadcast id required', 400);
  const v = validateReply(text); if (!v.ok) throw err(v.error, 400);
  const done = await write((conn) => tbRepo.setReply(conn, n, who(user), v.value));
  if (!done) throw err('no such broadcast for you', 404);
  return broadcastDetail(n, user);
}

// ---- templates (admins)
export async function listTemplates() { return read(async (conn) => ({ ready: true, templates: await tbRepo.templates(conn) }), { templates: [] }); }
export async function saveTemplate(id, t, user) {
  const v = validateTemplate(t || {}); if (!v.ok) throw err(v.error, 400);
  try {
    const nid = await write(async (conn) => {
      if (id == null) return tbRepo.insertTemplate(conn, v.value, who(user));
      const n = await tbRepo.updateTemplate(conn, Number(id), v.value, who(user)); if (!n) throw err('no such template', 404); return Number(id);
    });
    return { ok: true, id: nid, ...(await listTemplates()) };
  } catch (e) { if (/ORA-00001/.test(String(e.message))) throw err('A template with this name exists already.', 409); throw e; }
}
export async function deleteTemplate(id, user) {   // eslint-disable-line no-unused-vars
  const n = await write((conn) => tbRepo.deleteTemplate(conn, Number(id)));
  if (!n) throw err('no such template', 404);
  return { ok: true, ...(await listTemplates()) };
}

