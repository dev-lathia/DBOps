// lib/oraIgnore.js — Batch 78b (feature plan D13): the ORA ignore-list editor's rules, in the browser. The same meaning as the hub's
// server/lib/oraIgnore.js (which re-checks everything): a rule = code + role; a change is "set" (add / update) or "del"; the last change
// to a rule wins. Used to preview what each database will hold before anything is sent. Tests: web/test/oraIgnore.test.mjs.
export const ROLES = ['COMMON', 'PRIMARY', 'STANDBY'];
export const ROLE_WORDS = { COMMON: 'every database', PRIMARY: 'primaries only', STANDBY: 'standbys only' };
export const CODE_RE = /^(ORA|TNS|UDE|EXP)-[0-9]{1,5}$/;
export const INFO_MAX = 200;
export const ruleKey = (r) => String(r.code).toUpperCase() + '|' + String(r.role).toUpperCase();
const norm = (r) => ({ code: String(r.code || '').toUpperCase(), role: String(r.role || '').toUpperCase(), enabled: !!r.enabled, info: r.info == null || r.info === '' ? null : String(r.info) });

// What a person typed -> a code, or an error sentence. "ora 12008", "ora-12008 " and "ORA-12008" are the same code.
export function readCode(text) {
  const t = String(text || '').trim().toUpperCase().replace(/^(ORA|TNS|UDE|EXP)[\s_]*-?\s*/, (m, p) => p + '-');
  if (!t) return { error: 'Type an error code, e.g. ORA-12008' };
  if (!CODE_RE.test(t)) return { error: 'An error code is ORA-, TNS-, UDE- or EXP- and digits (ORA-0 matches every ORA-0…)' };
  return { code: t };
}
export function cleanNote(text) { const t = String(text || '').replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim(); return t ? t.slice(0, INFO_MAX) : null; }

// Add a change to the pending list (the last change to a rule replaces an earlier one).
export function pushChange(list, ch) { const k = ruleKey(ch); return [...list.filter((x) => ruleKey(x) !== k), ch]; }
export function dropChange(list, key) { return list.filter((x) => ruleKey(x) !== key); }

export const sortRules = (rules) => [...rules].sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.code.localeCompare(b.code, 'en', { numeric: true }));
export function applyChanges(rules, changes) {
  const m = new Map((rules || []).map((r) => [ruleKey(r), norm(r)]));
  for (const c of changes) { if (c.op === 'del') m.delete(ruleKey(c)); else m.set(ruleKey(c), { code: c.code, role: c.role, enabled: c.enabled, info: c.info || null }); }
  return sortRules([...m.values()]);
}
export function diffToMatch(source, target) {
  const want = new Map((source || []).map((r) => [ruleKey(r), norm(r)])); const have = new Map((target || []).map((r) => [ruleKey(r), norm(r)]));
  const out = [];
  for (const [k, r] of want) { const h = have.get(k); if (!h || h.enabled !== r.enabled || (h.info || null) !== (r.info || null)) out.push({ op: 'set', code: r.code, role: r.role, enabled: r.enabled, info: r.info }); }
  for (const [k, r] of have) if (!want.has(k)) out.push({ op: 'del', code: r.code, role: r.role });
  return out;
}
// Against a database's current rules: how many rules each change really adds / changes / removes ("no change" = already so).
export function summarize(changes, before) {
  const have = new Map((before || []).map((r) => [ruleKey(r), norm(r)]));
  let add = 0, upd = 0, del = 0;
  for (const c of changes) {
    const h = have.get(ruleKey(c));
    if (c.op === 'del') { if (h) del++; } else if (!h) add++; else if (h.enabled !== c.enabled || (h.info || null) !== (c.info || null)) upd++;
  }
  const parts = [add && add + ' added', upd && upd + ' changed', del && del + ' removed'].filter(Boolean);
  return { add, upd, del, n: add + upd + del, text: parts.length ? parts.join(', ') : 'already the same' };
}
// How a rule row looks in the editor: unchanged / added / changed / removed (against the database's rules).
export function rowState(rule, changes) {
  const c = changes.find((x) => ruleKey(x) === ruleKey(rule));
  if (!c) return { state: 'same', rule };
  if (c.op === 'del') return { state: 'removed', rule };
  return { state: 'changed', rule: { ...rule, enabled: c.enabled, info: c.info } };
}
export const isProd = (env) => /^PROD/i.test(String(env || ''));
export function prodWord(targets) { const p = targets.filter((t) => isProd(t.env)); return p.length === 0 ? null : p.length === 1 ? p[0].name : 'PROD'; }
