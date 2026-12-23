// lib/alertWorkflow.js — Batch 74 (feature plan 1.1 / 1.2): the pure rules of the alert workflow. No database, no clock of its
// own (the caller passes `now`). Unit tests: test/alerts/workflow.test.mjs.
import { SEV_RANK } from './alertPlan.js';

export const ACTIONS = ['ack', 'unack', 'note', 'assign', 'snooze', 'unsnooze', 'close'];
export const CLOSE_REASONS = ['fixed', 'expected', 'false_alarm', 'duplicate'];
export const REVIEW_CAUSES = ['os_patch', 'db_patch', 'planned_work', 'crash', 'network', 'storage', 'human_error', 'other'];
export const REVIEW_EXPIRE_DAYS = 7;                       // D5
const USER_RE = /^[A-Za-z0-9._@-]{1,100}$/;
const pad = (n) => String(n).padStart(2, '0');
const hm = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
const dm = (d) => pad(d.getDate()) + '-' + pad(d.getMonth() + 1);

// Snooze choices -> minutes. 'tomorrow' = until 08:00 tomorrow (hub's local time).
export function snoozeMinutes(choice, now = new Date()) {
  if (choice === '1h') return 60;
  if (choice === '4h') return 240;
  if (choice === 'tomorrow') { const t = new Date(now); t.setDate(t.getDate() + 1); t.setHours(8, 0, 0, 0); return Math.max(1, Math.round((t - now) / 60000)); }
  return null;
}
// A snoozed alert comes back at once when it gets worse than when it was snoozed.
export const snoozeBroken = (snoozeSev, sevNow) => !!snoozeSev && (SEV_RANK[sevNow] ?? 9) < (SEV_RANK[snoozeSev] ?? 9);
export const isSnoozed = (wf, now = new Date()) => !!(wf && wf.snoozed_until && new Date(wf.snoozed_until) > now);

// Check an action request. -> { ok, minutes?, text?, to?, reason? } or { ok: false, error }
export function validateAction(action, body, row) {
  if (!ACTIONS.includes(action)) return { ok: false, error: 'unknown action' };
  if (!row) return { ok: false, error: 'unknown alert', status: 404 };
  if (row.resolved_at) return { ok: false, error: 'this alert is already closed', status: 409 };
  const b = body || {};
  const text = b.text == null ? null : String(b.text).trim().slice(0, 1000) || null;
  if (action === 'note') return text ? { ok: true, text } : { ok: false, error: 'write a note' };
  if (action === 'assign') { const to = String(b.to || '').trim(); return USER_RE.test(to) ? { ok: true, to, text } : { ok: false, error: 'choose a user' }; }
  if (action === 'snooze') { const m = snoozeMinutes(b.for); return m ? { ok: true, minutes: m, text: text || b.for } : { ok: false, error: 'snooze for 1h, 4h or tomorrow' }; }
  if (action === 'close') {
    if ((row.alert_class || 'A') !== 'B') return { ok: false, error: 'this alert closes by itself when the problem is gone; acknowledge it instead', status: 409 };
    const reason = String(b.reason || '');
    if (!CLOSE_REASONS.includes(reason)) return { ok: false, error: 'choose a reason: ' + CLOSE_REASONS.join(', ') };
    if (row.kind === 'outage_review' && !text && !REVIEW_CAUSES.includes(String(b.cause || ''))) return { ok: false, error: 'say what caused the outage' };
    const cause = REVIEW_CAUSES.includes(String(b.cause || '')) ? String(b.cause) : null;
    return { ok: true, reason, text: [cause ? 'cause: ' + cause.replace(/_/g, ' ') : null, text].filter(Boolean).join(' — ') || null };
  }
  return { ok: true, text };
}
// When an unplanned "database down" alert closes, one class B record asks a person to review it (D3).
// row = the resolved db_down row; now = when it resolved. Planned windows (Batch 75) skip this.
// Batch 78: hw = lib/oraEvents hintWords() of how it went down (from the alert log), when it belongs to this outage.
export function outageReview(row, now = new Date(), hw = null) {
  if (!row || row.kind !== 'db_down' || row.entity_type !== 'DATABASE' || row.entity_id == null) return null;
  const from = row.first_seen ? new Date(row.first_seen) : null;
  const mins = from ? Math.max(1, Math.round((now - from) / 60000)) : null;
  const span = from ? (dm(from) === dm(now) ? `${dm(from)} ${hm(from)}–${hm(now)}` : `${dm(from)} ${hm(from)} – ${dm(now)} ${hm(now)}`) : 'just now';
  return { key: `outage_review:db:${row.entity_id}:${row.id}`, entity_type: 'DATABASE', entity_id: row.entity_id, source: row.source, host: row.host, env: row.env,
    msg: `Unplanned outage ${span}${mins ? ` (${mins} min)` : ''} — ${hw ? hw.review : 'please review: what caused it?'}`, cause_hint: hw ? hw.cause : null };
}
