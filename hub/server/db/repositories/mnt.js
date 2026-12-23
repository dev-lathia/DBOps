// db/repositories/mnt.js — planned downtime (migration 051, Batch 75). Takes an open connection; never commits or releases.
// Unit tests: server/test/repositories/mnt.test.mjs.
import oracledb from 'oracledb';
import * as SQL from '../sql/mnt.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);
const rowOf = (r) => ({ id: Number(r[0]), scope_type: r[1], scope_id: r[2] == null ? null : Number(r[2]), environment: r[3] || null, reason: r[4],
  starts_at: iso(r[5]), ends_at: iso(r[6]), recur: r[7] || 'NONE', recur_days: r[8] || null, recur_until: iso(r[9]), source: r[10],
  created_by: r[11] || null, created_at: iso(r[12]), ended_at: iso(r[13]), ended_by: r[14] || null, status: r[15] || 'CONFIRMED', confirmed_by: r[16] || null, confirmed_at: iso(r[17]) });
export async function windows(conn, daysBack) { return (await conn.execute(SQL.SELECT_WINDOWS, { d: daysBack, d2: daysBack })).rows.map(rowOf); }
export async function windowById(conn, id) { const r = (await conn.execute(SQL.SELECT_WINDOW, { id })).rows[0]; return r ? rowOf(r) : null; }
export async function insertWindow(conn, w, source, user) {
  const stat = w.status === 'TENTATIVE' ? 'TENTATIVE' : 'CONFIRMED';
  const r = await conn.execute(SQL.INSERT_WINDOW, { st: w.scope_type, sid: w.scope_id, env: w.environment, r: w.reason, s: w.starts_at, e: w.ends_at,
    rc: w.recur || 'NONE', rd: w.recur_days || null, ru: w.recur_until || null, src: source, u: user, stat, stat2: stat, u2: user, stat3: stat,
    id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
  return Number(r.outBinds.id[0]);
}
export async function confirmWindow(conn, id, user) { return (await conn.execute(SQL.CONFIRM_WINDOW, { u: user, id })).rowsAffected || 0; }
export async function endWindow(conn, id, user) { return (await conn.execute(SQL.END_WINDOW, { u: user, id })).rowsAffected || 0; }
export async function targets(conn) {
  const db = {}; const srv = {};
  for (const [id, sid, env] of (await conn.execute(SQL.DATABASE_TARGETS)).rows) db[Number(id)] = { server_id: sid == null ? null : Number(sid), env: env || null };
  for (const [id, env] of (await conn.execute(SQL.SERVER_TARGETS)).rows) srv[Number(id)] = { env: env || null };
  return { db, srv };
}
// Batch 78: running "start now" / command windows on one database or server (dbops_maint.py stop / status)
export async function runningForScope(conn, scopeType, scopeId) {
  return (await conn.execute(SQL.SELECT_RUNNING_FOR_SCOPE, { st: scopeType, sid: scopeId })).rows.map(rowOf);
}
