// services/notifyOut.js — Batch 76 (feature plan 1.4, D6–D9, D14): external notifications — email, Google Chat, generic webhook.
//   * notifyTick()  runs right after each alert evaluation (index.js, ~60 s): compares the alerts with what was already sent
//                   (lib/notifyPlan.js) and sends the differences through the matching routing rules; logs every delivery.
//   * the Admin page (routes/notifyAdmin.js): settings, destinations, recipient groups, rules, delivery log, test, preview.
// Before migration 052 the tick does nothing and the page says "apply migration 052 first".
// Secrets: webhook URLs live in services/notifySecrets.js (0600 file), never in the database, a log line or an API answer.
import { getPool } from '../db/pool.js';
import * as alrRepo from '../db/repositories/alr.js';
import * as ntoRepo from '../db/repositories/nto.js';
import * as secRepo from '../db/repositories/sec.js';
import { sendMail } from '../mailer.js';
import { ENVIRONMENTS } from '../config/constants.js';
import { isSnoozed } from '../lib/alertWorkflow.js';
import { classOfKind } from '../lib/oraEvents.js';   // Batch 78: events (ora_error) are class B too
import { CATEGORIES, chatFor, emailFor, sampleEvent, titleOf, webhookFor } from '../lib/notifyMessage.js';
import { RESOLVED_LOOKBACK_MIN, deliveriesFor, eventForRule, maskUrl, planDispatch, validateDest, validateGroup, validateRule, validateSettings } from '../lib/notifyPlan.js';
import { annotateMaintenance } from './maintenance.js';
import { notifyEvent } from './notifications.js';
import { runbookFor } from './runbooks.js';   // Batch 79: the runbook's first steps go in the message
import { deleteSecret, getSecret, setSecret } from './notifySecrets.js';

const notMigrated = (e) => /ORA-00904|ORA-00942/.test(String(e && e.message));
const err = (msg, status) => Object.assign(new Error(msg), { status });
const who = (user) => String((user && (user.username || user.name || user.userId)) || 'unknown').slice(0, 100);
const DEFAULTS = { email_from: process.env.DBOPS_MAIL_FROM || 'dbops-alerts@example.com', email_name: 'DBOps Alerts', reply_to: '', link_base: '', group_min: '4' };
const defaultBase = () => process.env.HUB_PUBLIC_URL || `http://${process.env.HUB_HOST || '127.0.0.1'}:${process.env.PORT || 8090}`;   // as http/helpers.js hubBase

async function withConn(fn) { const conn = await (await getPool()).getConnection(); try { return await fn(conn); } finally { conn.release(); } }

// ---- configuration (cached for the dispatcher; every write clears it)
let cfgCache = { at: 0, cfg: null };
export function invalidateNotify() { cfgCache.at = 0; }
async function readConfig(conn) {
  const raw = await ntoRepo.settings(conn);
  const settings = Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, raw[k] ? raw[k].value : DEFAULTS[k]]));
  const dests = await ntoRepo.destinations(conn); const groups = await ntoRepo.groups(conn); const rules = await ntoRepo.rules(conn);
  return { ready: true, raw, settings, dests, groups, rules, baselineDone: !!(raw.baseline_at && raw.baseline_at.value) };
}
async function config() {
  if (cfgCache.cfg && Date.now() - cfgCache.at < 30000) return cfgCache.cfg;
  const cfg = await withConn(async (conn) => { try { return await readConfig(conn); } catch (e) { if (notMigrated(e)) return { ready: false }; throw e; } });
  cfgCache = { at: Date.now(), cfg }; return cfg;
}
const linkBase = (s) => (s && s.link_base) || defaultBase();
// The sender used by every DBOps email (invites too): Admin › External notifications › Email.
export async function mailIdentity(forAlerts = false) {
  try { const c = await config(); if (!c.ready) return {}; return { from: c.settings.email_from, fromName: forAlerts ? c.settings.email_name : 'DBOps', replyTo: c.settings.reply_to || undefined }; }
  catch (_) { return {}; }
}

