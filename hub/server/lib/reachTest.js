// lib/reachTest.js — Batch 82 (feature plan §1, item 10 "try first"): can a button in a Google Chat card / a link in an email reach
// the hub from where people read them (a phone on mobile data, a laptop at home, the office network)? An admin sends one test; the
// person taps **Open the test page** and then **Confirm**; DBOps records each visit (device kind, network kind, signed in or not —
// never the address) so the team can decide whether "acknowledge from Chat / email" is worth building. Pure: no I/O.
import { randomBytes } from 'node:crypto';
import { esc, renderEmail, safeHref } from './emailLayout.js';

export const MAX_TESTS = 20;              // kept in the hub's memory (lost at a restart: it is a test)
export const KEEP_MS = 48 * 3600000;      // a test link works for 48 hours
export const MAX_VISITS = 30;             // per test (anything more is ignored)
export const newToken = () => randomBytes(18).toString('base64url');   // 144 bits
export const TOKEN_RE = /^[A-Za-z0-9_-]{24}$/;

// What opened the link. Link scanners (mail security, Chat link previews) fetch it without a person: they must not count as "reached".
export function deviceOf(ua, method = 'GET') {
  const u = String(ua || '');
  if (method === 'HEAD') return 'scanner';
  if (!u || /bot|crawler|spider|preview|scan|safelinks|proofpoint|mimecast|barracuda|urldefense|google-?(chat|apps)|googleimageproxy|curl|wget|python|java\/|go-http|okhttp|headless/i.test(u)) return 'scanner';
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(u)) return 'tablet';
  if (/Mobi|iPhone|Android/i.test(u)) return 'phone';
  return 'computer';
}
// Where it came from, as a kind only (the address itself is never kept).
export function networkOf(ip) {
  const a = String(ip || '').replace(/^::ffff:/i, '');
  if (!a) return 'unknown';
  if (a === '::1' || /^127\./.test(a)) return 'this server';
  if (/^10\./.test(a) || /^192\.168\./.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a) || /^(fc|fd)[0-9a-f]{2}:/i.test(a) || /^169\.254\./.test(a)) return 'private network';
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a)) return 'private network';   // carrier-grade NAT / VPN ranges
  return 'internet';
}
// The client address as the hub sees it; a proxy in front may pass the original in X-Forwarded-For (first entry).
export function clientIp(req) {
  const xf = String((req && req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim();
  return xf || (req && req.socket && req.socket.remoteAddress) || '';
}
// One line for a test: what happened so far. -> { tone, text }
export function verdict(t) {
  const people = (t.visits || []).filter((v) => v.device !== 'scanner');
  const conf = people.filter((v) => v.kind === 'confirm');
  const where = (v) => `${v.device} on ${v.network === 'internet' ? 'the internet' : v.network === 'private network' ? 'a private network' : v.network}`;
  if (conf.length) return { tone: 'ok', text: 'Works: confirmed from a ' + [...new Set(conf.map(where))].join(' and a ') + '.' };
  if (people.length) return { tone: 'warn', text: 'Opened from a ' + [...new Set(people.map(where))].join(' and a ') + ', but not confirmed yet.' };
  if ((t.visits || []).length) return { tone: 'warn', text: 'Only a link scanner fetched it so far — no person has opened it.' };
  if (t.send && !t.send.ok) return { tone: 'crit', text: 'The test could not be sent: ' + (t.send.error || 'unknown error') };
  if (Date.now() - Date.parse(t.at) > KEEP_MS) return { tone: 'crit', text: 'Nobody reached the link in 48 hours — from where it was read, the hub was not reachable (or nobody tried).' };
  return { tone: 'info', text: 'Sent — waiting for someone to open the link.' };
}
// What the admin sees (never the token).
export const publicTest = (t) => ({ id: t.id, at: t.at, by: t.by, channel: t.channel, target: t.target, send: t.send, visits: t.visits, verdict: verdict(t) });

// The messages. link = <hub address>/reach/<token>
export function chatCard(link, by) {
  return { text: 'DBOps — can this button reach DBOps?',
    cardsV2: [{ cardId: 'dbops-reach-test', card: {
      header: { title: 'Can this button reach DBOps?', subtitle: 'DBOps · reachability test by ' + String(by).slice(0, 60) },
      sections: [{ widgets: [
        { textParagraph: { text: 'A one-minute test for a future <b>Acknowledge</b> button in these cards. Tap the button below on the device you normally read alerts on (also try your phone on mobile data), then tap <b>Confirm</b> on the page that opens.' } },
        { buttonList: { buttons: [{ text: 'Open the test page', onClick: { openLink: { url: link } } }] } },
        { textParagraph: { text: '<i>If the page does not open, that is the answer too — nothing else to do.</i>' } }] }] } }] };
}
export function email(link, by) {
  const html = renderEmail({ tone: 'brand', status: { text: 'TEST' }, label: 'Reachability test', headline: 'Can this link reach DBOps?',
    intro: 'A one-minute test for a future Acknowledge link in alert emails. Open the link on the device you normally read alerts on (also try your phone on mobile data), then press Confirm on the page.',
    cta: { text: 'Open the test page', href: link, sub: 'Works for 48 hours. Nothing changes in DBOps.' },
    linkNote: 'If the button does not work, copy this address into the browser:', note: { tone: 'info', mark: 'i', title: 'If the page does not open', text: 'That is the answer too: from there, DBOps cannot be reached. Nothing else to do.' },
    footer: ['Sent from Admin › External notifications by ' + by + '.'] });
  const text = `DBOps reachability test (sent by ${by})\n\nOpen this link on the device you normally read alerts on (also try your phone on mobile data), then press Confirm:\n${link}\n\nIf it does not open, that is the answer too. The link works for 48 hours.`;
  return { subject: '[TEST] Can this link reach DBOps?', html, text };
}
// The page the link opens (public: a token, nothing else). state: 'ask' | 'done' | 'gone'
export function page(state) {
  const body = state === 'gone'
    ? '<h1>This test link is not valid</h1><p>It may be older than 48 hours, or the hub was restarted. Ask for a new test.</p>'
    : state === 'done'
      ? '<div class="ok">&#10003;</div><h1>Confirmed — DBOps reached you</h1><p>Thank you. You can close this page. Your admin sees which kind of device and network this was (not your address).</p>'
      : '<h1>You reached DBOps</h1><p>This page proves that a link in Google Chat or an email can reach DBOps from this device. Press <b>Confirm</b> so the test counts (a link scanner cannot press it).</p><form method="post"><button type="submit">Confirm</button></form><p class="s">Nothing changes in DBOps. This link works for 48 hours.</p>';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>DBOps · reachability test</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0B0D10;color:#ECEFF2;font:15px/1.55 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif}
main{max-width:420px;margin:24px;padding:32px 28px;border-radius:20px;background:#121519;border:1px solid #252A31;box-shadow:0 24px 48px -12px rgba(0,0,0,.55)}
.b{font-size:11px;font-weight:700;letter-spacing:1.6px;color:#9BA3AE}.b span{color:#B8F24A}h1{font-size:22px;line-height:1.3;margin:18px 0 8px}p{color:#9BA3AE;margin:0 0 18px}
button{font:inherit;font-weight:600;color:#0B0D10;background:#B8F24A;border:0;border-radius:10px;padding:12px 22px;cursor:pointer;width:100%}.s{font-size:12px;color:#7C8590;margin:14px 0 0}
.ok{width:44px;height:44px;border-radius:12px;background:rgba(45,212,191,.16);color:#2DD4BF;display:flex;align-items:center;justify-content:center;font-size:22px;margin-top:18px}</style></head>
<body><main><div class="b">DBOPS <span>&#183;</span> REACHABILITY TEST</div>${body}</main></body></html>`;
}
// The target as shown in the list ("Chat: PROD DBAs" / "Email: a…@corp.example").
export function targetLabel(channel, name, addr) {
  if (channel === 'GCHAT') return 'Google Chat: ' + String(name || '').slice(0, 80);
  const a = String(addr || name || ''); const at = a.indexOf('@');
  return 'Email: ' + (at > 1 ? a[0] + '…' + a.slice(at) : a);
}
export { esc, safeHref };
