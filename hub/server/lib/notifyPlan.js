// lib/notifyPlan.js — Batch 76 (feature plan 1.4): WHEN an outside message is sent and to whom. Pure functions (no I/O, no clock:
// `now` is passed in). Tests: test/alerts/notifyPlan.test.mjs.
//
// The dispatcher (services/notifyOut.js) runs right after each alert evaluation (~60 s). It does not hook into the evaluation:
// it COMPARES the alerts as they are now with what was already sent (NTF_ALERT_STATE) and sends the differences. So:
//   * each change is sent once (raised · got worse · resolved · reminder), never once per check;
//   * nothing is lost or repeated when the hub restarts (the comparison simply runs again);
//   * the first run after migration 052 only records what is open ("baseline") — no flood of old alerts.
// Rules (D8, D9): no quiet hours; reminders only while nobody is on it (not acknowledged, not snoozed); alerts inside a confirmed
// maintenance window are not sent (Batch 75); an alert that keeps coming back is sent at most FLAP_MAX times, then stays quiet
// until it is resolved for good; several new alerts on one server within one run become ONE grouped message (spam guard).
import { CATEGORIES, categoryOf } from './notifyMessage.js';

export const SEV_RANK = { crit: 0, warn: 1, info: 2 };
export const FLAP_MAX = 3;
export const RESOLVED_LOOKBACK_MIN = 1440;   // resolved alerts are compared for a day
export const CHANNELS = ['EMAIL', 'GCHAT', 'WEBHOOK'];
const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const rank = (s) => SEV_RANK[s] ?? 9;

// Does this rule want this alert? (environment, lowest severity, category; ANY = all)
export function ruleMatches(rule, a) {
  if (!rule || !rule.active || !a) return false;
  const envs = list(rule.environments).map((x) => x.toUpperCase());
  if (envs.length && !envs.includes('ANY') && !envs.includes(String(a.env || '').toUpperCase())) return false;
  if (rank(a.sev) > rank(rule.min_sev || 'warn')) return false;
  const cats = list(rule.categories).map((x) => x.toLowerCase());
  if (cats.length && !cats.includes('any') && !cats.includes(categoryOf(a.kind))) return false;
  return true;
}
const wants = (rule, type) => (type === 'raise' || type === 'group' ? !!rule.on_raise : type === 'worse' ? !!rule.on_worse : type === 'resolve' ? !!rule.on_resolve
  : type === 'remind' ? rule.remind_min > 0 && rule.remind_max > 0 : false);
export function rulesFor(rules, a, type) { return (rules || []).filter((r) => ruleMatches(r, a) && wants(r, type)); }

