// lib/oraIgnore.js — Batch 78b (feature plan D13): the pure rules of the ORA ignore-list editor.
// No database, no clock. Unit tests: test/alerts/oraIgnore.test.mjs.
//   * The database table (the team's ORA_ERROR_IGNORE_LIST) stays the one source of truth: DBOps only sends CHANGES to it, through the agent.
//   * A rule is identified by its code AND its role (ORA-12008 COMMON and ORA-12008 STANDBY are two rules), exactly like the table.
//   * Only two kinds of change exist, both safe to repeat: "set" (add the rule, or update its on/off state and note) and "del" (remove it
//     if it is there). So a stale DBOps copy, a retry or two people at once can never duplicate a row or fail half-way.
//   * "Make the same as <database>" = the changes that turn a target's rules into the source's (set what differs, del what is extra).

export const ROLES = ['COMMON', 'PRIMARY', 'STANDBY'];
// The table stores literal prefixes (the v4 script and the agent match "code followed by a non-digit"): ORA-0, TNS-12535, ORA-12008 …
export const CODE_RE = /^(ORA|TNS|UDE|EXP)-[0-9]{1,5}$/;
export const INFO_MAX = 200;
export const MAX_CHANGES = 200;
// What the agent accepts in one write (the action's `changes` parameter): keep in step with scripts/ora_ignore_write.py
export const CHANGES_MAX_CHARS = 30000;

const bad = (m) => Object.assign(new Error(m), { status: 400 });
export const ruleKey = (r) => String(r.code).toUpperCase() + '|' + String(r.role).toUpperCase();

// A note may hold any printable text except control characters (it goes into the table's ERROR_INFO column).
export function cleanInfo(v) {
  if (v == null) return null;
  const t = String(v).replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (t.length > INFO_MAX) throw bad('a note can be at most ' + INFO_MAX + ' characters');
  return t;
}
export function cleanCode(v) {
  const t = String(v == null ? '' : v).trim().toUpperCase();
  if (!CODE_RE.test(t)) throw bad('"' + String(v).slice(0, 30) + '" is not an error code (ORA-, TNS-, UDE- or EXP- and digits, e.g. ORA-12008 or ORA-0)');
  return t;
}
export function cleanRole(v) {
  const t = String(v == null ? '' : v).trim().toUpperCase();
  if (!ROLES.includes(t)) throw bad('role must be COMMON, PRIMARY or STANDBY');
  return t;
}

// changes = [{ op: 'set', code, role, enabled, info } | { op: 'del', code, role }] -> the cleaned list; the last change to a rule wins.
export function validateChanges(list) {
  if (!Array.isArray(list) || !list.length) throw bad('no changes');
  if (list.length > MAX_CHANGES) throw bad('at most ' + MAX_CHANGES + ' changes at once');
  const byKey = new Map();
  for (const x of list) {
    if (!x || typeof x !== 'object') throw bad('a change must be an object');
    const op = x.op === 'del' ? 'del' : x.op === 'set' ? 'set' : null;
    if (!op) throw bad('a change is "set" or "del"');
    const code = cleanCode(x.code), role = cleanRole(x.role);
    const c = op === 'set' ? { op, code, role, enabled: x.enabled !== false, info: cleanInfo(x.info) } : { op, code, role };
    byKey.delete(ruleKey(c)); byKey.set(ruleKey(c), c);
  }
  return [...byKey.values()];
}

// The agent parameter: one compact line, ["s"|"d", code, role, "Y"|"N", info] per change (no newline, no control character).
export function encodeChanges(changes) {
  const out = JSON.stringify(changes.map((c) => (c.op === 'del' ? ['d', c.code, c.role] : ['s', c.code, c.role, c.enabled ? 'Y' : 'N', c.info || ''])));
  if (out.length > CHANGES_MAX_CHARS) throw bad('too many changes for one write (' + out.length + ' characters; the limit is ' + CHANGES_MAX_CHARS + ')');
  return out;
}

const normRule = (r) => ({ code: String(r.code || '').toUpperCase(), role: String(r.role || '').toUpperCase(), enabled: !!r.enabled, info: r.info == null || r.info === '' ? null : String(r.info) });

// What a table will hold after the changes (the preview, and the hub's copy until the agent's re-read arrives).
export function applyChanges(rules, changes) {
  const m = new Map((rules || []).map((r) => [ruleKey(r), normRule(r)]));
  for (const c of changes) {
    if (c.op === 'del') m.delete(ruleKey(c));
    else m.set(ruleKey(c), { code: c.code, role: c.role, enabled: c.enabled, info: c.info || null });
  }
  return sortRules([...m.values()]);
}
export const sortRules = (rules) => [...rules].sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.code.localeCompare(b.code, 'en', { numeric: true }));

