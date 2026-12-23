// db/pool.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// The one Oracle connection pool (DBOPS_APP), opened on first use.
import oracledb from 'oracledb';

export const DB = {
  user: process.env.DBOPS_USER || 'DBOPS_APP',
  password: process.env.DBOPS_PASSWORD,
  connectString: process.env.DBOPS_CONN || '127.0.0.1:1523/dbops',
  thin: true,
};
export let pool;
export async function getPool() {
  if (!pool) {
    if (!DB.password) throw new Error('DBOPS_PASSWORD is not set — export it (see dbops_env.sh) before starting the hub');
    pool = await oracledb.createPool({ ...DB, poolMin: 1, poolMax: 5, poolTimeout: 10000 });
    console.log('[agent] DB pool ready as', DB.user);
  }
  return pool;
}
export async function closeP3() { /* close() already handles the shared pool */ }
export async function close() { if (pool) { await pool.close(); pool = null; } }