// planDispatch({ open, resolved, state, rules, now, baseline, groupMin })
//   open:     open alerts { id, key, kind, sev, env, source, host, msg, first_seen, reopen_count, alert_class, ack_by, snoozed, maintenance }
//   resolved: alerts resolved recently { …, resolved_at, resolve_note }
//   state:    Map(alert_id -> { sent_sev, raised_sent, resolved_sent, reopen_seen, reminders, last_sent_at })
// -> { events: [{ type, alert | items+host, again, n, max, rules }], patches: [{ alert_id, …new state }] }
export function planDispatch({ open = [], resolved = [], state = new Map(), rules = [], now = new Date(), baseline = false, groupMin = 4 }) {
  const events = []; const patches = []; const at = now.toISOString();
  const put = (a, p) => { const prev = state.get(a.id) || { sent_sev: null, raised_sent: 0, resolved_sent: 0, reopen_seen: 0, reminders: 0, last_sent_at: null };
    patches.push({ alert_id: a.id, ...prev, ...p }); };
  for (const a of open) {
    if (a.maintenance) continue;                          // planned work: nothing is sent; if it is still open afterwards it is sent then
    const st = state.get(a.id);
    const reopenCount = Number(a.reopen_count || 0);
    if (baseline) { put(a, { sent_sev: a.sev, raised_sent: 1, resolved_sent: 0, reopen_seen: reopenCount, last_sent_at: at }); continue; }
    const again = !!st && (reopenCount > Number(st.reopen_seen || 0) || !!st.resolved_sent);
    if (!st || again) {
      const base = { sent_sev: a.sev, raised_sent: 1, resolved_sent: 0, reopen_seen: reopenCount, reminders: 0, last_sent_at: at };
      if (again && reopenCount > FLAP_MAX) { put(a, { ...base, raised_sent: st.raised_sent ? 1 : 0, last_sent_at: st.last_sent_at }); continue; }   // flapping: stay quiet
      put(a, base);
      const rs = rulesFor(rules, a, 'raise'); if (rs.length) events.push({ type: 'raise', alert: a, again, rules: rs });
      continue;
    }
    if (a.alert_class === 'B') continue;                  // a review record is sent once; a person closes it
    if (rank(a.sev) < rank(st.sent_sev)) {                // got worse
      put(a, { sent_sev: a.sev, last_sent_at: at });
      const rs = rulesFor(rules, a, 'worse'); if (rs.length) events.push({ type: 'worse', alert: a, rules: rs });
      continue;
    }
    if (rank(a.sev) > rank(st.sent_sev)) { put(a, { sent_sev: a.sev }); continue; }   // better: remembered quietly (worse again -> sent)
    if (a.ack_by || a.snoozed || !st.raised_sent) continue;
    const due = rulesFor(rules, a, 'remind').filter((r) => Number(st.reminders || 0) < r.remind_max
      && now - new Date(st.last_sent_at || a.first_seen || 0) >= r.remind_min * 60000);
    if (due.length) {
      const n = Number(st.reminders || 0) + 1;
      put(a, { reminders: n, last_sent_at: at });
      events.push({ type: 'remind', alert: a, n, max: Math.max(...due.map((r) => r.remind_max)), rules: due });
    }
  }
  for (const a of resolved) {
    const st = state.get(a.id);
    if (!st || !st.raised_sent || st.resolved_sent) continue;
    put(a, { resolved_sent: 1, last_sent_at: at });
    if (baseline || a.alert_class === 'B' || a.resolve_note === 'target_removed') continue;
    const rs = rulesFor(rules, a, 'resolve'); if (rs.length) events.push({ type: 'resolve', alert: a, rules: rs });
  }
  return { events: groupRaises(events, groupMin), patches };
}

// Spam guard: `groupMin` or more NEW alerts on the same server in one run -> one 'group' event listing them.
export function groupRaises(events, groupMin = 4) {
  if (!(groupMin >= 2)) return events;
  const byHost = new Map();
  for (const e of events) if (e.type === 'raise' && !e.again && e.alert.host) { const k = e.alert.host; if (!byHost.has(k)) byHost.set(k, []); byHost.get(k).push(e); }
  const grouped = new Set(); const out = [];
  for (const [host, es] of byHost) if (es.length >= groupMin) {
    es.forEach((e) => grouped.add(e));
    const rules = []; for (const e of es) for (const r of e.rules) if (!rules.includes(r)) rules.push(r);
    out.push({ type: 'group', host, items: es.map((e) => ({ ...e.alert, rules: e.rules })), rules });
  }
  return [...events.filter((e) => !grouped.has(e)), ...out];
}

// Who receives one event through one rule: [{ channel: 'EMAIL', to: [...] } | { channel: 'GCHAT'|'WEBHOOK', dest }].
// For a group event a rule only gets the items it matched (and a normal message if that is only one).
// rev 2: a rule sends to one or more groups. Everybody in them gets ONE email (addresses merged, no duplicates); every Chat
// space / webhook named by any of the groups gets one message.
export function deliveriesFor(ev, rule, groups, destById) {
  const via = list(rule.via).map((x) => x.toUpperCase());
  const members = (Array.isArray(groups) ? groups : [groups]).filter(Boolean).flatMap((g) => g.members || []);
  const out = [];
  const emails = members.filter((m) => m.member_type === 'EMAIL').map((m) => String(m.email).toLowerCase());
  if (via.includes('EMAIL') && emails.length) out.push({ channel: 'EMAIL', to: [...new Set(emails)] });
  const seen = new Set();
  for (const m of members.filter((x) => x.member_type === 'DEST')) {
    const d = destById.get(m.dest_id);
    if (d && d.active && via.includes(d.dtype) && !seen.has(d.id)) { seen.add(d.id); out.push({ channel: d.dtype, dest: d }); }
  }
  return out;
}
export function eventForRule(ev, rule) {
  if (ev.type !== 'group') return ev;
  const items = ev.items.filter((x) => (x.rules || []).includes(rule));
  if (!items.length) return null;
  if (items.length === 1) { const { rules, ...alert } = items[0]; return { type: 'raise', alert, rules: [rule] }; }
  return { ...ev, items };
}

