// privparams.js — validation of the user-supplied parameters of the Privileges view (batch 25.5). Pure: no DB, no I/O.
// The values end up as arguments of a local-sysdba script, where they are spliced into SQL as IDENTIFIERS — so they are held to the same strict
// pattern on the hub and again in the agent script. Anything else (quoted / mixed-case / punctuation) is refused with a clear message.
import { IDENT } from './logtables.js';
export const PRIV_MODES = ['principals', 'grants', 'object', 'members'];
const bad = (m) => Object.assign(new Error(m), { status: 400 });

export function cleanPrivParams(q = {}) {
  const mode = String(q.mode || 'principals').toLowerCase();
  if (!PRIV_MODES.includes(mode)) throw bad('unknown privileges mode');
  const id = (v, label) => {
    if (v == null || String(v).trim() === '') return null;
    const u = String(v).trim().toUpperCase();
    if (!IDENT.test(u)) throw bad(label + ' is not a usable name (letters, digits, _ $ # only; quoted or mixed-case names are not supported here)');
    return u;
  };
  const out = { mode };
  const principal = id(q.principal, 'user / role'); const owner = id(q.owner, 'owner'); const object = id(q.object, 'object'); const expand = id(q.expand, 'role');
  if (mode === 'grants' || mode === 'members') { if (!principal) throw bad('choose a user or role'); out.principal = principal; }
  if (mode === 'grants' && expand) out.expand = expand;
  if (mode === 'object') {
    if (!owner || !object) throw bad('owner and object are required');
    out.owner = owner; out.object = object; if (principal) out.principal = principal;
  }
  return out;
}
