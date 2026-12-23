// relparams.js — validation of the user-supplied parameters of the relation Map (batch 27B). Pure: no DB, no I/O.
// Same contract as privparams.js: the values become arguments of a local-sysdba script that splices them into SQL as IDENTIFIERS, so they are held
// to the strict pattern here and again in the agent. Quoted / mixed-case names are refused with a clear message (the UI disables the button for them).
import { IDENT } from './logtables.js';
export const REL_MODES = ['object', 'tablespace', 'database', 'principal'];
const bad = (m) => Object.assign(new Error(m), { status: 400 });

export function cleanRelParams(q = {}) {
  const mode = String(q.mode || '').toLowerCase();
  if (!REL_MODES.includes(mode)) throw bad('unknown map mode');
  const id = (v, label) => {
    if (v == null || String(v).trim() === '') return null;
    const u = String(v).trim().toUpperCase();
    if (!IDENT.test(u)) throw bad(label + ' is not a usable name (letters, digits, _ $ # only; quoted or mixed-case names are not supported here)');
    return u;
  };
  const out = { mode };
  if (mode === 'object') {
    const owner = id(q.owner, 'owner'); const object = id(q.object, 'object');
    if (!owner || !object) throw bad('owner and object are required');
    out.owner = owner; out.object = object;
  } else if (mode === 'tablespace') {
    const ts = id(q.tablespace, 'tablespace');
    if (!ts) throw bad('tablespace is required');
    out.tablespace = ts;
  }
  else if (mode === 'principal') {
    const pr = id(q.principal, 'principal');
    if (!pr) throw bad('principal is required');
    out.principal = pr;
  }
  return out;
}