// ---- input checks for the Admin page (each returns { ok, value } or { ok:false, errors })
const EMAIL_RE = /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\]]+$/;
export const validEmail = (e) => typeof e === 'string' && e.length <= 254 && EMAIL_RE.test(e);
const nameOk = (s) => typeof s === 'string' && s.trim().length >= 1 && s.trim().length <= 100 && !/[\r\n<>]/.test(s);
export function validateSettings(b, cur = {}) {
  const errors = []; const v = {};
  if (b.email_from !== undefined) { if (!validEmail(String(b.email_from).trim())) errors.push('sender address is not a valid email address'); else v.email_from = String(b.email_from).trim(); }
  if (b.email_name !== undefined) { if (!nameOk(String(b.email_name))) errors.push('sender name: 1–100 characters, one line'); else v.email_name = String(b.email_name).trim(); }
  if (b.reply_to !== undefined) { const r = String(b.reply_to || '').trim(); if (r && !validEmail(r)) errors.push('reply-to is not a valid email address'); else v.reply_to = r; }
  if (b.link_base !== undefined) { const l = String(b.link_base || '').trim().replace(/\/+$/, ''); if (l && !/^https?:\/\/[A-Za-z0-9.\-:[\]]+(\/[^\s"'<>]*)?$/.test(l)) errors.push('link base must be like https://dbops.example.com:8443'); else v.link_base = l; }
  if (b.group_min !== undefined) { const n = Number(b.group_min); if (!Number.isInteger(n) || n < 0 || n > 50) errors.push('grouping: 0 (off) or 2–50 alerts'); else v.group_min = String(n === 1 ? 2 : n); }
  return errors.length ? { ok: false, errors } : { ok: true, value: v, cur };
}
// Google Chat incoming webhooks look like https://chat.googleapis.com/v1/spaces/AAAA…/messages?key=…&token=…
export function validateDest(b, { requireUrl = true } = {}) {
  const errors = []; const v = {};
  const t = String(b.dtype || b.type || '').toUpperCase();
  if (b.dtype !== undefined || b.type !== undefined || requireUrl) { if (!['GCHAT', 'WEBHOOK'].includes(t)) errors.push('type must be GCHAT or WEBHOOK'); else v.dtype = t; }
  if (b.name !== undefined || requireUrl) { if (!nameOk(String(b.name || ''))) errors.push('name: 1–100 characters, one line'); else v.name = String(b.name).trim(); }
  if (b.url !== undefined && b.url !== '' || requireUrl) {
    const u = String(b.url || '').trim();
    if (u.length > 2000 || !/^https?:\/\/[^\s"'<>]+$/i.test(u)) errors.push('address must be an http(s) URL');
    else if ((v.dtype || t) === 'GCHAT' && !/^https:\/\/chat\.googleapis\.com\/v1\/spaces\/[^/]+\/messages\?/.test(u)) errors.push('a Google Chat webhook starts with https://chat.googleapis.com/v1/spaces/…/messages?key=…');
    else v.url = u;
  }
  if (b.header_name !== undefined) { const h = String(b.header_name || '').trim(); if (h && !/^[A-Za-z0-9-]{1,100}$/.test(h)) errors.push('header name: letters, digits and dashes'); else v.header_name = h || null; }
  if (b.header_value !== undefined) { const h = String(b.header_value || ''); if (h.length > 500 || /[\r\n]/.test(h)) errors.push('header value: one line, at most 500 characters'); else v.header_value = h; }
  if (b.active !== undefined) v.active = b.active ? 1 : 0;
  return errors.length ? { ok: false, errors } : { ok: true, value: v };
}
// what is shown instead of the address (the key / token are never shown again)
export function maskUrl(u) {
  try {
    const x = new URL(u);
    const m = /\/spaces\/([^/]+)\//.exec(x.pathname);
    if (m) { const s = m[1]; return `${x.host}/…/spaces/${s.slice(0, 3)}…${s.slice(-3)}`; }
    const p = x.pathname.replace(/\/+$/, ''); return `${x.protocol}//${x.host}${p.length > 1 ? '/…' + p.slice(-4) : ''}`;
  } catch (_) { return '(invalid address)'; }
}
export function validateGroup(b, destIds = new Set()) {
  const errors = []; const v = {};
  if (!nameOk(String(b.name || ''))) errors.push('name: 1–100 characters, one line'); else v.name = String(b.name).trim();
  v.note = String(b.note || '').trim().slice(0, 300);
  const emails = [...new Set((Array.isArray(b.emails) ? b.emails : String(b.emails || '').split(/[\s,;]+/)).map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
  const badE = emails.filter((e) => !validEmail(e)); if (badE.length) errors.push('not valid email addresses: ' + badE.slice(0, 5).join(', '));
  if (emails.length > 100) errors.push('at most 100 email addresses per group');
  const dests = [...new Set((b.dest_ids || []).map(Number))];
  const badD = dests.filter((d) => !destIds.has(d)); if (badD.length) errors.push('unknown destination: ' + badD.join(', '));
  if (!emails.length && !dests.length) errors.push('add at least one email address or one Chat / webhook destination');
  v.emails = emails; v.dest_ids = dests;
  return errors.length ? { ok: false, errors } : { ok: true, value: v };
}
export function validateRule(b, { groupIds = new Set(), environments = [] } = {}) {
  const errors = []; const v = {};
  if (!nameOk(String(b.name || ''))) errors.push('name: 1–100 characters, one line'); else v.name = String(b.name).trim();
  const envs = (Array.isArray(b.environments) ? b.environments : list(b.environments)).map((x) => String(x).toUpperCase());
  if (!envs.length || envs.includes('ANY')) v.environments = 'ANY';
  else { const bad = envs.filter((e) => !environments.includes(e)); if (bad.length) errors.push('unknown environment: ' + bad.join(', ')); v.environments = envs.join(','); }
  if (!['crit', 'warn', 'info'].includes(b.min_sev)) errors.push('severity must be crit, warn or info'); else v.min_sev = b.min_sev;
  const cats = (Array.isArray(b.categories) ? b.categories : list(b.categories)).map((x) => String(x).toLowerCase());
  const known = CATEGORIES.map(([k]) => k);   // Batch 86: from the one list (it had missed 'errors' since Batch 78)
  if (!cats.length || cats.includes('any')) v.categories = 'ANY';
  else { const bad = cats.filter((c) => !known.includes(c)); if (bad.length) errors.push('unknown category: ' + bad.join(', ')); v.categories = cats.join(','); }
  const gids = [...new Set((Array.isArray(b.group_ids) ? b.group_ids : b.group_ids != null ? list(b.group_ids) : b.group_id != null ? [b.group_id] : []).map(Number))];
  if (!gids.length) errors.push('choose at least one recipient group');
  else if (gids.length > 20) errors.push('at most 20 groups per rule');
  else { const bad = gids.filter((g) => !groupIds.has(g)); if (bad.length) errors.push('unknown group: ' + bad.join(', ')); else v.group_ids = gids; }
  const via = (Array.isArray(b.via) ? b.via : list(b.via)).map((x) => String(x).toUpperCase()).filter((x) => CHANNELS.includes(x));
  if (!via.length) errors.push('choose at least one channel'); else v.via = [...new Set(via)].join(',');
  for (const k of ['on_raise', 'on_worse', 'on_resolve']) v[k] = b[k] === undefined ? 1 : (b[k] ? 1 : 0);
  const rm = Number(b.remind_min || 0), rx = Number(b.remind_max || 0);
  if (!Number.isInteger(rm) || rm < 0 || (rm > 0 && rm < 10) || rm > 1440) errors.push('reminders: every 10–1440 minutes, or 0 (off)');
  if (!Number.isInteger(rx) || rx < 0 || rx > 20) errors.push('reminders: at most 0–20');
  v.remind_min = rm; v.remind_max = rm > 0 ? rx : 0;
  if (!v.on_raise && !v.on_worse && !v.on_resolve && !v.remind_min) errors.push('the rule sends nothing: tick raised, worse, resolved or reminders');
  v.position = Number.isInteger(Number(b.position)) ? Math.max(0, Math.min(9999, Number(b.position))) : 100;
  v.active = b.active === undefined ? 1 : (b.active ? 1 : 0);
  return errors.length ? { ok: false, errors } : { ok: true, value: v };
}