// ---- sending (never throws; returns { ok, error }; errors never contain the address)
async function postJson(url, body, headers = {}) {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'User-Agent': 'DBOps-notify', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000), redirect: 'error' });
    if (r.ok) return { ok: true };
    let t = ''; try { t = (await r.text()).replace(/\s+/g, ' ').slice(0, 160); } catch (_) { /* ignore */ }
    return { ok: false, error: `HTTP ${r.status}${t ? ': ' + t : ''}` };
  } catch (e) {
    const c = e && e.cause && (e.cause.code || e.cause.message);
    return { ok: false, error: e && e.name === 'TimeoutError' ? 'no answer within 10 s' : 'could not connect' + (c ? ' (' + String(c).slice(0, 80) + ')' : '') };
  }
}
async function twice(fn) { const r = await fn(); if (r.ok) return r; await new Promise((res) => setTimeout(res, 2000)); return fn(); }
async function sendTo(d, ev, ctx, settings) {
  if (d.channel === 'EMAIL') {
    const m = emailFor(ev, ctx);
    return twice(() => sendMail({ to: d.to, subject: m.subject, text: m.text, html: m.html, from: settings.email_from, fromName: settings.email_name, replyTo: settings.reply_to || undefined }));
  }
  let sec; try { sec = getSecret(d.dest.id); } catch (e) { return { ok: false, error: e.message }; }
  if (!sec || !sec.url) return { ok: false, error: 'the address of this destination is missing on the hub (enter it again)' };
  const body = d.channel === 'GCHAT' ? chatFor(ev, ctx) : webhookFor(ev, ctx);
  const headers = d.dest.header_name && sec.header_value ? { [d.dest.header_name]: sec.header_value } : {};
  return twice(() => postJson(sec.url, body, headers));
}
const targetText = (d) => (d.channel === 'EMAIL' ? (d.to.length === 1 ? d.to[0] : `${d.to.length} addresses: ${d.to.join(', ')}`) : d.dest.name + ' (' + d.dest.masked + ')');
async function logAll(rows) {
  if (!rows.length) return;
  try { await withConn(async (conn) => { for (const r of rows) await ntoRepo.logDelivery(conn, r); await conn.commit(); }); }
  catch (e) { if (!notMigrated(e)) console.error('[notify] delivery log:', e.message); }
}
// a failing channel is also an in-app notification (feature plan 1.7 #7: alerts on DBOps itself)
function bellOnFailure(r) {
  notifyEvent({ severity: 'warn', category: 'notify', title: `Sending to ${r.channel === 'EMAIL' ? 'email' : r.target.replace(/ \(.*$/, '')} failed`,
    message: String(r.error || '').slice(0, 300) + ' — see Admin › External notifications › Delivery log.', dedupeKey: 'ntf-fail:' + r.channel + ':' + (r.dest_id || 0), dedupeSecs: 3600 }).catch(() => {});
}
// Deliver the events: per rule, per channel; an address or destination gets one message per event even when several rules match.
async function deliver(events, cfg, now) {
  const groupById = new Map(cfg.groups.map((g) => [g.id, g])); const destById = new Map(cfg.dests.map((d) => [d.id, d]));
  const log = []; let sent = 0, failed = 0;
  for (const ev of events) {
    const doneEmails = new Set(); const doneDests = new Set();
    for (const rule of ev.rules) {
      const evR = eventForRule(ev, rule); if (!evR) continue;
      let runbook = null;   // Batch 79 (cached by services/runbooks.js; a failure only leaves the steps out)
      if (evR.alert && evR.type !== 'group' && evR.type !== 'resolve') { try { runbook = await runbookFor(evR.alert.kind, evR.alert.env); } catch (_) { runbook = null; } }
      const groups = (rule.group_ids || []).map((id) => groupById.get(id)).filter(Boolean);
      const sig = evR.type === 'group' ? evR.items.map((x) => x.id).join(',') : '';
      for (const d0 of deliveriesFor(evR, rule, groups, destById)) {
        let d = d0;
        if (d.channel === 'EMAIL') { const to = d.to.filter((x) => !doneEmails.has(x + '|' + sig)); if (!to.length) continue; to.forEach((x) => doneEmails.add(x + '|' + sig)); d = { ...d, to }; }
        else { if (doneDests.has(d.dest.id + '|' + sig)) continue; doneDests.add(d.dest.id + '|' + sig); }
        const ctx = { base: linkBase(cfg.settings), rule, groups, now, runbook };
        const r = await sendTo(d, evR, ctx, cfg.settings);
        const row = { event: evR.type, alert_id: evR.alert ? evR.alert.id : null, rule_id: rule.id, channel: d.channel, dest_id: d.dest ? d.dest.id : null,
          target: targetText(d), ok: r.ok, error: r.error, title: titleOf(evR, now) };
        log.push(row); if (r.ok) sent++; else { failed++; bellOnFailure(row); }
      }
    }
  }
  await logAll(log);
  return { sent, failed };
}

