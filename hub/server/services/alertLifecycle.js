// services/alertLifecycle.js — alerts that are remembered (Batch 54, migration 047).
// Alerts are still evaluated live from the latest telemetry (services/alerts.js). This module keeps their history:
//   * a new problem opens a row (first seen); while it lasts the row follows it (severity, peak severity, message, last seen);
//   * when the evaluator no longer sees it, the row starts CLEARING; it becomes RESOLVED once it has stayed clear for
//     `resolve_after_min` minutes (a short blip does not close and re-open an alert);
//   * a problem that comes back within `reopen_window_min` minutes of being resolved RE-OPENS its row (flapping counter)
//     instead of becoming a new alert;
//   * nothing is resolved on missing information: when the check that produces an alert could not run (its table missing,
//     a query failed), or the target is blind (server offline, database down / no data / stale telemetry), the alert is HELD
//     — shown as "unconfirmed", never as resolved;
//   * an alert whose database or server is no longer registered is resolved as `target_removed`.
// The decision is a pure function (lib/alertPlan.js plan), unit-tested without a database (test/alerts/lifecycle.test.mjs).
// The evaluator runs on the hub's 30 s sweep, every second tick (≈ 60 s). Only it writes ALR_ALERTS.
import { getPool } from '../db/pool.js';
import * as alrRepo from '../db/repositories/alr.js';
import * as cfgRepo from '../db/repositories/cfg.js';
import { ALERT_THRESHOLDS, THRESHOLD_PAIRS, effectiveThresholds, envAllowed, validateEnvPatch, validateThresholdPatch, withEnvironments } from '../config/alertThresholds.js';
import { ENVIRONMENTS } from '../config/constants.js';   // Batch 71

export { SEV_RANK, worseSev, KIND_FAMILY, BLIND_KINDS, identify, plan } from '../lib/alertPlan.js';
import { worseSev, plan } from '../lib/alertPlan.js';
import { REVIEW_EXPIRE_DAYS, isSnoozed, outageReview, snoozeBroken } from '../lib/alertWorkflow.js';   // Batch 74
import { annotateMaintenance, wasPlanned } from './maintenance.js';   // Batch 75: planned downtime
import { stopHintsMap } from './alertLogEvents.js';   // Batch 78
import { hintApplies, hintWords } from '../lib/oraEvents.js';   // Batch 78
// Batch 74: the workflow columns arrive with migration 050; before it these statements fail and are simply skipped.
const notMigrated = (e) => /ORA-00904|ORA-00942/.test(String(e && e.message));

