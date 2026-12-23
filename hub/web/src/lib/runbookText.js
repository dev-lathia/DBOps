// lib/runbookText.js — Batch 79: the runbook marks, read the SAME way as the hub (server/lib/runbooks.js runbookBlocks), so the
// editor's live preview shows exactly what the alert panel and the emails will show. web/test/knowledge.test.mjs checks that both agree.
//     # Heading      1. A step (or "- A step")      $ a command (belongs to the step above)      ! A caution      anything else: a paragraph
export function runbookBlocks(body) {
  const out = []; let n = 0; let last = null;
  for (const raw of String(body || '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { last = last && last.type === 'step' ? last : null; continue; }
    let m;
    if ((m = /^\s*\$\s?(.*)$/.exec(line))) {
      if (last && last.type === 'step') last.code.push(m[1]);
      else if (last && last.type === 'code') last.lines.push(m[1]);
      else { last = { type: 'code', lines: [m[1]] }; out.push(last); }
      continue;
    }
    if ((m = /^\s*#{1,3}\s+(.*)$/.exec(line))) { last = { type: 'heading', text: m[1].trim() }; out.push(last); n = 0; continue; }
    if ((m = /^\s*(?:\d{1,2}[.)]|[-*•])\s+(.*)$/.exec(line))) { last = { type: 'step', n: ++n, text: m[1].trim(), code: [] }; out.push(last); continue; }
    if ((m = /^\s*!\s*(.*)$/.exec(line))) { last = { type: 'caution', text: m[1].trim() }; out.push(last); continue; }
    if (last && last.type === 'step' && /^\s{2,}\S/.test(raw)) { last.text += ' ' + line.trim(); continue; }   // an indented line continues the step
    last = { type: 'text', text: line.trim() }; out.push(last);
  }
  return out;
}
// The same "looks like a secret" check as the hub, so the editor can warn before saving (the hub refuses anyway).
const SECRET_RES = [
  /\b(pass(word|wd)?|pwd|secret|token|api[_-]?key|private[_-]?key)\s*[:=]\s*\S{3,}/i,     // password=..., token: ...
  /\bidentified\s+by\s+(?!values\b)("[^"]+"|\S+)/i,                                     // ALTER USER x IDENTIFIED BY secret
  /[a-z][\w+.-]*\/[^\s/@]+@[\w.-]+(:\d+)?\/\w+/i,                                         // user/password@host:port/service
  /chat\.googleapis\.com\/v1\/spaces\/[^\s]+key=/i, /hooks\.slack\.com\/services\//i, /outlook\.office\.com\/webhook/i,   // webhook addresses
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];
export function looksSecret(s) {
  const t = String(s || '');
  return SECRET_RES.some((re) => re.test(t));
}
const placeholderOnly = (s) => /identified\s+by\s+<[^>]+>/i.test(s);
export const textLooksSecret = (body) => looksSecret(String(body || '').split(/\r?\n/).filter((l) => !placeholderOnly(l)).join('\n'));
