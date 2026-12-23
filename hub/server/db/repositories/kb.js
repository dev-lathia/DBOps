// db/repositories/kb.js — the alert knowledge base (migration 055, Batch 79): runbooks + history, and "what fixed it".
// Takes an open connection; never commits or releases. Unit tests: server/test/repositories/kb.test.mjs.
import oracledb from 'oracledb';
import * as SQL from '../sql/kb.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);
const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
const AS_TEXT = { fetchInfo: { BODY: { type: oracledb.STRING } } };   // the runbook CLOB as text

const rbOf = ([id, kind, env, title, body, by, at]) => ({ id: Number(id), kind, environment: env || null, title, body: body == null ? '' : String(body), updated_by: by || null, updated_at: iso(at) });
export async function runbooks(conn) { return (await conn.execute(SQL.SELECT_RUNBOOKS, {}, AS_TEXT)).rows.map(rbOf); }
// Save (insert or replace) one runbook and write its history row. -> 'created' | 'updated'
export async function saveRunbook(conn, r, user) {
  const b = { t: clip(r.title, 120), b: r.body, u: clip(user, 100), k: r.kind, e: r.environment || null };
  const n = (await conn.execute(SQL.UPDATE_RUNBOOK, b)).rowsAffected;
  if (!n) await conn.execute(SQL.INSERT_RUNBOOK, { k: r.kind, e: r.environment || null, t: clip(r.title, 120), b: r.body, u: clip(user, 100) });
  await conn.execute(SQL.INSERT_RUNBOOK_HIST, { k: r.kind, e: r.environment || null, a: 'SAVE', t: clip(r.title, 120), b: r.body, u: clip(user, 100) });
  return n ? 'updated' : 'created';
}
export async function deleteRunbook(conn, kind, env, user) {
  const n = (await conn.execute(SQL.DELETE_RUNBOOK, { k: kind, e: env || null })).rowsAffected;
  if (n) await conn.execute(SQL.INSERT_RUNBOOK_HIST, { k: kind, e: env || null, a: 'DELETE', t: null, b: null, u: clip(user, 100) });
  return n;
}
export async function runbookHistory(conn, kind) {
  return (await conn.execute(SQL.SELECT_RUNBOOK_HIST, { k: kind }, AS_TEXT)).rows.map(([id, k, env, action, title, body, by, at]) => ({
    id: Number(id), kind: k, environment: env || null, action, title: title || null, body: body == null ? null : String(body), changed_by: by || null, changed_at: iso(at) }));
}

const fixOf = ([id, aid, kind, et, eid, env, src, msg, text, script, by, at, same]) => ({ id: Number(id), alert_id: aid == null ? null : Number(aid), kind,
  entity_type: et || null, entity_id: eid == null ? null : Number(eid), environment: env || null, source: src || null, alert_msg: msg || null,
  text, script: script || null, by: by || null, at: iso(at), same_target: Number(same) === 1 });
export async function addFix(conn, a, fix, user) {
  await conn.execute(SQL.INSERT_FIX, { aid: a.id ?? null, k: a.kind, et: a.entity_type || null, eid: a.entity_id ?? null, env: clip(a.env, 20), src: clip(a.source, 128),
    msg: clip(a.msg, 400), tx: clip(fix.text, 1000), sc: clip(fix.script, 4000), u: clip(user, 100) });
}
export async function fixesFor(conn, kind, entityType, entityId) {
  return (await conn.execute(SQL.SELECT_FIXES_FOR, { et: entityType || null, eid: entityId ?? null, k: kind })).rows.map(fixOf);
}
export async function fixesOfAlert(conn, id) { return (await conn.execute(SQL.SELECT_FIXES_OF_ALERT, { id })).rows.map(fixOf); }
export async function fixesByKind(conn, kind) { return (await conn.execute(SQL.SELECT_FIXES_BY_KIND, { k: kind })).rows.map(fixOf); }
export async function fixCounts(conn) {
  const out = {}; for (const [k, n, at] of (await conn.execute(SQL.SELECT_FIX_COUNTS)).rows) out[k] = { n: Number(n), last_at: iso(at) };
  return out;
}
