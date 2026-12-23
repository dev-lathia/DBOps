// db/repositories/ictl.js — database start / stop buttons (Batch 81, migration 057). Takes an open connection; never commits or releases.
// Unit tests: server/test/instance/instanceControl.test.mjs.
import * as SQL from '../sql/ictl.js';

// -> { id, name, environment, sid, dbType, serverId, hostname } or null
export async function database(conn, id) {
  const r = (await conn.execute(SQL.SELECT_DB, { id })).rows[0];
  return r ? { id: Number(r[0]), name: r[1], environment: r[2] || null, sid: r[3] || null, dbType: r[4] || null, serverId: Number(r[5]), hostname: r[6] || null } : null;
}
// -> [window ids]
export async function shutdownWindows(conn, dbId) {
  return (await conn.execute(SQL.SELECT_SHUTDOWN_WINDOWS, { id: dbId })).rows.map((r) => Number(r[0]));
}
