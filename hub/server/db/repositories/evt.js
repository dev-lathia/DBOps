// db/repositories/evt.js — what the agent reads from an alert log, and block corruption (migration 053, Batch 78).
// Takes an open connection; never commits or releases; a missing column / table (before 053) comes back to the caller as the error.
// Unit tests: server/test/repositories/evt.test.mjs.
import oracledb from 'oracledb';
import * as SQL from '../sql/evt.js';

const iso = (d) => (d ? new Date(d).toISOString() : null);
const num = (v) => (v == null ? null : Number(v));
const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
const RULES_AS_TEXT = { fetchInfo: { RULES: { type: oracledb.STRING } } };
const parseRules = (t) => { try { const a = JSON.parse(t || 'null'); return Array.isArray(a) ? a : null; } catch (_) { return null; } };

// h = lib/oraEvents cleanHint() result
export async function setStopHint(conn, dbId, h) {
  return (await conn.execute(SQL.UPDATE_STOP_HINT, { k: clip(h.kind, 12), m: clip(h.mode, 16), a: h.at ? new Date(h.at) : null, s: h.started ? new Date(h.started) : null,
    e: clip(h.evidence, 300), c: h.complete ? 1 : 0, d: dbId })).rowsAffected || 0;
}
// c = { ranges, blocks, files, nologging_blocks, via } (numbers or null)
export async function setCorruption(conn, dbId, c) {
  return (await conn.execute(SQL.UPDATE_CORRUPTION, { r: num(c.ranges), b: num(c.blocks), f: num(c.files), n: num(c.nologging_blocks), v: clip(c.via, 30), d: dbId })).rowsAffected || 0;
}
export async function setWatchState(conn, dbId, w) {
  return (await conn.execute(SQL.UPDATE_ALOG_STATE, { w: w.watching ? 1 : 0, rf: clip(w.rules_from, 160), e: clip(w.error, 300), d: dbId })).rowsAffected || 0;
}
// rules = cleaned list, or null with an error (the old copy is kept, only the error is recorded)
export async function saveIgnoreCopy(conn, dbId, owner, table, rules, error) {
  await conn.execute(SQL.MERGE_ORA_IGNORE, { d: dbId, o: clip(owner, 128), t: clip(table, 128), r: { val: rules ? JSON.stringify(rules) : null, type: oracledb.CLOB },
    n: rules ? rules.length : null, e: clip(error, 300) });
}
export async function ignoreCopy(conn, dbId) {
  const r = (await conn.execute(SQL.SELECT_ORA_IGNORE, { d: dbId }, RULES_AS_TEXT)).rows[0];
  return r ? { owner: r[0] || null, table: r[1] || null, rules: parseRules(r[2]), count: num(r[3]), error: r[4] || null, read_at: iso(r[5]) } : null;
}
// { databaseId: { owner, table } } for the server's databases whose own ignore table is known
export async function ignoreTablesForServer(conn, serverId) {
  const out = {};
  for (const [d, o, t] of (await conn.execute(SQL.SELECT_IGNORE_TABLES_FOR_SERVER, { s: serverId })).rows) out[Number(d)] = { owner: o, table: t };
  return out;
}
// { databaseId: { from: '<primary name> (primary)', rules } } for the server's databases that have a Data Guard primary with a known list
export async function primaryRulesForServer(conn, serverId) {
  const out = {};
  for (const [d, _p, name, rules] of (await conn.execute(SQL.SELECT_PRIMARY_RULES_FOR_SERVER, { s: serverId }, RULES_AS_TEXT)).rows) {
    const list = parseRules(rules); if (list) out[Number(d)] = { from: String(name || 'primary') + ' (primary)', rules: list };
  }
  return out;
}
// Map(dbId -> hint) of every database that has one
export async function stopHints(conn) {
  const m = new Map();
  for (const [d, k, mo, at, st, ev, c] of (await conn.execute(SQL.SELECT_STOP_HINTS)).rows)
    m.set(Number(d), { kind: String(k).toLowerCase(), mode: mo || null, at: iso(at), started: iso(st), evidence: ev || null, complete: Number(c) === 1 });
  return m;
}
export async function corruption(conn) {
  return (await conn.execute(SQL.SELECT_CORRUPTION)).rows.map(([id, name, env, host, ranges, blocks, files, nolog, via]) => ({
    db_id: Number(id), name, env, host, ranges: num(ranges), blocks: num(blocks), files: num(files), nologging: num(nolog), via: via || null }));
}
export async function watchState(conn, dbId) {
  const r = (await conn.execute(SQL.SELECT_WATCH_STATE, { d: dbId })).rows[0];
  if (!r) return null;
  return { watching: r[0] == null ? null : Number(r[0]) === 1, rules_from: r[1] || null, error: r[2] || null, at: iso(r[3]),
    stop: r[4] ? { kind: String(r[4]).toLowerCase(), mode: r[5] || null, at: iso(r[6]), started: iso(r[7]), evidence: r[8] || null, complete: Number(r[9]) === 1 } : null,
    corruption: r[11] == null ? null : { ranges: num(r[10]), blocks: num(r[11]), files: num(r[12]), nologging_blocks: num(r[13]), via: r[14] || null, at: iso(r[15]) } };
}
// dbops_maint.py: the server's databases matching a name (registered name, live unique name or SID)
export async function serverDatabasesByName(conn, serverId, name) {
  const n = String(name || '').toUpperCase();
  return (await conn.execute(SQL.SELECT_SERVER_DATABASE_BY_NAME, { s: serverId, n, n2: n, n3: n })).rows.map(([id, nm, env]) => ({ id: Number(id), name: nm, env: env || null }));
}
export async function server(conn, serverId) {
  const r = (await conn.execute(SQL.SELECT_SERVER, { s: serverId })).rows[0];
  return r ? { id: Number(r[0]), hostname: r[1], env: r[2] || null } : null;
}
export async function dbTarget(conn, dbId) {
  const r = (await conn.execute(SQL.SELECT_DB_TARGET, { d: dbId })).rows[0];
  return r ? { db_id: Number(dbId), source: r[0], env: r[1] || null, host: r[2] || null } : null;
}

// ---- Batch 78b: the ORA ignore-list editor (D13) ----
// [{ id, name, env, host, ownTable: 'OWNER.TABLE' | null, rules | null, count, error, readAt, rulesFrom, role, openMode }]
export async function ignoreOverview(conn) {
  return (await conn.execute(SQL.SELECT_IGNORE_OVERVIEW, {}, RULES_AS_TEXT)).rows.map((r) => ({
    id: Number(r[0]), name: r[1], env: r[2] || null, host: r[3] || null, ownTable: r[4] && r[5] ? r[4] + '.' + r[5] : null,
    rules: parseRules(r[6]), count: num(r[7]), error: r[8] || null, readAt: iso(r[9]), rulesFrom: r[10] || null, role: r[11] || null, openMode: r[12] || null }));
}
// { owner, table } or null
export async function ignoreTableFor(conn, dbId) {
  const r = (await conn.execute(SQL.SELECT_IGNORE_TABLE_FOR_DB, { d: dbId })).rows[0];
  return r && r[0] && r[1] ? { owner: r[0], table: r[1] } : null;
}
