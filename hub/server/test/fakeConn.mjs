// test/fakeConn.mjs — a stand-in for an oracledb connection, for repository unit tests (code reform D3c3, Batch 52).
// fakeConn(answer): answer(sql, binds) returns what execute() should return ({ rows, rowsAffected, … }) or throws.
// The default answer is "no rows". Every execute() is recorded in conn.calls as { sql, binds } (plus opts when the
// caller passed execute options, e.g. fetchInfo — Batch 56).
// Nothing here touches a database: repositories only ever see this object.
export function fakeConn(answer = () => ({ rows: [] })) {
  const calls = [];
  const exec = async (sql, binds, opts) => { calls.push(opts === undefined ? { sql, binds } : { sql, binds, opts }); const r = await answer(sql, binds); return { rows: [], rowsAffected: 0, ...r }; };
  return {
    calls,
    execute: exec,
    executeMany: exec,
    commit: async () => { calls.push({ commit: true }); },
    rollback: async () => { calls.push({ rollback: true }); },
    release: async () => {},
  };
}
// Answer by statement: rowsFor(new Map([[SQL.X, [[1, 'a']]]])) — statements not in the map get no rows.
export const rowsFor = (map) => (sql) => ({ rows: map.get(sql) || [] });
