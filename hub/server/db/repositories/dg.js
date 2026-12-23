// db/repositories/dg.js — Data Guard groups (migration 049, Batch 72). Takes an open connection; never commits or releases.
// Unit tests: server/test/repositories/dg.test.mjs (node --test).
import oracledb from 'oracledb';
import * as SQL from '../sql/dg.js';

const iso = (v) => (v ? new Date(v).toISOString() : null);

// The group id for DBID + DB_NAME, creating the group when it is new. Returns { groupId, created }.
export async function ensureGroup(conn, dbid, dbName) {
  const r = (await conn.execute(SQL.FIND_GROUP, { dbid, n: dbName })).rows;
  if (r.length) { await conn.execute(SQL.TOUCH_GROUP, { g: Number(r[0][0]) }); return { groupId: Number(r[0][0]), created: false }; }
  const ins = await conn.execute(SQL.INSERT_GROUP, { dbid, n: dbName, gid: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } });
  return { groupId: Number(ins.outBinds.gid[0]), created: true };
}
export async function groupMembers(conn, groupId) {
  return (await conn.execute(SQL.GROUP_MEMBERS, { g: groupId })).rows.map(([u, d, role, p, first, last, chg]) => ({
    db_unique_name: String(u), database_id: d == null ? null : Number(d), role: role || null, parent: p || null,
    first_seen_at: iso(first), last_seen_at: iso(last), role_changed_at: iso(chg) }));
}
export async function insertMember(conn, groupId, m) {
  await conn.execute(SQL.INSERT_MEMBER, { g: groupId, u: m.db_unique_name, d: m.database_id == null ? null : m.database_id, r: m.role || null, p: m.parent || null });
}
export async function updateMember(conn, groupId, m, roleChanged) {
  await conn.execute(SQL.UPDATE_MEMBER, { d: m.database_id == null ? null : m.database_id, r: m.role || null, p: m.parent || null, chg: roleChanged ? 1 : 0, g: groupId, u: m.db_unique_name });
}
export async function insertRoleChange(conn, groupId, m, oldRole, newRole) {
  await conn.execute(SQL.INSERT_ROLE_CHANGE, { g: groupId, u: m.db_unique_name, d: m.database_id == null ? null : m.database_id, o: oldRole || null, n: newRole || null });
}
export async function groupOfDatabase(conn, dbId) {
  const r = (await conn.execute(SQL.GROUP_OF_DATABASE, { d: dbId })).rows;
  return r.length ? { group_id: Number(r[0][0]), dbid: String(r[0][1]), db_name: String(r[0][2]), updated_at: iso(r[0][3]) } : null;
}
export async function recentRoleChanges(conn, groupId) {
  return (await conn.execute(SQL.RECENT_ROLE_CHANGES, { g: groupId })).rows.map(([u, d, o, n, at]) => ({
    db_unique_name: String(u), database_id: d == null ? null : Number(d), old_role: o || null, new_role: n || null, changed_at: iso(at) }));
}
// { UNIQUE_NAME: { id, name, environment } } for every registered database whose live DB_UNIQUE_NAME is known
export async function databasesByUniqueName(conn) {
  const out = {};
  for (const [id, u, name, env] of (await conn.execute(SQL.DATABASES_BY_UNIQUE_NAME)).rows) if (u) out[String(u)] = { id: Number(id), name: name || null, environment: env || null };
  return out;
}
export async function dgConfiguredDatabases(conn) {
  return (await conn.execute(SQL.DG_CONFIGURED_DATABASES)).rows.map((x) => Number(x[0]));
}
