// lib/broadcastText.js — Batch 80: the @ rules of "Tell the team", the same as the hub's server/lib/broadcasts.js (a test keeps
// mentionsIn / withoutMentions / slug equal), plus what the composer needs on screen: who a text reaches, and the word being typed.
const MENTION_RE = /(^|[^\w@.])@([A-Za-z0-9][\w.-]*)/g;
export const slug = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
export function mentionsIn(text) {
  const out = []; const seen = new Set(); let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(String(text || '')))) { const t = m[2].replace(/[.-]+$/, '').toLowerCase(); if (t && !seen.has(t)) { seen.add(t); out.push(t); } }
  return out;
}
export const withoutMentions = (text) => String(text || '').replace(MENTION_RE, '$1').replace(/\s+/g, ' ').trim();

// Who the text reaches, from GET /api/broadcasts/directory. -> { people: [names], chat: n, targets: [{ token, type, label, count }], unknown: [tokens] }
export function reachOf(text, dir) {
  const d = dir || {}; const people = new Set(); const targets = []; const unknown = []; let chat = 0;
  const users = new Map((d.people || []).map((p) => [String(p.name).toLowerCase(), p.name]));
  const groups = new Map((d.groups || []).map((g) => [g.token, g]));
  const me = String(d.me || '').toLowerCase();
  for (const t of mentionsIn(text)) {
    if (t === 'all') { (d.people || []).forEach((p) => people.add(p.name)); targets.push({ token: t, type: 'all', label: 'everyone', count: (d.people || []).length }); continue; }
    if (users.has(t)) { people.add(users.get(t)); targets.push({ token: t, type: 'user', label: users.get(t), count: 1 }); continue; }
    if (t === me) { targets.push({ token: t, type: 'user', label: d.me, count: 0 }); continue; }
    if (groups.has(t)) { const g = groups.get(t); g.people.forEach((p) => people.add(p)); chat += g.chat || 0; targets.push({ token: t, type: 'group', label: g.name, count: g.people.length, chat: g.chat || 0 }); continue; }
    unknown.push(t);
  }
  return { people: [...people].sort((a, b) => a.localeCompare(b)), chat, targets, unknown };
}

// The @word being typed at the caret (for the suggestion list): { start, query } or null.
export function mentionAt(text, caret) {
  const before = String(text || '').slice(0, caret);
  const m = /(^|[^\w@.])@([\w.-]*)$/.exec(before);
  return m ? { start: before.length - m[2].length - 1, query: m[2].toLowerCase() } : null;
}
// Suggestions for a query: everyone, then groups, then people whose name starts with it (then contains it). Up to 7.
export function suggestions(query, dir) {
  const q = String(query || '').toLowerCase(); const d = dir || {};
  const all = [{ token: 'all', type: 'all', label: 'everyone', sub: (d.people || []).length + ' people' },
    ...(d.groups || []).map((g) => ({ token: g.token, type: 'group', label: g.name, sub: g.people.length + (g.people.length === 1 ? ' person' : ' people') + (g.chat ? ' · Chat' : '') })),
    ...(d.people || []).map((p) => ({ token: String(p.name).toLowerCase(), type: 'user', label: p.name, sub: 'person' }))];
  const starts = all.filter((x) => x.token.startsWith(q) || x.label.toLowerCase().startsWith(q));
  const has = all.filter((x) => !starts.includes(x) && (x.token.includes(q) || x.label.toLowerCase().includes(q)));
  return [...starts, ...has].slice(0, 7);
}
// Put "@token " in place of the @word being typed. -> { text, caret }
export function insertMention(text, at, token) {
  const s = String(text || ''); const end = at.start + 1 + at.query.length;
  const after = s.slice(end).replace(/^[\w.-]*/, '');
  const ins = '@' + token + ' ';
  return { text: s.slice(0, at.start) + ins + after.replace(/^ /, ''), caret: at.start + ins.length };
}
// The text cut into parts for display, with the @mentions marked: [{ text, mention? }]
export function textParts(text) {
  const s = String(text || ''); const out = []; let last = 0; let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(s))) {
    const start = m.index + m[1].length; const tok = m[2].replace(/[.-]+$/, ''); const end = start + 1 + tok.length;
    if (start > last) out.push({ text: s.slice(last, start) });
    out.push({ text: s.slice(start, end), mention: tok.toLowerCase() }); last = end; MENTION_RE.lastIndex = end;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}
