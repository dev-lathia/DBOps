// lib/addresses.js — Batch 76 rev 2: email-address helpers for RecipientInput (design/components/forms.jsx). Pure, unit-tested
// in test/addresses.test.mjs. Same address rule as the hub (lib/notifyPlan.js validEmail).
const EMAIL_RE = /^[^\s@<>"',;:\()[\]]+@[^\s@<>"',;:\()[\]]+\.[^\s@<>"',;:\()[\]]+$/;
export const isEmail = (e) => typeof e === 'string' && e.length <= 254 && EMAIL_RE.test(e);
// "Asha <Asha@X.com>, b@y.com; c@z.com\nmailto:d@w.com" -> ['asha@x.com', 'b@y.com', 'c@z.com', 'd@w.com'] (lower case, in order)
export function splitAddresses(text) {
  return String(text || '').split(/[,;\n\r\t]+|\s+(?=[^\s<>]+@)/)
    .map((p) => { const m = p.match(/<([^>]+)>/); return (m ? m[1] : p).trim().replace(/^mailto:/i, '').toLowerCase(); })
    .filter(Boolean);
}
