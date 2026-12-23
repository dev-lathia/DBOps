// alertparams.js — validation of the user-supplied parameters of the alert-log views (batch 25). Pure: no DB, no I/O.
// They become argv of local-sysdba / file-reading scripts, so only whitelisted, bounded values pass; the agent re-validates.
import { IDENT } from './logtables.js';
const bad = (m) => Object.assign(new Error(m), { status: 400 });
const int = (v, label, lo, hi) => {
  const s = String(v).trim();
  if (!/^\d{1,15}$/.test(s)) throw bad(label + ' must be a whole number');
  const n = Number(s);
  if (n < lo || n > hi) throw bad(label + ' must be between ' + lo + ' and ' + hi);
  return n;
};
export function cleanAlertParams(kind, q = {}) {
  const has = (k) => q[k] != null && String(q[k]).trim() !== '';
  const out = {};
  if (kind === 'alerttail') {                       // live tail: where to continue from, and how much on the first call
    if (has('pos')) out.pos = int(q.pos, 'position', 0, Number.MAX_SAFE_INTEGER);
    if (has('kb')) out.kb = int(q.kb, 'kb', 1, 512);
    return out;
  }
  if (kind === 'alerthistory') {
    const mode = has('mode') ? String(q.mode).toLowerCase() : 'list';
    if (mode !== 'list' && mode !== 'detail') throw bad('unknown alert-log mode');
    out.mode = mode;
    if (has('days')) out.days = int(q.days, 'days', 1, 365);
    if (has('dbname')) { const u = String(q.dbname).trim().toUpperCase(); if (!IDENT.test(u)) throw bad('database name is not usable'); out.dbname = u; }
    if (mode === 'detail') { if (!has('srno')) throw bad('srno is required'); out.srno = int(q.srno, 'srno', 1, 9999999999); }
    return out;
  }
  throw bad('unknown alert-log view');
}