// ---- thresholds (admin overrides, cached for a minute)
let thrCache = { at: 0, stored: null, ready: false, env: {}, envReady: false };
export function invalidateAlertThresholds() { thrCache = { at: 0, stored: null, ready: false, env: {}, envReady: false }; }
async function storedThresholds() {
  if (thrCache.stored && Date.now() - thrCache.at < 60000) return thrCache;
  const conn = await (await getPool()).getConnection();
  try { thrCache = { at: Date.now(), stored: await cfgRepo.readAlertThresholds(conn), ready: true, env: {}, envReady: false }; }
  catch (e) { if (!/ORA-00942/.test(String(e.message))) console.error('[alerts] thresholds:', e.message); thrCache = { at: Date.now(), stored: {}, ready: false, env: {}, envReady: false }; }
  try { thrCache.env = await cfgRepo.readThresholdEnv(conn); thrCache.envReady = true; }   // Batch 71 (migration 048)
  catch (e) { if (!/ORA-00942/.test(String(e.message))) console.error('[alerts] thresholds per environment:', e.message); thrCache.env = {}; thrCache.envReady = false; }
  finally { conn.release(); }
  return thrCache;
}
// The effective values { key: number } used by the alert checks.
export async function getAlertThresholds() {
  const s = await storedThresholds();
  const g = effectiveThresholds(Object.fromEntries(Object.entries(s.stored).map(([k, x]) => [k, x.value])));
  const envVals = Object.fromEntries(Object.entries(s.env || {}).map(([env, kv]) => [env, Object.fromEntries(Object.entries(kv).map(([k, x]) => [k, x.value]))]));
  return withEnvironments(g, envVals);   // Batch 71: .forEnv(env) / .minOf(key) for the checks; JSON is the global set
}
// For Admin > Settings: every setting with its definition, effective value and who changed it.
export async function describeAlertThresholds() {
  const s = await storedThresholds();
  const eff = effectiveThresholds(Object.fromEntries(Object.entries(s.stored).map(([k, x]) => [k, x.value])));
  return { ready: s.ready, pairs: THRESHOLD_PAIRS, env_ready: !!s.envReady, environments: ENVIRONMENTS, env_overrides: s.env || {},   // Batch 71
    settings: ALERT_THRESHOLDS.map((d) => ({ key: d.key, group: d.group, label: d.label, unit: d.unit, default: d.def, min: d.min, max: d.max, value: eff[d.key], env_allowed: envAllowed(d.key),
      overridden: !!s.stored[d.key] && eff[d.key] !== d.def, updated_at: s.stored[d.key] ? s.stored[d.key].updated_at : null, updated_by: s.stored[d.key] ? s.stored[d.key].updated_by : null })) };
}
// Apply an admin change { key: number | null }. Throws { status 400 } with the reasons, or 409 before migration 047.
export async function setAlertThresholds(patch, user) {
  const cur = await getAlertThresholds();
  const v = validateThresholdPatch(patch, cur);
  if (!v.ok) throw Object.assign(new Error(v.errors.join('; ')), { status: 400, errors: v.errors });
  const by = String((user && (user.username || user.userId)) || 'unknown').slice(0, 100);
  const conn = await (await getPool()).getConnection();
  try {
    for (const [k, val] of Object.entries(v.set)) await cfgRepo.upsertAlertThreshold(conn, k, val, by);
    for (const k of v.reset) await cfgRepo.deleteAlertThreshold(conn, k);
    await conn.commit();
  } catch (e) {
    try { await conn.rollback(); } catch (_) { /* ignore */ }
    if (/ORA-00942/.test(String(e.message))) throw Object.assign(new Error('apply migration 047 first (alert thresholds)'), { status: 409 });
    throw e;
  } finally { conn.release(); }
  invalidateAlertThresholds();
  return describeAlertThresholds();
}

// Batch 71: change one environment's overrides { key: number | null } (null = use the global value). 409 before migration 048.
export async function setAlertThresholdsEnv(env, patch, user) {
  const e = String(env || '').toUpperCase();
  if (!ENVIRONMENTS.includes(e)) throw Object.assign(new Error('unknown environment: ' + env), { status: 400 });
  const s = await storedThresholds();
  const g = effectiveThresholds(Object.fromEntries(Object.entries(s.stored).map(([k, x]) => [k, x.value])));
  const cur = Object.fromEntries(Object.entries((s.env || {})[e] || {}).map(([k, x]) => [k, x.value]));
  const v = validateEnvPatch(patch, g, cur);
  if (!v.ok) throw Object.assign(new Error(v.errors.join('; ')), { status: 400, errors: v.errors });
  const by = String((user && (user.username || user.userId)) || 'unknown').slice(0, 100);
  const conn = await (await getPool()).getConnection();
  try {
    for (const [k, val] of Object.entries(v.set)) await cfgRepo.upsertThresholdEnv(conn, k, e, val, by);
    for (const k of v.reset) await cfgRepo.deleteThresholdEnv(conn, k, e);
    await conn.commit();
  } catch (err) {
    try { await conn.rollback(); } catch (_) { /* ignore */ }
    if (/ORA-00942/.test(String(err.message))) throw Object.assign(new Error('apply migration 048 first (thresholds per environment)'), { status: 409 });
    throw err;
  } finally { conn.release(); }
  invalidateAlertThresholds();
  return describeAlertThresholds();
}

