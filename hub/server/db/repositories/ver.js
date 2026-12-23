// db/repositories/ver.js — DBOPS_SCHEMA_VERSION (read-only). Batch 67 (versions in the app).
// Like every repository: takes an open connection, runs its catalogue statement, turns rows into plain objects; the caller
// decides what a missing table means. Unit tests: server/test/repositories/ver.test.mjs (node --test).
import * as SQL from '../sql/ver.js';

// [{ file, number, kind, applied_at }] oldest first; number = the 3-digit prefix of the file name (043_x.sql -> '043').
export async function schemaVersionRows(conn) {
  const r = (await conn.execute(SQL.SCHEMA_VERSION_ROWS)).rows;
  return r.map((x) => {
    const file = String(x[0] || '');
    const m = /^(\d{3})/.exec(file);
    return { file, number: m ? m[1] : null, kind: x[1] == null ? null : String(x[1]), applied_at: x[2] == null ? null : String(x[2]) };
  });
}
// The highest migration number recorded ('047'), or null when nothing is recorded.
export function newestNumber(rows) {
  let best = null;
  for (const r of rows || []) if (r.number && (best == null || r.number > best)) best = r.number;
  return best;
}
