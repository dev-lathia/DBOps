// lib/broadcasts.js — Batch 80 (feature plan §13): the rules of "Tell the team". Pure (no database, no network); unit tests in
// server/test/broadcasts/broadcasts.test.mjs. The web's composer uses the same mention rules (web/src/lib/broadcastText.js; a test
// keeps the two equal), so "Reaches 7 people" on screen is what the hub sends.
//
// Who gets it is written IN the message with @:  @ravi (a DBOps user) · @prod-dbas (a notification group, by its name in lower case
// with spaces as "-") · @all (every active user). A name that is both a user and a group means the user.
import { looksSecret } from './runbooks.js';

export const LEVELS = ['INFO', 'IMPORTANT'];
export const BODY_MAX = 2000;
export const REPLY_MAX = 500;
export const EXPIRE_DAYS = 7;

const MENTION_RE = /(^|[^\w@.])@([A-Za-z0-9][\w.-]*)/g;
export const slug = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');

// The @tokens in a text, lower case, once each, in order. A trailing "." or "-" (end of a sentence) is not part of the name.
export function mentionsIn(text) {
  const out = []; const seen = new Set(); let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(String(text || '')))) { const t = m[2].replace(/[.-]+$/, '').toLowerCase(); if (t && !seen.has(t)) { seen.add(t); out.push(t); } }
  return out;
}
// The text without its @tokens (to check there is a message at all).
export const withoutMentions = (text) => String(text || '').replace(MENTION_RE, '$1').replace(/\s+/g, ' ').trim();

// Expand the mentions to people. users = [{ name, email, status }], groups = [{ name, members: [{ member_type, email, dest_id }] }].
// -> { people: [names], targets: [{ token, type: 'user'|'group'|'all', label, count }], unknown: [tokens], chatDests: [dest ids] }
// The sender is never among the people (they see it under "Sent").
export function resolveRecipients(tokens, users, groups, sender) {
  const active = (users || []).filter((u) => !u.status || u.status === 'ACTIVE');
  const byName = new Map(active.map((u) => [String(u.name).toLowerCase(), u]));
  const byEmail = new Map(active.filter((u) => u.email).map((u) => [String(u.email).toLowerCase(), u]));
  const bySlug = new Map((groups || []).map((g) => [slug(g.name), g]));
  const me = String(sender || '').toLowerCase();
  const people = new Set(); const targets = []; const unknown = []; const chat = new Set();
  const add = (u) => { if (u && String(u.name).toLowerCase() !== me) people.add(u.name); };
  for (const t of tokens || []) {
    if (t === 'all') { active.forEach(add); targets.push({ token: t, type: 'all', label: 'everyone', count: active.filter((u) => String(u.name).toLowerCase() !== me).length }); continue; }
    const u = byName.get(t);
    if (u) { add(u); targets.push({ token: t, type: 'user', label: u.name, count: String(u.name).toLowerCase() === me ? 0 : 1 }); continue; }
    const g = bySlug.get(t);
    if (g) {
      const mem = (g.members || []).filter((x) => x.member_type === 'EMAIL').map((x) => byEmail.get(String(x.email || '').toLowerCase())).filter(Boolean);
      mem.forEach(add);
      (g.members || []).filter((x) => x.member_type === 'DEST' && x.dest_id != null).forEach((x) => chat.add(x.dest_id));
      targets.push({ token: t, type: 'group', label: g.name, count: mem.filter((x) => String(x.name).toLowerCase() !== me).length,
        chat: (g.members || []).filter((x) => x.member_type === 'DEST').length });
      continue;
    }
    unknown.push(t);
  }
  return { people: [...people].sort((a, b) => a.localeCompare(b)), targets, unknown, chatDests: [...chat] };
}

// The page the message was sent from, as the hub keeps it (anything else from the browser is dropped).
export function cleanView(v, environments) {
  if (!v || typeof v !== 'object' || !v.id) return null;
  const et = v.entity_type === 'DATABASE' || v.entity_type === 'SERVER' ? v.entity_type : null;
  const eid = et && Number.isInteger(Number(v.entity_id)) ? Number(v.entity_id) : null;
  const env = et && (environments || []).includes(v.environment) ? v.environment : null;
  const path = typeof v.path === 'string' && /^\/[\w\-/.]*$/.test(v.path) && v.path.length <= 200 ? v.path : null;   // for the Chat link only
  return { id: String(v.id).slice(0, 100), label: String(v.label || v.id).slice(0, 200), entity_type: et, entity_id: eid, environment: env, path };
}