// ---- the evaluator (sweep)
let evaluating = false;
export const lastEvaluation = { at: null, ok: null, counts: null, error: null };
// evaluateLive(conn, thresholds) -> { alerts, meta: { evaluated, known } } is passed in by services/alerts.js (no import cycle).
export async function evaluateAlertLifecycle(evaluateLive) {
  if (evaluating) return null;
  evaluating = true;
  const conn = await (await getPool()).getConnection();
  try {
    const t = await getAlertThresholds();
    const { alerts, meta } = await evaluateLive(conn, t);
    let open;
    try { open = await alrRepo.listOpen(conn); }
    catch (e) { if (/ORA-00942/.test(String(e.message))) { Object.assign(lastEvaluation, { at: new Date().toISOString(), ok: false, error: 'migration 047 not applied' }); return null; } throw e; }
    const recent = t.reopen_window_min > 0 ? await alrRepo.listRecentlyResolved(conn, t.reopen_window_min) : [];
    const p = plan({ open, recent, live: alerts, evaluated: meta.evaluated, known: meta.known });
    const dup = (e) => /ORA-00001/.test(String(e && e.message));
    let wf = null; try { wf = await alrRepo.openWorkflow(conn); } catch (e) { if (!notMigrated(e)) throw e; }   // Batch 74
    let unsnoozed = 0, reviews = 0, expired = 0;
    for (const x of p.touch) {
      await alrRepo.touch(conn, x.id, x.a, x.peak);
      const w = wf && wf.get(x.id);
      if (w && isSnoozed(w) && snoozeBroken(w.snooze_sev, x.a.sev)) {   // a snoozed alert comes back at once when it gets worse
        await alrRepo.unsnooze(conn, x.id); await alrRepo.addEvent(conn, x.id, 'dbops', 'unsnooze', 'got worse (' + x.a.sev + ')'); unsnoozed++;
      }
    }
    for (const x of p.reopen) {
      try { await alrRepo.reopen(conn, x.id, x.a, x.peak); } catch (e) { if (!dup(e)) throw e; continue; }
      if (wf) { try { await alrRepo.clearWorkflow(conn, x.id); } catch (e) { if (!notMigrated(e)) throw e; } }   // a re-opened alert needs a fresh acknowledge
    }
    for (const a of p.insert) { try { await alrRepo.insertOpen(conn, a); } catch (e) { if (!dup(e)) throw e; } }
    for (const id of p.clearing) await alrRepo.markClearing(conn, id);
    let resolved = 0;
    const openById = new Map(open.map((r) => [r.id, r]));
    const hints = p.resolve.length && wf ? await stopHintsMap(conn) : new Map();   // Batch 78: how each instance went down
    for (const id of p.resolve) {
      const n = await alrRepo.resolveIfClear(conn, id, t.resolve_after_min); resolved += n;
      if (!n || !wf) continue;
      // Batch 74 (D3): an unplanned database-down that just closed leaves one "please review" record (class B).
      // Batch 75: no review when the outage was (mostly) inside a planned downtime window.
      const row0 = openById.get(id); const now0 = new Date();
      const h0 = row0 && row0.entity_type === 'DATABASE' ? hints.get(Number(row0.entity_id)) : null;
      const rv = outageReview(row0, now0, h0 && row0.first_seen && hintApplies(h0, row0.first_seen, now0) ? hintWords(h0) : null);
      if (rv && row0.first_seen && (await wasPlanned(row0, new Date(row0.first_seen), now0))) continue;
      if (rv) { try { await alrRepo.insertReview(conn, rv); reviews++; } catch (e) { if (!dup(e) && !notMigrated(e)) throw e; } }
    }
    if (wf) { try { expired = await alrRepo.expireReviews(conn, REVIEW_EXPIRE_DAYS); } catch (e) { if (!notMigrated(e)) throw e; } }   // D5: 7 days
    for (const id of p.removed) resolved += await alrRepo.resolveNow(conn, id, 'target_removed');
    await conn.commit();
    const counts = { live: alerts.length, opened: p.insert.length, reopened: p.reopen.length, still: p.touch.length, clearing: p.clearing.length, resolved, held: p.held.length,
                     reviews, expired, unsnoozed };
    Object.assign(lastEvaluation, { at: new Date().toISOString(), ok: true, counts, error: null });
    return counts;
  } catch (e) {
    try { await conn.rollback(); } catch (_) { /* ignore */ }
    Object.assign(lastEvaluation, { at: new Date().toISOString(), ok: false, error: String(e.message).slice(0, 300) });
    throw e;
  } finally { conn.release(); evaluating = false; }
}

