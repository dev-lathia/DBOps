// lib/atpAccess.js — Batch 85 (feature plan 14.5 AT-15, AT-16): the browser side of the DBOps account on an ATP database.
// The password for the new account is made HERE (crypto.getRandomValues) and put into the script on screen; the hub never sees it
// until the person presses "Use this account". Pure (randomness is passed in), unit-tested by web/test/atpAccess.test.mjs.

export const PASSWORD_TOKEN = '<password>';
const UP = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; const LO = 'abcdefghijkmnopqrstuvwxyz'; const DG = '23456789';   // no 0/O, 1/l/I: easy to read aloud
const ALL = UP + LO + DG;

// rand(n) -> Uint8Array of n random bytes (window.crypto.getRandomValues in the app). 24 characters, starts with a letter,
// at least one upper, one lower and one digit (ADB's rule), no quote or ] (the script quotes it).
export function makePassword(rand, len = 24) {
  for (let tries = 0; tries < 20; tries++) {
    const b = rand(len * 2); let p = '';
    for (let i = 0; i < b.length && p.length < len; i++) { const pool = p.length === 0 ? UP + LO : ALL; if (b[i] < 256 - (256 % pool.length)) p += pool[b[i] % pool.length]; }
    if (p.length === len && /[A-Z]/.test(p) && /[a-z]/.test(p) && /[0-9]/.test(p)) return p;
  }
  throw new Error('could not make a password');
}
export const browserRand = (n) => { const a = new Uint8Array(n); window.crypto.getRandomValues(a); return a; };

// the same rule the hub checks (server/lib/atpAccess.js passwordProblems)
export function passwordProblems(pw, user) {
  const p = String(pw || ''); const out = [];
  if (p.length < 12 || p.length > 30) out.push('12 to 30 characters');
  if (!/[A-Z]/.test(p)) out.push('an upper-case letter');
  if (!/[a-z]/.test(p)) out.push('a lower-case letter');
  if (!/[0-9]/.test(p)) out.push('a digit');
  if (/["'\]\s]/.test(p)) out.push('no quote, ] or space');
  if (user && p.toUpperCase().includes(String(user).toUpperCase())) out.push('not the user name');
  return out;
}

// the script as shown (masked) and as copied (with the password); a missing password leaves the placeholder for ADMIN to fill in
export function fillScript(script, pw, masked = false) {
  const v = pw ? (masked ? '•'.repeat(Math.min(16, pw.length)) : pw) : PASSWORD_TOKEN;
  return String(script || '').split(PASSWORD_TOKEN).join(v);
}

// which service tier an alias is; LOW is where monitoring belongs
export function tierOf(alias) { const m = /_(tpurgent|tp|high|medium|low)$/i.exec(String(alias || '')); return m ? m[1].toUpperCase() : null; }
// services sorted for the picker: LOW first (marked), then the rest as in the wallet
export function serviceOptions(services) {
  const list = (services || []).map((a) => ({ alias: a, tier: tierOf(a), recommended: tierOf(a) === 'LOW' }));
  return [...list.filter((x) => x.recommended), ...list.filter((x) => !x.recommended)];
}

// the wallet's year as a track: where today sits between "now" and the expiry, and the 60 / 30 / 7-day marks
export function walletTrack(days, span = 365) {
  if (days == null) return null;
  const clamp = (x) => Math.max(0, Math.min(100, x));
  return { left: clamp((Math.max(0, days) / span) * 100), marks: [60, 30, 7].map((d) => ({ d, at: clamp((d / span) * 100) })), over: days > span };
}

// a short label + tone for the account on a card ("DBOPS_ATP_MON · 49 / 49", "ADMIN", "not checked yet")
export function accountChip(a) {
  if (!a || !a.user) return { tone: 'none', label: 'Not checked yet' };
  const v = a.verdict || {};
  if (a.is_admin) return { tone: 'warn', label: 'ADMIN' };
  const reads = a.reads_total ? ` · ${a.reads_ok} / ${a.reads_total}` : '';
  return { tone: v.tone || 'none', label: a.user + reads };
}
export function walletChip(w) {
  if (!w || w.days == null) return { tone: 'none', label: 'Wallet: expiry not known' };
  if (w.days < 0) return { tone: 'crit', label: 'Wallet expired' };
  return { tone: w.tone, label: w.days >= 365 ? 'Wallet ' + Math.floor(w.days / 30) + ' months' : 'Wallet ' + w.days + ' d' };
}