// The changes that make `target` hold the same rules as `source` (on/off state and note included). Empty = already the same.
export function diffToMatch(source, target) {
  const want = new Map((source || []).map((r) => [ruleKey(r), normRule(r)]));
  const have = new Map((target || []).map((r) => [ruleKey(r), normRule(r)]));
  const out = [];
  for (const [k, r] of want) {
    const h = have.get(k);
    if (!h || h.enabled !== r.enabled || (h.info || null) !== (r.info || null)) out.push({ op: 'set', code: r.code, role: r.role, enabled: r.enabled, info: r.info });
  }
  for (const [k, r] of have) if (!want.has(k)) out.push({ op: 'del', code: r.code, role: r.role });
  return out;
}
// Words for one database's plan: "2 added, 1 changed, 1 removed" (against the rules DBOps last read from it).
export function summarize(changes, before) {
  const have = new Map((before || []).map((r) => [ruleKey(r), normRule(r)]));
  let add = 0, upd = 0, del = 0;
  for (const c of changes) {
    const h = have.get(ruleKey(c));
    if (c.op === 'del') { if (h) del++; } else if (!h) add++; else if (h.enabled !== c.enabled || (h.info || null) !== (c.info || null)) upd++;
  }
  const parts = [add && add + ' added', upd && upd + ' changed', del && del + ' removed'].filter(Boolean);
  return { add, upd, del, n: add + upd + del, text: parts.length ? parts.join(', ') : 'already the same' };
}

// The "All databases" view: every rule (code + role) and where it is.
//   dbs = [{ id, name, env, editable, rules: [...] | null }]  (rules null = DBOps has not read this database's table)
//   -> [{ code, role, have: [{ id, name, enabled, info }], missing: [{ id, name }], off: [names], notes: n, total }]
export function compareRules(dbs) {
  const known = (dbs || []).filter((d) => Array.isArray(d.rules));
  const m = new Map();
  for (const d of known) for (const r0 of d.rules) {
    const r = normRule(r0); const k = ruleKey(r);
    if (!m.has(k)) m.set(k, { code: r.code, role: r.role, have: [] });
    m.get(k).have.push({ id: d.id, name: d.name, enabled: r.enabled, info: r.info });
  }
  const rows = [...m.values()].map((x) => {
    const ids = new Set(x.have.map((h) => h.id));
    const missing = known.filter((d) => !ids.has(d.id)).map((d) => ({ id: d.id, name: d.name }));
    const off = x.have.filter((h) => !h.enabled).map((h) => h.name);
    const notes = new Set(x.have.map((h) => h.info || '')).size;
    return { code: x.code, role: x.role, have: x.have, missing, off, notes, total: known.length };
  });
  return sortRules(rows);
}
// One line for a compare row: "8 of 10 · missing on APPDB4, APPDB7 · off on APPDB2"
export function compareLine(row) {
  const parts = [row.have.length + ' of ' + row.total];
  if (row.missing.length) parts.push('missing on ' + row.missing.slice(0, 4).map((d) => d.name).join(', ') + (row.missing.length > 4 ? ' +' + (row.missing.length - 4) : ''));
  if (row.off.length) parts.push('off on ' + row.off.slice(0, 4).join(', ') + (row.off.length > 4 ? ' +' + (row.off.length - 4) : ''));
  if (row.notes > 1) parts.push(row.notes + ' different notes');
  return parts.join(' · ');
}

// Where a database's list can be written: only its OWN table (the log-table registry knows it), and only while the database is
// open read-write (a mounted or read-only standby cannot be written; it uses its primary's list, so the primary is the one to change).
//   d = { ownTable: 'OWNER.TABLE' | null, role, rulesFrom } -> { ok, why }
export function writable(d) {
  if (!d.ownTable) return { ok: false, why: String(d.rulesFrom || '').startsWith('hub:') ? 'uses ' + String(d.rulesFrom).slice(4) + "'s list" : 'no ignore table found on this database' };
  if (/STANDBY/i.test(String(d.role || ''))) return { ok: false, why: 'standby: change the primary' };
  return { ok: true, why: null };
}
// PROD targets need the deliberate human step (decision 2026-10-25): the UI's PRODUCTION acknowledgement + typed word.
export const isProd = (env) => /^PROD/i.test(String(env || ''));
export function prodWord(targets) {
  const prod = targets.filter((t) => isProd(t.env));
  return prod.length === 0 ? null : prod.length === 1 ? prod[0].name : 'PROD';
}