// Check a broadcast before it is sent. -> { ok: true, value } | { ok: false, error }
export function validateBroadcast(b, ctx) {
  const body = String((b && b.body) || '').replace(/\r\n/g, '\n').trim();
  if (!withoutMentions(body)) return { ok: false, error: 'Write the message (more than the @ names).' };
  if (body.length > BODY_MAX) return { ok: false, error: `The message is too long (${body.length} of ${BODY_MAX} characters).` };
  if (looksSecret(body)) return { ok: false, error: 'This looks like a password, a key or a webhook address — DBOps will not send it. Write a placeholder instead.' };
  const level = String((b && b.level) || 'INFO').toUpperCase();
  if (!LEVELS.includes(level)) return { ok: false, error: 'Level must be Info or Important.' };
  const r = resolveRecipients(mentionsIn(body), ctx.users, ctx.groups, ctx.sender);
  if (r.unknown.length) return { ok: false, error: `Nobody is called ${r.unknown.map((t) => '@' + t).join(', ')} — pick a person or a group from the list.` };
  if (!r.targets.length) return { ok: false, error: 'Say who gets it: @name, @group or @all.' };
  if (!r.people.length && !(b.gchat && r.chatDests.length)) return { ok: false, error: 'Nobody would get it (only you are in the list).' };
  return { ok: true, value: { body, level, reply_needed: !!(b && b.reply_needed), gchat: !!(b && b.gchat) && r.chatDests.length > 0,
    view: cleanView(b && b.view, ctx.environments), rcpt_spec: r.targets.map((t) => '@' + t.token).join(' '),
    template_id: b && Number.isInteger(Number(b.template_id)) && b.template_id != null ? Number(b.template_id) : null, recipients: r } };
}
export function validateReply(text) {
  const t = String(text || '').trim();
  if (!t) return { ok: false, error: 'Write a short reply.' };
  if (t.length > REPLY_MAX) return { ok: false, error: `The reply is too long (${t.length} of ${REPLY_MAX} characters).` };
  if (looksSecret(t)) return { ok: false, error: 'This looks like a password, a key or a webhook address — DBOps will not keep it.' };
  return { ok: true, value: t };
}
export function validateTemplate(t) {
  const name = String((t && t.name) || '').trim();
  if (!name || name.length > 60) return { ok: false, error: 'A template needs a name (up to 60 characters).' };
  const body = String((t && t.body) || '').replace(/\r\n/g, '\n').trim();
  if (!body || body.length > BODY_MAX) return { ok: false, error: `The text is needed (up to ${BODY_MAX} characters).` };
  if (looksSecret(body)) return { ok: false, error: 'This looks like a password, a key or a webhook address — write a placeholder such as <password>.' };
  const spec = mentionsIn(t.rcpt_spec || '').map((x) => '@' + x).join(' ');
  return { ok: true, value: { name, body, rcpt_spec: spec, level: String(t.level || '').toUpperCase() === 'IMPORTANT' ? 'IMPORTANT' : 'INFO',
    reply_needed: !!t.reply_needed, gchat: !!t.gchat, sort_no: Number.isFinite(Number(t.sort_no)) ? Number(t.sort_no) : 100 } };
}

// May this person open the page the message links to? (only a label on the link; the page itself still checks)
export function viewAccess(view, user) {
  if (!view || !view.environment) return true;
  const envs = (user && user.envs) || [];
  return envs.includes('ALL') || envs.includes(view.environment);
}

// The Google Chat card (cardsV2) of a broadcast. No address is ever put in it except DBOps' own link.
export function chatCardFor(b, sender, base) {
  const link = base ? String(base).replace(/\/+$/, '') + ((b.view && b.view.path) || '/') : null;
  const head = (b.level === 'IMPORTANT' ? '[IMPORTANT] ' : '') + 'Message from ' + sender;
  const widgets = [{ textParagraph: { text: escapeChat(b.body).replace(/\n/g, '<br>') } }];
  if (b.view) widgets.push({ decoratedText: { topLabel: 'Sent from', text: escapeChat(b.view.label) } });
  if (b.reply_needed) widgets.push({ textParagraph: { text: '<i>A reply is asked for — answer in DBOps.</i>' } });
  if (link) widgets.push({ buttonList: { buttons: [{ text: 'Open in DBOps', onClick: { openLink: { url: link } } }] } });
  return { text: head, cardsV2: [{ cardId: 'dbops-broadcast', card: { header: { title: head, subtitle: 'DBOps · team broadcast' }, sections: [{ widgets }] } }] };
}
const escapeChat = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
