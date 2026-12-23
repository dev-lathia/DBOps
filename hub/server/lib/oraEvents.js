// lib/oraEvents.js — Batch 78 (feature plan 1.1 kind B, 1.3 way 5, D13): the pure rules for what the agent reads from an alert log.
// No database, no clock of its own (callers pass `now`). Unit tests: test/alerts/oraEvents.test.mjs.
//   * an ORA- / TNS- / UDE- / EXP- error group -> one event alert (kind B) per database and error code while it is open; repeats add
//     to its count instead of opening another (ORA-01555 × 7);
//   * how bad a code is (a short list of codes that mean real trouble is critical; other ORA- errors warn; TNS / UDE / EXP are info);
//   * how the instance went down (the agent's stop hint) -> the words on the "database down" alert and on the outage review;
//   * block corruption -> a condition alert (kind A) that closes by itself when V$DATABASE_BLOCK_CORRUPTION is empty again.

// Codes that mean data loss, an instance in trouble, or a database about to stop: critical.
export const CRIT_CODES = new Set([
  'ORA-00600', 'ORA-07445', 'ORA-04031', 'ORA-00470', 'ORA-00471', 'ORA-00472', 'ORA-00474', 'ORA-00494', 'ORA-00603', 'ORA-27102', // internal / process death
  'ORA-01578', 'ORA-01110', 'ORA-01157', 'ORA-01115', 'ORA-26040', 'ORA-00353', 'ORA-00354', 'ORA-00312',                             // corrupt or missing data / redo
  'ORA-00257', 'ORA-16038', 'ORA-19809', 'ORA-19815', 'ORA-00255',                                                                      // archiving stuck, FRA full
  'ORA-27037', 'ORA-27072', 'ORA-27041', 'ORA-01242', 'ORA-01243',                                                                      // I/O and media failure
]);
export const CODE_RE = /^(ORA|TNS|UDE|EXP)-\d{1,5}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const KINDS = new Set(['clean', 'abort', 'crash', 'reboot', 'unknown']);
const MODES = new Set(['normal', 'immediate', 'transactional', 'abort']);
const clip = (s, n) => { const t = String(s == null ? '' : s).replace(/[\x00-\x1f]+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const pad = (n) => String(n).padStart(2, '0');
const hm = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
const dm = (d) => pad(d.getDate()) + '-' + pad(d.getMonth() + 1);

export function sevOfCode(code) {
  const c = String(code || '').toUpperCase();
  if (CRIT_CODES.has(c)) return 'crit';
  return c.startsWith('ORA-') ? 'warn' : 'info';
}
export const eventKey = (dbId, code) => `ora_error:db:${Number(dbId)}:${String(code).toUpperCase()}`;

// The agent's groups -> clean, bounded ones (anything odd is dropped, never trusted). -> [{ code, n, first, last, line, context, pdb }]
export function cleanGroups(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const g of list.slice(0, 120)) {
    if (!g || typeof g !== 'object') continue;
    const code = String(g.code || '').toUpperCase();
    const n = Number(g.n);
    if (!CODE_RE.test(code) || !Number.isInteger(n) || n < 1 || n > 1e7) continue;
    out.push({ code, n, first: ISO_RE.test(String(g.first || '')) ? g.first : null, last: ISO_RE.test(String(g.last || '')) ? g.last : null,
      line: clip(g.line, 300) || code, context: g.context ? clip(g.context, 300) : null,
      pdb: /^[A-Za-z0-9_$]{1,128}$/.test(String(g.pdb || '')) ? String(g.pdb).toUpperCase() : null });
  }
  return out;
}
// "ORA-01555: snapshot too old: rollback …" -> the words after the code
const textAfter = (line, code) => { const i = String(line).indexOf(code); const t = i >= 0 ? String(line).slice(i + code.length).replace(/^[:\s]+/, '') : String(line); return clip(t, 160); };
// The alert's one-line message. total = occurrences so far (this group included); first / last = Date or null.
export function eventMsg(g, total, first, last) {
  const what = textAfter(g.line, g.code);
  const span = first && last ? (dm(first) === dm(last) ? `${dm(first)} ${hm(first)}${hm(first) !== hm(last) ? '–' + hm(last) : ''}` : `${dm(first)} ${hm(first)} – ${dm(last)} ${hm(last)}`) : '';
  return clip(`${g.code}${total > 1 ? ' × ' + total : ''} in the alert log${g.pdb ? ' (' + g.pdb + ')' : ''}${what ? ': ' + what : ''}${span ? ' — ' + span : ''}`, 1000);
}
// What to write for one database's groups. open = Map(key -> { id, occurrences, first_seen, sev }) of its OPEN event alerts.
// -> { insert: [{ key, kind, sev, msg, n, text }], touch: [{ id, sev, msg, add, text }] }  (text = the timeline line: first line + context)
export function planEvents(dbId, groups, open, now = new Date()) {
  const out = { insert: [], touch: [] };
  for (const g of groups) {
    const key = eventKey(dbId, g.code); const o = open && open.get(key);
    const last = g.last ? new Date(g.last) : now;
    const text = clip(`${g.n} × ${g.line}${g.context ? ' | ' + g.context : ''}`, 1000);
    if (o) {
      const total = Number(o.occurrences || 1) + g.n;
      out.touch.push({ id: o.id, sev: worse(o.sev, sevOfCode(g.code)), msg: eventMsg(g, total, o.first_seen ? new Date(o.first_seen) : null, last), add: g.n, text });
    } else {
      out.insert.push({ key, kind: 'ora_error', sev: sevOfCode(g.code), msg: eventMsg(g, g.n, g.first ? new Date(g.first) : now, last), n: g.n, text });
    }
  }
  return out;
}
const RANK = { crit: 0, warn: 1, info: 2 };
export const worse = (a, b) => ((RANK[a] ?? 9) <= (RANK[b] ?? 9) ? a : b);

// ---- how the instance went down -----------------------------------------------------------------------------------------------
export function cleanHint(h) {
  if (!h || typeof h !== 'object' || !KINDS.has(String(h.kind))) return null;
  return { kind: String(h.kind), mode: MODES.has(String(h.mode)) ? String(h.mode) : null, at: ISO_RE.test(String(h.at || '')) ? h.at : null,
    started: ISO_RE.test(String(h.started || '')) ? h.started : null, evidence: h.evidence ? clip(h.evidence, 300) : null, complete: h.complete === true };
}
// Does this stop belong to the outage that began at `from` (and ended at `to`, or is still going)? The agent reports the LAST stop it
// saw; an old one (before this outage) says nothing about it. Allow an hour before detection (the shutdown starts before the database
// is seen down) and a few minutes after the end.
export function hintApplies(h, from, to = null) {
  if (!h || !h.at || !from) return false;
  const at = new Date(h.at).getTime(), f = new Date(from).getTime();
  if (!(at >= f - 3600e3)) return false;
  return to ? at <= new Date(to).getTime() + 5 * 60e3 : true;
}
// -> { short: for the "database down" alert, review: for the outage review, planned: true|false|null, cause: suggested review cause }
export function hintWords(h) {
  if (!h) return null;
  const at = h.at ? hm(new Date(h.at)) : null; const when = at ? ' at ' + at : '';
  if (h.kind === 'clean') {
    const how = 'SHUTDOWN ' + String(h.mode || 'immediate').toUpperCase();
    return { short: `shut down cleanly (${how}${when})`, review: `Clean shutdown (${how}${when}) — probably planned, please confirm.`, planned: true, cause: 'planned_work' };
  }
  if (h.kind === 'abort') return { short: `SHUTDOWN ABORT${when}`, review: `Stopped with SHUTDOWN ABORT${when} — someone stopped it hard; unplanned unless someone says so.`, planned: null, cause: null };
  if (h.kind === 'crash') return { short: `crashed${when}${h.evidence ? ': ' + clip(h.evidence, 120) : ''}`, review: `Crash${when}: ${clip(h.evidence || 'the instance was terminated', 200)} — unplanned.`, planned: false, cause: 'crash' };
  if (h.kind === 'reboot') return { short: `the server restarted without a database shutdown${when ? ' (last log' + when + ')' : ''}`, review: `The server restarted without shutting the database down${when ? ' (last log line' + when + ')' : ''} — unplanned unless it was a planned reboot.`, planned: false, cause: null };
  return { short: 'no shutdown recorded in the alert log', review: 'Nothing in the alert log says how it stopped (no shutdown and no termination logged).', planned: null, cause: null };
}

// ---- block corruption (kind A, critical) --------------------------------------------------------------------------------------
// row = { db_id, name, env, host, ranges, blocks, files, nologging, via } (unknown = null). Returns null when there is none.
export function corruptionAlert(r) {
  if (!r || r.blocks == null || !(Number(r.blocks) > 0)) return null;
  const b = Number(r.blocks), f = Number(r.files || 0), g = Number(r.ranges || 0);
  return { source: r.name, host: r.host, env: r.env, db_id: Number(r.db_id), key: 'block_corruption:db:' + Number(r.db_id), sev: 'crit', kind: 'block_corruption', since: null,
    msg: `${b} corrupt block${b === 1 ? '' : 's'} in ${f || 'some'} datafile${f === 1 ? '' : 's'} (${g} range${g === 1 ? '' : 's'}, V$DATABASE_BLOCK_CORRUPTION) — run RMAN VALIDATE and repair (RECOVER … BLOCK)` };
}

// ---- the ignore list -------------------------------------------------------------------------------------------------------------
// The agent's copy of a database's own rules -> clean rows to store.
export function cleanRules(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 500).filter((r) => r && typeof r === 'object' && r.code).map((r) => ({
    srno: Number.isFinite(Number(r.srno)) ? Number(r.srno) : null, code: clip(r.code, 40), role: ['COMMON', 'PRIMARY', 'STANDBY'].includes(String(r.role || '').toUpperCase()) ? String(r.role).toUpperCase() : 'COMMON',
    enabled: r.enabled === true, info: r.info ? clip(r.info, 200) : null }));
}
// The classes that wait for a person (feature plan 1.1): events and outage reviews.
export const CLASS_B_KINDS = new Set(['outage_review', 'ora_error']);
export const classOfKind = (kind) => (CLASS_B_KINDS.has(kind) ? 'B' : 'A');
