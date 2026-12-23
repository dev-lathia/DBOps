// services/registry.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Registry changes that go through the agent: detect, test, provision, verify, remove; PDB sync; abandoned set-ups.
import * as atp from '../atp.js';
import { getPool } from '../db/pool.js';
import { httpErr } from '../lib/util.js';
import { ABANDON_AFTER_TTL_MIN, INSTALL_TOKEN_TTL_MIN, SID_RE } from '../config/constants.js';
import { invalidateAgentConfig } from './collectorsConfig.js';
import { envScoped, runWriteAndWait } from './agentBus.js';
import { runRead } from './reads.js';
import { readLive } from './live.js';
import * as ACT_SQL from '../db/sql/act.js';   // D3c: SQL catalogue
import * as AGT_SQL from '../db/sql/agt.js';   // D3c: SQL catalogue
import * as REG_SQL from '../db/sql/reg.js';   // D3c: SQL catalogue

// Abandoned Add-Server cleanup: a "start Add Server" creates a PENDING reg_servers row + an
// install token. If the flow is NEVER completed (token expired and was never used), the whole
// trail should be removed from everywhere — not left as a dead PENDING row. FK order matters:
// delete the child rows (enrollment tokens, credentials) BEFORE the reg_servers parent row.
// Called on the shared 30s sweep from index.js.
export async function sweepAbandonedSetups() {
  const conn = await (await getPool()).getConnection();
  try {
    // Abandoned = PENDING, never setup_done, and no live unused token (expired or already used).
    const ids = (await conn.execute(
      REG_SQL.SWEEP_ABANDONED_SETUPS_SELECT_SERVERS,
      { mins: INSTALL_TOKEN_TTL_MIN + ABANDON_AFTER_TTL_MIN }
    )).rows.map((x) => Number(x[0]));
    if (ids.length === 0) return 0;
    // child -> parent, in one transaction
    for (const id of ids) {
      await conn.execute(AGT_SQL.SWEEP_ABANDONED_SETUPS_DELETE_ENROLLMENT_TOKENS, { s: id });
      await conn.execute(AGT_SQL.SWEEP_ABANDONED_SETUPS_DELETE_CREDENTIALS, { s: id });
      await conn.execute(REG_SQL.SWEEP_ABANDONED_SETUPS_DELETE_SERVERS, { s: id });
    }
    await conn.commit();
    if (ids.length) console.log('[sweep] removed ' + ids.length + ' abandoned Add-Server entr(y/ies): ' + ids.join(', '));
    return ids.length;
  } catch (e) {
    try { await conn.rollback(); } catch (_) { /* ignore */ }
    if (!/ORA-00942|ORA-00904/.test(String(e.message))) console.error('[sweep] abandoned-setup error:', e.message);
    return 0;
  } finally { conn.release(); }
}
// Register the PDBs the CDB actually has (from V$PDBS via the agent). Adds missing ones only;
// never deletes (DBOPS_APP has no DELETE on REG_PDBS by design).
export async function syncPdbs(databaseId, user) {
  const r = await readLive('pdbs', databaseId, user, { fresh: true });
  const found = ((r.data && r.data.pdbs) || []).filter((x) => !x.is_seed).map((x) => String(x.name));
  const conn = await (await getPool()).getConnection();
  const added = [];
  try {
    const have = new Set((await conn.execute(
      REG_SQL.SYNC_PDBS_SELECT_PDBS, { d: Number(databaseId) })).rows.map((x) => x[0]));
    for (const n of found) {
      if (!/^[A-Za-z][A-Za-z0-9_$#]{0,127}$/.test(n) || have.has(n.toUpperCase())) continue;
      await conn.execute(REG_SQL.SYNC_PDBS_INSERT_PDBS, { d: Number(databaseId), n });
      added.push(n);
    }
    await conn.commit();
  } finally { conn.release(); }
  return { found, added };
}
// ---- Add Database helpers: oratab candidates + a real connection check (agent-side, read-only) ----
export async function listOratab(serverId, user) {
  const id = Number(serverId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid server id', 400);
  return runRead('list_oratab', { type: 'SERVER', id }, user, { fresh: true, waitMs: 40000 });
}
export async function detectDatabase(serverId, sid, user) {
  const id = Number(serverId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid server id', 400);
  if (!/^[A-Za-z0-9_+#.$\-]{1,64}$/.test(String(sid || ''))) throw httpErr('invalid SID', 400);
  return runRead('detect_database', { type: 'SERVER', id, params: { sid: String(sid) } }, user, { fresh: true, waitMs: 110000 });
}
export async function testConnection(serverId, service, user) {
  const id = Number(serverId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid server id', 400);
  if (!/^[A-Za-z0-9_+#.$\-]{1,64}$/.test(String(service || ''))) throw httpErr('invalid service name', 400);
  return runRead('test_connection', { type: 'SERVER', id, params: { service: String(service) } }, user, { fresh: true, waitMs: 40000 });
}
export async function provisionDatabase(serverId, sid, withWrite, user) {
  if (!SID_RE.test(String(sid || ''))) throw httpErr('invalid SID', 400);
  const r = await runWriteAndWait('provision_database', serverId, { dbsid: String(sid), with_write: withWrite !== false }, user);
  // the script prints its step list even when it fails; hand it to the UI either way
  if (r.data && Array.isArray(r.data.steps)) return { ok: !!r.data.ok, ...r.data, job_id: r.job_id };
  throw httpErr('provisioning failed: ' + (r.raw || r.status), 502);
}
export async function verifyDatabase(databaseId, user) {
  const id = Number(databaseId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid database id', 400);
  const r = await runRead('verify_database', { type: 'DATABASE', id }, user, { fresh: true, waitMs: 45000 });
  return r.data;
}
export async function removeDatabase(databaseId, user) {
  const id = Number(databaseId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid database id', 400);
  const conn = await (await getPool()).getConnection();
  let row;
  try {
    let r;
    try { r = await conn.execute(REG_SQL.REMOVE_DATABASE_SELECT_DATABASES, [id]); }
    catch (_) { r = await conn.execute(REG_SQL.REMOVE_DATABASE_SELECT_DATABASES_2, [id]); }
    if (!r.rows.length) throw httpErr('unknown database', 404);
    row = r.rows[0];
  } finally { conn.release(); }
  const [serverId, env, name, sid, managed] = [Number(row[0]), row[1], row[2], row[3], Number(row[4]) === 1];
  if (!envScoped(user, env)) throw httpErr('not scoped to this environment', 403);
  const steps = [];
  if (managed && sid) {
    try {
      const r = await runWriteAndWait('deprovision_database', serverId, { dbsid: String(sid) }, user, 190000);
      if (r.data && Array.isArray(r.data.steps)) for (const s2 of r.data.steps) steps.push(s2);
      else steps.push({ name: 'drop_users', status: 'warn', detail: 'agent did not return a result: ' + (r.raw || r.status) });
    } catch (e) {
      // agent unreachable / busy: the registry removal still proceeds (the database may be down or decommissioned)
      steps.push({ name: 'drop_users', status: 'warn', detail: 'accounts were NOT dropped on the database (' + e.message + ') — drop ' + (sid ? 'the DBOps accounts' : 'them') + ' manually if the database still exists' });
    }
  } else {
    steps.push({ name: 'drop_users', status: 'skipped', detail: 'accounts were not created by DBOps — nothing to drop' });
  }
  const c3 = await (await getPool()).getConnection();
  try {
    await c3.execute(REG_SQL.REMOVE_DATABASE_BEGIN_REMOVE_DATABASE, { id });
    try { await c3.execute(REG_SQL.REMOVE_DATABASE_DELETE_DB_LOGTABLES, { id }); await c3.commit(); } catch (_e) { /* table not created yet (migration 031) */ }
    steps.push({ name: 'registry', status: 'ok', detail: 'removed ' + name + ' and its telemetry/current-state rows from the registry' });
  } catch (e) {
    steps.push({ name: 'registry', status: 'error', detail: String(e.message).split('\n')[0].slice(0, 200) });
    return { ok: false, steps };
  } finally { c3.release(); }
  if (atp.hasFiles(id)) { atp.removeFiles(id); steps.push({ name: 'atp_files', status: 'ok', detail: 'deleted the stored wallet and credential for this ATP database' }); }
  invalidateAgentConfig();
  return { ok: true, steps };
}
// ---------------------------------------------------------------------------------------------------------------------
// Batch 20.1 — remove a server from the registry.
// RULE (user decision 2026-10-25): a server can only be removed when it has NO databases registered. The operator must
// remove its databases first (that is where the platform accounts are dropped and the telemetry history goes); only then
// is the server removed. We never cascade from a server into databases — that would hide an irreversible step.
// What goes: the registry row, the agent credential + install tokens, the server's current state / filesystems / history /
// cron inventory (REG_REMOVE_SERVER discovers every table with a SERVER_ID column). What stays: the audit log, the job log
// and past notifications (insert-only records). The agent process on the host is NOT touched (outbound-only model): it is
// rejected by the hub from now on and must be stopped on the host — the result says how.
// ---------------------------------------------------------------------------------------------------------------------
export async function removeServer(serverId, user) {
  const id = Number(serverId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid server id', 400);
  const conn = await (await getPool()).getConnection();
  let host, env, method, dbNames, running;
  try {
    const r = await conn.execute(REG_SQL.REMOVE_SERVER_SELECT_SERVERS, [id]);
    if (!r.rows.length) throw httpErr('unknown server', 404);
    [host, env, method] = [r.rows[0][0], r.rows[0][1], r.rows[0][2]];
    if (!envScoped(user, env)) throw httpErr('not scoped to this environment', 403);
    if (String(method || '') === 'hub_direct')
      throw httpErr('This is the virtual "Oracle ATP (cloud)" server — it has no host. Remove its ATP databases instead; the entry itself stays.', 400);
    const d = await conn.execute(REG_SQL.REMOVE_SERVER_SELECT_DATABASES, [id]);
    dbNames = d.rows.map((x) => String(x[0]));
    const j = await conn.execute(
      ACT_SQL.REMOVE_SERVER_SELECT_RUN_LOG, [id]);
    running = Number(j.rows[0][0]) || 0;
  } finally { conn.release(); }
  if (dbNames.length) {
    const e = httpErr(`${host} still has ${dbNames.length} database${dbNames.length === 1 ? '' : 's'} registered (${dbNames.join(', ')}). ` +
      `Remove ${dbNames.length === 1 ? 'it' : 'them'} first (Admin → Registry → Registered databases), then remove the server.`, 409);
    e.databases = dbNames; throw e;
  }
  if (running) throw httpErr(`A job is still running on ${host} — wait for it to finish (or time out) and try again.`, 409);
  const steps = [{ name: 'databases', status: 'ok', detail: 'no databases are registered on this server' }];
  const c2 = await (await getPool()).getConnection();
  try {
    await c2.execute(REG_SQL.REMOVE_SERVER_BEGIN_REMOVE_SERVER, { id });
    steps.push({ name: 'registry', status: 'ok', detail: `removed ${host}, its agent credential and install tokens, and its current-state / history rows` });
  } catch (e) {
    const m = String(e.message || '');
    if (/ORA-20010/.test(m)) throw httpErr('A database was registered on this server while you were removing it — remove it first.', 409);
    steps.push({ name: 'registry', status: 'error', detail: m.split('\n')[0].slice(0, 220) });
    return { ok: false, steps };
  } finally { c2.release(); }
  invalidateAgentConfig();
  steps.push({ name: 'agent', status: 'warn', detail: `The agent on ${host} is still installed — DBOps never connects into a server, so it cannot remove it. The hub now rejects its credential; it backs off and logs a message. Stop it on the host: systemd tier: 'systemctl stop dbops-agent' and 'systemctl disable dbops-agent' (add --user for the user-level unit); cron tier: stop the dbops_agent.py process and delete the crontab line ending in '# dbops-agent'; then delete the install directory.` });
  return { ok: true, host, steps };
}
export async function dbIdsForServer(serverId) {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      REG_SQL.DB_IDS_FOR_SERVER_SELECT_DATABASES, { s: Number(serverId) });
    return r.rows.map((x) => Number(x[0]));
  } finally { conn.release(); }
}
