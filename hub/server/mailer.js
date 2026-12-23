// mailer.js — outgoing mail through the local MTA (/usr/sbin/sendmail), no SMTP credentials needed.
// Used for user invites / password-reset links and (Batch 76) alert notifications. Builds a multipart/alternative (plain + HTML) message.
// Batch 76: several recipients in one message, the sender address / display name / reply-to from Admin › External notifications.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import { renderEmail } from './lib/emailLayout.js';   // Batch 76: one look for every DBOps email
import { LOGO_CID, LOGO_PNG_B64 } from './lib/brandMail.js';   // Brand 1: the header logo, sent inside the message

const SENDMAIL = process.env.SENDMAIL_PATH || '/usr/sbin/sendmail';
// Corporate standard: DBOps mail is ALWAYS sent as this one sender on every host.
// No fallback to a hostname — if it is not set, fail loudly rather than send as the wrong address.
const FROM = process.env.DBOPS_MAIL_FROM || 'dbops-alerts@example.com';
const EMAIL_RE = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\]]+$/;

// Header-injection guard: no CR/LF, sane length, one address.
export function validEmail(e) { return typeof e === 'string' && e.length <= 254 && EMAIL_RE.test(e); }
const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
const encHeader = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + Buffer.from(s, 'utf8').toString('base64') + '?=');