// ---- reading (the Alerts page, the Overview): live alerts + what the store knows about them
// Adds to each live alert: first_seen, since (kept when the check gave one), peak_sev, reopened.
// Also returns the open rows the live evaluation no longer shows: HELD ones (unconfirmed) and CLEARING ones.
export async function withLifecycle(conn, alerts, meta) {
  let open;
  try { open = await alrRepo.listOpen(conn); } catch (e) { if (/ORA-00942/.test(String(e.message))) return { alerts, extra: [], ready: false }; throw e; }
  const byKey = new Map(open.map((r) => [r.key, r]));
  let wf = null; try { wf = await alrRepo.openWorkflow(conn); } catch (e) { if (!notMigrated(e)) throw e; }   // Batch 74
  const wfOf = (r) => { const w = wf && wf.get(r.id); return w ? { id: r.id, alert_class: w.alert_class, ack_by: w.ack_by, ack_at: w.ack_at, assigned_to: w.assigned_to,
    snoozed_until: isSnoozed(w) ? w.snoozed_until : null } : { id: r.id }; };
  const out = alerts.map((a) => {
    const r = byKey.get(a.key); if (!r) return { ...a, first_seen: null, peak_sev: a.sev, reopened: 0 };
    return { ...a, since: a.since || r.first_seen, first_seen: r.first_seen, peak_sev: worseSev(r.peak_sev, a.sev), reopened: r.reopen_count, ...wfOf(r) };
  });
  // Batch 74: open class B records (events / outage reviews) wait for a person; they are listed apart, never as "unconfirmed"
  const reviews = open.filter((r) => wf && wf.get(r.id) && wf.get(r.id).alert_class === 'B').map((r) => ({ key: r.key, kind: r.kind, sev: r.sev, source: r.source, host: r.host, env: r.env,
    msg: r.msg, db_id: r.entity_type === 'DATABASE' ? r.entity_id : undefined, server_id: r.entity_type === 'SERVER' ? r.entity_id : undefined, since: r.first_seen, first_seen: r.first_seen, ...wfOf(r) }));
  const isB = new Set(reviews.map((x) => x.id));
  const extra = [];
  if (meta) {
    const p = plan({ open, recent: [], live: alerts, evaluated: meta.evaluated, known: meta.known });
    const held = new Set(p.held), clearing = new Set([...p.clearing, ...p.resolve]);
    for (const r of open) {
      if (isB.has(r.id) || (!held.has(r.id) && !clearing.has(r.id))) continue;
      extra.push({ key: r.key, kind: r.kind, sev: r.sev, peak_sev: r.peak_sev, source: r.source, host: r.host, env: r.env, msg: r.msg,
        db_id: r.entity_type === 'DATABASE' ? r.entity_id : undefined, server_id: r.entity_type === 'SERVER' ? r.entity_id : undefined,
        since: r.first_seen, first_seen: r.first_seen, last_seen: r.last_seen, reopened: r.reopen_count,
        state: held.has(r.id) ? 'unconfirmed' : 'clearing', clear_since: r.clear_since, ...wfOf(r) });
    }
  }
  // Batch 75: alerts inside a planned window are marked "in maintenance" (kept, but no outside message and no review); an overrun says so
  return { alerts: await annotateMaintenance(out), extra: await annotateMaintenance(extra), reviews, ready: true };
}
export async function resolvedAlerts(conn, days) {
  try { return await alrRepo.listResolved(conn, days); } catch (e) { if (/ORA-00942/.test(String(e.message))) return []; throw e; }
}