// ---- Batch 77: report emails go out through the same channels and the same delivery log (event 'report').
// The configuration (sender, link base, groups, destinations) as the report service needs it; { ready: false } before migration 052.
export async function notifyConfig() { return config(); }
export const reportLinkBase = (cfg) => linkBase(cfg && cfg.ready ? cfg.settings : {});
// One report to its groups: one email to everybody (addresses merged, lower-cased, once each), one Chat card per Google Chat
// space, one JSON post per webhook. Returns { sent, failed, emails, spaces, errors }. Never throws for a delivery problem.
export async function sendReport(m, groups, cfg, label) {
  const destById = new Map(cfg.dests.map((d) => [d.id, d]));
  const emails = [...new Set(groups.flatMap((g) => g.members.filter((x) => x.member_type === 'EMAIL').map((x) => String(x.email).toLowerCase())))];
  const dests = [...new Set(groups.flatMap((g) => g.members.filter((x) => x.member_type === 'DEST').map((x) => x.dest_id)))].map((id) => destById.get(id)).filter((d) => d && d.active);
  const log = []; const errors = [];
  if (emails.length) {
    const r = await twice(() => sendMail({ to: emails, subject: m.subject, text: m.text, html: m.html, from: cfg.settings.email_from, fromName: cfg.settings.email_name, replyTo: cfg.settings.reply_to || undefined }));
    log.push({ event: 'report', channel: 'EMAIL', target: targetText({ channel: 'EMAIL', to: emails }), ok: r.ok, error: r.error, title: m.subject });
  }
  for (const d of dests) {
    let r; let sec = null; try { sec = getSecret(d.id); } catch (e) { r = { ok: false, error: e.message }; }
    if (!r) {
      if (!sec || !sec.url) r = { ok: false, error: 'the address of this destination is missing on the hub (enter it again)' };
      else {
        const headers = d.header_name && sec.header_value ? { [d.header_name]: sec.header_value } : {};
        r = await twice(() => postJson(sec.url, d.dtype === 'GCHAT' ? m.chat : m.webhook, headers));
      }
    }
    log.push({ event: 'report', channel: d.dtype, dest_id: d.id, target: d.name + ' (' + d.masked + ')', ok: r.ok, error: r.error, title: m.subject });
  }
  for (const row of log) if (!row.ok) { errors.push(row.channel + ': ' + row.error); bellOnFailure(row); }
  if (label) for (const row of log) row.target = (row.target + ' — ' + label).slice(0, 400);
  await logAll(log);
  return { sent: log.filter((x) => x.ok).length, failed: log.filter((x) => !x.ok).length, emails: emails.length, spaces: dests.length, errors };
}
// ---- Batch 80: a team broadcast to Google Chat spaces (the spaces of the @groups in it). One card per space, logged as event
// 'broadcast' in the same delivery log; a failure rings the bell like any other. Returns { sent, failed, errors }. Never throws.
export async function sendChatCards(destIds, card, title, cfg) {
  const destById = new Map(cfg.dests.map((d) => [d.id, d]));
  const dests = [...new Set(destIds)].map((id) => destById.get(id)).filter((d) => d && d.active && d.dtype === 'GCHAT');
  const log = [];
  for (const d of dests) {
    let r; let sec = null; try { sec = getSecret(d.id); } catch (e) { r = { ok: false, error: e.message }; }
    if (!r) r = !sec || !sec.url ? { ok: false, error: 'the address of this destination is missing on the hub (enter it again)' }
      : await twice(() => postJson(sec.url, card, d.header_name && sec.header_value ? { [d.header_name]: sec.header_value } : {}));
    log.push({ event: 'broadcast', channel: 'GCHAT', dest_id: d.id, target: d.name + ' (' + d.masked + ')', ok: r.ok, error: r.error, title: String(title || '').slice(0, 300) });
  }
  for (const row of log) if (!row.ok) bellOnFailure(row);
  await logAll(log);
  return { sent: log.filter((x) => x.ok).length, failed: log.filter((x) => !x.ok).length, errors: log.filter((x) => !x.ok).map((x) => x.target.replace(/ \(.*$/, '') + ': ' + x.error) };
}
export async function saveSettingValue(key, value, user) { await write((conn) => ntoRepo.setSetting(conn, key, value, who(user))); }

// ---- the dispatcher
let running = false;
export const lastNotify = { at: null, ok: null, counts: null, error: null };
export async function notifyTick(now = new Date()) {
  if (running) return null;
  running = true;
  try {
    const cfg = await config();
    if (!cfg.ready) { Object.assign(lastNotify, { at: now.toISOString(), ok: false, error: 'migration 052 not applied' }); return null; }
    // 1. read: open alerts (+ workflow, + maintenance), recently resolved, what was sent
    const { open, resolved, state, hadState } = await withConn(async (conn) => {
      const rows = await alrRepo.listOpen(conn);
      let wf = new Map(); try { wf = await alrRepo.openWorkflow(conn); } catch (e) { if (!notMigrated(e)) throw e; }
      const withWf = rows.map((r) => { const w = wf.get(r.id) || {}; return { ...r, alert_class: w.alert_class || classOfKind(r.kind), ack_by: w.ack_by || null,
        assigned_to: w.assigned_to || null, snoozed: isSnoozed(w, now) }; });
      const res = (await alrRepo.listRecentlyResolved(conn, RESOLVED_LOOKBACK_MIN)).map((r) => ({ ...r, alert_class: classOfKind(r.kind) }));
      const st = await ntoRepo.states(conn);
      return { open: await annotateMaintenance(withWf, now), resolved: res, state: st, hadState: st.size > 0 };
    });
    const baseline = !cfg.baselineDone && !hadState;
    const groupMin = Number(cfg.settings.group_min);
    const p = planDispatch({ open, resolved, state, rules: cfg.rules, now, baseline, groupMin: groupMin >= 2 ? groupMin : 0 });
    // 2. send (no connection held while waiting for mail / HTTP)
    const r = p.events.length ? await deliver(p.events, cfg, now) : { sent: 0, failed: 0 };
    // 3. remember what was sent (after sending: a crash in between repeats a message rather than losing it)
    await withConn(async (conn) => {
      for (const x of p.patches) await ntoRepo.saveState(conn, x);
      await ntoRepo.keepOpenState(conn);
      if (!cfg.baselineDone) await ntoRepo.setSetting(conn, 'baseline_at', now.toISOString(), 'dbops');
      await conn.commit();
    });
    if (!cfg.baselineDone) invalidateNotify();
    const counts = { events: p.events.length, sent: r.sent, failed: r.failed, baseline, recorded: p.patches.length };
    Object.assign(lastNotify, { at: now.toISOString(), ok: true, counts, error: null });
    return counts;
  } catch (e) {
    Object.assign(lastNotify, { at: now.toISOString(), ok: false, error: String(e.message).slice(0, 300) });
    throw e;
  } finally { running = false; }
}

// ---- the Admin page
const need = (cfg) => { if (!cfg.ready) throw err('apply migration 052 first (external notifications)', 409); };
async function write(fn) {
  return withConn(async (conn) => {
    try { const out = await fn(conn); await conn.commit(); invalidateNotify(); return out; }
    catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } if (notMigrated(e)) throw err('apply migration 052 first (external notifications)', 409); if (/ORA-00001/.test(String(e.message))) throw err('that name is already used', 409); throw e; }
  });
}
export async function adminOverview() {
  invalidateNotify(); const cfg = await config();
  if (!cfg.ready) return { ready: false, categories: CATEGORIES, environments: ENVIRONMENTS };
  const last = await withConn((conn) => ntoRepo.lastResults(conn));
  // rev 2: DBOps users with an email address, so the Groups form can suggest people as you type (name + email only)
  let people = [];
  try { people = (await withConn((conn) => secRepo.listUsers(conn))).filter((u) => u.email && u.status === 'ACTIVE').map((u) => ({ name: u.name, email: String(u.email).toLowerCase() })); }
  catch (_) { people = []; }
  const lastOf = (ch, id) => last.find((x) => x.channel === ch && (x.dest_id || null) === (id || null)) || null;
  return {
    ready: true, categories: CATEGORIES, environments: ENVIRONMENTS, default_link_base: defaultBase(), last_run: lastNotify,
    settings: cfg.settings, email_last: lastOf('EMAIL', null), people,
    destinations: cfg.dests.map((d) => { let has = false; try { has = !!(getSecret(d.id) || {}).url; } catch (_) { has = false; } return { ...d, has_address: has, last: lastOf(d.dtype, d.id) }; }),
    groups: cfg.groups.map((g) => ({ ...g, emails: g.members.filter((m) => m.member_type === 'EMAIL').map((m) => m.email), dest_ids: g.members.filter((m) => m.member_type === 'DEST').map((m) => m.dest_id),
      used_by: cfg.rules.filter((r) => (r.group_ids || []).includes(g.id)).length })),
    rules: cfg.rules,
  };
}
export async function saveSettings(b, user) {
  const v = validateSettings(b || {}); if (!v.ok) throw err(v.errors.join('; '), 400);
  await write(async (conn) => { for (const [k, val] of Object.entries(v.value)) await ntoRepo.setSetting(conn, k, val, who(user)); });
  return adminOverview();
}
export async function addDestination(b, user) {
  const v = validateDest(b || {}, { requireUrl: true }); if (!v.ok) throw err(v.errors.join('; '), 400);
  const id = await write((conn) => ntoRepo.insertDest(conn, { ...v.value, masked: maskUrl(v.value.url) }, who(user)));
  setSecret(id, { url: v.value.url, header_value: v.value.header_value || '' });
  return { id };
}
export async function changeDestination(id, b, user) {
  const v = validateDest(b || {}, { requireUrl: false }); if (!v.ok) throw err(v.errors.join('; '), 400);
  const cur = (await config()).dests ? (await config()).dests.find((d) => d.id === Number(id)) : null;
  if (!cur) throw err('no such destination', 404);
  if (v.value.url && cur.dtype === 'GCHAT' && !/^https:\/\/chat\.googleapis\.com\//.test(v.value.url)) throw err('a Google Chat webhook starts with https://chat.googleapis.com/v1/spaces/…', 400);
  const n = await write((conn) => ntoRepo.updateDest(conn, Number(id), { name: v.value.name, masked: v.value.url ? maskUrl(v.value.url) : null,
    header_name: v.value.header_name !== undefined ? v.value.header_name : cur.header_name, active: v.value.active }, who(user)));
  if (!n) throw err('no such destination', 404);
  if (v.value.url || v.value.header_value !== undefined) setSecret(Number(id), { ...(v.value.url ? { url: v.value.url } : {}), ...(v.value.header_value !== undefined ? { header_value: v.value.header_value } : {}) });
  return { ok: true };
}
export async function removeDestination(id) {
  const n = await write((conn) => ntoRepo.deleteDest(conn, Number(id))); if (!n) throw err('no such destination', 404);
  try { deleteSecret(Number(id)); } catch (_) { /* ignore */ }
  return { ok: true };
}
export async function saveGroup(id, b, user) {
  const cfg = await config(); need(cfg);
  const v = validateGroup(b || {}, new Set(cfg.dests.map((d) => d.id))); if (!v.ok) throw err(v.errors.join('; '), 400);
  if (id == null) return { id: await write((conn) => ntoRepo.insertGroup(conn, v.value, who(user))) };
  const n = await write((conn) => ntoRepo.updateGroup(conn, Number(id), v.value, who(user))); if (!n) throw err('no such group', 404);
  return { id: Number(id) };
}
export async function removeGroup(id) {
  const cfg = await config();   // Batch 77: a group a report sends to cannot be deleted either
  const reports = cfg.ready ? ['daily', 'weekly', 'monthly'].filter((k) => { try { return (JSON.parse((cfg.raw['report_' + k] || {}).value || '{}').groups || []).map(Number).includes(Number(id)); } catch (_) { return false; } }) : [];
  if (reports.length) throw err(`this group gets the ${reports.join(' and ')} report: change ${reports.length === 1 ? 'it' : 'them'} first (Reports tab)`, 409);
  return write(async (conn) => {
    const used = await ntoRepo.rulesUsingGroup(conn, Number(id)); if (used) throw err(`this group is used by ${used} rule(s): change or delete them first`, 409);
    const n = await ntoRepo.deleteGroup(conn, Number(id)); if (!n) throw err('no such group', 404); return { ok: true };
  });
}
export async function saveRule(id, b, user) {
  const cfg = await config(); need(cfg);
  const v = validateRule(b || {}, { groupIds: new Set(cfg.groups.map((g) => g.id)), environments: ENVIRONMENTS }); if (!v.ok) throw err(v.errors.join('; '), 400);
  if (id == null) return { id: await write((conn) => ntoRepo.insertRule(conn, v.value, who(user))) };
  const n = await write((conn) => ntoRepo.updateRule(conn, Number(id), v.value, who(user))); if (!n) throw err('no such rule', 404);
  return { id: Number(id) };
}
export async function removeRule(id) { const n = await write((conn) => ntoRepo.deleteRule(conn, Number(id))); if (!n) throw err('no such rule', 404); return { ok: true }; }
export async function listDeliveries(days, status) {
  const d = Math.min(Math.max(Number(days) || 7, 1), 90);
  try { return { ready: true, items: await withConn((conn) => ntoRepo.deliveries(conn, d, status)) }; }
  catch (e) { if (notMigrated(e)) return { ready: false, items: [] }; throw e; }
}
// "Send test": one test message to a destination, or a test email to one address. Logged like any delivery.
export async function testDestination(id, user) {
  const cfg = await config(); need(cfg);
  const dest = cfg.dests.find((d) => d.id === Number(id)); if (!dest) throw err('no such destination', 404);
  const now = new Date(); const ev = { type: 'test' };
  const r = await sendTo({ channel: dest.dtype, dest }, ev, { base: linkBase(cfg.settings), now }, cfg.settings);
  await logAll([{ event: 'test', channel: dest.dtype, dest_id: dest.id, target: dest.name + ' (' + dest.masked + ') — by ' + who(user), ok: r.ok, error: r.error, title: titleOf(ev, now) }]);
  return r;
}
export async function testEmail(to, user) {
  const cfg = await config(); need(cfg);
  const addr = String(to || '').trim(); const now = new Date(); const ev = { type: 'test' };
  const r = await sendTo({ channel: 'EMAIL', to: [addr] }, ev, { base: linkBase(cfg.settings), now }, cfg.settings);
  await logAll([{ event: 'test', channel: 'EMAIL', target: addr + ' — by ' + who(user), ok: r.ok, error: r.error, title: titleOf(ev, now) }]);
  return r;
}
// Batch 82: the reachability test (services/reachTest.js) — one Chat card to a Google Chat destination, or one email to one address.
// Logged as event 'test' like "Send test". -> { ok, error, target }
export async function sendReachTest({ channel, destId, to }, msg, user) {
  const cfg = await config(); need(cfg); let r; let target;
  if (channel === 'GCHAT') {
    const d = cfg.dests.find((x) => x.id === Number(destId) && x.dtype === 'GCHAT'); if (!d) throw err('choose a Google Chat destination', 400);
    if (!d.active) throw err('that destination is switched off', 409);
    let sec = null; try { sec = getSecret(d.id); } catch (e) { r = { ok: false, error: e.message }; }
    if (!r) r = !sec || !sec.url ? { ok: false, error: 'the address of this destination is missing on the hub (enter it again)' } : await twice(() => postJson(sec.url, msg.chat, d.header_name && sec.header_value ? { [d.header_name]: sec.header_value } : {}));
    target = { name: d.name, log: d.name + ' (' + d.masked + ')' };
  } else {
    const addr = String(to || '').trim();
    r = await twice(() => sendMail({ to: [addr], subject: msg.email.subject, text: msg.email.text, html: msg.email.html, from: cfg.settings.email_from, fromName: cfg.settings.email_name, replyTo: cfg.settings.reply_to || undefined }));
    target = { name: addr, log: addr };
  }
  await logAll([{ event: 'test', channel: channel === 'GCHAT' ? 'GCHAT' : 'EMAIL', dest_id: channel === 'GCHAT' ? Number(destId) : null, target: target.log + ' — reachability test by ' + who(user), ok: r.ok, error: r.error, title: msg.email.subject }]);
  return { ok: r.ok, error: r.error || null, target: target.name };
}
// "Preview": what a message looks like (sample alert; nothing is sent).
export async function preview(type, format) {
  const cfg = await config().catch(() => ({ ready: false }));
  const now = new Date(); const ev = sampleEvent(type, now);
  let runbook = null; if (ev.alert) { try { runbook = await runbookFor(ev.alert.kind, ev.alert.env); } catch (_) { runbook = null; } }   // Batch 79
  const ctx = { base: linkBase(cfg.ready ? cfg.settings : {}), now, rule: { name: 'PROD critical' }, groups: [{ name: 'PROD DBAs' }], runbook };
  if (format === 'chat') return { format, body: chatFor(ev, ctx) };
  if (format === 'webhook') return { format, body: webhookFor(ev, ctx) };
  const m = emailFor(ev, ctx);
  return { format: 'email', subject: m.subject, text: m.text, html: m.html, from: cfg.ready ? `${cfg.settings.email_name} <${cfg.settings.email_from}>` : DEFAULTS.email_from };
}
