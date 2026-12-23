// http/helpers.js — moved verbatim from index.js (Batch 48, code reform D3b). Only `export` was added.
// Request helpers shared by the routes: session cookie, permission guard, parameter cleaners, the hub's public URL, link delivery.
import * as mailer from '../mailer.js';
import { mailIdentity } from '../services/notifyOut.js';   // Batch 76
import * as agent from '../agent.js';
import * as auth from '../auth.js';

// R6a: the logical-backup "runs" page is paginated. Only `limit`/`offset` (integers, clamped) are
// forwarded to the agent; the agent keeps 60 as the first-page default and 500 as the page cap.
// batch 26b: the only browser-supplied value the Data Guard read takes is the history window (days), clamped to an integer
export function cleanDgParams(sp) {
  const out = {};
  const d = parseInt(sp.days, 10);
  if (Number.isFinite(d)) out.days = Math.max(1, Math.min(d, 365));
  const lg = parseInt(sp.logs, 10);
  if (Number.isFinite(lg)) out.logs = Math.max(1, Math.min(lg, 100));
  return out;
}
export function cleanBackupPageParams(sp) {
  const out = {};
  const limit = parseInt(sp.limit, 10);
  const offset = parseInt(sp.offset, 10);
  if (Number.isFinite(limit)) out.limit = Math.max(1, Math.min(limit, 500));
  if (Number.isFinite(offset)) out.offset = Math.max(0, Math.min(offset, 100000));
  if (typeof sp.since === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sp.since)) out.since = sp.since;   // window start (ISO date), applied agent-side
  return out;
}
export const PORT = process.env.PORT || 8090;
export const hubBase = () => process.env.HUB_PUBLIC_URL || `http://${process.env.HUB_HOST || '127.0.0.1'}:${PORT}`;
// Send (or fall back to returning) a one-time set-password link. The link is only handed back to the
// admin when email could NOT be sent — if the mail went out, no admin ever sees the link.
export async function deliverLink({ name, email, token, purpose, expiresHours, invitedBy }) {
  const link = `${hubBase()}/set-password?token=${token}`;
  if (!mailer.validEmail(email)) return { emailed: false, reason: 'no valid email address on the account', inviteLink: link };
  const msg = mailer.buildInviteMessage({ name, link, kind: purpose, expiresHours, invitedBy });
  const r = await mailer.sendMail({ to: email, ...msg, ...(await mailIdentity()) });   // Batch 76: the sender set in Admin › External notifications
  if (r.ok) {
    console.log(`[invite] ${purpose} link emailed to ${email} for ${name}`);
    agent.notifyEvent({ severity: 'info', category: 'admin', title: (purpose === 'reset' ? 'Password link emailed to ' : 'Invitation emailed to ') + name,
      message: 'Sent to ' + email + (invitedBy ? ' by ' + invitedBy : '') + '. Link valid for ' + (expiresHours || '?') + ' h.' });
    return { emailed: true };
  }
  console.warn(`[invite] email to ${email} failed: ${r.error}`);
  return { emailed: false, reason: r.error, inviteLink: link };
}
// ===========================================================================
// ===========================================================================
// Auth: DB-backed (SEC_* tables) via auth.js as DBOPS_APP. No static users.
// Role -> permission mapping and sessions live in auth.js. The old static
// USERS/sha256/sha256-hash model is gone; passwords are scrypt in the DB.
// ===========================================================================
// (PERMS / ROLE_PERMS / hasPerm / permsFor / sessions all come from auth.js)

// Cookie helpers
export function parseCookies(req) {
  const h = req.headers.cookie || '';
  const out = {};
  h.split(';').forEach((kv) => {
    const i = kv.indexOf('=');
    if (i > -1) out[kv.slice(0, i).trim()] = decodeURIComponent(kv.slice(i + 1).trim());
  });
  return out;
}
export function cookieToken(req) { return parseCookies(req)['ops_session'] || null; }
export function requirePerm(req, perm) {
  const s = auth.getSession(cookieToken(req));
  if (!s) return { err: { code: 401, msg: 'Not authenticated' }, user: null };
  if (!(s.perms || []).includes(perm))
    return { err: { code: 403, msg: `Requires permission ${perm}` }, user: s };
  return { user: s };
}