export function buildInviteMessage({ name, link, kind, expiresHours, invitedBy }) {
  const invite = kind === 'INVITE';
  const subject = invite ? 'You have been invited to DBOps' : 'Reset your DBOps password';

  const text = invite
    ? `Hello ${name},\n\nYour DBOps account has been created successfully.\n\nTo activate your account, please set a password using the link below:\n\n${link}\n\nFor security purposes:\n\n- This link can be used only once.\n- The link will expire after ${expiresHours} hours.\n- If you did not request or expect this account, you can safely ignore this email.\n\nRegards,\nDBOps Team\nDatabase Operations\n`
    : `Hello ${name},\n\nWe received a request to reset your DBOps password. Use the link below to choose a new one:\n\n${link}\n\nFor security purposes:\n\n- This link can be used only once.\n- The link will expire after ${expiresHours} hours.\n- If you did not request this, you can safely ignore this email.\n\nRegards,\nDBOps Team\nDatabase Operations\n`;

  // Batch 76: the same look as every other DBOps email (lib/emailLayout.js). The words are unchanged.
  const html = renderEmail({
    title: invite ? 'Activate your DBOps account' : 'Reset your DBOps password',
    preheader: invite ? 'Set your password to activate your DBOps account.' : 'Choose a new DBOps password.',
    tone: 'brand', label: invite ? 'Account activation' : 'Password reset',
    greeting: `Hello ${name},`,
    headline: invite ? 'Your DBOps account is ready.' : 'Reset your DBOps password',
    intro: invite
      ? 'Your account has been created successfully. Set your password to activate your access to the DBOps Database Operations dashboard.'
      : 'We received a request to reset your DBOps password. Set a new password using the link below to secure your account.',
    facts: [['Account', name], ['Status', invite ? 'Ready to activate' : 'Reset requested'], ...(invite && invitedBy ? [['Invited by', invitedBy]] : []), ['Link valid for', `${expiresHours} hours · one use`]],
    cta: { text: invite ? 'Set up your password' : 'Reset password', href: link, sub: invite ? 'Secure one-time activation link' : 'Secure one-time reset link' },
    linkNote: "If the button above doesn't work, copy and paste this link into your browser:",
    note: { tone: 'brand', mark: '&#10003;', title: 'A note about security', text: invite
      ? `This password setup link can be used only once and expires after ${expiresHours} hours. If you were not expecting this message, you can safely ignore it.`
      : `This reset link can be used only once and expires after ${expiresHours} hours. If you did not request a password reset, you can safely ignore it.` },
    footer: ['This is an automated system message. Please do not reply.'], caption: 'Secure account notification',
  });
  return { subject, text, html };
}
const oneLine = (s) => String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').slice(0, 200);
// Brand 1: when the HTML shows the header logo (cid:), the message becomes multipart/related = [multipart/alternative (plain + HTML),
// the logo PNG as an inline part]. Mail clients show an inline cid picture without "load remote pictures", and the hub's address is
// never needed. Messages without the logo keep the old plain multipart/alternative shape.
export function mime({ to, subject, text, html, from, fromName, replyTo }) {
  const boundary = 'dbops_' + crypto.randomBytes(12).toString('hex');
  const withLogo = String(html || '').includes('cid:' + LOGO_CID);
  const outer = withLogo ? 'dbops_r_' + crypto.randomBytes(12).toString('hex') : null;
  const sender = validEmail(from) ? from : FROM;
  const name = oneLine(fromName || 'DBOps').replace(/["\\]/g, '');
  const head = [
    `From: ${encHeader(name)} <${sender}>`, `To: ${to.join(', ')}`, ...(validEmail(replyTo) ? [`Reply-To: ${replyTo}`] : []), `Subject: ${encHeader(oneLine(subject))}`,
    `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomBytes(12).toString('hex')}@${os.hostname()}>`,
    'MIME-Version: 1.0', 'Auto-Submitted: auto-generated',
    withLogo ? `Content-Type: multipart/related; type="multipart/alternative"; boundary="${outer}"` : `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ].join('\r\n');
  const part = (type, body) => `--${boundary}\r\nContent-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(body)}\r\n`;
  const alt = part('text/plain', text) + part('text/html', html) + `--${boundary}--\r\n`;
  if (!withLogo) return head + '\r\n\r\n' + alt;
  const png = LOGO_PNG_B64.replace(/(.{76})/g, '$1\r\n').replace(/\r\n$/, '');
  return head + '\r\n\r\n'
    + `--${outer}\r\nContent-Type: multipart/alternative; boundary="${boundary}"\r\n\r\n` + alt
    + `--${outer}\r\nContent-Type: image/png; name="dbops.png"\r\nContent-Transfer-Encoding: base64\r\nContent-ID: <${LOGO_CID}>\r\n`
    + `Content-Disposition: inline; filename="dbops.png"\r\n\r\n${png}\r\n`
    + `--${outer}--\r\n`;
}

// Resolves {ok:true} or {ok:false, error}. Never throws.
export function sendMail({ to, subject, text, html, from, fromName, replyTo }) {
  return new Promise((resolve) => {
    const list = (Array.isArray(to) ? to : [to]).map((x) => String(x || '').trim());
    if (!list.length || list.length > 100 || !list.every(validEmail)) return resolve({ ok: false, error: 'invalid recipient address' });
    let done = false; const finish = (r) => { if (!done) { done = true; resolve(r); } };
    let err = '';
    let cp;
    try { cp = spawn(SENDMAIL, ['-t', '-i'], { stdio: ['pipe', 'ignore', 'pipe'] }); }
    catch (e) { return finish({ ok: false, error: 'cannot start sendmail: ' + e.message }); }
    const timer = setTimeout(() => { try { cp.kill('SIGKILL'); } catch (_) {} finish({ ok: false, error: 'sendmail timed out' }); }, 15000);
    cp.stderr.on('data', (d) => { err += d; });
    cp.on('error', (e) => { clearTimeout(timer); finish({ ok: false, error: 'sendmail not runnable (' + SENDMAIL + '): ' + e.message }); });
    cp.on('close', (code) => { clearTimeout(timer); finish(code === 0 ? { ok: true } : { ok: false, error: 'sendmail exited ' + code + (err ? ': ' + err.trim().slice(0, 200) : '') }); });
    cp.stdin.on('error', () => {});
    cp.stdin.end(mime({ to: list, subject, text, html, from, fromName, replyTo }));
  });
}
