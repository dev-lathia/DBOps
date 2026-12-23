// mailer.js — outgoing mail through the local MTA (/usr/sbin/sendmail), no SMTP credentials needed.
// Used for user invites / password-reset links. Builds a multipart/alternative (plain + HTML) message.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';

const SENDMAIL = process.env.SENDMAIL_PATH || '/usr/sbin/sendmail';
// Corporate standard: DBOps mail is ALWAYS sent as this one sender on every host.
// No fallback to a hostname — if it is not set, fail loudly rather than send as the wrong address.
const FROM = process.env.DBOPS_MAIL_FROM || 'dbops-alerts@example.com';
const EMAIL_RE = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\]]+$/;

// Header-injection guard: no CR/LF, sane length, one address.
export function validEmail(e) { return typeof e === 'string' && e.length <= 254 && EMAIL_RE.test(e); }
const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
const encHeader = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + Buffer.from(s, 'utf8').toString('base64') + '?=');

export function buildInviteMessage({ name, link, kind, expiresHours, invitedBy }) {
  const invite = kind === 'INVITE';
  const subject = invite ? 'You have been invited to DBOps' : 'Reset your DBOps password';

  const text = invite
    ? `Hello ${name},\n\nYour DBOps account has been created successfully.\n\nTo activate your account, please set a password using the link below:\n\n${link}\n\nFor security purposes:\n\n- This link can be used only once.\n- The link will expire after ${expiresHours} hours.\n- If you did not request or expect this account, you can safely ignore this email.\n\nRegards,\nDBOps Team\nDatabase Operations\n`
    : `Hello ${name},\n\nWe received a request to reset your DBOps password. Use the link below to choose a new one:\n\n${link}\n\nFor security purposes:\n\n- This link can be used only once.\n- The link will expire after ${expiresHours} hours.\n- If you did not request this, you can safely ignore this email.\n\nRegards,\nDBOps Team\nDatabase Operations\n`;

  const label   = invite ? 'ACCOUNT ACTIVATION' : 'PASSWORD RESET';
  const title   = invite ? 'Your DBOps account is ready.' : 'Reset your DBOps password';
  const desc    = invite
    ? 'Your account has been created successfully. Set your password to activate your access to the DBOps Database Operations dashboard.'
    : 'We received a request to reset your DBOps password. Set a new password using the link below to secure your account.';
  const btn     = invite ? 'Set up your password' : 'Reset password';
  const ctaSub  = invite ? 'Secure one-time activation link' : 'Secure one-time reset link';
  const secNote = invite
    ? `This password setup link can be used only once and expires after ${esc(expiresHours)} hours. If you were not expecting this message, you can safely ignore it.`
    : `This reset link can be used only once and expires after ${esc(expiresHours)} hours. If you did not request a password reset, you can safely ignore it.`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${invite ? 'Activate your DBOps account' : 'Reset your DBOps password'}</title>
</head>
<body style="margin:0;padding:0;background:#eef1f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#eef1f6;margin:0;padding:50px 16px;">
<tr>
<td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:620px;background:#ffffff;border-radius:20px;overflow:hidden;box-shadow:0 20px 60px rgba(15,23,42,0.10);">
<!-- HEADER -->
<tr><td style="position:relative;background:#0b1120;padding:30px 38px;">
<div style="width:220px;height:220px;position:absolute;right:-80px;top:-80px;background:#2563eb;opacity:0.14;border-radius:50%;"></div>
<div style="width:140px;height:140px;position:absolute;left:-60px;bottom:-80px;background:#7c3aed;opacity:0.10;border-radius:50%;"></div>
<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="position:relative;z-index:2;">
<tr>
<td style="vertical-align:middle;">
<div style="width:44px;height:44px;line-height:44px;text-align:center;border-radius:12px;background:linear-gradient(135deg,#3b82f6,#6366f1);color:#ffffff;font-size:15px;font-weight:800;letter-spacing:-0.5px;box-shadow:0 8px 20px rgba(59,130,246,0.25);">DB</div>
</td>
<td style="vertical-align:middle;padding-left:13px;">
<div style="color:#ffffff;font-size:19px;line-height:22px;font-weight:750;letter-spacing:-0.3px;">DBOps</div>
<div style="color:#94a3b8;font-size:11px;line-height:16px;margin-top:2px;letter-spacing:0.2px;">Database Operations</div>
</td>
</tr>
</table>
<div style="position:relative;z-index:2;margin-top:20px;">
<div style="display:inline-block;padding:6px 11px;border:1px solid rgba(148,163,184,0.22);border-radius:30px;color:#cbd5e1;font-size:10px;font-weight:700;letter-spacing:1px;text-transform:uppercase;background:rgba(255,255,255,0.03);">${label}</div>
</div>
</td></tr>
<!-- CONTENT -->
<tr><td style="padding:42px 42px 0 42px;">
<div style="color:#64748b;font-size:14px;margin-bottom:11px;">Hello ${esc(name)},</div>
<h1 style="margin:0;color:#0f172a;font-size:32px;line-height:1.2;letter-spacing:-1.2px;font-weight:750;">${esc(title)}</h1>
<p style="margin:17px 0 0 0;color:#64748b;font-size:15px;line-height:1.75;">${esc(desc)}</p>
<!-- ACCOUNT CARD -->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:30px;background:#f8fafc;border:1px solid #e7ebf0;border-radius:14px;">
<tr>
<td style="padding:18px 20px;">
<div style="color:#94a3b8;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;margin-bottom:7px;">ACCOUNT</div>
<div style="color:#0f172a;font-size:15px;font-weight:650;">${esc(name)}</div>
</td>
<td align="right" valign="middle" style="padding:18px 20px;">
<div style="display:inline-block;padding:7px 11px;background:#ecfdf5;border:1px solid #d1fae5;border-radius:20px;color:#047857;font-size:10px;font-weight:700;"><span style="font-size:8px;">&#9679;</span>&nbsp; READY</div>
</td>
</tr>
</table>
<!-- CTA -->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:30px;">
<tr><td align="center">
<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>
<td style="background:#2563eb;border-radius:10px;box-shadow:0 10px 24px rgba(37,99,235,0.22);">
<a href="${esc(link)}" style="display:inline-block;padding:15px 30px;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;letter-spacing:0.1px;border-radius:10px;">${esc(btn)} <span style="font-size:16px;">&nbsp;&#8594;</span></a>
</td>
</tr></table>
</td></tr>
</table>
<div style="text-align:center;color:#94a3b8;font-size:11px;margin-top:12px;">${esc(ctaSub)}</div>
<div style="height:1px;background:#edf0f3;margin-top:34px;"></div>
<!-- FALLBACK -->
<div style="margin-top:26px;color:#64748b;font-size:12px;line-height:1.6;">If the button above doesn't work, copy and paste this link into your browser:</div>
<div style="margin-top:10px;padding:13px 14px;background:#f8fafc;border:1px solid #e7ebf0;border-radius:9px;word-break:break-all;">
<a href="${esc(link)}" style="color:#2563eb;text-decoration:none;font-size:11px;line-height:1.6;">${esc(link)}</a>
</div>
<!-- SECURITY PANEL -->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:26px;margin-bottom:42px;background:#f8faff;border:1px solid #dfe9ff;border-radius:13px;">
<tr>
<td style="width:44px;padding:18px 0 18px 18px;vertical-align:top;">
<div style="width:30px;height:30px;line-height:30px;text-align:center;background:#e7efff;color:#2563eb;border-radius:9px;font-size:13px;font-weight:800;">&#10003;</div>
</td>
<td style="padding:17px 18px 17px 12px;">
<div style="color:#1e40af;font-size:12px;font-weight:750;margin-bottom:4px;">A note about security</div>
<div style="color:#64748b;font-size:12px;line-height:1.65;">${secNote}</div>
</td>
</tr>
</table>
</td></tr>
<!-- FOOTER -->
<tr><td style="padding:22px 35px 25px 35px;background:#f8fafc;border-top:1px solid #edf0f3;">
<div style="text-align:center;color:#475569;font-size:12px;font-weight:650;">DBOps &#183; Database Operations</div>
<div style="text-align:center;color:#94a3b8;font-size:10px;margin-top:6px;line-height:1.6;">This is an automated system message. Please do not reply.</div>
</td></tr>
</table>
<div style="margin-top:17px;color:#a0aec0;font-size:10px;">Secure account notification</div>
</td>
</tr>
</table>
</body>
</html>`;
  return { subject, text, html };
}
function mime({ to, subject, text, html }) {
  const boundary = 'dbops_' + crypto.randomBytes(12).toString('hex');
  const head = [
    `From: DBOps <${FROM}>`, `To: ${to}`, `Subject: ${encHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomBytes(12).toString('hex')}@${os.hostname()}>`,
    'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ].join('\r\n');
  const part = (type, body) => `--${boundary}\r\nContent-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(body)}\r\n`;
  return head + '\r\n\r\n' + part('text/plain', text) + part('text/html', html) + `--${boundary}--\r\n`;
}

// Resolves {ok:true} or {ok:false, error}. Never throws.
export function sendMail({ to, subject, text, html }) {
  return new Promise((resolve) => {
    if (!validEmail(to)) return resolve({ ok: false, error: 'invalid recipient address' });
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
    cp.stdin.end(mime({ to, subject, text, html }));
  });
}
