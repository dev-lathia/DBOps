// services/alertActions.js — Batch 74 (feature plan 1.2): what a person does with an alert. Acknowledge ("I'm on it"), add a note,
// assign to a user, snooze (1 h / 4 h / until tomorrow 08:00), and close a class B record with a reason. Every action is written
// to the alert's timeline (ALR_EVENTS) and to the audit trail. Who: users with ack.alerts (DBAs, admins) who can see the target (D12) —
// the alert's environment must be in the user's scope. Before migration 050 the actions answer 409 "apply migration 050".
import { getPool } from '../db/pool.js';
import * as alrRepo from '../db/repositories/alr.js';
import { envScoped } from './agentBus.js';
import { validateAction } from '../lib/alertWorkflow.js';
import { alertKnowledge } from './runbooks.js';   // Batch 79: the runbook + the last fixes

const notMigrated = (e) => /ORA-00904|ORA-00942/.test(String(e && e.message));
const err = (msg, status) => Object.assign(new Error(msg), { status });
const who = (user) => String((user && (user.username || user.name || user.userId)) || 'unknown');

export async function loadScoped(conn, id, user) {   // exported for services/runbooks.js (Batch 79)
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw err('alert id required', 400);
  let row;
  try { row = await alrRepo.alertById(conn, n); } catch (e) { if (notMigrated(e)) throw err('apply migration 050 first (alert workflow)', 409); throw e; }
  if (!row) throw err('unknown alert', 404);
  if (row.env && !envScoped(user, row.env)) throw err('not scoped to this environment', 403);
  return row;
}
export async function alertDetail(id, user) {
  const conn = await (await getPool()).getConnection();
  try {
    const row = await loadScoped(conn, id, user);
    return { alert: row, events: await alrRepo.events(conn, row.id), knowledge: await alertKnowledge(conn, row) };   // knowledge: Batch 79
  } finally { conn.release(); }
}
export async function alertAction(id, action, body, user) {
  const conn = await (await getPool()).getConnection();
  try {
    const row = await loadScoped(conn, id, user);
    const v = validateAction(action, body, row);
    if (!v.ok) throw err(v.error, v.status || 400);
    const u = who(user);
    let n = 1;
    if (action === 'ack') n = await alrRepo.ack(conn, row.id, u);
    else if (action === 'unack') n = await alrRepo.unack(conn, row.id);
    else if (action === 'assign') n = await alrRepo.assign(conn, row.id, v.to);
    else if (action === 'snooze') n = await alrRepo.snooze(conn, row.id, v.minutes);
    else if (action === 'unsnooze') n = await alrRepo.unsnooze(conn, row.id);
    else if (action === 'close') n = await alrRepo.closeEvent(conn, row.id, u, v.reason);
    if (!n) throw err('this alert changed meanwhile — refresh and try again', 409);
    const text = action === 'assign' ? ('to ' + v.to + (v.text ? ' — ' + v.text : '')) : action === 'close' ? (v.reason.replace(/_/g, ' ') + (v.text ? ' — ' + v.text : '')) : v.text;
    await alrRepo.addEvent(conn, row.id, u, action === 'close' && row.kind === 'outage_review' ? 'review' : action, text);
    await conn.commit();
    const after = await alrRepo.alertById(conn, row.id);
    return { alert: after, events: await alrRepo.events(conn, row.id), knowledge: await alertKnowledge(conn, after || row) };   // knowledge: Batch 79
  } catch (e) {
    try { await conn.rollback(); } catch (_) { /* ignore */ }
    if (notMigrated(e)) throw err('apply migration 050 first (alert workflow)', 409);
    throw e;
  } finally { conn.release(); }
}
