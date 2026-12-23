// services/reachTest.js — Batch 82 (feature plan §1 item 10, "try first"): the reachability test for "acknowledge from Chat / email".
//   sendReachTestFor(b, user)  { channel: 'GCHAT', dest_id } | { channel: 'EMAIL', to } — a card / an email with a one-off link
//   listReachTests()           the tests (newest first) with their visits and a one-line verdict; never the token
//   visit(token, req, kind)    a visit of the public page (/reach/<token>): 'open' (GET / HEAD) or 'confirm' (POST)
// Kept in the hub's memory only (at most 20 tests, 48 hours): it is a test, not a feature. Each visit keeps the device kind, the
// network kind and "signed in to DBOps" — never the address. The page shows nothing about DBOps beyond its own text.
import { MAX_TESTS, KEEP_MS, MAX_VISITS, TOKEN_RE, chatCard, clientIp, deviceOf, email, networkOf, newToken, publicTest, targetLabel } from '../lib/reachTest.js';
import { notifyConfig, reportLinkBase, sendReachTest } from './notifyOut.js';
import { validEmail } from '../lib/notifyPlan.js';

const err = (msg, status) => Object.assign(new Error(msg), { status });
const who = (user) => String((user && (user.username || user.name || user.userId)) || 'unknown').slice(0, 100);
const tests = [];   // newest first: { id, token, at, by, channel, target, send, visits }
let seq = 0;
const prune = (now = Date.now()) => { for (let i = tests.length - 1; i >= 0; i--) if (now - Date.parse(tests[i].at) > KEEP_MS * 2 || i >= MAX_TESTS) tests.splice(i, 1); };

export async function sendReachTestFor(b, user, _deps = { notifyConfig, reportLinkBase, sendReachTest }) {
  const channel = String((b && b.channel) || '').toUpperCase();
  if (!['GCHAT', 'EMAIL'].includes(channel)) throw err('choose Google Chat or email', 400);
  if (channel === 'EMAIL' && !validEmail(String((b && b.to) || '').trim())) throw err('enter one email address', 400);
  if (channel === 'GCHAT' && !Number.isInteger(Number(b && b.dest_id))) throw err('choose a Google Chat destination', 400);
  const cfg = await _deps.notifyConfig();
  if (!cfg || !cfg.ready) throw err('apply migration 052 first (external notifications)', 409);
  const base = String(_deps.reportLinkBase(cfg) || '').replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) throw err('set the "Link address" (how people reach DBOps) in the settings above first', 409);
  const token = newToken(); const link = base + '/reach/' + token; const by = who(user);
  const r = await _deps.sendReachTest({ channel, destId: Number(b.dest_id), to: String(b.to || '').trim() }, { chat: chatCard(link, by), email: email(link, by) }, user);
  const t = { id: ++seq, token, at: new Date().toISOString(), by, channel, target: targetLabel(channel, r.target, r.target), send: { ok: !!r.ok, error: r.error || null }, visits: [], base };
  tests.unshift(t); prune();
  return publicTest(t);
}
export function listReachTests() { prune(); return { tests: tests.map(publicTest), keep_hours: KEEP_MS / 3600000 }; }

// -> 'ask' | 'done' | 'gone'  (the page to show)
export function visit(token, req, kind, signedIn) {
  if (!TOKEN_RE.test(String(token || ''))) return 'gone';
  const t = tests.find((x) => x.token === token);
  if (!t || Date.now() - Date.parse(t.at) > KEEP_MS) return 'gone';
  const device = deviceOf(req.headers && req.headers['user-agent'], req.method);
  if (t.visits.length < MAX_VISITS) t.visits.push({ at: new Date().toISOString(), kind, device, network: networkOf(clientIp(req)), signed_in: !!signedIn });
  return kind === 'confirm' ? 'done' : 'ask';
}
export const _reset = () => { tests.length = 0; seq = 0; };   // tests only
