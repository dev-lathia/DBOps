// agent.js — DBOps Phase 1: agent enrollment + OS telemetry ingest.
// Runs as DBOPS_APP (least-privilege DML only) via the oracledb pool, matching auth.js conventions.
//
// Security model (architecture doc §4.2, §5, §6.1):
//   - AGT_ENROLLMENT_TOKENS.token_hash  = SHA-256  (NOT scrypt).
//   - AGT_CREDENTIALS.credential_hash   = SHA-256  (NOT scrypt).
//     These are high-entropy machine-generated random secrets, not human passwords.
//     scrypt's random per-row salt would make "recompute SHA256(candidate) and compare to the
//     stored hash" impossible without already knowing which row to check — so SHA-256 (fast,
//     deterministic, no salt) is the correct primitive here. SEC_USERS.password_hash stays scrypt.
//   - Raw bootstrap token and raw agent credential are returned to the caller EXACTLY ONCE
//     (at generation / at enrollment). The hub stores only their hashes; it never logs or
//     re-returns the raw value.
//
// NOTE on binds: oracledb thin mode is used with NAMED binds (object params) throughout,
// because positional :n bind arrays with mixed types (number + string) mis-assign column
// types in thin mode (a known quirk). Named binds are the reliable pattern in this stack.
import oracledb from 'oracledb';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as atp from './atp.js';
import { normalizeResolve, logTableParams, logTableParamsAs, pdbKey } from './logtables.js';

const DB = {
  user: process.env.DBOPS_USER || 'DBOPS_APP',
  password: process.env.DBOPS_PASSWORD,
  connectString: process.env.DBOPS_CONN || '127.0.0.1:1523/dbops',
  thin: true,
};
let pool;
async function getPool() {
  if (!pool) {
    if (!DB.password) throw new Error('DBOPS_PASSWORD is not set — export it (see dbops_env.sh) before starting the hub');
    pool = await oracledb.createPool({ ...DB, poolMin: 1, poolMax: 5, poolTimeout: 10000 });
    console.log('[agent] DB pool ready as', DB.user);
  }
  return pool;
}

// ---- crypto helpers ----
// 32+ bytes of CSPRNG material, returned as a hex string (raw secret, shown once).
function randomSecret(bytes = 32) { return crypto.randomBytes(bytes).toString('hex'); }
// Fast, deterministic, unsalted hash for machine secrets. NEVER scrypt (see header).
function sha256hex(value) { return crypto.createHash('sha256').update(String(value)).digest('hex'); }
// Constant-time compare of two hex hashes (defense against timing on the hash itself).
function safeHexEqual(a, b) {
  const ab = Buffer.from(String(a), 'hex');
  const bb = Buffer.from(String(b), 'hex');
  if (ab.length !== bb.length || ab.length === 0) return false;
  return crypto.timingSafeEqual(ab, bb);
}

// ===========================================================================
// 1. generateInstall(serverId, createdById)
//    Admin-only (enforced by the route). Creates a short-lived, single-use bootstrap
//    token; stores ONLY its SHA-256 hash; returns the raw token once + install command.
// ===========================================================================
async function generateInstall(serverId, createdById) {
  serverId = Number(serverId);
  createdById = Number(createdById);
  const conn = await (await getPool()).getConnection();
  try {
    const s = await conn.execute(`SELECT id FROM dbops_admin.reg_servers WHERE id = :id`, { id: serverId });
    if (s.rows.length === 0) throw new Error('server not found: ' + serverId);

    const rawToken = randomSecret(32);                       // 32 bytes -> 64 hex chars
    const tokenHash = sha256hex(rawToken);                   // store hash only
    const expiresAt = new Date(Date.now() + INSTALL_TOKEN_TTL_MIN * 60 * 1000); // now + INSTALL_TOKEN_TTL_MIN

    await conn.execute(
      `INSERT INTO dbops_admin.agt_enrollment_tokens (server_id, token_hash, created_by, created_at, expires_at)
       VALUES (:sid, :th, :cb, SYSTIMESTAMP, :exp)`,
      { sid: serverId, th: tokenHash, cb: createdById, exp: expiresAt }
    );
    await conn.commit();
    return { rawToken, tokenHash, expiresAt };               // rawToken shown exactly once here
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

// ===========================================================================
// 2. enroll({ serverId | server_id, bootstrapToken | bootstrap_token })
//    Agent's first call. Validates the bootstrap token (real, unexpired, unused),
//    issues a long-lived credential (UPDATE-if-exists because AGT_CREDENTIALS has
//    UNIQUE(server_id)), burns the token (always, via transaction), marks VERIFIED.
//    Returns the raw credential once.
// ===========================================================================
async function enroll(p) {
  const p2 = p || {};
  // Accept both wire casings for consistency with telemetry (spec uses snake_case).
  const rawSid = p2.serverId != null ? p2.serverId : p2.server_id;
  const bootstrapToken = p2.bootstrapToken != null ? p2.bootstrapToken : p2.bootstrap_token;
  const serverId = Number(rawSid);
  if (!serverId || !bootstrapToken)
    throw Object.assign(new Error('enrollment failed'), { status: 401 }); // generic
  const tokenHash = sha256hex(bootstrapToken);
  const conn = await (await getPool()).getConnection();
  let tokenRow = null;
  try {
    const t = await conn.execute(
      `SELECT id FROM dbops_admin.agt_enrollment_tokens
       WHERE server_id = :sid AND token_hash = :th AND used_at IS NULL AND expires_at > SYSTIMESTAMP`,
      { sid: serverId, th: tokenHash }
    );
    tokenRow = t.rows[0];
    if (!tokenRow) throw Object.assign(new Error('enrollment failed'), { status: 401 }); // generic

    // issue a long-lived credential; AGT_CREDENTIALS.UNIQUE(server_id) -> one row per server
    const rawCred = randomSecret(32);
    const credHash = sha256hex(rawCred);
    const existing = await conn.execute(
      `SELECT id FROM dbops_admin.agt_credentials WHERE server_id = :sid`, { sid: serverId }
    );
    if (existing.rows.length) {
      await conn.execute(
        `UPDATE dbops_admin.agt_credentials
         SET credential_hash = :ch, issued_at = SYSTIMESTAMP, status = 'ACTIVE', revoked_at = NULL
         WHERE server_id = :sid`,
        { ch: credHash, sid: serverId }
      );
    } else {
      await conn.execute(
        `INSERT INTO dbops_admin.agt_credentials (server_id, credential_hash, issued_at, status)
         VALUES (:sid, :ch, SYSTIMESTAMP, 'ACTIVE')`,
        { sid: serverId, ch: credHash }
      );
    }

    // burn the bootstrap token (single-use), same transaction
    await conn.execute(
      `UPDATE dbops_admin.agt_enrollment_tokens SET used_at = SYSTIMESTAMP WHERE id = :id`,
      { id: tokenRow[0] }
    );

    // mark the server VERIFIED on first successful enrollment
    const sv = await conn.execute(
      `SELECT verification_status FROM dbops_admin.reg_servers WHERE id = :sid`, { sid: serverId }
    );
    if (sv.rows.length && sv.rows[0][0] === 'PENDING') {
      await conn.execute(
        `UPDATE dbops_admin.reg_servers SET verification_status = 'VERIFIED', verified_at = SYSTIMESTAMP WHERE id = :sid`,
        { sid: serverId }
      );
    }

    try { await recordAgentHost(conn, serverId, p2.host); } catch (_) { /* facts are best-effort; enrollment must not fail on them */ }
    try {
      const nm = await conn.execute(`SELECT hostname, environment FROM dbops_admin.reg_servers WHERE id = :sid`, { sid: serverId });
      if (nm.rows.length) await emitNotification(conn, { severity: 'ok', category: 'agent', title: 'Agent connected: ' + nm.rows[0][0],
        message: 'The agent enrolled successfully and is now reporting.', env: nm.rows[0][1], serverId });
    } catch (_) { /* never fail enrollment on a notification */ }
    await conn.commit();
    return { rawCred };                                       // rawCred shown exactly once here
  } catch (e) {
    await conn.rollback();
    // If we found the token, burn it even on a later error (never leave a usable token).
    if (tokenRow) {
      try {
        await conn.execute(`UPDATE dbops_admin.agt_enrollment_tokens SET used_at = SYSTIMESTAMP WHERE id = :id`, { id: tokenRow[0] });
        await conn.commit();
      } catch (_) { /* best effort */ }
    }
    throw e;
  } finally { conn.release(); }
}

// ===========================================================================
// 3. ingestTelemetry(payload)
//    Authenticates the credential, hard-binds identity to row, validates the payload,
//    then: UPSERT CUR_SERVER_STATUS, INSERT MET_SERVER_RAW, bump heartbeat/version,
//    and flip OFFLINE -> VERIFIED on recovery.
// ===========================================================================
// Validate + bound the per-mount list an agent sends. Returns null when absent (older agent), else a clean array.
function cleanFilesystems(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const f of list.slice(0, 64)) {
    if (!f || typeof f.mount !== 'string' || !f.mount.startsWith('/') || f.mount.length > 400 || /[\x00-\x1f]/.test(f.mount)) continue;
    if (!isNum(f.size_gb) || !isNum(f.used_gb) || !isPct(f.pct)) continue;
    out.push({ mount: f.mount, device: String(f.device || '').slice(0, 400), fstype: String(f.fstype || '').slice(0, 32),
               size_gb: f.size_gb, used_gb: f.used_gb, pct: f.pct });
  }
  return out;
}
function isPct(v) { return typeof v === 'number' && isFinite(v) && v >= 0 && v <= 100; }
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function badPayload(field) { return Object.assign(new Error('invalid field: ' + field), { status: 400 }); }

async function ingestTelemetry(p) {
  const p2 = p || {};
  // Spec wire field is `server_id`; also accept `serverId` for tolerance.
  const { credential, cpu_pct, mem_used_pct, mem_used_gb, mem_total_gb,
          uptime, disk_root_pct, disk_u01_pct, load_1, load_5, load_15, agent_version } = p2;
  const rawSid = p2.server_id != null ? p2.server_id : p2.serverId;
  const sid = Number(rawSid);
  if (!credential) throw Object.assign(new Error('unauthorized'), { status: 401 });

  const credHash = sha256hex(credential);
  const conn = await (await getPool()).getConnection();
  try {
    // 1. authenticate: the ACTIVE credential row for this server
    const c = await conn.execute(
      `SELECT id, server_id, credential_hash FROM dbops_admin.agt_credentials
       WHERE server_id = :sid AND status = 'ACTIVE'`,
      { sid: sid }
    );
    const credRow = c.rows[0];
    if (!credRow || !safeHexEqual(credRow[2], credHash))
      throw Object.assign(new Error('unauthorized'), { status: 401 });

    // 2. HARD identity binding: authenticated row's server_id must equal the claimed server_id
    if (Number(credRow[1]) !== sid)
      throw Object.assign(new Error('unauthorized'), { status: 401 });

    // 3. defense in depth: server_id must be a real REG_SERVERS row
    const s = await conn.execute(`SELECT id FROM dbops_admin.reg_servers WHERE id = :sid`, { sid: sid });
    if (s.rows.length === 0)
      throw Object.assign(new Error('unknown server'), { status: 400 });

    // 4. validate payload
    if (!isPct(cpu_pct))        throw badPayload('cpu_pct');
    if (!isPct(mem_used_pct))   throw badPayload('mem_used_pct');
    if (!isPct(disk_root_pct))  throw badPayload('disk_root_pct');
    if (!isNum(mem_used_gb))    throw badPayload('mem_used_gb');
    if (!isNum(mem_total_gb))   throw badPayload('mem_total_gb');
    if (!isNum(load_1))         throw badPayload('load_1');
    if (!isNum(load_5))         throw badPayload('load_5');
    if (!isNum(load_15))        throw badPayload('load_15');
    if (typeof uptime !== 'string' || !uptime) throw badPayload('uptime');
    if (disk_u01_pct != null && !isPct(disk_u01_pct)) throw badPayload('disk_u01_pct');
    const fsList = cleanFilesystems(p2.filesystems);        // batch 18: every real partition (older agents send none)

    // 5a. UPSERT CUR_SERVER_STATUS (Layer 3 — one row per server, always overwritten).
    //     MERGE with each value bound ONCE in the USING select (thin-mode safe: no
    //     placeholder is reused across the branches — they reference src.<col> instead).
    const du01 = disk_u01_pct != null ? disk_u01_pct : null;
    const status = deriveStatus({ cpu_pct, mem_used_pct, disk_root_pct, disk_u01_pct });
    await conn.execute(
      `MERGE INTO dbops_admin.cur_server_status c
       USING (SELECT :sid AS server_id, :st AS status, :cpu AS cpu_pct, :mem AS mem_used_pct,
                    :megb AS mem_used_gb, :mtgb AS mem_total_gb, :l1 AS load_avg_1m,
                    :l5 AS load_avg_5m, :l15 AS load_avg_15m, :dr AS disk_root_pct,
                    :du AS disk_u01_pct, :up AS uptime FROM dual) src
       ON (c.server_id = src.server_id)
       WHEN MATCHED THEN UPDATE SET
         c.cpu_pct = src.cpu_pct, c.mem_used_pct = src.mem_used_pct,
         c.mem_used_gb = src.mem_used_gb, c.mem_total_gb = src.mem_total_gb,
         c.load_avg_1m = src.load_avg_1m, c.load_avg_5m = src.load_avg_5m,
         c.load_avg_15m = src.load_avg_15m, c.disk_root_pct = src.disk_root_pct,
         c.disk_u01_pct = src.disk_u01_pct, c.uptime = src.uptime,
         c.status = src.status, c.collected_at = SYSTIMESTAMP
       WHEN NOT MATCHED THEN INSERT (server_id, status, cpu_pct, mem_used_pct,
         mem_used_gb, mem_total_gb, load_avg_1m, load_avg_5m, load_avg_15m,
         disk_root_pct, disk_u01_pct, uptime, collected_at)
         VALUES (src.server_id, src.status, src.cpu_pct, src.mem_used_pct,
           src.mem_used_gb, src.mem_total_gb, src.load_avg_1m, src.load_avg_5m,
           src.load_avg_15m, src.disk_root_pct, src.disk_u01_pct, src.uptime, SYSTIMESTAMP)`,
      { sid: sid, st: status, cpu: cpu_pct, mem: mem_used_pct, megb: mem_used_gb, mtgb: mem_total_gb,
        l1: load_1, l5: load_5, l15: load_15, dr: disk_root_pct, du: du01, up: uptime }
    );

    // 5b. INSERT one raw point (Layer 1 — append-only)
    await conn.execute(
      `INSERT INTO dbops_admin.met_server_raw (server_id, metric_time, cpu_pct, mem_used_pct,
         disk_root_pct, disk_u01_pct, load_1, load_5, load_15)
       VALUES (:sid, SYSTIMESTAMP, :cpu, :mem, :dr, :du, :l1, :l5, :l15)`,
      { sid: sid, cpu: cpu_pct, mem: mem_used_pct, dr: disk_root_pct, du: du01,
        l1: load_1, l5: load_5, l15: load_15 }
    );

    // 5b2. every real partition: UPSERT the ones reported, drop the ones that vanished (best effort: needs migration 025)
    if (fsList) {
      try {
        for (const f of fsList) {
          await conn.execute(
            `MERGE INTO dbops_admin.cur_filesystem_status c
             USING (SELECT :sid AS server_id, :mp AS mount_point FROM dual) s
             ON (c.server_id = s.server_id AND c.mount_point = s.mount_point)
             WHEN MATCHED THEN UPDATE SET c.device = :dev, c.fstype = :ft, c.size_gb = :sz, c.used_gb = :ug, c.used_pct = :up, c.collected_at = SYSTIMESTAMP
             WHEN NOT MATCHED THEN INSERT (server_id, mount_point, device, fstype, size_gb, used_gb, used_pct, collected_at)
               VALUES (s.server_id, s.mount_point, :dev2, :ft2, :sz2, :ug2, :up2, SYSTIMESTAMP)`,
            { sid, mp: f.mount, dev: f.device, ft: f.fstype, sz: f.size_gb, ug: f.used_gb, up: f.pct,
              dev2: f.device, ft2: f.fstype, sz2: f.size_gb, ug2: f.used_gb, up2: f.pct });
        }
        const keep = fsList.map((f, i) => ':m' + i);
        const kb = { sid }; fsList.forEach((f, i) => { kb['m' + i] = f.mount; });
        await conn.execute(
          `DELETE FROM dbops_admin.cur_filesystem_status WHERE server_id = :sid` + (keep.length ? ` AND mount_point NOT IN (` + keep.join(',') + `)` : ''), kb);
      } catch (e) { if (!/ORA-00942/.test(String(e.message))) console.error('[agent] filesystem upsert:', e.message); }
    }

    // 5c. bump heartbeat + reported version
    await conn.execute(
      `UPDATE dbops_admin.agt_credentials
       SET last_heartbeat_at = SYSTIMESTAMP, reported_version = :rv WHERE id = :id`,
      { rv: agent_version != null ? String(agent_version) : null, id: credRow[0] }
    );

    // 5d. OFFLINE -> VERIFIED (agent recovered)
    const sv = await conn.execute(`SELECT verification_status FROM dbops_admin.reg_servers WHERE id = :sid`, { sid: sid });
    if (sv.rows.length && sv.rows[0][0] === 'OFFLINE') {
      await conn.execute(
        `UPDATE dbops_admin.reg_servers SET verification_status = 'VERIFIED', verified_at = SYSTIMESTAMP WHERE id = :sid`,
        { sid: sid }
      );
      const nm = await conn.execute(`SELECT hostname, environment FROM dbops_admin.reg_servers WHERE id = :sid`, { sid: sid });
      if (nm.rows.length) await emitNotification(conn, { severity: 'ok', category: 'server', title: 'Server back online: ' + nm.rows[0][0],
        message: 'The agent is sending heartbeats again.', env: nm.rows[0][1], serverId: sid, dedupeKey: 'srv-up-' + sid, dedupeSecs: 120 });
    }

    if (p2.host_info) { try { await recordAgentHost(conn, sid, p2.host_info); } catch (_) { /* best effort */ } }
    await conn.commit();
    return { ok: true, server_id: sid, status };
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}
// Simple status heuristic: disk/mem/cpu full-ish -> CRIT; elevated -> WARN; else OK.
function deriveStatus({ cpu_pct, mem_used_pct, disk_root_pct, disk_u01_pct }) {
  const maxDisk = Math.max(disk_root_pct, disk_u01_pct != null ? disk_u01_pct : 0);
  if (maxDisk >= 95 || mem_used_pct >= 95 || cpu_pct >= 95) return 'CRIT';
  if (maxDisk >= 80 || mem_used_pct >= 80 || cpu_pct >= 90) return 'WARN';
  return 'OK';
}


// ===========================================================================
// 3b. ingestDbTelemetry(payload)
//    Phase 2: DB-level telemetry (instance status + tablespaces). Separate
//    endpoint from OS telemetry. Same auth pattern (SHA-256 credential against
//    AGT_CREDENTIALS), plus a DB-level identity-binding rule: EVERY database_id
//    in the payload must be a REG_DATABASES row belonging to the authenticated
//    server_id, or the WHOLE payload is rejected (400). Single transaction,
//    all-or-nothing. Every upsert is a MERGE (no select-then-update/insert).
// ===========================================================================
function isDbPct(v) { return v == null || (typeof v === 'number' && isFinite(v) && v >= 0 && v <= 100); }

async function ingestDbTelemetry(p) {
  const p2 = p || {};
  const credential = p2.credential;
  const databases = p2.databases;
  const rawSid = p2.server_id != null ? p2.server_id : p2.serverId;
  const sid = Number(rawSid);
  if (!credential) throw Object.assign(new Error('unauthorized'), { status: 401 });
  if (!Array.isArray(databases) || databases.length === 0)
    throw Object.assign(new Error('databases must be a non-empty array'), { status: 400 });

  const credHash = sha256hex(credential);
  const conn = await (await getPool()).getConnection();
  try {
    // 1. authenticate (identical pattern to Phase 1 OS telemetry)
    const c = await conn.execute(
      `SELECT id, server_id, credential_hash FROM dbops_admin.agt_credentials
       WHERE server_id = :sid AND status = 'ACTIVE'`,
      { sid: sid }
    );
    const credRow = c.rows[0];
    if (!credRow || !safeHexEqual(credRow[2], credHash))
      throw Object.assign(new Error('unauthorized'), { status: 401 });
    // 2. hard identity binding
    if (Number(credRow[1]) !== sid)
      throw Object.assign(new Error('unauthorized'), { status: 401 });

    // 3. DB-level identity binding: every database_id must belong to THIS server.
    //    Fetch the set of valid database_ids for this server once, verify all.
    const valid = await conn.execute(
      `SELECT id FROM dbops_admin.reg_databases WHERE server_id = :sid`, { sid: sid }
    );
    const validIds = new Set(valid.rows.map((r) => Number(r[0])));
    for (const db of databases) {
      const did = Number(db.database_id);
      if (!Number.isInteger(did) || !validIds.has(did))
        throw Object.assign(new Error('database_id does not belong to this server'), { status: 400 });
    }

    // 4. process each database: MERGE CUR_DB_STATUS (+identity), transitions, PDB inventory, tablespaces
    for (const db of databases) await ingestOneDb(conn, db);

    await conn.commit();
    return { ok: true, server_id: sid, databases: databases.length };
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}
function round1(v) { return v == null ? null : Math.round(v * 10) / 10; }

// ---- one database's telemetry record -> CUR_*/MET_* (batch 12) ----------------------------------------
// A record may be a FULL snapshot (open instance) or a DOWN/UNREACHABLE report (no tablespaces, `error` set).
// Both are stored: a down database is a state to show, never a gap. New columns come from migration 020;
// if it has not been applied yet the MERGE falls back to the old column set (telemetry never stops).
const DOWNISH = new Set(['DOWN', 'UNREACHABLE', 'LISTENER_DOWN', 'STARTING']);
const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
async function ingestOneDb(conn, db) {
  const did = Number(db.database_id);
  const dbStatus = String(db.status || 'UNKNOWN').toUpperCase();
  const istat = db.instance_status || null;
  const detail = clip(db.error || (db.config_gap ? '[config] ' + db.config_gap : null) || (Array.isArray(db.notes) && db.notes.length ? db.notes.join(' · ') : null), 600);

  // previous state (for the transition log + down_since)
  let prev = null;
  try {
    const r = await conn.execute(`SELECT status, instance_status FROM dbops_admin.cur_db_status WHERE db_id = :d`, { d: did });
    prev = r.rows[0] || null;
  } catch (_) { /* first ever push */ }
  const downNow = DOWNISH.has(String(istat || '').toUpperCase());

  const binds = {
    dbid: did, st: dbStatus, istat, om: db.open_mode || null, ls: db.listener_status || null, up: db.uptime || null,
    lm: db.log_mode || null, nm: clip(db.db_unique_name, 64), role: clip(db.role, 32), ver: clip(db.version, 48),
    cdb: db.cdb == null ? null : (db.cdb ? 1 : 0), host: clip(db.host_name, 128), su: clip(db.startup_time, 24),
    sz: typeof db.size_gb === 'number' && isFinite(db.size_gb) ? db.size_gb : null,
    pc: Array.isArray(db.pdbs) ? db.pdbs.filter((x) => !x.is_seed).length : null, det: detail, down: downNow ? 1 : 0,
  };
  try {
    await conn.execute(
      `MERGE INTO dbops_admin.cur_db_status c
       USING (SELECT :dbid AS db_id FROM dual) src ON (c.db_id = src.db_id)
       WHEN MATCHED THEN UPDATE SET
         c.status = :st, c.instance_status = :istat, c.open_mode = :om, c.listener_status = :ls, c.uptime = :up,
         c.log_mode = NVL(:lm, c.log_mode), c.db_unique_name = NVL(:nm, c.db_unique_name), c.db_role = NVL(:role, c.db_role),
         c.db_version = NVL(:ver, c.db_version), c.is_cdb = NVL(:cdb, c.is_cdb), c.host_name = NVL(:host, c.host_name),
         c.startup_time = :su, c.db_size_gb = NVL(:sz, c.db_size_gb), c.pdb_count = NVL(:pc, c.pdb_count),
         c.status_detail = :det,
         c.down_since = CASE WHEN :down = 1 THEN NVL(c.down_since, SYSTIMESTAMP) ELSE NULL END,
         c.collected_at = SYSTIMESTAMP
       WHEN NOT MATCHED THEN INSERT (db_id, status, instance_status, open_mode, listener_status, uptime, log_mode,
         db_unique_name, db_role, db_version, is_cdb, host_name, startup_time, db_size_gb, pdb_count, status_detail, down_since, collected_at)
         VALUES (:dbid, :st, :istat, :om, :ls, :up, :lm, :nm, :role, :ver, :cdb, :host, :su, :sz, :pc, :det,
                 CASE WHEN :down = 1 THEN SYSTIMESTAMP END, SYSTIMESTAMP)`, binds);
  } catch (e) {
    if (!/ORA-00904|ORA-00957/.test(String(e.message))) throw e;
    // migration 020 not applied yet: legacy column set
    await conn.execute(
      `MERGE INTO dbops_admin.cur_db_status c
       USING (SELECT :dbid AS db_id, :st AS status, :istat AS instance_status, :om AS open_mode, :ls AS listener_status, :up AS uptime FROM dual) src
       ON (c.db_id = src.db_id)
       WHEN MATCHED THEN UPDATE SET c.instance_status = src.instance_status, c.open_mode = src.open_mode,
         c.listener_status = src.listener_status, c.uptime = src.uptime, c.status = src.status, c.collected_at = SYSTIMESTAMP
       WHEN NOT MATCHED THEN INSERT (db_id, status, instance_status, open_mode, listener_status, uptime, collected_at)
         VALUES (src.db_id, src.status, src.instance_status, src.open_mode, src.listener_status, src.uptime, SYSTIMESTAMP)`,
      { dbid: did, st: dbStatus, istat, om: binds.om, ls: binds.ls, up: binds.up });
  }

  // 26c: is Data Guard configured here? A separate, tolerant statement: before migration 037 (column missing) it is skipped, and the main MERGE above is untouched.
  if (db.dg_configured === true || db.dg_configured === false) {
    try { await conn.execute(`UPDATE dbops_admin.cur_db_status SET dg_configured = :dg WHERE db_id = :d`, { dg: db.dg_configured ? 1 : 0, d: did }); }
    catch (e) { if (!/ORA-00904/.test(String(e.message))) throw e; }
  }

  // status transition log: a row ONLY when the state actually changed (went down, came back, degraded)
  const label = (st, is) => (DOWNISH.has(String(is || '').toUpperCase()) ? String(is).toUpperCase() : st);
  const toS = label(dbStatus, istat), fromS = prev ? label(prev[0], prev[1]) : null;
  if (toS !== fromS) {
    try {
      await conn.execute(
        `INSERT INTO dbops_admin.met_status_transitions (entity_type, entity_id, entity_name, from_status, to_status, detail)
         VALUES ('DATABASE', :id, (SELECT db_name FROM dbops_admin.reg_databases WHERE id = :id), :f, :t, :d)`,
        { id: did, f: fromS, t: toS, d: detail });
    } catch (_) { /* migration 020 not applied yet */ }
    if (fromS !== null) {                       // the first-ever reading is not an "event"
      try {
        const q = await conn.execute(`SELECT db_name, environment, NVL(db_type, 'LOCAL') FROM dbops_admin.reg_databases WHERE id = :id`, { id: did });
        if (q.rows.length) {
          const bad = DOWNISH.has(String(toS).toUpperCase()) || toS === 'CRIT';
          const wasBad = DOWNISH.has(String(fromS).toUpperCase()) || fromS === 'CRIT';
          const kind = q.rows[0][2] === 'ATP' ? 'ATP database ' : 'Database ';
          await emitNotification(conn, {
            severity: bad ? 'crit' : (wasBad ? 'ok' : 'warn'), category: 'database',
            title: kind + q.rows[0][0] + (bad ? ' is ' + String(toS).toLowerCase().replace(/_/g, ' ') : wasBad ? ' recovered' : ' changed state'),
            message: fromS + ' → ' + toS + (detail ? ' — ' + String(detail).slice(0, 300) : ''),
            env: q.rows[0][1], databaseId: did, dedupeKey: 'db-' + did + '-' + toS, dedupeSecs: 120 });
        }
      } catch (_) { /* best effort */ }
    }
  }

  // raw layer 1
  await conn.execute(
    `INSERT INTO dbops_admin.met_db_raw (database_id, metric_time, status, open_mode) VALUES (:dbid, SYSTIMESTAMP, :st, :om)`,
    { dbid: did, st: dbStatus, om: db.open_mode || null });

  // Phase C1 (agent 1.21.0, migration 045): state of the DBOps accounts in this database, reported at most hourly.
  // No secrets: name, status, profile, dates. Best effort: a missing table or a bad row never breaks telemetry.
  if (Array.isArray(db.dbops_accounts)) {
    try { await saveDbAccounts(conn, did, db.dbops_accounts); }
    catch (e) { if (!/ORA-00942/.test(String(e.message))) console.warn('[agent] dbops account state not saved for db ' + did + ': ' + String(e.message).split(/\r?\n/)[0]); }
  }

  // PDB inventory (CDB): upsert current state, auto-register PDBs created since last push, drop vanished ones from CUR
  if (Array.isArray(db.pdbs)) {
    try {
      const seen = [];
      for (const p of db.pdbs) {
        const nm = String(p.name || '').toUpperCase();
        if (!/^[A-Z][A-Z0-9_$#]{0,127}$/.test(nm.replace(/\$/g, '$'))) continue;
        seen.push(nm);
        await conn.execute(
          `MERGE INTO dbops_admin.cur_pdb_status c USING (SELECT :d AS db_id, :n AS pdb_name FROM dual) s
           ON (c.db_id = s.db_id AND c.pdb_name = s.pdb_name)
           WHEN MATCHED THEN UPDATE SET c.con_id = :cid, c.open_mode = :om, c.restricted = :rs, c.open_since = :os,
             c.size_gb = :sz, c.recovery_status = :rec, c.collected_at = SYSTIMESTAMP
           WHEN NOT MATCHED THEN INSERT (db_id, pdb_name, con_id, open_mode, restricted, open_since, size_gb, recovery_status, collected_at)
             VALUES (:d, :n, :cid, :om, :rs, :os, :sz, :rec, SYSTIMESTAMP)`,
          { d: did, n: nm, cid: Number.isFinite(Number(p.con_id)) ? Number(p.con_id) : null, om: clip(p.open_mode, 32),
            rs: clip(p.restricted, 8), os: clip(p.open_since, 24), sz: typeof p.size_gb === 'number' ? p.size_gb : null,
            rec: clip(p.recovery_status, 16) });
        if (!p.is_seed) {
          await conn.execute(
            `INSERT INTO dbops_admin.reg_pdbs (database_id, pdb_name)
             SELECT :d, :n FROM dual WHERE NOT EXISTS (SELECT 1 FROM dbops_admin.reg_pdbs WHERE database_id = :d AND UPPER(pdb_name) = :n)`,
            { d: did, n: nm });
        }
      }
      // R10b: clean stale PDB rows even when the report is EMPTY. A non-CDB reports pdbs=[] -> seen=[] ->
      //       we must clear ALL its cur_pdb_status rows (and any rogue reg_pdbs), otherwise stale PDBs from a
      //       previous (misrouted) report linger forever. For a real CDB list, this deletes only the PDBs no
      //       longer present (unchanged behaviour). A null/undefined report is "unknown/down" and is handled
      //       by the DOWNISH branch below, so it never reaches here.
      {
        if (seen.length) {
          const ph = seen.map((_, i) => ':p' + i).join(',');
          const b = { d: did }; seen.forEach((x, i) => { b['p' + i] = x; });
          await conn.execute(`DELETE FROM dbops_admin.cur_pdb_status WHERE db_id = :d AND pdb_name NOT IN (${ph})`, b);
        } else {
          await conn.execute(`DELETE FROM dbops_admin.cur_pdb_status WHERE db_id = :d`, { d: did });
          // also drop any rogue registry PDB rows for this db (a non-CDB must have zero)
          try { await conn.execute(`DELETE FROM dbops_admin.reg_pdbs WHERE database_id = :d`, { d: did }); }
          catch (e2) { if (!/ORA-00942|ORA-41900/.test(String(e2.message))) throw e2; }
        }
      }
    } catch (e) { if (!/ORA-00904|ORA-00942/.test(String(e.message))) throw e; /* migration 020 not applied yet */ }
  } else if (DOWNISH.has(String(istat || '').toUpperCase()) || String(istat || '').toUpperCase() === 'UNKNOWN') {
    // R10: a DOWN or UNKNOWN database must not keep showing a stale (possibly wrong) PDB list — clear it so the UI
    // shows "unknown (down)" instead of last-known PDBs. It repopulates on the next healthy reading.
    try { await conn.execute(`DELETE FROM dbops_admin.cur_pdb_status WHERE db_id = :d`, { d: did }); } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; }
  }

  // per-tablespace
  const tss = Array.isArray(db.tablespaces) ? db.tablespaces : [];
  for (const ts of tss) {
    const tsName = String(ts.name || '').toUpperCase();
    if (!tsName) throw Object.assign(new Error('missing tablespace name'), { status: 400 });
    if (!isDbPct(ts.used_pct)) throw Object.assign(new Error('bad used_pct for ' + tsName), { status: 400 });
    const tsStatus = ts.used_pct == null ? 'UNKNOWN' : ts.used_pct >= 95 ? 'CRIT' : ts.used_pct >= 85 ? 'WARN' : 'OK';
    const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
    const usedMb = num(ts.used_mb) != null ? round1(ts.used_mb) : (ts.total_gb != null && ts.used_pct != null ? round1(ts.used_pct / 100 * ts.total_gb * 1024) : null);
    const sizeMb = num(ts.size_mb) != null ? round1(ts.size_mb) : (ts.total_gb != null ? round1(ts.total_gb * 1024) : null);
    const freeGb = ts.free_gb != null ? round1(ts.free_gb) : null;
    const auto = (ts.autoextend === 'YES' || ts.autoextend === true) ? true
              : (ts.autoextend === 'NO' || ts.autoextend === false) ? false
              : (ts.autoextend === 'MIXED' ? 'MIXED' : null);
    await conn.execute(
      `MERGE INTO dbops_admin.cur_tablespace_status c
       USING (SELECT :dbid AS db_id, :tsn AS ts_name, :st AS status, :pct AS used_pct, :umb AS used_mb, :smb AS size_mb,
                     :ae AS autoextensible, :fgb AS free_gb FROM dual) src
       ON (c.db_id = src.db_id AND c.ts_name = src.ts_name)
       WHEN MATCHED THEN UPDATE SET c.used_pct = src.used_pct, c.used_mb = src.used_mb, c.size_mb = src.size_mb,
         c.autoextensible = src.autoextensible, c.free_gb = src.free_gb, c.status = src.status, c.collected_at = SYSTIMESTAMP
       WHEN NOT MATCHED THEN INSERT (db_id, ts_name, ts_type, used_pct, used_mb, size_mb, autoextensible, free_gb, status, collected_at)
         VALUES (src.db_id, src.ts_name, 'PERMANENT', src.used_pct, src.used_mb, src.size_mb, src.autoextensible, src.free_gb, src.status, SYSTIMESTAMP)`,
      { dbid: did, tsn: tsName, st: tsStatus, pct: ts.used_pct, umb: usedMb, smb: sizeMb, ae: auto, fgb: freeGb });
    if (ts.used_pct != null) {          // never store a guess in the history the capacity predictions are built from
      await conn.execute(
        `INSERT INTO dbops_admin.met_tablespace_raw (database_id, tablespace_name, metric_time, used_pct, free_gb, total_gb)
         VALUES (:dbid, :tsn, SYSTIMESTAMP, :pct, :fgb, :tgb)`,
        { dbid: did, tsn: tsName, pct: ts.used_pct, fgb: freeGb, tgb: ts.total_gb != null ? round1(ts.total_gb) : null });
    }
  }

  // ---- archivelog / FRA / redo health (batch 21; migration 029) ---------------------------------------------------
  // Produced by the ONE collector (agent scripts/_archstat.py, same code as the Archivelog tab). Unknown stays NULL and an
  // unreadable block never overwrites the last good value; a missing table (029 not applied) is tolerated.
  const ar = db.archive;
  if (ar && typeof ar === 'object') {
    const n = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
    const fra = ar.fra || {}, inv = ar.inventory || {}, rd = ar.redo || {};
    const v = { d: did, ar: ar.archiving ? 1 : 0, loc: clip(fra.location, 512), lim: n(fra.limit_gb), used: n(fra.used_gb), rec: n(fra.reclaimable_gb),
                pct: isDbPct(fra.pct_used) ? n(fra.pct_used) : null, al: n(inv.count), ag: n(inv.total_gb), anb: n(inv.not_backed_up),
                rg: n(rd.groups), rmg: n(rd.min_groups_per_thread), rsm: n(rd.single_member_groups), ui: n(rd.unarchived_inactive),
                sw: n(rd.switches_24h), ai: n(rd.avg_interval_min), de: n(ar.dest_errors) };
    try {
      await conn.execute(
        `MERGE INTO dbops_admin.cur_arch_status c USING (SELECT :d AS db_id FROM dual) src ON (c.db_id = src.db_id)
         WHEN MATCHED THEN UPDATE SET c.archiving = :ar, c.fra_location = NVL(:loc, c.fra_location), c.fra_limit_gb = NVL(:lim, c.fra_limit_gb),
           c.fra_used_gb = NVL(:used, c.fra_used_gb), c.fra_reclaimable_gb = NVL(:rec, c.fra_reclaimable_gb), c.fra_pct = NVL(:pct, c.fra_pct),
           c.arch_logs = NVL(:al, c.arch_logs), c.arch_gb = NVL(:ag, c.arch_gb), c.arch_not_backed_up = NVL(:anb, c.arch_not_backed_up),
           c.redo_groups = NVL(:rg, c.redo_groups), c.redo_min_groups = NVL(:rmg, c.redo_min_groups), c.redo_single_member = NVL(:rsm, c.redo_single_member),
           c.unarchived_inactive = NVL(:ui, c.unarchived_inactive), c.switches_24h = NVL(:sw, c.switches_24h), c.avg_interval_min = NVL(:ai, c.avg_interval_min),
           c.dest_errors = NVL(:de, c.dest_errors), c.collected_at = SYSTIMESTAMP
         WHEN NOT MATCHED THEN INSERT (db_id, archiving, fra_location, fra_limit_gb, fra_used_gb, fra_reclaimable_gb, fra_pct, arch_logs, arch_gb, arch_not_backed_up,
           redo_groups, redo_min_groups, redo_single_member, unarchived_inactive, switches_24h, avg_interval_min, dest_errors, collected_at)
         VALUES (:d, :ar, :loc, :lim, :used, :rec, :pct, :al, :ag, :anb, :rg, :rmg, :rsm, :ui, :sw, :ai, :de, SYSTIMESTAMP)`, v);
      if (v.pct != null || v.al != null) {
        await conn.execute(
          `INSERT INTO dbops_admin.met_arch_raw (database_id, metric_time, fra_pct, fra_used_gb, arch_logs, arch_gb, switches_24h)
           VALUES (:d, SYSTIMESTAMP, :pct, :used, :al, :ag, :sw)`, { d: did, pct: v.pct, used: v.used, al: v.al, ag: v.ag, sw: v.sw });
      }
      if (Date.now() - (archTrimmed.get(did) || 0) > 3600e3) {       // keep the history bounded: 90 days, trimmed at most hourly per database
        archTrimmed.set(did, Date.now());
        await conn.execute(`DELETE FROM dbops_admin.met_arch_raw WHERE database_id = :d AND metric_time < SYSTIMESTAMP - INTERVAL '90' DAY`, { d: did });
      }
    } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; /* migration 029 not applied yet */ }
  }

  // ---- RMAN backup health (batch 22; migration 030) ---------------------------------------------------------------
  // Produced by the ONE collector (agent scripts/_backupstat.py, same code as the Backups tab). Ages come from the database
  // (hours since the last good backup), turned into timestamps here; each job is stored once and updated while it runs.
  const bk = db.backup;
  if (bk && typeof bk === 'object') {
    const n = (x) => (typeof x === 'number' && isFinite(x) ? x : null);
    const hrs = (x) => (typeof x === 'number' && isFinite(x) && x >= 0 && x < 24 * 400 ? x : null);
    const last = bk.last || {};
    const v = { d: did, jobs: n(bk.jobs_90d), dbh: hrs(bk.db_ok_h), fh: hrs(bk.full_ok_h), ih: hrs(bk.incr_ok_h), ah: hrs(bk.arch_ok_h),
                f7: n(bk.failed_7d), w7: n(bk.warned_7d), run: n(bk.running), lt: clip(last.type, 32), ls: clip(last.status, 40), lh: hrs(last.age_h) };
    const ago = (p) => `CASE WHEN :${p} IS NULL THEN NULL ELSE SYSTIMESTAMP - NUMTODSINTERVAL(:${p}, 'HOUR') END`;
    try {
      await conn.execute(
        `MERGE INTO dbops_admin.cur_rman_status c USING (SELECT :d AS db_id FROM dual) src ON (c.db_id = src.db_id)
         WHEN MATCHED THEN UPDATE SET c.jobs_90d = :jobs, c.last_db_ok_at = ${ago('dbh')}, c.last_full_ok_at = ${ago('fh')}, c.last_incr_ok_at = ${ago('ih')},
           c.last_arch_ok_at = ${ago('ah')}, c.failed_7d = :f7, c.warned_7d = :w7, c.running_jobs = :run, c.last_type = :lt, c.last_status = :ls,
           c.last_job_at = ${ago('lh')}, c.collected_at = SYSTIMESTAMP
         WHEN NOT MATCHED THEN INSERT (db_id, jobs_90d, last_db_ok_at, last_full_ok_at, last_incr_ok_at, last_arch_ok_at, failed_7d, warned_7d, running_jobs,
           last_type, last_status, last_job_at, collected_at)
         VALUES (:d, :jobs, ${ago('dbh')}, ${ago('fh')}, ${ago('ih')}, ${ago('ah')}, :f7, :w7, :run, :lt, :ls, ${ago('lh')}, SYSTIMESTAMP)`, v);
      for (const j of (Array.isArray(bk.jobs) ? bk.jobs.slice(0, 50) : [])) {
        if (!j || typeof j !== 'object') continue;
        const key = Number(j.session_key); if (!Number.isInteger(key) || key <= 0) continue;
        const st = clip(j.status, 40) || ''; const mk = did + ':' + key; const prev = rmanSeen.get(mk);
        if (prev === st && !/^RUNNING/.test(st)) continue;                     // unchanged and finished: nothing to write
        rmanSeen.set(mk, st); if (rmanSeen.size > 5000) rmanSeen.clear();
        await conn.execute(
          `MERGE INTO dbops_admin.met_rman_jobs t USING (SELECT :d AS database_id, :k AS session_key FROM dual) s
             ON (t.database_id = s.database_id AND t.session_key = s.session_key)
           WHEN MATCHED THEN UPDATE SET t.input_type = :ty, t.status = :st, t.elapsed_s = :el, t.input_gb = :ig, t.output_gb = :og, t.device = :dv, t.updated_at = SYSTIMESTAMP
           WHEN NOT MATCHED THEN INSERT (database_id, session_key, input_type, status, start_time, elapsed_s, input_gb, output_gb, device)
             VALUES (:d, :k, :ty, :st, ${ago('sa')}, :el, :ig, :og, :dv)`,
          { d: did, k: key, ty: clip(j.type, 32), st, sa: hrs(j.start_age_h), el: n(j.elapsed_s), ig: n(j.input_gb), og: n(j.output_gb), dv: clip(j.device, 32) });
      }
      if (Date.now() - (rmanTrimmed.get(did) || 0) > 3600e3) {          // keep the history bounded: 365 days, trimmed at most hourly per database
        rmanTrimmed.set(did, Date.now());
        // 26ai quirk: an inline 'SYSTIMESTAMP - INTERVAL '365' DAY' in a DML WHERE overflows (ORA-01873) for large day counts.
        // Precompute the cutoff as a bound TIMESTAMP so the comparison is a plain timestamp-vs-timestamp test.
        const rmanCutoff = new Date(Date.now() - 365 * 86400e3);
        await conn.execute(`DELETE FROM dbops_admin.met_rman_jobs WHERE database_id = :d AND start_time < :cutoff`, { d: did, cutoff: rmanCutoff });
      }
    } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; /* migration 030 not applied yet */ }
  }
}
const archTrimmed = new Map();
const rmanTrimmed = new Map();
const rmanSeen = new Map();

// ===========================================================================
// 4. currentServer(serverId)
//    Read current-state (Layer 3) for the dashboard. Returns the exact shape
//    ServerDetail.jsx expects: { status, cpu_pct, mem_used_pct, mem_used_gb,
//    mem_total_gb, uptime, disk_root_pct, disk_u01_pct, collected_at }.
//    The live table uses `collected_at` (the UI is already wired to it).
// ===========================================================================
async function currentServer(serverId) {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT server_id, status, cpu_pct, mem_used_pct, mem_used_gb, mem_total_gb, uptime,
              disk_root_pct, disk_u01_pct, collected_at
       FROM dbops_admin.cur_server_status WHERE server_id = :sid`,
      { sid: Number(serverId) }
    );
    if (r.rows.length === 0) return null;
    const row = r.rows[0];
    let filesystems = [];
    try {
      const f = await conn.execute(
        `SELECT mount_point, device, fstype, size_gb, used_gb, used_pct FROM dbops_admin.cur_filesystem_status
         WHERE server_id = :sid ORDER BY mount_point`, { sid: Number(serverId) });
      filesystems = f.rows.map((x) => ({ mount: x[0], device: x[1], fstype: x[2], size_gb: x[3], used_gb: x[4], pct: x[5] }));
    } catch (_) { /* migration 025 not applied yet — UI falls back to / and /u01 */ }
    return {
      server_id: Number(row[0]), status: row[1], cpu_pct: row[2], mem_used_pct: row[3],
      mem_used_gb: row[4], mem_total_gb: row[5], uptime: row[6],
      disk_root_pct: row[7], disk_u01_pct: row[8], filesystems,
      collected_at: row[9] ? new Date(row[9]).toISOString() : null,
    };
  } finally { conn.release(); }
}


// ===========================================================================
// ===== PHASE 3 — job-poll/write-action channel =============================
// Reuses the EXACT Phase 1/2 auth pattern: sha256hex(credential) -> AGT_CREDENTIALS
// lookup -> safeHexEqual -> hard identity binding (cred row's server_id == claimed)
// -> REG_SERVERS existence check. No new auth mechanism.
// ===========================================================================
const POLL_CEILING_MS = 25000;   // long-poll ceiling (firewall-timeout avoidance, §6.2)
const POLL_POLL_MS    = 1000;    // how often the wait loop re-checks the DB
const JOB_TIMEOUT_S   = 240;     // hub-side sweep: DISPATCHED/RUNNING past this -> TIMED_OUT.
                                 // Must exceed the agent's own per-job timeout (60s) + result POST,
                                 // otherwise a slow-but-successful job is marked TIMED_OUT first
                                 // and its result is then rejected as 'already terminal'.
const PENDING_TTL_S   = 300;     // a PENDING job nobody claimed in 5 min (no agent / agent down) -> TIMED_OUT
const OFFLINE_AFTER_S = 90;      // no heartbeat for this long -> server marked OFFLINE (agent pushes every ~20s)
// Install-token (Add Server) validity window, in minutes. One constant drives BOTH the
// token's expiry at generation AND the abandonment sweep, so the UI copy and the backend
// can never drift. Env-overridable so dev can prove expiry in seconds (e.g. 1).
const INSTALL_TOKEN_TTL_MIN = Math.max(1, parseInt(process.env.DBOPS_INSTALL_TOKEN_TTL_MIN || '30', 10) || 30);
// An abandoned Add-Server (PENDING, never completed) is removed this many minutes after its
// install token expires. Env-overridable for the same dev-proving reason.
const ABANDON_AFTER_TTL_MIN = Math.max(1, parseInt(process.env.DBOPS_ABANDON_AFTER_TTL_MIN || String(INSTALL_TOKEN_TTL_MIN), 10) || INSTALL_TOKEN_TTL_MIN);

// Shared credential-auth helper (Phase 1/2 pattern). Returns { conn, serverId } or
// throws with .status (401/400). Caller owns the connection (release in finally).
// Returns the authenticated connection (the caller OWNS it and must release it in
// a finally). Throws on auth failure (no conn to release in that case — the conn is
// released before the throw). Callers that do NOT need the conn afterwards (pollJobs)
// must release it immediately to avoid a pool leak.
async function authenticateAgent(credential, rawSid) {
  const sid = Number(rawSid);
  if (!credential || !sid) throw Object.assign(new Error('unauthorized'), { status: 401 });
  const credHash = sha256hex(credential);
  const conn = await (await getPool()).getConnection();
  try {
    const c = await conn.execute(
      `SELECT id, server_id, credential_hash FROM dbops_admin.agt_credentials
       WHERE server_id = :sid AND status = 'ACTIVE'`, { sid: sid });
    const credRow = c.rows[0];
    if (!credRow || !safeHexEqual(credRow[2], credHash))
      throw Object.assign(new Error('unauthorized'), { status: 401 });
    if (Number(credRow[1]) !== sid)                     // hard identity binding
      throw Object.assign(new Error('unauthorized'), { status: 401 });
    const s = await conn.execute(`SELECT id FROM dbops_admin.reg_servers WHERE id = :sid`, { sid: sid });
    if (s.rows.length === 0) throw Object.assign(new Error('unknown server'), { status: 400 });
    return conn;   // caller owns + releases
  } catch (e) {
    conn.release();   // auth failed -> release before rethrowing
    throw e;
  }
}

// The full set of ACTIVE catalog rows, shaped for the agent's local sync. Used by
// the poll response to piggyback a catalog_delta when the agent is out of date.
// Parse the agent-reported catalog version. Accepts the new {count,max_version}
// JSON form, or a legacy bare integer (treated as {count:0, max_version:N} so a
// stale agent gets a fresh full catalog).
function tryParseCatalogVersion(s) {
  try {
    const o = JSON.parse(s);
    return { count: Number(o.count || 0), max_version: Number(o.max_version || 0) };
  } catch (_) {
    const n = Number(s);
    return { count: 0, max_version: Number.isFinite(n) ? n : 0 };
  }
}

async function activeCatalog() {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT name, version, TO_CHAR(script_ref_body), TO_CHAR(parameters), lane
       FROM dbops_admin.act_catalog WHERE is_active = 1 ORDER BY name, version`);
    const rows = (r.rows || []).map((row) => ({
      name: row[0], version: Number(row[1]),
      script_ref: row[2] || null,
      parameters_schema: row[3] || null,
      lane: row[4],
    }));
    return rows;
  } finally { conn.release(); }
}

// Max catalog version across active rows (for the version-check comparison).
// Catalog stats: the COUNT of active rows and the MAX version. Both must match the
// agent's local catalog for the agent to be considered current. (Max-version alone
// can't detect a NEW action added at the same version — the count catches that.)
async function catalogStats() {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT COUNT(*), MAX(version) FROM dbops_admin.act_catalog WHERE is_active = 1`);
    const cnt = r.rows[0][0];
    const mx = r.rows[0][1];
    return { count: cnt == null ? 0 : Number(cnt), max_version: mx == null ? 0 : Number(mx) };
  } finally { conn.release(); }
}

// ATOMIC CLAIM (hard rule #1): pick the next PENDING candidate (lane priority:
// READ before WRITE, then oldest-first), then a CONDITIONAL UPDATE ... WHERE id=X
// AND status='PENDING' with a row-count check. That conditional UPDATE is the atomic
// claim — if two near-simultaneous polls select the same row, only ONE flip to
// DISPATCHED succeeds (the other's UPDATE affects 0 rows and is discarded). No
// select-then-update race. READ-lane jobs may be handed out even if a WRITE job is
// in-flight; WRITE jobs are never handed out if another WRITE for the same server is
// already DISPATCHED/RUNNING (hard rule #4).
async function claimNextJob(conn, serverId) {
  // 1. is a WRITE lane job already in flight for this server?
  const inFlight = await conn.execute(
    `SELECT COUNT(*) FROM dbops_admin.act_run_log j
     JOIN dbops_admin.act_catalog a ON a.id = j.action_id
     LEFT JOIN dbops_admin.reg_databases d ON d.id = j.target_id AND j.target_type = 'DATABASE'
     WHERE a.lane = 'WRITE' AND j.status IN ('DISPATCHED','RUNNING')
       AND ( (j.target_type = 'SERVER' AND j.target_id = :sid)
          OR (j.target_type = 'DATABASE' AND d.server_id = :sid) )`,
    { sid: serverId });
  const writeBlocked = (inFlight.rows[0][0] || 0) > 0;

  // 2. pick the next candidate atomically (READ first, then created_at; skip locked)
  let cand;
  if (writeBlocked) {
    // only offer READ-lane jobs right now
    const r = await conn.execute(
      `SELECT id FROM (
         SELECT j.id FROM dbops_admin.act_run_log j
         JOIN dbops_admin.act_catalog a ON a.id = j.action_id AND a.is_active = 1
         LEFT JOIN dbops_admin.reg_databases d ON d.id = j.target_id AND j.target_type = 'DATABASE'
         WHERE j.status = 'PENDING' AND a.lane = 'READ'
           AND ( (j.target_type = 'SERVER' AND j.target_id = :sid)
              OR (j.target_type = 'DATABASE' AND d.server_id = :sid) )
         ORDER BY j.started_at
       ) WHERE ROWNUM = 1`,
      { sid: serverId });
    cand = r.rows[0];
  } else {
    const r = await conn.execute(
      `SELECT id FROM (
         SELECT j.id FROM dbops_admin.act_run_log j
         JOIN dbops_admin.act_catalog a ON a.id = j.action_id AND a.is_active = 1
         LEFT JOIN dbops_admin.reg_databases d ON d.id = j.target_id AND j.target_type = 'DATABASE'
         WHERE j.status = 'PENDING'
           AND ( (j.target_type = 'SERVER' AND j.target_id = :sid)
              OR (j.target_type = 'DATABASE' AND d.server_id = :sid) )
         ORDER BY CASE a.lane WHEN 'READ' THEN 0 ELSE 1 END, j.started_at
       ) WHERE ROWNUM = 1`,
      { sid: serverId });
    cand = r.rows[0];
  }
  if (!cand) return null;
  const jobId = cand[0];

  // 3. claim it: flip PENDING -> DISPATCHED; row-count check for the race
  const u = await conn.execute(
    `UPDATE dbops_admin.act_run_log
     SET status = 'DISPATCHED', dispatched_at = SYSTIMESTAMP
     WHERE id = :id AND status = 'PENDING'`, { id: jobId });
  if (u.rowsAffected !== 1) return null;  // a concurrent poll claimed it; discard

  // 4. fetch the job details to return
  const d = await conn.execute(
    `SELECT j.id, a.name, j.action_version, a.lane, TO_CHAR(j.parameters_used)
     FROM dbops_admin.act_run_log j
     JOIN dbops_admin.act_catalog a ON a.id = j.action_id
     WHERE j.id = :id`, { id: jobId });
  const row = d.rows[0];
  let params = null;
  try { params = row[4] ? JSON.parse(row[4]) : null; } catch (_) { params = row[4]; }
  return {
    id: Number(row[0]),
    action_name: row[1],
    action_version: Number(row[2]),
    lane: row[3],
    parameters: params,
  };
}

// LONG-POLL: wait up to the ceiling, re-checking the DB every POLL_POLL_MS, until a
// job is claimed for this server. Returns the claimed job object, or null at the
// ceiling (the route responds 204 so the agent reconnects).
//
// CONNECTION DISCIPLINE (fix for pool exhaustion at fleet scale): the credential is
// authenticated ONCE at the top (a short acquire/release), then each poll-tick
// acquires a fresh connection, attempts the atomic claim, and RELEASES it — it does
// NOT hold a connection open for the whole 25s wait. This decouples "how many agents
// can be waiting at once" (cheap: open HTTP connections, no DB conn held) from "how
// many DB connections are needed at any instant" (stays tiny: a claim attempt is a
// sub-100ms query). With the shared poolMax (5), 5-6 agents long-polling can no longer
// consume the whole pool and starve telemetry/other endpoints.
async function pollJobs(credential, rawSid, catalogVersion) {
  const sid = Number(rawSid);
  // Authenticate once. authenticateAgent returns the conn it used; pollJobs does
  // NOT need it afterwards (it uses fresh per-tick conns), so release it here to
  // avoid leaking a pool connection (this was the Phase-3 pool-exhaustion leak).
  const authConn = await authenticateAgent(credential, rawSid);
  authConn.release();
  const deadline = Date.now() + POLL_CEILING_MS;
  while (true) {
    // Per-tick claim on a FRESH, short-lived connection.
    const conn = await (await getPool()).getConnection();
    let job = null;
    try {
      job = await claimNextJob(conn, sid);
      if (job) {
        await conn.commit();           // the claim is durable before we return it
      } else {
        await conn.rollback();         // no-op, but keeps the conn clean
      }
    } catch (e) {
      try { await conn.rollback(); } catch (_) {}
      throw e;
    } finally { conn.release(); }      // released on every path — never held across ticks

    if (job) {
      // freshness check: the agent is current only if its local catalog's COUNT and
      // MAX VERSION both match the hub. If either differs, send the full set.
      const stats = await catalogStats();
      let catalog_delta = null;
      const rep = (typeof catalogVersion === 'string' && catalogVersion.startsWith('{'))
        ? tryParseCatalogVersion(catalogVersion) : { count: 0, max_version: 0 };
      if (rep.count !== stats.count || rep.max_version < stats.max_version) {
        catalog_delta = await activeCatalog();
      }
      return { job, catalog_delta, catalog_version: stats, ...(await agentConfig(sid)) };
    }
    if (Date.now() >= deadline) {
      // Idle: if the agent's catalog is stale, still deliver the full set so newly
      // seeded actions are picked up even when no job is pending right now.
      const stats = await catalogStats();
      const rep = (typeof catalogVersion === 'string' && catalogVersion.startsWith('{'))
        ? tryParseCatalogVersion(catalogVersion) : { count: 0, max_version: 0 };
      let catalog_delta = null;
      if (rep.count !== stats.count || rep.max_version < stats.max_version) {
        catalog_delta = await activeCatalog();
      }
      return { job: null, catalog_version: stats, catalog_delta, ...(await agentConfig(sid)) };
    }
    await new Promise((r) => setTimeout(r, POLL_POLL_MS));
  }
}

// JOB-RESULT (Part A.2): agent reports COMPLETED/FAILED. Identity-bound; only
// accepts a transition from DISPATCHED/RUNNING to a terminal state (no
// double-reporting). Writes output + finished_at.
// A finished WRITE job is an event worth telling people about (reads are routine and would be noise).
async function notifyJobFinished(conn, jobId, status) {
  try {
    const r = await conn.execute(
      `SELECT a.name, a.lane, j.target_type, j.target_id, j.actor_user_id,
              CASE j.target_type WHEN 'SERVER' THEN s.environment ELSE d.environment END,
              CASE j.target_type WHEN 'SERVER' THEN s.hostname ELSE d.db_name END,
              CASE j.target_type WHEN 'SERVER' THEN s.id ELSE d.server_id END,
              TO_CHAR(SUBSTR(j.parameters_used, 1, 2000))
       FROM dbops_admin.act_run_log j JOIN dbops_admin.act_catalog a ON a.id = j.action_id
       LEFT JOIN dbops_admin.reg_servers s ON j.target_type = 'SERVER' AND s.id = j.target_id
       LEFT JOIN dbops_admin.reg_databases d ON j.target_type = 'DATABASE' AND d.id = j.target_id
       WHERE j.id = :id`, { id: jobId });
    if (!r.rows.length || r.rows[0][1] !== 'WRITE') return;
    const [name, , tt, tid, actor, env, label, srv, pj] = r.rows[0];
    // a dry run changes nothing and its result is shown in the dialog that asked for it — no bell entry (batch 20)
    try { if (pj && JSON.parse(pj).dry_run === true) return; } catch (_) { /* not JSON: notify as usual */ }
    await emitNotification(conn, {
      severity: status === 'COMPLETED' ? 'ok' : 'crit', category: 'job',
      title: (status === 'COMPLETED' ? 'Action completed: ' : 'Action failed: ') + name,
      message: 'Target ' + (label || tt + ' ' + tid) + ' · job #' + jobId, env, serverId: srv != null ? Number(srv) : null,
      databaseId: tt === 'DATABASE' ? Number(tid) : null, actorUserId: actor });
  } catch (_) { /* best effort */ }
}
async function reportJobResult(p) {
  const { credential, server_id: sidIn } = p || {};
  const rawSid = p ? (p.server_id != null ? p.server_id : p.serverId) : null;
  const sid = Number(rawSid);
  const conn = await authenticateAgent(credential, rawSid);
  try {
    const jobId = Number(p.job_id);
    const status = p.status;
    if (!jobId) throw Object.assign(new Error('job_id required'), { status: 400 });
    if (status !== 'COMPLETED' && status !== 'FAILED')
      throw Object.assign(new Error("status must be COMPLETED or FAILED"), { status: 400 });
    // identity binding: the job's OWNING server must be THIS server (resolve the
    // owner for DATABASE-target jobs via REG_DATABASES.server_id, same as the poll).
    const j = await conn.execute(
      `SELECT j.status, j.target_type,
              CASE j.target_type WHEN 'SERVER' THEN j.target_id
                   ELSE d.server_id END AS owner_server_id
       FROM dbops_admin.act_run_log j
       LEFT JOIN dbops_admin.reg_databases d ON d.id = j.target_id AND j.target_type = 'DATABASE'
       WHERE j.id = :id`,
      { id: jobId });
    if (j.rows.length === 0)
      throw Object.assign(new Error('unknown job'), { status: 404 });
    if (Number(j.rows[0][2]) !== sid)
      throw Object.assign(new Error('job does not belong to this server'), { status: 400 });
    // only accept from a non-terminal state (DISPATCHED or RUNNING)
    const curStatus = j.rows[0][0];
    if (curStatus !== 'DISPATCHED' && curStatus !== 'RUNNING')
      throw Object.assign(new Error('job already in terminal state: ' + curStatus), { status: 400 });

    // output: combine output + error if present (bounded)
    let out = String(p.output != null ? p.output : '');
    if (p.error != null && p.error !== '') out += (out ? '\n' : '') + '[error] ' + p.error;
    const u = await conn.execute(
      `UPDATE dbops_admin.act_run_log
       SET status = :st, output = :out, finished_at = SYSTIMESTAMP
       WHERE id = :id AND status IN ('DISPATCHED','RUNNING')`,
      { st: status, out: out || null, id: jobId });
    if (u.rowsAffected !== 1) {
      throw Object.assign(new Error('job already in terminal state'), { status: 400 });
    }
    await notifyJobFinished(conn, jobId, status);
    await conn.commit();
    return { ok: true, job_id: jobId, status };
  } catch (e) {
    try { await conn.rollback(); } catch (_) {}
    throw e;
  } finally { conn.release(); }
}


// ===========================================================================
// BATCH 18 — Notification & Events center. NOTIFICATIONS = discrete EVENTS (something happened);
// Alerts = active CONDITIONS (something is wrong right now) and stay derived from CUR_*.
// Emitting is best-effort and NEVER breaks the caller (the table may not exist before migration 025).
// ===========================================================================
const NOTIF_SEV = ['info', 'ok', 'warn', 'crit'];
async function emitNotification(conn, ev) {
  try {
    const sev = NOTIF_SEV.includes(ev.severity) ? ev.severity : 'info';
    if (ev.dedupeKey) {
      const d = await conn.execute(
        `SELECT 1 FROM dbops_admin.notifications WHERE dedupe_key = :k AND created_at > SYSTIMESTAMP - :s/86400 FETCH FIRST 1 ROW ONLY`,
        { k: String(ev.dedupeKey).slice(0, 200), s: ev.dedupeSecs || 300 });
      if (d.rows.length) return false;
    }
    await conn.execute(
      `INSERT INTO dbops_admin.notifications (severity, category, title, message, environment, server_id, database_id, actor_user_id, dedupe_key)
       VALUES (:sev, :cat, :t, :m, :env, :sid, :did, :auid, :dk)`,
      { sev, cat: String(ev.category || 'system').slice(0, 32), t: String(ev.title || '').slice(0, 200),
        m: ev.message ? String(ev.message).slice(0, 1000) : null, env: ev.env || null,
        sid: ev.serverId != null ? Number(ev.serverId) : null, did: ev.databaseId != null ? Number(ev.databaseId) : null,
        auid: ev.actorUserId != null ? Number(ev.actorUserId) : null, dk: ev.dedupeKey ? String(ev.dedupeKey).slice(0, 200) : null });
    return true;
  } catch (e) {
    if (!/ORA-00942/.test(String(e.message))) console.error('[notify]', e.message);
    return false;
  }
}
// For callers that have no open transaction (routes, sweeps).
async function notifyEvent(ev) {
  let conn;
  try { conn = await (await getPool()).getConnection(); const ok = await emitNotification(conn, ev); await conn.commit(); return ok; }
  catch (_) { return false; }
  finally { if (conn) conn.release(); }
}
// Who may see an event: environment-scoped like everything else. Events with no environment (admin/system
// events such as "invite sent") are for users who hold manage.users.
function notifVisibility(user) {
  if (!user || !user.envs || !user.envs.length) return { sql: '1 = 0', binds: {} };
  const mgr = (user.perms || []).includes('manage.users');
  if (user.envs.includes('ALL')) return { sql: mgr ? '1 = 1' : 'environment IS NOT NULL', binds: {} };
  const binds = {}; const names = user.envs.map((e, i) => { binds['ve' + i] = e; return ':ve' + i; });
  return { sql: '(environment IN (' + names.join(',') + ')' + (mgr ? ' OR environment IS NULL' : '') + ')', binds };
}
async function listNotifications(user, opts = {}) {
  const uid = Number(user.userId != null ? user.userId : user.id);
  const lim = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
  const vis = notifVisibility(user);
  const conn = await (await getPool()).getConnection();
  try {
    let seen = 0;
    try { const st = await conn.execute(`SELECT last_seen_id FROM dbops_admin.notification_state WHERE user_id = :u`, { u: uid }); seen = st.rows.length ? Number(st.rows[0][0]) : 0; }
    catch (e) { if (/ORA-00942/.test(String(e.message))) return { items: [], unread: 0, lastSeen: 0, ready: false }; throw e; }
    const sevSql = opts.severity && NOTIF_SEV.includes(opts.severity) ? ' AND severity = :sv' : '';
    const b = { ...vis.binds, n: lim }; if (sevSql) b.sv = opts.severity;
    const r = await conn.execute(
      `SELECT id, created_at, severity, category, title, message, environment, server_id, database_id
       FROM dbops_admin.notifications WHERE ${vis.sql}${sevSql} ORDER BY id DESC FETCH FIRST :n ROWS ONLY`, b);
    const uc = await conn.execute(
      `SELECT COUNT(*) FROM dbops_admin.notifications WHERE ${vis.sql} AND id > :seen`, { ...vis.binds, seen });
    return {
      ready: true, lastSeen: seen, unread: Number(uc.rows[0][0]),
      items: r.rows.map((x) => ({ id: Number(x[0]), at: x[1] ? new Date(x[1]).toISOString() : null, severity: x[2], category: x[3],
        title: x[4], message: x[5], env: x[6], serverId: x[7] != null ? Number(x[7]) : null, databaseId: x[8] != null ? Number(x[8]) : null })),
    };
  } finally { conn.release(); }
}
async function markNotificationsRead(user) {
  const uid = Number(user.userId != null ? user.userId : user.id);
  const conn = await (await getPool()).getConnection();
  try {
    await conn.execute(
      `MERGE INTO dbops_admin.notification_state s
       USING (SELECT :u AS user_id, NVL((SELECT MAX(id) FROM dbops_admin.notifications), 0) AS mx FROM dual) x
       ON (s.user_id = x.user_id)
       WHEN MATCHED THEN UPDATE SET s.last_seen_id = x.mx, s.updated_at = SYSTIMESTAMP
       WHEN NOT MATCHED THEN INSERT (user_id, last_seen_id, updated_at) VALUES (x.user_id, x.mx, SYSTIMESTAMP)`, { u: uid });
    await conn.commit();
    return { ok: true };
  } finally { conn.release(); }
}
// Retention: events older than 30 days are dropped (they are a feed, not the audit trail — ACT_RUN_LOG is the record).
async function purgeNotifications() {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(`DELETE FROM dbops_admin.notifications WHERE created_at < SYSTIMESTAMP - 30`);
    await conn.commit(); return r.rowsAffected || 0;
  } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; return 0; }
  finally { conn.release(); }
}

// HUB-SIDE SWEEP (Part A.3): flip any job DISPATCHED/RUNNING past JOB_TIMEOUT_S to
// TIMED_OUT. Simple fixed timeout (per-action timeout is a later refinement).
// Called on a schedule from index.js (no HTTP endpoint).
async function sweepTimedOut() {
  const conn = await (await getPool()).getConnection();
  try {
    let ids = [];
    try {
      ids = (await conn.execute(
        `SELECT j.id FROM dbops_admin.act_run_log j WHERE j.status IN ('DISPATCHED','RUNNING') AND j.dispatched_at < SYSTIMESTAMP - :secs/86400`,
        { secs: JOB_TIMEOUT_S })).rows.map((x) => Number(x[0]));
    } catch (_) { ids = []; }
    const u = await conn.execute(
      `UPDATE dbops_admin.act_run_log
       SET status = 'TIMED_OUT', finished_at = SYSTIMESTAMP
       WHERE status IN ('DISPATCHED','RUNNING')
         AND dispatched_at < SYSTIMESTAMP - :secs/86400`,
      { secs: JOB_TIMEOUT_S });
    for (const id of ids) await notifyJobFinished(conn, id, 'TIMED_OUT');
    await conn.commit();
    return u.rowsAffected || 0;
  } finally { conn.release(); }
}

// PENDING jobs that no agent claimed (server has no live agent) would otherwise sit
// in ACT_RUN_LOG forever and could fire unexpectedly if an agent shows up much later.
async function sweepExpiredPending() {
  const conn = await (await getPool()).getConnection();
  try {
    // PENDING_TTL_S is a module constant (not user input), so it is inlined rather than
    // bound twice - keeps to the single-use-per-placeholder convention noted in the header.
    const u = await conn.execute(
      `UPDATE dbops_admin.act_run_log
       SET status = 'TIMED_OUT', finished_at = SYSTIMESTAMP,
           output = 'expired: no agent claimed this job within ${PENDING_TTL_S}s'
       WHERE status = 'PENDING' AND started_at < SYSTIMESTAMP - ${PENDING_TTL_S}/86400`);
    await conn.commit();
    return u.rowsAffected || 0;
  } finally { conn.release(); }
}

// OFFLINE detection (design §5.3: missed-heartbeat threshold). The recovery half
// (OFFLINE -> VERIFIED on next telemetry) already lives in ingestTelemetry.
async function sweepOffline() {
  const sch = await loadSchedule();
  const osIv = (sch.os && sch.os.interval) || 20;
  const OFFLINE_SECS = Math.max(OFFLINE_AFTER_S, 3 * osIv + 30);     // a slower heartbeat must not read as 'offline'
  const conn = await (await getPool()).getConnection();
  try {
    const stale = `SELECT c.server_id FROM dbops_admin.agt_credentials c
                   WHERE c.status = 'ACTIVE' AND c.last_heartbeat_at IS NOT NULL
                     AND c.last_heartbeat_at < SYSTIMESTAMP - :secs/86400`;
    const flipping = await conn.execute(
      `SELECT id, hostname, environment FROM dbops_admin.reg_servers WHERE verification_status = 'VERIFIED' AND id IN (` + stale + `)`, { secs: OFFLINE_SECS });
    for (const x of flipping.rows) await emitNotification(conn, { severity: 'crit', category: 'server', title: 'Server offline: ' + x[1],
      message: 'No agent heartbeat for over ' + OFFLINE_SECS + ' s — the server is down or the agent stopped.', env: x[2], serverId: Number(x[0]),
      dedupeKey: 'srv-down-' + x[0], dedupeSecs: 120 });
    const u = await conn.execute(
      `UPDATE dbops_admin.reg_servers SET verification_status = 'OFFLINE'
       WHERE verification_status = 'VERIFIED' AND id IN (` + stale + `)`, { secs: OFFLINE_SECS });
    // reflect it in current-state too, so the UI stops showing a stale 'OK'
    await conn.execute(
      `UPDATE dbops_admin.cur_server_status SET status = 'OFFLINE'
       WHERE status <> 'OFFLINE' AND server_id IN (` + stale + `)`, { secs: OFFLINE_SECS });
    await conn.commit();
    return u.rowsAffected || 0;
  } finally { conn.release(); }
}

// Abandoned Add-Server cleanup: a "start Add Server" creates a PENDING reg_servers row + an
// install token. If the flow is NEVER completed (token expired and was never used), the whole
// trail should be removed from everywhere — not left as a dead PENDING row. FK order matters:
// delete the child rows (enrollment tokens, credentials) BEFORE the reg_servers parent row.
// Called on the shared 30s sweep from index.js.
async function sweepAbandonedSetups() {
  const conn = await (await getPool()).getConnection();
  try {
    // Abandoned = PENDING, never setup_done, and no live unused token (expired or already used).
    const ids = (await conn.execute(
      `SELECT s.id FROM dbops_admin.reg_servers s
        WHERE s.verification_status = 'PENDING'
          AND NVL(s.setup_done, 0) = 0
          AND NOT EXISTS (
              SELECT 1 FROM dbops_admin.agt_enrollment_tokens t
               WHERE t.server_id = s.id AND t.used_at IS NULL AND t.expires_at > SYSTIMESTAMP
            )
          AND s.created_at < SYSTIMESTAMP - :mins/1440`,
      { mins: INSTALL_TOKEN_TTL_MIN + ABANDON_AFTER_TTL_MIN }
    )).rows.map((x) => Number(x[0]));
    if (ids.length === 0) return 0;
    // child -> parent, in one transaction
    for (const id of ids) {
      await conn.execute(`DELETE FROM dbops_admin.agt_enrollment_tokens WHERE server_id = :s`, { s: id });
      await conn.execute(`DELETE FROM dbops_admin.agt_credentials WHERE server_id = :s`, { s: id });
      await conn.execute(`DELETE FROM dbops_admin.reg_servers WHERE id = :s`, { s: id });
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

// Validate job parameters against the action's parameters_schema BEFORE queueing.
// Schema shape (ACT_CATALOG.PARAMETERS): { name: {type, required, default?} }.
// Rejects unknown keys, wrong types, missing required, and control chars in strings
// (a newline in cron_line would otherwise inject extra crontab lines).
function validateParams(schemaJson, params, actionName) {
  let schema = {};
  try { schema = schemaJson ? JSON.parse(schemaJson) : {}; } catch (_) { schema = {}; }
  const p = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
  const bad = (m) => Object.assign(new Error('invalid parameters for ' + actionName + ': ' + m), { status: 400 });
  for (const k of Object.keys(p)) if (!(k in schema)) throw bad('unknown parameter ' + k);
  for (const [k, def] of Object.entries(schema)) {
    const v = p[k];
    if (v === undefined || v === null || v === '') { if (def.required) throw bad(k + ' is required'); continue; }
    if (def.type === 'integer') {
      if (!Number.isInteger(v) || v <= 0 || v > 2147483647) throw bad(k + ' must be a positive integer');
    } else if (def.type === 'string') {
      if (typeof v !== 'string' || v.length > 1000) throw bad(k + ' must be a string (max 1000 chars)');
      if (/[\x00-\x08\x0a-\x1f\x7f]/.test(v)) throw bad(k + ' contains control characters');
    } else if (def.type === 'boolean') {
      if (typeof v !== 'boolean') throw bad(k + ' must be true or false');
    } else throw bad('unsupported type for ' + k);
  }
  return p;
}

// Env-scope check: a user is allowed to touch a target in environment `env` ONLY
// if their envs include the wildcard 'ALL' (the explicit, deliberate grant of
// everything) OR the specific env. FAIL-CLOSED: a user with no env scope configured
// has NO access (empty scope = no environments), not unrestricted. This is a gate
// in front of WRITE actions, so it must fail-closed — absence of a scope row is not
// a grant. (The live admin user carries an explicit 'ALL' scope, so it is unaffected.)
function envScoped(user, env) {
  if (!user || !user.envs || user.envs.length === 0) return false;   // fail-closed
  if (user.envs.includes('ALL')) return true;                        // explicit wildcard grant
  return env != null && user.envs.includes(env);
}

// TRIGGER (Part A.4): a UI/admin action creates a PENDING job. RBAC-gated on the
// string permission 'run.actions' (checked in the route). Env-scoped: the target
// server must be in an environment the caller is scoped to.
async function triggerAction({ serverId, databaseId, actionName, parameters }, user) {
  const conn = await (await getPool()).getConnection();
  try {
    if (!actionName) throw Object.assign(new Error('action_name required'), { status: 400 });
    // resolve target (server and/or database). The proof-of-concept action targets a
    // DATABASE; the job is claimed by the SERVER that owns the target.
    let targetType, targetId, ownerServerId, targetEnv;
    if (databaseId != null) {
      const d = await conn.execute(
        `SELECT id, server_id, environment FROM dbops_admin.reg_databases WHERE id = :id`,
        { id: Number(databaseId) });
      if (d.rows.length === 0) throw Object.assign(new Error('unknown database'), { status: 404 });
      targetType = 'DATABASE'; targetId = Number(d.rows[0][0]);
      ownerServerId = Number(d.rows[0][1]);
      targetEnv = d.rows[0][2];
      // env scope: the database's environment must be one the caller is scoped to
      if (!envScoped(user, d.rows[0][2]))
        throw Object.assign(new Error('not scoped to this environment'), { status: 403 });
    } else if (serverId != null) {
      const s = await conn.execute(
        `SELECT id, environment FROM dbops_admin.reg_servers WHERE id = :id`, { id: Number(serverId) });
      if (s.rows.length === 0) throw Object.assign(new Error('unknown server'), { status: 404 });
      targetType = 'SERVER'; targetId = Number(s.rows[0][0]);
      ownerServerId = Number(s.rows[0][0]);
      targetEnv = s.rows[0][1];
      if (!envScoped(user, s.rows[0][1]))
        throw Object.assign(new Error('not scoped to this environment'), { status: 403 });
    } else {
      throw Object.assign(new Error('server_id or database_id required'), { status: 400 });
    }

    // NO PRODUCTION-ONLY RESTRICTIONS (decision 2026-10-25, batch 20.1): every action is available in every environment.
    // What differs for PROD is the human step, not the functionality: the UI asks for an extra confirmation (acknowledge
    // "this is PRODUCTION" + type the name) before any state-changing action. RBAC (run.actions) and the caller's
    // environment scope (checked above) remain the access control, and every action is audited with its target.
    // (Removed here: the PROD crontab rejection, the PROD provision/deprovision rejection, the DBOPS_PROD_STARTUP gate and
    // the DBOPS_PROD_STRUCTURAL gate.)

    // Redo / archivelog / FRA actions (batch 20) target a DATABASE (the CDB or non-CDB instance), never a PDB and never
    // ATP. The SID comes from the registry (below), never from the caller.
    const lcName = String(actionName).toLowerCase();
    if (REDO_ACTIONS.has(lcName)) {
      if (targetType !== 'DATABASE') throw Object.assign(new Error(actionName + ' needs a database target (database_id)'), { status: 400 });
    }
    // resolve the action: active, latest version, by name
    const a = await conn.execute(
      `SELECT id, version, lane, is_active, TO_CHAR(parameters) FROM dbops_admin.act_catalog
       WHERE lower(name) = lower(:n) AND is_active = 1
         AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog
                        WHERE lower(name) = lower(:n) AND is_active = 1)`,
      { n: actionName });
    if (a.rows.length === 0)
      throw Object.assign(new Error('unknown or inactive action: ' + actionName), { status: 404 });
    const action = a.rows[0];
    parameters = validateParams(action[4], parameters, actionName);
    if (targetType === 'DATABASE' && DB_AWARE_ACTIONS.has(String(actionName).toLowerCase())) {
      // this database's own write account + connect string, from the registry (validated; not user input)
      try {
        const dr = await conn.execute(`SELECT sid, connection_ref FROM dbops_admin.reg_databases WHERE id = :1`, [targetId]);
        const dsid = dr.rows[0] && dr.rows[0][0], ddsn = dr.rows[0] && dr.rows[0][1] && String(dr.rows[0][1]).trim();
        parameters = { ...parameters };
        if (dsid && SID_RE.test(dsid)) parameters.dbsid = dsid;
        if (ddsn && DSN_RE.test(ddsn)) parameters.dsn = ddsn;
      } catch (_) { /* registry columns not migrated yet: per-box credential behaviour */ }
    }
    if (REDO_ACTIONS.has(lcName)) {
      const dr = await conn.execute(`SELECT sid, db_type FROM dbops_admin.reg_databases WHERE id = :1`, [targetId]);
      if (dr.rows[0] && String(dr.rows[0][1] || '') === 'ATP') throw Object.assign(new Error('not available for an ATP database (Oracle manages redo and archiving)'), { status: 400 });
      const dsid = dr.rows[0] && dr.rows[0][0] ? String(dr.rows[0][0]) : '';
      if (!SID_RE.test(dsid)) throw Object.assign(new Error('this database has no SID in the registry yet — set it first (Admin → Registry)'), { status: 409 });
      parameters = { ...parameters, dbsid: dsid };      // overrides anything the caller sent
    }
    if (String(actionName).toLowerCase() === 'startup_database') {
      // only an instance REGISTERED on this very server can be started (the SID never comes from free text)
      const sidp = String((parameters && parameters.dbsid) || '');
      const ok = SID_RE.test(sidp) && (await conn.execute(
        `SELECT 1 FROM dbops_admin.reg_databases WHERE server_id = :s AND sid = :x`, { s: ownerServerId, x: sidp })).rows.length > 0;
      if (!ok) throw Object.assign(new Error('dbsid is not a database registered on this server'), { status: 400 });
      if (parameters.mode != null && !['open', 'mount', 'nomount'].includes(String(parameters.mode))) throw Object.assign(new Error('mode must be open, mount or nomount'), { status: 400 });
    }
    // the owner server must be VERIFIED (agent enrolled) before a job can be queued
    const sv = await conn.execute(
      `SELECT verification_status FROM dbops_admin.reg_servers WHERE id = :id`, { id: ownerServerId });
    if (sv.rows.length === 0 || sv.rows[0][0] !== 'VERIFIED')
      throw Object.assign(new Error('owner server not verified (agent not enrolled)'), { status: 409 });

    // WRITE-lane serialization guard at queue time too (defense in depth): reject
    // queueing a WRITE if another WRITE is already in-flight for the owner server.
    if (action[2] === 'WRITE') {
      const wf = await conn.execute(
        `SELECT COUNT(*) FROM dbops_admin.act_run_log j
         JOIN dbops_admin.act_catalog a ON a.id = j.action_id
         WHERE ((j.target_type = 'SERVER' AND j.target_id = :sid)
             OR (j.target_type = 'DATABASE' AND j.target_id IN
                   (SELECT id FROM dbops_admin.reg_databases WHERE server_id = :sid)))
           AND a.lane = 'WRITE'
           AND j.status IN ('PENDING','DISPATCHED','RUNNING')`, { sid: ownerServerId });
      if ((wf.rows[0][0] || 0) > 0)
        throw Object.assign(new Error('a write action is already in progress for this server'), { status: 409 });
    }

    const paramsJson = JSON.stringify(parameters || {});
    // NOTE: the live ACT_RUN_LOG has no triggered_by column (it's a Phase-0-spec
    // field not present on this box), so we omit it. triggered_by is implied by
    // actor_user_id being a real dashboard user (dashboard_manual by definition).
    // Sequence-backed ID: use RETURNING id INTO a typed OUT bind.
    const ipp = await ipParts(conn);
    const ins = await conn.execute(
      `INSERT INTO dbops_admin.act_run_log
         (actor_user_id, target_type, target_id, action_id, action_version,
          parameters_used, status, started_at${ipp.col})
       VALUES (:actor, :tt, :tid, :aid, :ver, :params, 'PENDING', SYSTIMESTAMP${ipp.val})
       RETURNING id INTO :rid`,
      { actor: (user.userId != null ? user.userId : user.id), tt: targetType, tid: targetId, aid: Number(action[0]),
        ver: Number(action[1]), params: paramsJson, ...ipp.binds,
        rid: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT } });
    const newId = Number(ins.outBinds.rid);
    await conn.commit();
    return { job_id: newId, status: 'PENDING', action: actionName, action_version: Number(action[1]) };
  } catch (e) {
    try { await conn.rollback(); } catch (_) {}
    throw e;
  } finally { conn.release(); }
}

// Read current job statuses for the UI (poll the status of a job / recent jobs).
async function listRecentJobs(limit = 50) {
  const conn = await (await getPool()).getConnection();
  try {
    // Live ACT_RUN_LOG has no created_at; STARTED_AT is when it was queued.
    const r = await conn.execute(
      `SELECT j.id, a.name, j.target_type, j.target_id, j.status, j.actor_user_id,
              u.name, j.started_at, j.dispatched_at, j.finished_at
       FROM dbops_admin.act_run_log j
       LEFT JOIN dbops_admin.act_catalog a ON a.id = j.action_id
       LEFT JOIN dbops_admin.sec_users u ON u.id = j.actor_user_id
       ORDER BY j.id DESC FETCH FIRST :n ROWS ONLY`,
      { n: Number(limit) });
    return (r.rows || []).map((row) => ({
      id: Number(row[0]), action_name: row[1], target_type: row[2], target_id: Number(row[3]),
      status: row[4], actor_user_id: row[5] ? Number(row[5]) : null, actor_name: row[6] || null,
      created_at: row[7] ? new Date(row[7]).toISOString() : null,
      dispatched_at: row[8] ? new Date(row[8]).toISOString() : null,
      finished_at: row[9] ? new Date(row[9]).toISOString() : null,
    }));
  } finally { conn.release(); }
}


// ===========================================================================
// PHASE 5: capacity planning (Layer 2 rollups) reads
// ===========================================================================
// Part B: GET /api/capacity/tablespaces. Returns per-tablespace CURRENT state
// (from CUR_TABLESPACE_STATUS — don't recompute what's already tracked live)
// joined with the LATEST day's growth/prediction from MET_TABLESPACE_DAILY_MV
// (the REGR_SLOPE-based capacity MV). growth/predicted are NULL below the
// 7-day minimum history (graceful degradation, per the MV).
// dbId is optional: when omitted, return the whole fleet (grouped by db).
async function listCapacityTablespaces(dbId) {
  const conn = await (await getPool()).getConnection();
  try {
    // 1) current state per tablespace
    const cur = dbId
      ? `SELECT c.db_id, c.ts_name, c.ts_type, c.size_mb, c.used_mb, c.used_pct,
                c.autoextensible, c.free_gb, c.status,
                TO_CHAR(c.collected_at,'YYYY-MM-DD HH24:MI:SS')
         FROM dbops_admin.cur_tablespace_status c
         WHERE c.db_id = :id ORDER BY c.ts_name`
      : `SELECT c.db_id, c.ts_name, c.ts_type, c.size_mb, c.used_mb, c.used_pct,
                c.autoextensible, c.free_gb, c.status,
                TO_CHAR(c.collected_at,'YYYY-MM-DD HH24:MI:SS')
         FROM dbops_admin.cur_tablespace_status c ORDER BY c.db_id, c.ts_name`;
    const cr = await conn.execute(cur, dbId ? [Number(dbId)] : []);
    // 2) growth/prediction per (db, tablespace). Batch 40 (migration 044): MET_TABLESPACE_CAPACITY_V, one row per tablespace,
    //    REGR_SLOPE of the daily used % (MET_TABLESPACE_1D) over the last 90 days. Before 044 is applied (view missing or not
    //    granted) the old MET_TABLESPACE_DAILY_MV query below is used, unchanged.
    const growV = `SELECT m.database_id, m.tablespace_name, m.avg_used_pct, m.avg_free_gb,
                m.avg_total_gb, m.hist_days, m.growth_pct_per_day, m.predicted_full_date
         FROM dbops_admin.met_tablespace_capacity_v m` + (dbId ? ` WHERE m.database_id = :id` : '');
    const grow = dbId
      ? `SELECT m.database_id, m.tablespace_name, m.avg_used_pct, m.avg_free_gb,
                m.avg_total_gb, m.hist_days, m.growth_pct_per_day, m.predicted_full_date
         FROM dbops_admin.met_tablespace_daily_mv m
         WHERE m.database_id = :id
           AND m.day_bucket = (SELECT MAX(m2.day_bucket)
                                FROM dbops_admin.met_tablespace_daily_mv m2
                               WHERE m2.database_id = m.database_id
                                 AND m2.tablespace_name = m.tablespace_name)`
      : `SELECT m.database_id, m.tablespace_name, m.avg_used_pct, m.avg_free_gb,
                m.avg_total_gb, m.hist_days, m.growth_pct_per_day, m.predicted_full_date
         FROM dbops_admin.met_tablespace_daily_mv m
         WHERE m.day_bucket = (SELECT MAX(m2.day_bucket)
                                FROM dbops_admin.met_tablespace_daily_mv m2
                               WHERE m2.database_id = m.database_id
                                 AND m2.tablespace_name = m.tablespace_name)`;
    let gr;
    try { gr = await conn.execute(growV, dbId ? [Number(dbId)] : []); }
    catch (e) {
      if (!/ORA-00942|ORA-00904|ORA-01031|ORA-04063/.test(String(e.message))) throw e;
      gr = await conn.execute(grow, dbId ? [Number(dbId)] : []);
    }
    // index growth by (db_id|ts_name)
    const gmap = {};
    for (const g of (gr.rows || [])) {
      gmap[g[0] + '|' + g[1]] = {
        hist_days: g[5] ? Number(g[5]) : null,
        growth_pct_per_day: g[6] != null ? Number(g[6]) : null,
        predicted_full_date: g[7] ? g[7].toISOString().slice(0, 10) : null,
      };
    }
    // merge
    const out = (cr.rows || []).map((row) => {
      const [db_id, ts_name, ts_type, size_mb, used_mb, used_pct,
             autoextensible, free_gb, status, collected_at] = row;
      const g = gmap[Number(db_id) + '|' + ts_name] || null;
      return {
        database_id: Number(db_id),
        tablespace_name: ts_name,
        ts_type: ts_type || null,
        size_mb: size_mb != null ? Number(size_mb) : null,
        used_mb: used_mb != null ? Number(used_mb) : null,
        used_pct: used_pct != null ? Number(used_pct) : null,
        free_gb: free_gb != null ? Number(free_gb) : null,
        autoextensible: autoextensible || null,
        status: status || null,
        collected_at: collected_at || null,
        // capacity prediction (MET_TABLESPACE_CAPACITY_V, or the old MV before migration 044; null below 7 days of history)
        growth_pct_per_day: g ? g.growth_pct_per_day : null,
        predicted_full_date: g ? g.predicted_full_date : null,
        history_days: g ? g.hist_days : null,
      };
    });
    return out;
  } finally { conn.release(); }
}

// ===========================================================================
// PHASE 5 (Part C): full audit-log read for the Auditor role
// ===========================================================================
// listRecentJobs (above) returns a trimmed summary (actor, timestamps, status)
// for the UI's live status view. The Auditor needs the FULL ACT_RUN_LOG detail:
// parameters, output, before/after state, action version, Ticket. This is
// a separate, additive endpoint — listRecentJobs is unchanged.
async function listAuditLog(limit = 100, dbId) {
  const conn = await (await getPool()).getConnection();
  try {
    // Fetch CLOBs as strings (oracledb returns CLOB as a CLOB object by default;
    // read it via .getString(1) — but for simplicity we let the driver coerce
    // small CLOBs; for larger ones we truncate to a sane cap).
    const params = { n: Number(limit) };
    let where = '';
    if (dbId) { params.db = Number(dbId); where = ' WHERE j.target_id = :db'; }
    const r = await conn.execute(
      `SELECT j.id, a.name, j.action_version, j.target_type, j.target_id, j.status,
              j.actor_user_id, u.name, j.started_at, j.dispatched_at, j.finished_at,
              j.ticket_ref, j.parameters_used, j.output, j.before_state, j.after_state
       FROM dbops_admin.act_run_log j
       LEFT JOIN dbops_admin.act_catalog a ON a.id = j.action_id
       LEFT JOIN dbops_admin.sec_users u ON u.id = j.actor_user_id` + where + `
       ORDER BY j.id DESC FETCH FIRST :n ROWS ONLY`, params);
    const cap = 20000; // truncate any single CLOB field to keep responses bounded
    // oracledb (Node, thin mode) returns CLOBs as a `Lob` object; read the
    // text via `await lob.getData()` (returns a string). Handle plain strings /
    // Buffers too in case the driver config differs.
    const clip = async (v) => {
      if (v == null) return null;
      let s;
      if (typeof v === 'string') s = v;
      else if (Buffer.isBuffer(v)) s = v.toString('utf8');
      else if (typeof v.getData === 'function') s = await v.getData();
      else s = String(v);
      return s.length > cap ? s.slice(0, cap) + '…[truncated]' : s;
    };
    return Promise.all((r.rows || []).map(async (row) => ({
      id: Number(row[0]),
      action_name: row[1] || null,
      action_version: row[2] != null ? Number(row[2]) : null,
      target_type: row[3] || null,
      target_id: row[4] != null ? Number(row[4]) : null,
      status: row[5] || null,
      actor_user_id: row[6] != null ? Number(row[6]) : null,
      actor_name: row[7] || null,
      started_at: row[8] ? new Date(row[8]).toISOString() : null,
      dispatched_at: row[9] ? new Date(row[9]).toISOString() : null,
      finished_at: row[10] ? new Date(row[10]).toISOString() : null,
      ticket_ref: row[11] || null,
      parameters_used: await clip(row[12]),
      output: await clip(row[13]),
      before_state: await clip(row[14]),
      after_state: await clip(row[15]),
    })));
  } finally { conn.release(); }
}

async function closeP3() { /* close() already handles the shared pool */ }

async function close() { if (pool) { await pool.close(); pool = null; } }


// ===========================================================================
// COLLECTOR SCHEDULE (Admin -> Collectors) + per-server agent configuration
// ===========================================================================
// Only collectors that really exist are listed as configurable. Changing a row takes effect on every
// agent at its next poll (<= ~25 s) — nothing to restart.
const COLLECTOR_DEFS = {
  os: { label: 'OS metrics', desc: 'CPU, memory, swap, load, filesystems — also the agent heartbeat (always on)', min: 10, max: 300, lockedOn: true },
  db: { label: 'Database status & tablespaces', desc: 'Instance status, open mode, uptime and tablespace usage for each database on the server', min: 10, max: 3600, lockedOn: false },
};
const SID_RE = /^[A-Za-z0-9_+#.$\-]{1,64}$/;
// Backup thresholds (batch 22) — fixed until the Settings overhaul makes them editable. Hours.
const BK_DB_WARN_H = 36, BK_DB_CRIT_H = 72, BK_ARCH_WARN_H = 6, BK_ARCH_CRIT_H = 24, BK_FAIL_H = 48;
function hoursAgo(h) { return h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`; }
const REDO_LOW = new Set(['switch_logfile', 'archive_current', 'checkpoint_database']);
const REDO_STRUCTURAL = new Set(['add_redo_group', 'add_redo_member', 'drop_redo_group', 'set_fra_size', 'purge_archivelogs']);
const REDO_ACTIONS = new Set([...REDO_LOW, ...REDO_STRUCTURAL]);
const DB_AWARE_ACTIONS = new Set(['kill_session', 'dg_broker']);   // scripts that accept --dbsid / --dsn
const SCHED_CACHE_MS = 15000;
let schedCache = { at: 0, rows: null };
function invalidateAgentConfig() { schedCache = { at: 0, rows: null }; cfgCache.clear(); }
async function loadSchedule() {
  if (schedCache.rows && Date.now() - schedCache.at < SCHED_CACHE_MS) return schedCache.rows;
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(`SELECT collector_key, interval_seconds, enabled, updated_at, updated_by FROM dbops_admin.cfg_collector_schedule`);
    const rows = {};
    for (const [k, iv, en, at, by] of r.rows) rows[k] = { interval: Number(iv), enabled: Number(en) === 1, updated_at: at ? new Date(at).toISOString() : null, updated_by: by };
    schedCache = { at: Date.now(), rows };
    return rows;
  } catch (e) {
    // table not created yet (migration 018 pending): agents keep their built-in 20 s behaviour
    schedCache = { at: Date.now(), rows: {} };
    return {};
  } finally { conn.release(); }
}
const DSN_RE = /^[A-Za-z0-9_.\-]+:\d{1,5}\/[A-Za-z0-9_.$#\-]+$/;
const cfgCache = new Map();    // server_id -> {at, cfg}
async function agentConfig(serverId) {
  const hit = cfgCache.get(serverId);
  if (hit && Date.now() - hit.at < SCHED_CACHE_MS) return hit.cfg;
  const sched = await loadSchedule();
  const schedule = {};
  for (const k of Object.keys(COLLECTOR_DEFS)) if (sched[k]) schedule[k] = { interval: sched[k].interval, enabled: COLLECTOR_DEFS[k].lockedOn ? true : sched[k].enabled };
  const conn = await (await getPool()).getConnection();
  let db_targets = [];
  try {
    let r;
    try { r = await conn.execute(`SELECT id, connection_ref, sid FROM dbops_admin.reg_databases WHERE server_id = :s ORDER BY id`, { s: Number(serverId) }); }
    catch (_) { r = await conn.execute(`SELECT id, connection_ref, NULL FROM dbops_admin.reg_databases WHERE server_id = :s ORDER BY id`, { s: Number(serverId) }); }
    db_targets = r.rows.map((x) => ({ id: Number(x[0]), dsn: x[1] && DSN_RE.test(String(x[1]).trim()) ? String(x[1]).trim() : null, sid: x[2] && SID_RE.test(String(x[2])) ? String(x[2]) : null }));
  } finally { conn.release(); }
  const cfg = { schedule: Object.keys(schedule).length ? schedule : undefined, db_targets };
  cfgCache.set(serverId, { at: Date.now(), cfg });
  return cfg;
}
// Admin page data: config + how the fleet is actually reporting.
async function listCollectors() {
  const sched = await loadSchedule();
  const conn = await (await getPool()).getConnection();
  const out = [];
  try {
    for (const [key, def] of Object.entries(COLLECTOR_DEFS)) {
      const cur = sched[key] || { interval: 20, enabled: true, updated_at: null, updated_by: null };
      const tbl = key === 'os' ? 'cur_server_status' : 'cur_db_status';
      const thr = 3 * cur.interval + 30;                  // "reporting" = heard from within 3 intervals
      let last = null, total = 0, fresh = 0;
      try {
        const r = await conn.execute(
          `SELECT MAX(collected_at), COUNT(*), NVL(SUM(CASE WHEN collected_at > SYSTIMESTAMP - NUMTODSINTERVAL(${thr}, 'SECOND') THEN 1 ELSE 0 END), 0) FROM dbops_admin.${tbl}`);
        last = r.rows[0][0] ? new Date(r.rows[0][0]).toISOString() : null; total = Number(r.rows[0][1]); fresh = Number(r.rows[0][2]);
      } catch (_) {}
      out.push({ key, label: def.label, description: def.desc, interval_seconds: cur.interval, enabled: def.lockedOn ? true : cur.enabled,
                 locked_on: !!def.lockedOn, min_seconds: def.min, max_seconds: def.max, last_run: last, reporting: fresh, total, updated_at: cur.updated_at, updated_by: cur.updated_by });
    }
  } finally { conn.release(); }
  return out;
}
async function setCollector(key, { interval_seconds, enabled }, user) {
  const def = COLLECTOR_DEFS[key];
  if (!def) throw httpErr('unknown collector', 404);
  const iv = Number(interval_seconds);
  if (!Number.isInteger(iv) || iv < def.min || iv > def.max) throw httpErr(`interval must be a whole number of seconds between ${def.min} and ${def.max}`, 400);
  const en = def.lockedOn ? 1 : (enabled === false || enabled === 0 ? 0 : 1);
  const conn = await (await getPool()).getConnection();
  try {
    await conn.execute(
      `MERGE INTO dbops_admin.cfg_collector_schedule t USING (SELECT :k k FROM dual) s ON (t.collector_key = s.k)
       WHEN MATCHED THEN UPDATE SET interval_seconds = :iv, enabled = :en, updated_at = SYSTIMESTAMP, updated_by = :byu
       WHEN NOT MATCHED THEN INSERT (collector_key, interval_seconds, enabled, updated_by) VALUES (:k2, :iv2, :en2, :byu2)`,
      { k: key, iv, en, byu: user.username || String(user.userId), k2: key, iv2: iv, en2: en, byu2: user.username || String(user.userId) });
    await conn.commit();
  } finally { conn.release(); }
  invalidateAgentConfig();
  return (await listCollectors()).find((c) => c.key === key);
}

// ===========================================================================
// BATCH 2 — on-click reads routed THROUGH THE AGENT (design §4.1 / §6.2)
// ===========================================================================
// The hub never opens a connection into a monitored database. A UI read is a
// READ-lane job (read_sessions, read_objects, ...) that the agent on the owning
// server runs with its local read-only credential; the hub waits briefly for the
// result and returns it. Every read is a row in ACT_RUN_LOG (principle #3).
const READ_KINDS = {
  sessions: 'read_sessions', objects: 'read_objects', users: 'read_users', profiles: 'read_profiles',   // batch 25.6 (R8)
  fragmentation: 'read_fragmentation', dataguard: 'read_dataguard', dggroup: 'read_dggroup', datafiles: 'read_datafiles',
  tablespaces: 'read_tablespaces', health: 'read_health', pdbs: 'read_pdbs',
  archivelog: 'read_archivelog', redo: 'read_redo',      // batch 20
  backups: 'read_backups',                                // batch 22
  logicalbackups: 'read_logical_backups', instance: 'read_instance', parameters: 'read_parameters',   // batch 24
  privileges: 'read_privileges',                          // batch 25.5 (who has what)
  alerthistory: 'read_alert_history', alerttail: 'tail_alert_log',   // batch 25 (alert log: the logged record + the live tail)
  downtime: 'read_downtime',                              // batch 26a (downtime history + heartbeat)
  relations: 'read_relations',                            // batch 29 (was 27B): the Map button — ring-1 neighbourhood of one entity
};
const ROOT_ONLY_READS = new Set(['read_archivelog', 'read_redo', 'read_backups', 'read_instance', 'read_parameters', 'read_alert_history', 'tail_alert_log', 'read_dataguard']);   // instance-level: not for PDBs, not for ATP (Oracle manages both)
// batch 24: these run as LOCAL sysdba on the agent (they read V$ facts and the DBA's own log tables, whose owner differs per database),
// so they need the database's SID from the registry and cannot run against an ATP database.
const BEQUEATH_READS = new Set(['read_logical_backups', 'read_instance', 'read_parameters', 'resolve_logtables', 'read_privileges', 'read_alert_history', 'tail_alert_log', 'read_downtime', 'read_dataguard', 'read_relations']);
const READ_WAIT_MS  = 20000;   // how long the hub holds the UI request waiting for the agent
const READ_CACHE_S  = 30;      // reuse a COMPLETED identical read newer than this. Non-fresh tab opens / DB-PDB switches re-show the
                               // last result instantly instead of re-running the live query. Manual Refresh sends fresh=1 (bypasses this cache),
                               // so a manual refresh is always current. (3s cap guarded an old bug where refresh used the cache.)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ENVIRONMENTS = ['RND', 'DEV', 'TEST', 'PROD'];   // Batch 30: TEST added (prerequisite for the environment sidebar)
const httpErr = (m, status) => Object.assign(new Error(m), { status });

// Generic READ-lane runner. target = {type:'DATABASE'|'SERVER', id}. Returns parsed JSON.
async function runRead(actionName, target, user, opts = {}) {
  const conn = await (await getPool()).getConnection();
  let jobId, ownerServer, dbDsn = null, dbSid = null, isAtp = false, atpAid = null, atpVer = null;
  try {
    let env;
    if (target.type === 'DATABASE') {
      let d;
      try { d = await conn.execute(`SELECT server_id, environment, connection_ref, sid, db_type FROM dbops_admin.reg_databases WHERE id = :id`, { id: target.id }); }
      catch (_) {
        try { d = await conn.execute(`SELECT server_id, environment, connection_ref, sid, 'LOCAL' FROM dbops_admin.reg_databases WHERE id = :id`, { id: target.id }); }
        catch (_2) { d = await conn.execute(`SELECT server_id, environment, connection_ref, NULL, 'LOCAL' FROM dbops_admin.reg_databases WHERE id = :id`, { id: target.id }); }
      }
      if (!d.rows.length) throw httpErr('unknown database', 404);
      ownerServer = Number(d.rows[0][0]); env = d.rows[0][1];
      isAtp = String(d.rows[0][4] || '') === 'ATP';
      dbSid = d.rows[0][3] && SID_RE.test(String(d.rows[0][3])) ? String(d.rows[0][3]) : null;
      dbDsn = d.rows[0][2] && DSN_RE.test(String(d.rows[0][2]).trim()) ? String(d.rows[0][2]).trim() : null;   // per-database connect string (host must be the server itself — the agent enforces it)
    } else {
      const s = await conn.execute(
        `SELECT id, environment FROM dbops_admin.reg_servers WHERE id = :id`, { id: target.id });
      if (!s.rows.length) throw httpErr('unknown server', 404);
      ownerServer = Number(s.rows[0][0]); env = s.rows[0][1];
    }
    if (!envScoped(user, env)) throw httpErr('not scoped to this environment', 403);
    if (ROOT_ONLY_READS.has(actionName)) {
      if (isAtp) throw httpErr('archivelog / redo / backups are managed by Oracle on an ATP database', 400);
      if (target.pdbId) throw httpErr('archivelog / redo / backups belong to the CDB (instance), not to a PDB — open them on the CDB', 400);
    }

    if (BEQUEATH_READS.has(actionName)) {
      if (isAtp) throw httpErr('this view reads the database through its local agent — an ATP database is managed by Oracle and has none', 400);
      if (!dbSid) throw httpErr('this database has no SID saved in the registry — save its SID first (Admin → Registry)', 409);
    }
    if (isAtp) {   // agentless: no owning agent, no job queue — the hub runs the read itself (see runReadAtp)
      if (target.pdbId) throw httpErr('an ATP database has no registered PDBs', 400);
      const ac = await conn.execute(
        `SELECT id, version FROM dbops_admin.act_catalog WHERE lower(name) = lower(:n) AND is_active = 1 AND lane = 'READ'
           AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog WHERE lower(name) = lower(:n) AND is_active = 1)`, { n: actionName });
      if (!ac.rows.length) throw httpErr('read action not in catalog: ' + actionName, 404);
      atpAid = Number(ac.rows[0][0]); atpVer = Number(ac.rows[0][1]);
    } else {
    // PDB scope: the job runs in the CDB's agent with a validated --pdb NAME (the PDB must be
    // registered under THIS database; the name never comes from the browser).
    const pobj = {};
    if (dbDsn) pobj.dsn = dbDsn;
    if (dbSid) pobj.dbsid = dbSid;          // this database's own read-only account on the agent host
    if (target.params) Object.assign(pobj, target.params);
    let paramsJson = '{}';
    if (target.pdbId) {
      const pr = await conn.execute(
        `SELECT pdb_name FROM dbops_admin.reg_pdbs WHERE id = :p AND database_id = :d`,
        { p: Number(target.pdbId), d: target.id });
      if (!pr.rows.length) throw httpErr('unknown PDB for this database', 404);
      const nm = String(pr.rows[0][0]).toUpperCase();
      if (!/^[A-Z][A-Z0-9_$#]{0,127}$/.test(nm)) throw httpErr('PDB name is not usable', 400);
      pobj.pdb = nm;
    }
    paramsJson = JSON.stringify(pobj);

    const sv = await conn.execute(
      `SELECT verification_status FROM dbops_admin.reg_servers WHERE id = :id`, { id: ownerServer });
    if (!sv.rows.length || sv.rows[0][0] !== 'VERIFIED')
      throw httpErr('no live agent on the owning server (status: ' + (sv.rows[0] ? sv.rows[0][0] : 'unknown') + ')', 409);

    const a = await conn.execute(
      `SELECT id, version FROM dbops_admin.act_catalog
       WHERE lower(name) = lower(:n) AND is_active = 1 AND lane = 'READ'
         AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog
                        WHERE lower(name) = lower(:n) AND is_active = 1)`, { n: actionName });
    if (!a.rows.length) throw httpErr('read action not in catalog: ' + actionName + ' (apply migration 013)', 404);
    const aid = Number(a.rows[0][0]), ver = Number(a.rows[0][1]);

    // reuse an in-flight or very recent identical read instead of queueing another
    const reuse = await conn.execute(
      `SELECT id FROM dbops_admin.act_run_log
       WHERE action_id = :aid AND target_type = :tt AND target_id = :tid
         AND TO_CHAR(parameters_used) = :pj
         AND (status IN ('PENDING','DISPATCHED','RUNNING')
              OR (:fresh = 0 AND status = 'COMPLETED' AND finished_at > SYSTIMESTAMP - :cs/86400))
       ORDER BY id DESC FETCH FIRST 1 ROW ONLY`,
      { aid, tt: target.type, tid: target.id, pj: paramsJson, cs: READ_CACHE_S, fresh: opts.fresh ? 1 : 0 });
    if (reuse.rows.length) jobId = Number(reuse.rows[0][0]);
    else {
      const ipp2 = await ipParts(conn);
      const ins = await conn.execute(
        `INSERT INTO dbops_admin.act_run_log
           (actor_user_id, target_type, target_id, action_id, action_version,
            parameters_used, status, started_at${ipp2.col})
         VALUES (:actor, :tt, :tid, :aid, :ver, :pj, 'PENDING', SYSTIMESTAMP${ipp2.val})
         RETURNING id INTO :rid`,
        { actor: (user.userId != null ? user.userId : user.id), tt: target.type, tid: target.id,
          aid, ver, pj: paramsJson, ...ipp2.binds, rid: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT } });
      jobId = Number(ins.outBinds.rid);
      await conn.commit();
    }
    }   // end of the agent-job branch (ATP returns below, after the connection is released)
  } catch (e) { try { await conn.rollback(); } catch (_) {} throw e; }
  finally { conn.release(); }
  if (isAtp) return runReadAtp(actionName, atpAid, atpVer, target, user, opts);

  // wait for the agent (poll the row; each check takes/releases a pooled connection)
  const waitMs = opts.waitMs || READ_WAIT_MS;
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const c2 = await (await getPool()).getConnection();
    let row;
    try {
      row = (await c2.execute(
        `SELECT status, output AS "OUTPUT" FROM dbops_admin.act_run_log WHERE id = :id`,
        { id: jobId }, { fetchInfo: { OUTPUT: { type: oracledb.STRING } } })).rows[0];
    } finally { c2.release(); }
    const st = row && row[0];
    if (st === 'COMPLETED') {
      // the agent appends stderr as '\n[error] ...' even on success; parse only the stdout part
      const raw = String(row[1] || '');
      const cut = raw.indexOf('\n[error] ');
      const body = (cut >= 0 ? raw.slice(0, cut) : raw).trim();
      try { return { job_id: jobId, data: JSON.parse(body || 'null') }; }
      catch (_) { throw httpErr('agent returned a non-JSON result for ' + actionName, 502); }
    }
    if (st === 'FAILED' || st === 'TIMED_OUT')
      throw httpErr((row[1] || st).toString().slice(0, 500), 502);
    await sleep(400);
  }
  throw httpErr('the agent did not answer within ' + Math.round(waitMs / 1000) + 's (is it running?)', 504);
}

async function readLive(kind, databaseId, user, opts = {}) {
  const name = READ_KINDS[kind];
  if (!name) throw httpErr('unknown read kind: ' + kind, 400);
  const id = Number(databaseId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('database_id required', 400);
  if (kind === 'logicalbackups') return readLogicalBackups(id, user, opts);
  if (kind === 'alerthistory') return readAlertHistory(id, user, opts);
  if (kind === 'downtime') return readDowntime(id, user, opts);
  if (kind === 'dataguard') return readDataGuard(id, user, opts);
  if (kind === 'dggroup') return readDgGroup(id, user, opts);
  if (kind === 'relations') return readRelations(id, user, opts);
  return runRead(name, { type: 'DATABASE', id, pdbId: opts.pdbId || null, params: opts.params || null }, user, opts);
}

// ---- batch 24: per-database log-table registry (REG_DB_LOGTABLES) --------------------------------------------------------
// The table names are the same on every database, the OWNER is not. resolve_logtables (agent, local sysdba) discovers it; we validate and
// store it per database (and per PDB); every later read uses the stored owner.table for THAT database — never a global owner.
async function assertDbScope(id, user) {
  const conn = await (await getPool()).getConnection();
  try {
    const d = await conn.execute(`SELECT environment FROM dbops_admin.reg_databases WHERE id = :id`, { id });
    if (!d.rows.length) throw httpErr('unknown database', 404);
    if (!envScoped(user, d.rows[0][0])) throw httpErr('not scoped to this environment', 403);
  } finally { conn.release(); }
}
async function pdbNameOf(dbId, pdbId) {
  if (!pdbId) return '-';
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(`SELECT pdb_name FROM dbops_admin.reg_pdbs WHERE id = :p AND database_id = :d`, { p: Number(pdbId), d: Number(dbId) });
    if (!r.rows.length) throw httpErr('unknown PDB for this database', 404);
    return pdbKey(r.rows[0][0]);
  } finally { conn.release(); }
}
async function getLogTables(dbId, pdbName) {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT table_kind, owner, table_name, resolved, has_data, status, candidates, TO_CHAR(resolved_at, 'YYYY-MM-DD HH24:MI:SS')
         FROM dbops_admin.reg_db_logtables WHERE database_id = :d AND pdb_name = :p ORDER BY table_kind`, { d: Number(dbId), p: pdbName });
    return r.rows.map((x) => ({ kind: x[0], owner: x[1], table: x[2], resolved: x[3] === 'Y', hasData: x[4] === 'Y' ? true : x[4] === 'N' ? false : null,
      status: x[5], candidates: x[6] ? String(x[6]).split(',') : [], resolvedAt: x[7] }));
  } finally { conn.release(); }
}
async function storeLogTables(dbId, pdbName, tables) {
  const conn = await (await getPool()).getConnection();
  try {
    for (const t of tables) {
      await conn.execute(
        `MERGE INTO dbops_admin.reg_db_logtables x
         USING (SELECT :dbid database_id, :pdb pdb_name, :kind table_kind FROM dual) s
            ON (x.database_id = s.database_id AND x.pdb_name = s.pdb_name AND x.table_kind = s.table_kind)
          WHEN MATCHED THEN UPDATE SET owner = :own, table_name = :tbl, resolved = :res, has_data = :hasd, status = :stat, candidates = :cand, resolved_at = SYSTIMESTAMP
          WHEN NOT MATCHED THEN INSERT (database_id, pdb_name, table_kind, owner, table_name, resolved, has_data, status, candidates, resolved_at)
               VALUES (:dbid, :pdb, :kind, :own, :tbl, :res, :hasd, :stat, :cand, SYSTIMESTAMP)`,
        { dbid: Number(dbId), pdb: pdbName, kind: t.kind, own: t.owner, tbl: t.table, res: t.resolved ? 'Y' : 'N',
          hasd: t.hasData === true ? 'Y' : t.hasData === false ? 'N' : null, stat: t.status, cand: t.candidates.join(',').slice(0, 400) || null });
    }
    await conn.commit();
  } catch (e) { try { await conn.rollback(); } catch (_) {} throw e; }
  finally { conn.release(); }
}
// Ask the agent where each log table lives on this database, store the validated answer, return it. Used on first need and by "Re-detect".
async function resolveLogTables(dbId, pdbId, user) {
  const pdbName = await pdbNameOf(dbId, pdbId);
  const r = await runRead('resolve_logtables', { type: 'DATABASE', id: Number(dbId), pdbId: pdbId || null }, user, { fresh: true, waitMs: 60000 });
  if (r.data && r.data.state === 'not_open') {       // 26c: a database that is only MOUNTED cannot say where its log tables live — NEVER store that as "not found"
    return { tables: await getLogTables(dbId, pdbName), warnings: [r.data.message], job_id: r.job_id, not_open: true };
  }
  const n = normalizeResolve(r.data);
  await storeLogTables(dbId, pdbName, n.tables);
  return { tables: n.tables, warnings: n.warnings, job_id: r.job_id };
}
async function listLogTables(dbId, pdbId, user) {
  const id = Number(dbId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('database_id required', 400);
  await assertDbScope(id, user);
  return { tables: await getLogTables(id, await pdbNameOf(id, pdbId)) };
}
// batch 25: the logged alert-log record. The owner of ORA_ALERT_LOG_DETAILS / ORA_ERROR_IGNORE_LIST is per database (resolved + stored, never assumed).
async function readAlertHistory(id, user, opts) {
  await assertDbScope(id, user);
  const pdbName = await pdbNameOf(id, null);
  let rows = await getLogTables(id, pdbName);
  if (!rows.some((r) => r.kind === 'ORA_ALERT_LOG_DETAILS')) rows = (await resolveLogTables(id, null, user)).tables;   // first use: discover the owners once
  const lp = logTableParams(rows, 'ORA_ALERT_LOG_DETAILS');
  if (!lp) return { job_id: null, data: { resolved: false, table: 'ORA_ALERT_LOG_DETAILS', logtables: rows } };
  const ig = logTableParamsAs(rows, 'ORA_ERROR_IGNORE_LIST', 'ignoreowner', 'ignoretable') || {};
  const r = await runRead('read_alert_history', { type: 'DATABASE', id, pdbId: null, params: Object.assign({}, opts.params || {}, lp, ig) }, user, opts);
  r.data = Object.assign({}, r.data, { resolved: true, logtable: { owner: lp.logowner, table: lp.logtable }, ignoretable: ig.ignoreowner ? { owner: ig.ignoreowner, table: ig.ignoretable } : null, logtables: rows });
  return r;
}
// batch 26a: downtime history (DOWNTIME_DETAILS) + the one-row heartbeat (DB_HEARTBEAT). Both owners are per database (resolved + stored, never assumed);
// the heartbeat is optional — a database that only has the downtime table still gets its history.
async function readDowntime(id, user, opts) {
  await assertDbScope(id, user);
  // PDBs carry their own DOWNTIME_DETAILS / DB_HEARTBEAT (events are logged as "CDB (PDB)"), so this works for the root AND for each PDB; the log
  // tables are resolved and stored per container (REG_DB_LOGTABLES.pdb_name), never assumed.
  const pdbId = opts.pdbId ? Number(opts.pdbId) : null;
  const pdbName = await pdbNameOf(id, pdbId);
  let rows = await getLogTables(id, pdbName);
  if (!rows.some((r) => r.kind === 'DOWNTIME_DETAILS')) rows = (await resolveLogTables(id, pdbId, user)).tables;   // first use: discover the owners once
  const lp = logTableParams(rows, 'DOWNTIME_DETAILS');
  if (!lp) return { job_id: null, data: { resolved: false, table: 'DOWNTIME_DETAILS', logtables: rows } };
  const hb = logTableParamsAs(rows, 'DB_HEARTBEAT', 'hbowner', 'hbtable') || {};
  const r = await runRead('read_downtime', { type: 'DATABASE', id, pdbId, params: Object.assign({}, lp, hb) }, user, opts);
  r.data = Object.assign({}, r.data, { resolved: true, logtable: { owner: lp.logowner, table: lp.logtable }, heartbeat_table: hb.hbowner ? { owner: hb.hbowner, table: hb.hbtable } : null, logtables: rows });
  return r;
}
// batch 26b: Data Guard. The live facts come from fixed V$ views (work in every instance state, MOUNTED standby included); the lag-episode history is
// DR_ALERT_HISTORY (owner per database). The history is a bonus: if it cannot be resolved/read the live view must still render.
async function readDataGuard(id, user, opts) {
  await assertDbScope(id, user);
  let rows = [];
  try {
    rows = await getLogTables(id, await pdbNameOf(id, null));
    if (!rows.some((r) => r.kind === 'DR_ALERT_HISTORY')) rows = (await resolveLogTables(id, null, user)).tables;
  } catch (_) { rows = []; }          // e.g. a MOUNTED standby cannot answer resolve_logtables (F2) — live Data Guard facts do not need it
  const lp = logTableParams(rows, 'DR_ALERT_HISTORY') || {};
  const r = await runRead('read_dataguard', { type: 'DATABASE', id, pdbId: null, params: Object.assign({}, opts.params || {}, lp) }, user, opts);
  r.data = Object.assign({}, r.data, { history_table: lp.logowner ? { owner: lp.logowner, table: lp.logtable } : null });
  return r;
}
// ---- Batch 28.3: DR-group composer (DR monitor v5 parity) ---------------------------------------------------------
// Composes the whole DR group for a primary: the primary's destinations are resolved to sibling
// registry databases by LIVE db_unique_name (CUR_DB_STATUS.db_unique_name), each sibling's live DG
// facts are read, and the result is one document: primary + standbys[] + recent_logs (each log marked
// APPLIED/RECVD/MISSING per standby from the standby's live received/applied seq). Roles come from the
// LIVE probe (CUR_DB_STATUS.db_role), not the registration-time REG role — if a switchover has happened
// the document reflects it and flags it. v5 thresholds: lag warn/crit 300/900 s, gap warn/crit 3/5 logs.
const DG_GAP_WARN = 3, DG_GAP_CRIT = 5, DG_LAG_WARN_S = 300, DG_LAG_CRIT_S = 900;
function dgGapTone(g) { return g == null ? 'unknown' : g <= 1 ? 'ok' : g > DG_GAP_CRIT ? 'crit' : 'warn'; }
function dgLagTone(s) { return s == null ? 'unknown' : s >= DG_LAG_CRIT_S ? 'crit' : s >= DG_LAG_WARN_S ? 'warn' : 'ok'; }
function dgWorst(...t) { const r = { ok: 0, unknown: 0, warn: 1, crit: 2 }; return t.reduce((a, b) => (r[b] || 0) > (r[a] || 0) ? b : a, 'unknown'); }
// Per-standby status line parts (v5): TRANSPORT ISSUE / TRANS GAP / APPLY STOPPED / APPLY GAP / OK
function dgStatusParts(sb) {
  const parts = []; let crit = false; let warn = false;
  const mounted = sb.open_mode && /MOUNTED/i.test(String(sb.open_mode));
  const stale = sb.age_h != null && sb.age_h > 1;   // telemetry older than 1h -> the standby agent may be down
  if (sb.waiting) { parts.push('CONNECTING...'); crit = true; }
  else {
    // Transport not ACTIVE is an issue ONLY when the standby is actually open. On a MOUNTED (recovering)
    // standby, transport can legitimately be DEFERRED/idle — flag it, but not as critical.
    if (sb.transport_state && sb.transport_state !== 'ACTIVE') { parts.push('TRANSPORT ' + sb.transport_state); if (!mounted) crit = true; else warn = true; }
    if (sb.transport_gap != null && sb.transport_gap > DG_GAP_CRIT) { parts.push('TRANS GAP'); crit = true; }
    // Apply stopped is EXPECTED on a MOUNTED standby (recovery is paused by design) — not critical.
    if (sb.mrp_state === 'stopped') { parts.push('APPLY STOPPED'); if (!mounted) crit = true; else warn = true; }
    if (sb.apply_gap != null && sb.apply_gap > DG_GAP_CRIT) { parts.push('APPLY GAP'); crit = true; }
    if (stale) parts.push('STALE ' + Math.round(sb.age_h) + 'h');
  }
  if (!parts.length) parts.push('OK');
  let tone = crit ? 'crit' : warn ? 'warn' : (stale ? 'warn' : (sb.transport_gap != null && sb.transport_gap > 1 ? 'warn' : sb.apply_gap != null && sb.apply_gap > 1 ? 'warn' : 'ok'));
  return { parts, crit, tone };
}
// Resolve a destination (db_unique_name / destination) to a registry db row, via LIVE db_unique_name.
async function dgResolveSibling(conn, anchorId, dest) {
  const keys = [dest.db_unique_name, dest.destination].map((x) => String(x || '').toUpperCase()).filter(Boolean);
  if (!keys.length) return null;
  const r = await conn.execute(
    `SELECT d.id, d.db_name, d.sid, d.server_id, d.environment, c.db_unique_name, c.db_role, c.open_mode, c.status,
            c.collected_at, (SYSDATE - CAST(c.collected_at AS DATE)) * 86400 AS age_h
     FROM dbops_admin.reg_databases d
     JOIN dbops_admin.cur_db_status c ON c.db_id = d.id
     WHERE d.id <> :aid AND UPPER(NVL(c.db_unique_name, '')) IN (:k1, :k2)`,
    { aid: anchorId, k1: keys[0], k2: keys[1] || keys[0] });
  const row = r.rows[0] || null;
  return row || null;
}
// Given a standby's live facts, find the registered PRIMARY of its DR group so the group view can be
// re-anchored on the primary (archives/seq/DR_ALERT_HISTORY live there, not on a MOUNTED standby).
// Strategy (cheap, no cross-host agent dependency): the primary shares the standby's Oracle DB_NAME and has
// role PRIMARY. If the agent also reports primary_unique_name (broker-resolved), we prefer an exact match.
// Returns a db id, or null when no single primary can be determined.
async function dgFindPrimary(conn, stbyDbId) {
  try {
    // The standby's primary is the registered LOCAL DB that shares its SID (or DB_NAME) with a PRIMARY role.
    // Purely registry-based (no cross-host agent dependency).
    const me = (await conn.execute(`SELECT db_name, sid, role FROM dbops_admin.reg_databases WHERE id = :me`, { me: stbyDbId })).rows;
    if (!me || me.length === 0) return null;
    const [dbn, sid, role] = me[0];   // SELECT db_name, sid, role
    if (!/STANDBY/i.test(String(role || ''))) return null;
    // Fetch all LOCAL primaries, then match in JS (avoids bind-in-conditional pitfalls in Oracle).
    const pris = (await conn.execute(`SELECT id, db_name, sid FROM dbops_admin.reg_databases WHERE db_type = 'LOCAL' AND upper(role) LIKE '%PRIMARY%'`)).rows;
    const matches = (pris || []).filter((r) =>
      (r[0] !== stbyDbId) &&
      ((sid != null && String(r[2]).toUpperCase() === String(sid).toUpperCase()) ||
       (dbn != null && String(r[1]).toUpperCase() === String(dbn).toUpperCase())));
    return matches.length === 1 ? matches[0][0] : null;
  } catch (_) { return null; }
}
// Cache of the last composed DR-group document per db, so a NON-FRESH dggroup open returns instantly
// (the structure + last data) while a fresh recompose updates it in the background. Stale-while-revalidate.
const DG_GROUP_CACHE = new Map();   // dbId -> { at: ms, doc }
const DG_GROUP_CACHE_MS = 90 * 1000;   // serve the cached doc for up to 90s on non-fresh opens
function dgGroupCacheGet(id) {
  const e = DG_GROUP_CACHE.get(Number(id));
  if (e && Date.now() - e.at < DG_GROUP_CACHE_MS) return e.doc;
  return null;
}
function dgGroupCacheSet(id, doc) {
  DG_GROUP_CACHE.set(Number(id), { at: Date.now(), doc });
  if (DG_GROUP_CACHE.size > 200) {   // bounded: drop the oldest
    const oldest = [...DG_GROUP_CACHE.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) DG_GROUP_CACHE.delete(oldest[0]);
  }
}
async function readDgGroup(id, user, opts) {
  await assertDbScope(id, user);
  const anchorId = Number(id);
  // Non-fresh open with a recent cached group: return it instantly (fast tab open / DB switch).
  if (!opts || !opts.fresh) {
    const cached = dgGroupCacheGet(anchorId);
    if (cached) return { data: cached, cached: true };
  }
  const conn = await (await getPool()).getConnection();
  let group = null;
  try {
    // Anchor live DG. Fresh so the group is current.
    let anchor = await readDataGuard(anchorId, user, Object.assign({}, opts, { fresh: true }));
    let ad = anchor.data || {};
    if (!ad.configured) return { data: { configured: false, reason: 'not configured', anchor_db: anchorId } };
    // A DR group is identified by its Data Guard configuration, NOT by which member you clicked.
    // If the anchor is a STANDBY, the group facts (current seq, archives, DR_ALERT_HISTORY) live on the
    // PRIMARY — so re-anchor on the primary and show the same group. The user still sees "you opened the
    // standby" via the viewedDb marker below.
    let viewedDb = null;
    if (ad.is_standby && ad.facts) {
      const primaryId = await dgFindPrimary(conn, anchorId);
      if (primaryId && primaryId !== anchorId) {
        viewedDb = { db_id: anchorId, db_unique_name: ad.facts.db_unique_name, open_mode: ad.facts.open_mode, role: ad.facts.role };
        try {
          anchor = await readDataGuard(primaryId, user, Object.assign({}, opts, { fresh: true }));
          ad = anchor.data || {};
          if (ad.configured) {
            // carry the primary's db_id into the composed primary block
            ad._primary_db_id = primaryId;
          }
        } catch (_) {}
      }
    }
    const primaryDbId = (ad._primary_db_id || anchorId);
    const primary = {
      db_id: primaryDbId, name: ad.facts && ad.facts.db_unique_name, role: (ad.facts && ad.facts.role) || 'unknown',
      open_mode: ad.facts && ad.facts.open_mode, seq: (ad.primary_seq && ad.primary_seq[0] && ad.primary_seq[0].sequence) || null,
      protection: ad.facts && ad.facts.protection_mode, switchover: ad.facts && ad.facts.switchover_status,
      broker: ad.facts && ad.facts.broker, recent: (ad.recent_archives || []).slice(), // latest-first (agent returns DESC, like the DR monitor TUI)
      warnings: ad.warnings || [],
    };
    // Resolve + read each destination's sibling (the standby). Cap at 4 (v5 grid is 2x2).
    const dests = (ad.destinations || []).slice(0, 4);
    const standbys = []; const drift = [];
    for (const dest of dests) {
      const sib = await dgResolveSibling(conn, primaryDbId, dest);
      if (!sib) {
        standbys.push({ name: dest.db_unique_name || dest.destination, resolved: false, dest_status: dest.status, tone: 'unknown', status: ['UNRESOLVED'],
          error: 'no registered database matches this destination (db_unique_name ' + (dest.db_unique_name || dest.destination) + ')' });
        continue;
      }
      // Role drift: live role (cur) vs registry role (reg)
      const liveRole = String(sib[6] || '').toUpperCase();
      let sibDrift = null;
      try {
        const reg = await conn.execute(`SELECT role FROM dbops_admin.reg_databases WHERE id = :i`, { i: sib[0] });
        const regRole = reg.rows.length ? String(reg.rows[0][0] || '').toUpperCase() : '';
        const isStby = /STANDBY/.test(liveRole), isPri = liveRole === 'PRIMARY';
        const regStby = /STANDBY/.test(regRole), regPri = regRole === 'PRIMARY';
        if ((isStby !== regStby) || (isPri !== regPri)) sibDrift = { from: regRole || 'UNKNOWN', to: liveRole || 'UNKNOWN' };
      } catch (_) {}
      // Read the sibling's live DG (standby side).
      let sb = { resolved: true, name: sib[1], db_unique_name: sib[5], db_id: sib[0], role: liveRole || 'unknown',
        open_mode: sib[7], status: sib[8], age_h: sib[10] != null ? Math.round(sib[10] * 10) / 10 : null, drift: sibDrift };
      if (sibDrift) drift.push({ db_id: sib[0], name: sib[1], ...sibDrift });
      try {
        const r = await readDataGuard(sib[0], user, Object.assign({}, opts, { fresh: true }));
        const sd = r.data || {};
        const st = sd.standby || {};
        sb.received_seq = st.received_seq; sb.applied_seq = st.applied_seq; sb.apply_gap = st.apply_gap;
        sb.transport_lag_s = st.transport_lag_s; sb.apply_lag_s = st.apply_lag_s;
        sb.lag_age_s = st.lag_age_s; sb.datum_age_s = st.datum_age_s;   // agent >= 1.20.0: freshness of the lag values
        sb.mrp_state = st.mrp_state; sb.mrp = st.mrp; sb.rfs_count = st.rfs_count;
        sb.dest_status = dest.status; sb.waiting = !(st.received_seq);
        sb.transport_state = dest.status === 'VALID' ? 'ACTIVE' : (dest.status || 'UNKNOWN');
        // transport gap = primary seq - standby received seq (v5)
        sb.transport_gap = (primary.seq != null && st.received_seq != null) ? primary.seq - st.received_seq : null;
      } catch (e) {
        sb.read_error = String(e.message).split('\n')[0].slice(0, 200); sb.waiting = true;
      }
      const sp = dgStatusParts(sb); sb.status = sp.parts; sb.crit = sp.crit; sb.tone = sp.tone;
      standbys.push(sb);
    }
    // Recent logs with per-standby propagation (v5 widget): APPLIED / RECVD / MISSING
    const recent_logs = (primary.recent || []).map((lg) => {
      const per = {};
      for (const sb of standbys) {
        if (sb.received_seq == null) per[sb.name] = 'unknown';
        else if (lg.seq <= (sb.applied_seq != null ? sb.applied_seq : 0)) per[sb.name] = 'applied';
        else if (lg.seq <= sb.received_seq) per[sb.name] = 'recvd';
        else per[sb.name] = 'missing';
      }
      return { seq: lg.seq, at: lg.at, name: lg.name || null, per };
    });
    // Overall group tone = worst of standbys + primary dest tones
    const overall = dgWorst(...standbys.map((s) => s.tone || 'unknown'));
    // Record drift (transition + notification) — best effort, never breaks the read.
    for (const d of drift) {
      try {
        await conn.execute(
          `INSERT INTO dbops_admin.met_status_transitions (entity_type, entity_id, entity_name, from_status, to_status, detail)
           VALUES ('DG_ROLE', :id, :nm, :f, :t, 'detected by DG group poll')`,
          { id: d.db_id, nm: d.name, f: d.from, t: d.to });
        await conn.commit();
      } catch (_) {}
      try {
        await emitNotification(conn, { severity: 'warn', category: 'dataguard', title: 'DR role change: ' + d.name,
          message: 'Live role is now ' + d.to + ' (registry said ' + d.from + '). The DR group view has been recomposed.',
          databaseId: d.db_id, actorUserId: (user && user.id) || null,
          dedupeKey: 'dgrole:' + d.db_id + ':' + d.to, dedupeSecs: 3600 });
        await conn.commit();
      } catch (_) {}
    }
    group = { configured: true, primary, standbys, recent_logs, overall, viewed_db: viewedDb,
      history: ad.history || null,   // the primary's DR_ALERT_HISTORY (archives/seq/history live on the primary, not a standby)
      role_drift: drift.length ? drift : null,
      thresholds: { lag_warn_s: DG_LAG_WARN_S, lag_crit_s: DG_LAG_CRIT_S, gap_warn: DG_GAP_WARN, gap_crit: DG_GAP_CRIT },
      collected_at: new Date().toISOString() };
  } finally { conn.release(); }
  if (group) dgGroupCacheSet(anchorId, group);
  return { data: group };
}
async function readRelations(id, user, opts) {
  await assertDbScope(id, user);
  const pdbId = opts.pdbId ? Number(opts.pdbId) : null;
  return runRead('read_relations', { type: 'DATABASE', id, pdbId, params: opts.params || {} }, user, opts);
}
async function readLogicalBackups(id, user, opts) {
  await assertDbScope(id, user);
  const pdbId = opts.pdbId ? Number(opts.pdbId) : null;
  const pdbName = await pdbNameOf(id, pdbId);
  let rows = await getLogTables(id, pdbName);
  if (!rows.some((r) => r.kind === 'BACKUP_DETAILS')) rows = (await resolveLogTables(id, pdbId, user)).tables;   // first use: discover the owner once
  const lp = logTableParams(rows, 'BACKUP_DETAILS');
  if (!lp) return { job_id: null, data: { resolved: false, table: 'BACKUP_DETAILS', logtables: rows } };
  const r = await runRead('read_logical_backups', { type: 'DATABASE', id, pdbId, params: Object.assign({}, opts.params || {}, lp) }, user, opts);
  r.data = Object.assign({}, r.data, { resolved: true, logtable: { owner: lp.logowner, table: lp.logtable } });
  return r;
}
// Register the PDBs the CDB actually has (from V$PDBS via the agent). Adds missing ones only;
// never deletes (DBOPS_APP has no DELETE on REG_PDBS by design).
async function syncPdbs(databaseId, user) {
  const r = await readLive('pdbs', databaseId, user, { fresh: true });
  const found = ((r.data && r.data.pdbs) || []).filter((x) => !x.is_seed).map((x) => String(x.name));
  const conn = await (await getPool()).getConnection();
  const added = [];
  try {
    const have = new Set((await conn.execute(
      `SELECT upper(pdb_name) FROM dbops_admin.reg_pdbs WHERE database_id = :d`, { d: Number(databaseId) })).rows.map((x) => x[0]));
    for (const n of found) {
      if (!/^[A-Za-z][A-Za-z0-9_$#]{0,127}$/.test(n) || have.has(n.toUpperCase())) continue;
      await conn.execute(`INSERT INTO dbops_admin.reg_pdbs (database_id, pdb_name) VALUES (:d, :n)`, { d: Number(databaseId), n });
      added.push(n);
    }
    await conn.commit();
  } finally { conn.release(); }
  return { found, added };
}
// ---- Add Database helpers: oratab candidates + a real connection check (agent-side, read-only) ----
async function listOratab(serverId, user) {
  const id = Number(serverId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid server id', 400);
  return runRead('list_oratab', { type: 'SERVER', id }, user, { fresh: true, waitMs: 40000 });
}
async function detectDatabase(serverId, sid, user) {
  const id = Number(serverId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid server id', 400);
  if (!/^[A-Za-z0-9_+#.$\-]{1,64}$/.test(String(sid || ''))) throw httpErr('invalid SID', 400);
  return runRead('detect_database', { type: 'SERVER', id, params: { sid: String(sid) } }, user, { fresh: true, waitMs: 110000 });
}
async function testConnection(serverId, service, user) {
  const id = Number(serverId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid server id', 400);
  if (!/^[A-Za-z0-9_+#.$\-]{1,64}$/.test(String(service || ''))) throw httpErr('invalid service name', 400);
  return runRead('test_connection', { type: 'SERVER', id, params: { service: String(service) } }, user, { fresh: true, waitMs: 40000 });
}
// ---- Onboarding: provision accounts, verify, remove ----------------------------------------
// WRITE jobs go through triggerAction (RBAC, env scope, one-write-at-a-time, audit) and we wait for them here.
async function runWriteAndWait(actionName, serverId, parameters, user, waitMs) {
  const t = await triggerAction({ serverId: Number(serverId), actionName, parameters }, user);
  const deadline = Date.now() + (waitMs || 190000);
  while (Date.now() < deadline) {
    const c2 = await (await getPool()).getConnection();
    let row;
    try {
      row = (await c2.execute(`SELECT status, output AS "OUTPUT" FROM dbops_admin.act_run_log WHERE id = :id`, { id: t.job_id },
        { fetchInfo: { OUTPUT: { type: oracledb.STRING } } })).rows[0];
    } finally { c2.release(); }
    if (row && ['COMPLETED', 'FAILED', 'TIMED_OUT'].includes(row[0])) {
      const raw = String(row[1] || ''); const cut = raw.indexOf('\n[error] ');
      let data = null; try { data = JSON.parse((cut >= 0 ? raw.slice(0, cut) : raw).trim().split('\n').pop() || 'null'); } catch (_) {}
      return { job_id: t.job_id, status: row[0], data, raw: raw.slice(0, 600) };
    }
    await sleep(700);
  }
  throw httpErr('the agent did not finish within ' + Math.round((waitMs || 190000) / 1000) + 's', 504);
}
async function provisionDatabase(serverId, sid, withWrite, user) {
  if (!SID_RE.test(String(sid || ''))) throw httpErr('invalid SID', 400);
  const r = await runWriteAndWait('provision_database', serverId, { dbsid: String(sid), with_write: withWrite !== false }, user);
  // the script prints its step list even when it fails; hand it to the UI either way
  if (r.data && Array.isArray(r.data.steps)) return { ok: !!r.data.ok, ...r.data, job_id: r.job_id };
  throw httpErr('provisioning failed: ' + (r.raw || r.status), 502);
}
async function verifyDatabase(databaseId, user) {
  const id = Number(databaseId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid database id', 400);
  const r = await runRead('verify_database', { type: 'DATABASE', id }, user, { fresh: true, waitMs: 45000 });
  return r.data;
}
async function removeDatabase(databaseId, user) {
  const id = Number(databaseId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid database id', 400);
  const conn = await (await getPool()).getConnection();
  let row;
  try {
    let r;
    try { r = await conn.execute(`SELECT server_id, environment, db_name, sid, cred_managed FROM dbops_admin.reg_databases WHERE id = :1`, [id]); }
    catch (_) { r = await conn.execute(`SELECT server_id, environment, db_name, NULL, 0 FROM dbops_admin.reg_databases WHERE id = :1`, [id]); }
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
    await c3.execute(`BEGIN dbops_admin.reg_remove_database(:id); END;`, { id });
    try { await c3.execute(`DELETE FROM dbops_admin.reg_db_logtables WHERE database_id = :id`, { id }); await c3.commit(); } catch (_e) { /* table not created yet (migration 031) */ }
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
async function removeServer(serverId, user) {
  const id = Number(serverId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid server id', 400);
  const conn = await (await getPool()).getConnection();
  let host, env, method, dbNames, running;
  try {
    const r = await conn.execute(`SELECT hostname, environment, connection_method FROM dbops_admin.reg_servers WHERE id = :1`, [id]);
    if (!r.rows.length) throw httpErr('unknown server', 404);
    [host, env, method] = [r.rows[0][0], r.rows[0][1], r.rows[0][2]];
    if (!envScoped(user, env)) throw httpErr('not scoped to this environment', 403);
    if (String(method || '') === 'hub_direct')
      throw httpErr('This is the virtual "Oracle ATP (cloud)" server — it has no host. Remove its ATP databases instead; the entry itself stays.', 400);
    const d = await conn.execute(`SELECT db_name FROM dbops_admin.reg_databases WHERE server_id = :1 ORDER BY db_name`, [id]);
    dbNames = d.rows.map((x) => String(x[0]));
    const j = await conn.execute(
      `SELECT COUNT(*) FROM dbops_admin.act_run_log WHERE target_type = 'SERVER' AND target_id = :1 AND status IN ('PENDING','RUNNING')
          AND started_at > SYSTIMESTAMP - INTERVAL '10' MINUTE`, [id]);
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
    await c2.execute(`BEGIN dbops_admin.reg_remove_server(:id); END;`, { id });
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
// Batch 21 — FRA / archive trend for the Archivelog tab (MET_ARCH_RAW, written by the one collector).
async function archHistory(dbId, days, user) {
  const id = Number(dbId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid database id', 400);
  const nd = Math.min(90, Math.max(1, parseInt(days, 10) || 7));
  const conn = await (await getPool()).getConnection();
  try {
    const d = await conn.execute(`SELECT environment FROM dbops_admin.reg_databases WHERE id = :1`, [id]);
    if (!d.rows.length) throw httpErr('unknown database', 404);
    if (!envScoped(user, d.rows[0][0])) throw httpErr('not scoped to this environment', 403);
    let rows = [], cur = null;
    try {
      rows = (await conn.execute(
        `SELECT metric_time, fra_pct, fra_used_gb, arch_logs, arch_gb, switches_24h FROM dbops_admin.met_arch_raw
          WHERE database_id = :d AND metric_time >= SYSTIMESTAMP - NUMTODSINTERVAL(:n, 'DAY') ORDER BY metric_time`, { d: id, n: nd })).rows;
      const c = (await conn.execute(
        `SELECT fra_pct, fra_used_gb, fra_limit_gb, arch_logs, arch_gb, arch_not_backed_up, switches_24h, avg_interval_min, collected_at
           FROM dbops_admin.cur_arch_status WHERE db_id = :1`, [id])).rows[0];
      if (c) cur = { fra_pct: c[0], fra_used_gb: c[1], fra_limit_gb: c[2], arch_logs: c[3], arch_gb: c[4], not_backed_up: c[5], switches_24h: c[6], avg_interval_min: c[7], collected_at: c[8] ? new Date(c[8]).toISOString() : null };
    } catch (e) { if (/ORA-00942/.test(String(e.message))) return { days: nd, points: [], current: null, missing: true }; throw e; }
    const stride = Math.max(1, Math.ceil(rows.length / 300));       // at most ~300 points to the browser
    const points = rows.filter((_, i) => i % stride === 0 || i === rows.length - 1)
      .map((r) => ({ t: r[0] ? new Date(r[0]).toISOString() : null, fra_pct: r[1], fra_used_gb: r[2], arch_logs: r[3], arch_gb: r[4], switches_24h: r[5] }));
    return { days: nd, points, current: cur, missing: false };
  } finally { conn.release(); }
}

// Batch 22 — backup job history for the Backups tab trend (MET_RMAN_JOBS, written by the one collector).
async function backupHistory(dbId, days, user) {
  const id = Number(dbId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid database id', 400);
  const nd = Math.min(365, Math.max(1, parseInt(days, 10) || 30));
  const conn = await (await getPool()).getConnection();
  try {
    const d = await conn.execute(`SELECT environment FROM dbops_admin.reg_databases WHERE id = :1`, [id]);
    if (!d.rows.length) throw httpErr('unknown database', 404);
    if (!envScoped(user, d.rows[0][0])) throw httpErr('not scoped to this environment', 403);
    let rows = [], cur = null;
    try {
      rows = (await conn.execute(
        `SELECT session_key, input_type, status, start_time, elapsed_s, input_gb, output_gb FROM dbops_admin.met_rman_jobs
          WHERE database_id = :d AND start_time >= SYSTIMESTAMP - NUMTODSINTERVAL(:n, 'DAY') ORDER BY start_time FETCH FIRST 500 ROWS ONLY`, { d: id, n: nd })).rows;
      const c = (await conn.execute(
        `SELECT jobs_90d, ROUND((SYSDATE - CAST(last_db_ok_at AS DATE)) * 24, 1), ROUND((SYSDATE - CAST(last_arch_ok_at AS DATE)) * 24, 1),
                failed_7d, warned_7d, running_jobs, last_type, last_status, collected_at FROM dbops_admin.cur_rman_status WHERE db_id = :1`, [id])).rows[0];
      if (c) cur = { jobs_90d: c[0], db_ok_h: c[1], arch_ok_h: c[2], failed_7d: c[3], warned_7d: c[4], running: c[5], last_type: c[6], last_status: c[7], collected_at: c[8] ? new Date(c[8]).toISOString() : null };
    } catch (e) { if (/ORA-00942/.test(String(e.message))) return { days: nd, jobs: [], current: null, missing: true }; throw e; }
    return { days: nd, missing: false, current: cur,
             jobs: rows.map((r) => ({ session_key: r[0], type: r[1], status: r[2], start: r[3] ? new Date(r[3]).toISOString() : null, elapsed_s: r[4], input_gb: r[5], output_gb: r[6] })) };
  } finally { conn.release(); }
}

async function readCron(serverId, user) {
  const id = Number(serverId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid server id', 400);
  return runRead('list_cron_entries', { type: 'SERVER', id }, user, { fresh: true });   // always current: it is shown right after edits
}

// The script behind one cron line (read-only; the agent refuses a line that is not in the crontab).
async function readCronScript(serverId, line, user) {
  const id = Number(serverId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid server id', 400);
  validateParams(JSON.stringify({ cron_line: { type: 'string', required: true } }), { cron_line: line }, 'read_cron_script');
  return runRead('read_cron_script', { type: 'SERVER', id, params: { cron_line: line } }, user, { fresh: true, waitMs: 30000 });
}

// One job's status (+ output when the caller may see it) — the UI polls this after a write.
async function getJob(jobId, user) {
  const id = Number(jobId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('invalid job id', 400);
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT j.id, a.name, a.lane, j.status, j.output AS "OUTPUT", j.finished_at,
              CASE j.target_type WHEN 'SERVER' THEN s.environment ELSE d.environment END
       FROM dbops_admin.act_run_log j
       JOIN dbops_admin.act_catalog a ON a.id = j.action_id
       LEFT JOIN dbops_admin.reg_servers   s ON j.target_type = 'SERVER'   AND s.id = j.target_id
       LEFT JOIN dbops_admin.reg_databases d ON j.target_type = 'DATABASE' AND d.id = j.target_id
       WHERE j.id = :id`, { id }, { fetchInfo: { OUTPUT: { type: oracledb.STRING } } });
    if (!r.rows.length) throw httpErr('unknown job', 404);
    const row = r.rows[0];
    if (!envScoped(user, row[6])) throw httpErr('not scoped to this environment', 403);
    const perms = user.perms || [];
    const mayRead = row[2] === 'READ' || perms.includes('run.actions') || perms.includes('view.audit');
    const out = mayRead && row[4] ? String(row[4]).slice(0, 20000) : null;
    return { id: Number(row[0]), action_name: row[1], lane: row[2], status: row[3],
             finished: ['COMPLETED', 'FAILED', 'TIMED_OUT'].includes(row[3]), output: out };
  } finally { conn.release(); }
}

// ===========================================================================
// BATCH 2 — agent installer support
// ===========================================================================
import { currentCtx } from './reqctx.js';
import { runLogHasIp } from './audit.js';
// Batch 19: where an action was requested from. Only used once migration 026 has added ACT_RUN_LOG.CLIENT_IP.
async function ipParts(conn) {
  const ip = currentCtx().ip;
  if (!ip || !(await runLogHasIp(conn))) return { col: '', val: '', binds: {} };
  return { col: ', client_ip', val: ', :cip', binds: { cip: String(ip).slice(0, 64) } };
}
const AGENT_SRC_DIR = process.env.DBOPS_AGENT_SRC || '/u01/dev_files/scripts/dbops_agent';
// Batch 18: this default is the LIVE agent tree. A DEV hub that forgot DBOPS_AGENT_SRC would silently hand DEV
// servers the LIVE agent code, so say so loudly at startup (and in the log of every package build).
if (!process.env.DBOPS_AGENT_SRC) console.warn('[agent] WARNING: DBOPS_AGENT_SRC is not set — packaging agents from the default ' + AGENT_SRC_DIR + '. A DEV hub (port 8091) must set DBOPS_AGENT_SRC to its own agent tree.');
const PKG_ROOT_FILES = ['dbops_agent.py'];
// Only these get packaged. Credentials / catalog / pid / db_ids files in the agent dir are
// NEVER included: the file list is built from an explicit allow-pattern, not the directory.
function packageFileList() {
  const files = PKG_ROOT_FILES.filter((f) => fs.existsSync(path.join(AGENT_SRC_DIR, f)));
  const sd = path.join(AGENT_SRC_DIR, 'scripts');
  if (fs.existsSync(sd))
    for (const f of fs.readdirSync(sd).sort())
      if (/^[a-z0-9_]+\.py$/.test(f)) files.push('scripts/' + f);
  return files;
}
function latestAgentVersion() {
  try {
    const src = fs.readFileSync(path.join(AGENT_SRC_DIR, 'dbops_agent.py'), 'utf8');
    const m = src.match(/__version__\s*=\s*["']([^"']+)["']/);
    return m ? m[1] : null;
  } catch (_) { return null; }
}
// Stream the agent bundle (tar.gz) to `res`. Returns false if nothing to package.
function streamAgentPackage(res) {
  const files = packageFileList();
  if (!files.includes('dbops_agent.py')) return false;
  res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Disposition': 'attachment; filename="dbops-agent.tgz"' });
  const tar = spawn('tar', ['czf', '-', '-C', AGENT_SRC_DIR, ...files], { stdio: ['ignore', 'pipe', 'ignore'] });
  tar.stdout.pipe(res);
  tar.on('error', () => { try { res.end(); } catch (_) {} });
  return true;
}

// Batch 17 — one-click self-update: the RUNNING agent authenticates with its long-lived
// credential (body, same as poll-jobs) and downloads the current package to replace its own
// code. No bootstrap token, no browser session — only an already-VERIFIED agent can pull this.
// Streams the SAME package content the installer uses (streamAgentPackage). Returns true on
// success, false on 401/404 (the route then sends the appropriate status).
async function updatePackage(res, body) {
  const b = body || {};
  let conn = null;
  try {
    conn = await authenticateAgent(b.credential, b.server_id != null ? b.server_id : b.serverId);
    conn.release();   // auth only; the stream doesn't need the conn
  } catch (e) {
    if (conn) { try { conn.release(); } catch (_) {} }
    return (e && e.status) || 401;
  }
  if (!streamAgentPackage(res)) return 500;
  return 200;
}

// Package/installer gate: a real, unexpired, UNUSED bootstrap token for this server
// (does not burn it — enrollment does that).
async function checkBootstrapToken(serverId, token) {
  const sid = Number(serverId);
  if (!Number.isInteger(sid) || sid <= 0 || !token) return false;
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT COUNT(*) FROM dbops_admin.agt_enrollment_tokens
       WHERE server_id = :sid AND token_hash = :th AND used_at IS NULL AND expires_at > SYSTIMESTAMP`,
      { sid, th: sha256hex(token) });
    return Number(r.rows[0][0]) > 0;
  } finally { conn.release(); }
}
async function dbIdsForServer(serverId) {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT id FROM dbops_admin.reg_databases WHERE server_id = :s ORDER BY id`, { s: Number(serverId) });
    return r.rows.map((x) => Number(x[0]));
  } finally { conn.release(); }
}
// Per-server agent status for the registry/servers UI: version + heartbeat + update flag.

// ===========================================================================
// Batch 12 — fleet overview + derived alerts. Everything is computed from CUR_* (current state), so the
// landing page costs a handful of one-row-per-entity queries, never a history scan.
// ===========================================================================
const TS_WARN = 85, TS_CRIT = 95;
const STALE_FACTOR = 4;      // telemetry older than 4x its interval = "stale"
// Phase C1: REG_DB_CREDENTIAL_META upsert from the agent's hourly report. Only DBOps account names are accepted.
const DBOPS_ACCT_RE = /^(C##)?DBOPS_[A-Z_]{2,20}$/;
const ACCT_TS_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
async function saveDbAccounts(conn, did, list) {
  const seen = [];
  // Phase C2: the policy turns "password set at" into the next rotation date (rotate at 150 of 180 days by default)
  let expd = 180, rot = 150;
  try { const p = (await conn.execute(`SELECT expiry_days, rotate_after_days FROM dbops_admin.cfg_credential_policy WHERE id = 1`)).rows; if (p.length) { expd = Number(p[0][0]); rot = Number(p[0][1]); } } catch (_) {}
  const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
  for (const a of list.slice(0, 20)) {
    const u = String((a && a.username) || '').toUpperCase();
    if (!DBOPS_ACCT_RE.test(u)) continue;
    const ts = (v) => (ACCT_TS_RE.test(String(v || '')) ? String(v) : null);
    seen.push(u);
    await conn.execute(
      `MERGE INTO dbops_admin.reg_db_credential_meta m
       USING (SELECT :d AS database_id, :u AS username FROM dual) s ON (m.database_id = s.database_id AND m.username = s.username)
       WHEN MATCHED THEN UPDATE SET m.kind = :k, m.is_legacy = :lg, m.in_use = :iu, m.account_status = :st, m.profile = :pf,
         m.created_at = TO_DATE(:cr, 'YYYY-MM-DD HH24:MI:SS'), m.expiry_date = TO_DATE(:ex, 'YYYY-MM-DD HH24:MI:SS'),
         m.lock_date = TO_DATE(:lk, 'YYYY-MM-DD HH24:MI:SS'), m.reported_at = SYSTIMESTAMP,
         m.last_rotated_at = NVL(TO_DATE(:ps, 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), m.last_rotated_at),
         m.next_due = CASE WHEN :lg = 1 THEN NULL
                           ELSE NVL(NVL(TO_DATE(:ps, 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), m.last_rotated_at), TO_DATE(:ex, 'YYYY-MM-DD HH24:MI:SS') - :expd) + :rot END
       WHEN NOT MATCHED THEN INSERT (database_id, username, kind, is_legacy, in_use, account_status, profile, created_at, expiry_date, lock_date, reported_at,
                                     last_rotated_at, next_due)
         VALUES (:d, :u, :k, :lg, :iu, :st, :pf, TO_DATE(:cr, 'YYYY-MM-DD HH24:MI:SS'), TO_DATE(:ex, 'YYYY-MM-DD HH24:MI:SS'),
                 TO_DATE(:lk, 'YYYY-MM-DD HH24:MI:SS'), SYSTIMESTAMP, TO_DATE(:ps, 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                 CASE WHEN :lg = 1 THEN NULL ELSE NVL(TO_DATE(:ps, 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), TO_DATE(:ex, 'YYYY-MM-DD HH24:MI:SS') - :expd) + :rot END)`,
      { d: did, u, k: a.kind === 'mon' || a.kind === 'ops' ? a.kind : null, lg: a.legacy ? 1 : 0, iu: a.in_use ? 1 : 0,
        st: String(a.account_status || '').slice(0, 32) || null, pf: String(a.profile || '').slice(0, 128) || null,
        cr: ts(a.created), ex: ts(a.expiry_date), lk: ts(a.lock_date),
        ps: ISO_Z.test(String(a.pw_set_at || '')) ? String(a.pw_set_at) : null, expd, rot });
  }
  // accounts no longer present in that database (dropped) leave the table
  if (seen.length) {
    const b = { d: did }; seen.forEach((u, i) => { b['n' + i] = u; });
    await conn.execute(`DELETE FROM dbops_admin.reg_db_credential_meta WHERE database_id = :d AND username NOT IN (${seen.map((_, i) => ':n' + i).join(', ')})`, b);
  } else {
    await conn.execute(`DELETE FROM dbops_admin.reg_db_credential_meta WHERE database_id = :d`, { d: did });
  }
}

async function buildAlerts(conn) {
  const sch = await loadSchedule();
  const dbIv = (sch.db && sch.db.interval) || 20;
  const alerts = [];
  const iso = (d) => (d ? new Date(d).toISOString() : null);
  let dbs = [];
  try {
    dbs = (await conn.execute(
      `SELECT d.id, d.db_name, d.environment, s.hostname, c.status, c.instance_status, c.open_mode, c.status_detail,
              c.down_since, c.collected_at, c.db_role, (SYSDATE - CAST(c.collected_at AS DATE)) * 86400
         FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
         LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id`)).rows;
  } catch (_) {   // migration 020 not applied yet
    dbs = (await conn.execute(
      `SELECT d.id, d.db_name, d.environment, s.hostname, c.status, c.instance_status, c.open_mode, NULL, NULL, c.collected_at, NULL,
              (SYSDATE - CAST(c.collected_at AS DATE)) * 86400
         FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
         LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id`)).rows;
  }
  for (const r of dbs) {
    const [id, name, env, host, st, ist, om, det, down, , role, age] = r;
    const base = { source: name, host, env, db_id: Number(id) };
    if (st == null) { alerts.push({ ...base, sev: 'info', kind: 'no_data', msg: 'No telemetry received yet', since: null }); continue; }
    if (DOWNISH.has(String(ist || '').toUpperCase())) {
      alerts.push({ ...base, sev: 'crit', kind: 'db_down', msg: `Database is ${String(ist).toUpperCase().replace('_', ' ')}${det ? ' — ' + det : ''}`, since: iso(down), action: 'startup' });
    } else if (String(st).toUpperCase() === 'CRIT' && !(String(ist || '').toUpperCase() === 'MOUNTED' && /STANDBY/i.test(role || ''))) {
      alerts.push({ ...base, sev: 'crit', kind: 'db_crit', msg: det || `Database state ${ist || ''} ${om || ''}`.trim(), since: null });
    } else if (String(st).toUpperCase() === 'WARN') {
      alerts.push({ ...base, sev: 'warn', kind: 'db_warn', msg: det || 'Database reports a warning', since: null });
    }
    if (det && String(det).startsWith('[config]') && !DOWNISH.has(String(ist || '').toUpperCase()))
      alerts.push({ ...base, sev: 'warn', kind: 'config_gap', msg: String(det).slice(9), since: null });
    if (age != null && age > Math.max(60, STALE_FACTOR * dbIv))
      alerts.push({ ...base, sev: 'warn', kind: 'stale', msg: `Database telemetry is ${Math.round(age / 60)} min old (collector stopped or agent offline)`, since: null });
  }
  const tss = (await conn.execute(
    `SELECT t.db_id, d.db_name, d.environment, s.hostname, t.ts_name, t.used_pct
       FROM dbops_admin.cur_tablespace_status t JOIN dbops_admin.reg_databases d ON d.id = t.db_id
       JOIN dbops_admin.reg_servers s ON s.id = d.server_id WHERE t.used_pct >= :w ORDER BY t.used_pct DESC`, { w: TS_WARN })).rows;
  for (const [id, name, env, host, ts, pct] of tss)
    alerts.push({ source: name, host, env, db_id: Number(id), sev: pct >= TS_CRIT ? 'crit' : 'warn', kind: 'tablespace', msg: `Tablespace ${ts} is ${Math.round(pct * 10) / 10}% full`, since: null });
  try {   // archivelog / FRA / redo health (batch 21, migration 029) — same thresholds as tablespaces (TS_WARN / TS_CRIT)
    const ar = (await conn.execute(
      `SELECT a.db_id, d.db_name, d.environment, s.hostname, a.archiving, a.fra_pct, a.fra_used_gb, a.fra_limit_gb, a.unarchived_inactive,
              a.dest_errors, a.avg_interval_min, a.switches_24h, c.db_role
         FROM dbops_admin.cur_arch_status a JOIN dbops_admin.reg_databases d ON d.id = a.db_id
         JOIN dbops_admin.reg_servers s ON s.id = d.server_id JOIN dbops_admin.cur_db_status c ON c.db_id = d.id
        WHERE UPPER(c.instance_status) = 'OPEN'`)).rows;
    for (const [id, name, env, host, arch, pct, used, lim, ui, de, ai, sw, role] of ar) {
      const base = { source: name, host, env, db_id: Number(id), since: null };
      if (pct != null && pct >= TS_WARN)
        alerts.push({ ...base, sev: pct >= TS_CRIT ? 'crit' : 'warn', kind: 'fra', msg: `Fast Recovery Area is ${Math.round(pct * 10) / 10}% full (${used} of ${lim} GB) — archiving stalls when it fills` });
      if (ui != null && ui > 0)
        alerts.push({ ...base, sev: 'crit', kind: 'archiver_stuck', msg: `${ui} redo group${ui === 1 ? ' is' : 's are'} INACTIVE but not archived — the archiver is behind or stuck` });
      if (de != null && de > 0)
        alerts.push({ ...base, sev: 'crit', kind: 'archive_dest', msg: `${de} archive destination${de === 1 ? '' : 's'} report an error` });
      if (arch === 0 && (!role || /^PRIMARY$/i.test(role)))
        alerts.push({ ...base, sev: 'info', kind: 'noarchivelog', msg: 'Database is in NOARCHIVELOG mode — no point-in-time recovery' });
      if (ai != null && sw != null && sw >= 50 && ai < 10)
        alerts.push({ ...base, sev: 'warn', kind: 'redo_switch', msg: `Redo logs switch every ${ai} min on average (${sw} in 24 h) — consider larger redo logs` });
    }
  } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; /* migration 029 not applied yet */ }
  try {   // RMAN backup health (batch 22, migration 030). Ages are computed in SQL (no client/DB time-zone guess).
    const rr = (await conn.execute(
      `SELECT r.db_id, d.db_name, d.environment, s.hostname, r.jobs_90d,
              ROUND((SYSDATE - CAST(r.last_db_ok_at AS DATE)) * 24, 1), ROUND((SYSDATE - CAST(r.last_arch_ok_at AS DATE)) * 24, 1),
              r.last_type, r.last_status, ROUND((SYSDATE - CAST(r.last_job_at AS DATE)) * 24, 1), c.db_role
         FROM dbops_admin.cur_rman_status r JOIN dbops_admin.reg_databases d ON d.id = r.db_id
         JOIN dbops_admin.reg_servers s ON s.id = d.server_id JOIN dbops_admin.cur_db_status c ON c.db_id = d.id
        WHERE UPPER(c.instance_status) = 'OPEN'`)).rows;
    for (const [id, name, env, host, jobs, dbAge, archAge, lastType, lastStatus, lastAge, role] of rr) {
      const base = { source: name, host, env, db_id: Number(id), since: null };
      const primaryish = !role || /^PRIMARY$/i.test(role);
      if (/^FAILED|^COMPLETED WITH ERRORS$/.test(lastStatus || '') && lastAge != null && lastAge <= BK_FAIL_H)
        alerts.push({ ...base, sev: 'crit', kind: 'backup_failed', msg: `Latest RMAN job (${lastType}) ${String(lastStatus).toLowerCase()} ${hoursAgo(lastAge)} ago` });
      if (!primaryish) continue;        // a standby is not expected to carry the backup schedule
      if (!Number(jobs)) alerts.push({ ...base, sev: 'warn', kind: 'no_backup', msg: 'No RMAN backup recorded in the last 90 days' });
      else if (dbAge == null) alerts.push({ ...base, sev: 'warn', kind: 'backup_stale', msg: 'No successful database backup (DB FULL / DB INCR) in the last 90 days' });
      else if (dbAge >= BK_DB_WARN_H) alerts.push({ ...base, sev: dbAge >= BK_DB_CRIT_H ? 'crit' : 'warn', kind: 'backup_stale', msg: `Last successful database backup was ${hoursAgo(dbAge)} ago` });
      if (archAge != null && archAge >= BK_ARCH_WARN_H)       // only where archivelog backups are actually part of the routine
        alerts.push({ ...base, sev: archAge >= BK_ARCH_CRIT_H ? 'crit' : 'warn', kind: 'archbackup_stale', msg: `Last successful archivelog backup was ${hoursAgo(archAge)} ago` });
    }
  } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; /* migration 030 not applied yet */ }
  const srv = (await conn.execute(
    `SELECT s.id, s.hostname, s.environment, s.verification_status, c.status, c.disk_root_pct, c.disk_u01_pct, c.cpu_pct, c.mem_used_pct
       FROM dbops_admin.reg_servers s LEFT JOIN dbops_admin.cur_server_status c ON c.server_id = s.id WHERE s.connection_method <> 'hub_direct'`)).rows;
  for (const [id, host, env, vs, , d1, d2, cpu, mem] of srv) {
    const base = { source: host, host, env, server_id: Number(id) };
    if (vs === 'OFFLINE') alerts.push({ ...base, sev: 'crit', kind: 'server_offline', msg: 'Agent heartbeat lost — server offline or agent stopped', since: null });
    else if (vs === 'VERIFIED') {
      for (const [mnt, v] of [['/', d1], ['/u01', d2]]) if (v != null && v >= TS_WARN) alerts.push({ ...base, sev: v >= TS_CRIT ? 'crit' : 'warn', kind: 'disk', msg: `Filesystem ${mnt} is ${v}% full`, since: null });
      if (cpu != null && cpu >= 90) alerts.push({ ...base, sev: 'warn', kind: 'cpu', msg: `CPU at ${cpu}%`, since: null });
      if (mem != null && mem >= 92) alerts.push({ ...base, sev: 'warn', kind: 'mem', msg: `Memory at ${mem}%`, since: null });
    }
  }
  const rank = { crit: 0, warn: 1, info: 2 };
  try {   // Phase C1 (migration 045, agent 1.21.0): DBOps database accounts expiring, expired or locked
    let warnDays = 14;
    try { const p = (await conn.execute(`SELECT warn_days FROM dbops_admin.cfg_credential_policy WHERE id = 1`)).rows; if (p.length && p[0][0] != null) warnDays = Number(p[0][0]); } catch (_) {}
    const ac = (await conn.execute(
      `SELECT m.database_id, d.db_name, d.environment, s.hostname, m.username, m.account_status, m.in_use, m.is_legacy,
              CASE WHEN m.expiry_date IS NULL THEN NULL ELSE TRUNC(m.expiry_date) - TRUNC(SYSDATE) END
         FROM dbops_admin.reg_db_credential_meta m JOIN dbops_admin.reg_databases d ON d.id = m.database_id
         JOIN dbops_admin.reg_servers s ON s.id = d.server_id
        WHERE m.account_status <> 'OPEN' OR (m.expiry_date IS NOT NULL AND m.expiry_date < SYSDATE + :w)`, { w: warnDays })).rows;
    for (const [id, name, env, host, user, st, inUse, legacy, days] of ac) {
      if (Number(legacy) === 1 && Number(inUse) !== 1) continue;          // an unused legacy account is retired in C2, not an alarm
      const base = { source: name, host, env, db_id: Number(id), kind: 'db_account' };
      const used = Number(inUse) === 1 ? ' (used by the agent)' : '';
      if (/EXPIRED|LOCKED/.test(String(st))) {
        const hard = /LOCKED|^EXPIRED$|EXPIRED &/.test(String(st));
        alerts.push({ ...base, sev: hard && Number(inUse) === 1 ? 'crit' : 'warn', msg: `DBOps account ${user} is ${String(st).toLowerCase()}${used}`, since: null });
      } else if (days != null) {
        alerts.push({ ...base, sev: Number(days) <= 3 ? 'crit' : 'warn', msg: `Password of DBOps account ${user} expires in ${Math.max(0, Number(days))} day${Number(days) === 1 ? '' : 's'}${used}`, since: null });
      }
    }
  } catch (_) { /* migration 045 not applied yet */ }
  try {   // Phase C2 (migration 046): rotations waiting for a person, and rotations that failed in the last 7 days
    const rq = (await conn.execute(
      `SELECT r.database_id, d.db_name, d.environment, s.hostname, r.status, r.result, r.requested_at
         FROM dbops_admin.sec_cred_rotations r JOIN dbops_admin.reg_databases d ON d.id = r.database_id
         JOIN dbops_admin.reg_servers s ON s.id = d.server_id
        WHERE r.status = 'AWAITING_APPROVAL'
           OR (r.status = 'FAILED' AND r.updated_at > SYSTIMESTAMP - 7
               AND NOT EXISTS (SELECT 1 FROM dbops_admin.sec_cred_rotations r2 WHERE r2.database_id = r.database_id AND r2.status = 'DONE' AND r2.id > r.id))`)).rows;
    for (const [id, name, env, host, st, res, at] of rq) {
      const base = { source: name, host, env, db_id: Number(id), kind: 'db_rotation' };
      if (st === 'AWAITING_APPROVAL') alerts.push({ ...base, sev: 'warn', msg: 'Password rotation is due and needs an approval (Admin → Database accounts)', since: iso(at) });
      else alerts.push({ ...base, sev: 'crit', msg: 'Password rotation failed: ' + String(res || '').slice(0, 160), since: iso(at) });
    }
  } catch (_) { /* migration 046 not applied yet */ }
  alerts.sort((a, b) => rank[a.sev] - rank[b.sev]);
  return alerts;
}
async function listAlerts() {
  const conn = await (await getPool()).getConnection();
  try {
    const alerts = await buildAlerts(conn);
    let history = [];
    try {
      history = (await conn.execute(
        `SELECT entity_type, entity_id, entity_name, from_status, to_status, detail, changed_at
           FROM dbops_admin.met_status_transitions ORDER BY id DESC FETCH FIRST 40 ROWS ONLY`)).rows
        .map((r) => ({ entity_type: r[0], entity_id: Number(r[1]), name: r[2], from: r[3], to: r[4], detail: r[5], at: r[6] ? new Date(r[6]).toISOString() : null }));
    } catch (_) { /* migration 020 not applied */ }
    return { alerts, history };
  } finally { conn.release(); }
}
async function fleetOverview() {
  const conn = await (await getPool()).getConnection();
  try {
    const alerts = await buildAlerts(conn);
    const iso = (d) => (d ? new Date(d).toISOString() : null);
    const servers = (await conn.execute(
      `SELECT s.id, s.hostname, s.environment, s.os, s.verification_status, c.status, c.cpu_pct, c.mem_used_pct, c.disk_root_pct, c.disk_u01_pct, c.uptime
         FROM dbops_admin.reg_servers s LEFT JOIN dbops_admin.cur_server_status c ON c.server_id = s.id WHERE s.connection_method <> 'hub_direct' ORDER BY s.hostname`)).rows
      .map((r) => ({ id: Number(r[0]), hostname: r[1], env: r[2], os: r[3], agent: r[4], status: r[5], cpu: r[6], mem: r[7], disk_root: r[8], disk_u01: r[9], uptime: r[10] }));
    try {   // fullest real partition per server (batch 18) — the Servers list shows the worst disk, not just / and /u01
      const fm = await conn.execute(`SELECT server_id, MAX(used_pct) FROM dbops_admin.cur_filesystem_status GROUP BY server_id`);
      const mx = new Map(fm.rows.map((r) => [Number(r[0]), r[1]]));
      servers.forEach((x) => { x.disk_max = mx.has(x.id) ? mx.get(x.id) : null; });
    } catch (_) { /* migration 025 not applied yet */ }
    let databases;
    try {
      databases = (await conn.execute(
        `SELECT d.id, d.db_name, d.environment, d.server_id, s.hostname, c.status, c.instance_status, c.open_mode, c.db_role, c.db_version,
                c.is_cdb, c.db_size_gb, c.pdb_count, c.uptime, c.log_mode, c.down_since
           FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
           LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id ORDER BY d.db_name`)).rows
        .map((r) => ({ id: Number(r[0]), name: r[1], env: r[2], server_id: Number(r[3]), host: r[4], status: r[5], instance_status: r[6], open_mode: r[7],
                       role: r[8], version: r[9], cdb: r[10] == null ? null : Number(r[10]) === 1, size_gb: r[11], pdbs: r[12], uptime: r[13], log_mode: r[14], down_since: iso(r[15]) }));
    } catch (_) {
      databases = (await conn.execute(
        `SELECT d.id, d.db_name, d.environment, d.server_id, s.hostname, c.status, c.instance_status, c.open_mode, c.uptime, c.log_mode
           FROM dbops_admin.reg_databases d JOIN dbops_admin.reg_servers s ON s.id = d.server_id
           LEFT JOIN dbops_admin.cur_db_status c ON c.db_id = d.id ORDER BY d.db_name`)).rows
        .map((r) => ({ id: Number(r[0]), name: r[1], env: r[2], server_id: Number(r[3]), host: r[4], status: r[5], instance_status: r[6], open_mode: r[7], uptime: r[8], log_mode: r[9] }));
    }
    // ONE source for PDBs: CUR_PDB_STATUS (filled by the agent's sysdba discovery). The tree, counts, headers and
    // the PDBs tab all read this same list; REG_PDBS is only the id/anchor created from it.
    try {
      const pr = (await conn.execute(
        `SELECT p.db_id, p.pdb_name, p.open_mode, p.restricted, p.size_gb, g.id
           FROM dbops_admin.cur_pdb_status p LEFT JOIN dbops_admin.reg_pdbs g ON g.database_id = p.db_id AND UPPER(g.pdb_name) = p.pdb_name
          WHERE p.pdb_name <> 'PDB$SEED' ORDER BY p.con_id`)).rows;
      for (const r of pr) {
        const d = databases.find((x) => x.id === Number(r[0])); if (!d) continue;
        (d.pdb_list = d.pdb_list || []).push({ name: r[1], open_mode: r[2], restricted: r[3], size_gb: r[4], registered_id: r[5] == null ? null : Number(r[5]) });
      }
    } catch (_) { /* migration 020 not applied */ }
    try {   // access type (migration 023); absent = every database is reached through an agent
      const ty = (await conn.execute(`SELECT id, db_type FROM dbops_admin.reg_databases`)).rows;
      const m = Object.fromEntries(ty.map((r) => [Number(r[0]), r[1]]));
      for (const d of databases) d.db_type = m[d.id] || 'LOCAL';
    } catch (_) { for (const d of databases) d.db_type = 'LOCAL'; }
    for (const d of databases) if (d.cdb === true && d.pdbs != null && !d.pdb_list) d.pdb_list = [];   // discovered, none present
    const topTs = (await conn.execute(
      `SELECT t.db_id, d.db_name, t.ts_name, t.used_pct, t.size_mb, t.used_mb, t.free_gb
         FROM dbops_admin.cur_tablespace_status t JOIN dbops_admin.reg_databases d ON d.id = t.db_id
        WHERE t.used_pct IS NOT NULL ORDER BY t.used_pct DESC FETCH FIRST 8 ROWS ONLY`)).rows
      .map((r) => ({ db_id: Number(r[0]), db: r[1], ts: r[2], used_pct: r[3], size_mb: r[4], used_mb: r[5], free_gb: r[6] }));
    const dbCount = {}, srvCount = {};
    for (const d of databases) { const k = DOWNISH.has(String(d.instance_status || '').toUpperCase()) ? 'down' : String(d.status || 'unknown').toLowerCase(); dbCount[k] = (dbCount[k] || 0) + 1; }
    for (const x of servers) { const k = x.agent === 'OFFLINE' ? 'offline' : String(x.status || 'unknown').toLowerCase(); srvCount[k] = (srvCount[k] || 0) + 1; }
    const total_gb = databases.reduce((a, d) => a + (Number(d.size_gb) || 0), 0);
    let recent = []; try { recent = await listRecentJobs(8); } catch (_) { /* optional */ }
    let transitions = []; try { transitions = (await listAlerts()).history.slice(0, 8); } catch (_) { /* optional */ }
    return { generated_at: new Date().toISOString(), servers, databases, top_tablespaces: topTs, alerts, recent_jobs: recent, transitions,
             counts: { servers: srvCount, databases: dbCount, alerts: { crit: alerts.filter((a) => a.sev === 'crit').length, warn: alerts.filter((a) => a.sev === 'warn').length }, total_db_gb: Math.round(total_gb * 10) / 10 } };
  } finally { conn.release(); }
}


// ===========================================================================
// Batch 14 — server onboarding: package installer, minimal Add Server, setup state, regenerate/revoke, host facts.
// States are DERIVED from the two tables that already hold the truth (tokens + credentials) — no extra status column:
//   WAITING  no credential yet (or revoked) AND a live unused token      EXPIRED  no credential, no live token
//   ONLINE   credential active + heartbeat verified                      OFFLINE  heartbeat lost      REVOKED  revoked, no token
// ===========================================================================
const DEFAULT_AGENT_HOME = '/backup/dbops_agent';       // code constant by design: no DB value, no admin screen
const TIER_MAP = { system: 'systemd_system', user: 'systemd_user', cron: 'cron_reboot', manual: 'manual' };
const HERE = path.dirname(fileURLToPath(import.meta.url));
const strOrNull = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);

// The agent is the only source of a server's hostname / ip / os / install path / tier.
async function recordAgentHost(conn, serverId, h) {
  if (!h || typeof h !== 'object') return;
  const vals = {
    sid: Number(serverId), host: strOrNull(h.hostname, 256), ip: strOrNull(h.ip, 64), os: strOrNull(h.os, 256),
    path: strOrNull(h.install_dir, 512), tier: TIER_MAP[String(h.tier || '')] || null,
  };
  try {
    await conn.execute(
      `UPDATE dbops_admin.reg_servers SET agent_hostname = NVL(:host, agent_hostname), ip = NVL(:ip, ip), os = NVL(:os, os),
              install_path = NVL(:path, install_path), persistence_tier = NVL(:tier, persistence_tier) WHERE id = :sid`, vals);
  } catch (e) {
    if (!/ORA-00904/.test(String(e.message))) throw e;      // migration 022 not applied yet: everything except the new column
    await conn.execute(
      `UPDATE dbops_admin.reg_servers SET ip = NVL(:ip, ip), os = NVL(:os, os), install_path = NVL(:path, install_path),
              persistence_tier = NVL(:tier, persistence_tier) WHERE id = :sid`, { sid: vals.sid, ip: vals.ip, os: vals.os, path: vals.path, tier: vals.tier });
  }
}

function agentPackageBuffer() {
  return new Promise((resolve, reject) => {
    const files = packageFileList();
    if (!files.includes('dbops_agent.py')) return reject(new Error('agent package source not found on hub'));
    const tar = spawn('tar', ['czf', '-', '-C', AGENT_SRC_DIR, ...files], { stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    tar.stdout.on('data', (d) => chunks.push(d));
    tar.on('error', reject);
    tar.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error('tar failed'))));
  });
}

// One template, two renderings: embedded (package) or download-from-hub (legacy /install.sh).
async function renderInstaller({ hub, serverId, token, dbIds, embed }) {
  const tpl = await fs.promises.readFile(path.join(HERE, 'agent_install.sh'), 'utf8');
  let fetchFn;
  if (embed) {
    const b64 = (await agentPackageBuffer()).toString('base64').replace(/(.{76})/g, '$1\n');
    fetchFn = `fetch_package() {\n  base64 -d > "$1" <<'__DBOPS_PAYLOAD__'\n${b64}\n__DBOPS_PAYLOAD__\n}`;
  } else {
    fetchFn = 'fetch_package() { curl -fsS "$HUB/agent/package.tgz?server=$SERVER&token=$TOKEN" -o "$1"; }';
  }
  const val = { HUB: hub || '', SERVER: serverId == null ? '' : String(serverId), TOKEN: token || '', DBIDS: dbIds || '', DEFAULT_DIR: DEFAULT_AGENT_HOME, PKG_MODE: embed ? '1' : '0' };
  let out = tpl;
  for (const [k, v] of Object.entries(val)) out = out.split(`@@${k}@@`).join(v);
  return out.split('@@FETCH_FN@@').join(fetchFn);
}
// Shown to the user instead of a script when the link is dead — `curl -f` would hide an HTTP error body.
function installerErrorScript(msg) {
  return `#!/usr/bin/env bash\necho "[dbops-install] FAIL: ${String(msg).replace(/[^A-Za-z0-9 .,:;'\-]/g, '')}" >&2\nexit 1\n`;
}

async function quickAddServer({ label, environment, createdBy }) {
  const env = ENVIRONMENTS.includes(String(environment || '').toUpperCase()) ? String(environment).toUpperCase() : 'RND';
  const conn = await (await getPool()).getConnection();
  try {
    let name = strOrNull(label, 256);
    if (name) {
      const ex = await conn.execute(`SELECT 1 FROM dbops_admin.reg_servers WHERE LOWER(hostname) = LOWER(:n)`, { n: name });
      if (ex.rows.length) throw Object.assign(new Error('a server with this label already exists'), { status: 409 });
    } else name = 'new-server-' + crypto.randomBytes(3).toString('hex');   // replaced by the post-connect form
    await conn.execute(
      `INSERT INTO dbops_admin.reg_servers (hostname, environment, connection_method, verification_status, created_by, setup_done)
       VALUES (:n, :e, 'agent_pull', 'PENDING', :u, 0)`, { n: name, e: env, u: createdBy || null });
    const id = Number((await conn.execute(`SELECT id FROM dbops_admin.reg_servers WHERE hostname = :n ORDER BY id DESC FETCH FIRST 1 ROWS ONLY`, { n: name })).rows[0][0]);
    await conn.commit();
    return { id, hostname: name, environment: env };
  } catch (e) {
    try { await conn.rollback(); } catch (_) { /* ignore */ }
    if (/ORA-00904/.test(String(e.message))) throw new Error('apply migration 022 first (setup_done column missing)');
    throw e;
  } finally { conn.release(); }
}

async function regenerateInstall(serverId, userId) {
  const sid = Number(serverId);
  const conn = await (await getPool()).getConnection();
  try {
    // an older, still-unused link must stop working the moment a new one is issued
    await conn.execute(`UPDATE dbops_admin.agt_enrollment_tokens SET used_at = SYSTIMESTAMP WHERE server_id = :s AND used_at IS NULL`, { s: sid });
    await conn.commit();
  } finally { conn.release(); }
  return generateInstall(sid, userId);
}

async function revokeCredential(serverId) {
  const sid = Number(serverId);
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(`UPDATE dbops_admin.agt_credentials SET status = 'REVOKED', revoked_at = SYSTIMESTAMP WHERE server_id = :s AND status = 'ACTIVE'`, { s: sid });
    await conn.execute(`UPDATE dbops_admin.agt_enrollment_tokens SET used_at = SYSTIMESTAMP WHERE server_id = :s AND used_at IS NULL`, { s: sid });
    await conn.execute(`UPDATE dbops_admin.reg_servers SET verification_status = 'PENDING' WHERE id = :s`, { s: sid });
    await conn.commit();
    return { revoked: r.rowsAffected || 0 };
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

async function serverSetupState(serverId) {
  const sid = Number(serverId);
  const conn = await (await getPool()).getConnection();
  try {
    const sql = (cols) => `SELECT s.hostname, s.environment, ${cols}, s.ip, s.os, s.install_path, s.persistence_tier, s.verification_status, s.owner, s.tags,
         (SELECT status FROM dbops_admin.agt_credentials c WHERE c.server_id = s.id ORDER BY c.id DESC FETCH FIRST 1 ROWS ONLY),
         (SELECT reported_version FROM dbops_admin.agt_credentials c WHERE c.server_id = s.id ORDER BY c.id DESC FETCH FIRST 1 ROWS ONLY),
         (SELECT MAX(t.expires_at) FROM dbops_admin.agt_enrollment_tokens t WHERE t.server_id = s.id AND t.used_at IS NULL AND t.expires_at > SYSTIMESTAMP)
         FROM dbops_admin.reg_servers s WHERE s.id = :sid`;
    let r;
    try { r = await conn.execute(sql('s.setup_done, s.agent_hostname'), { sid }); }
    catch (e) { if (!/ORA-00904/.test(String(e.message))) throw e; r = await conn.execute(sql('1, NULL'), { sid }); }
    if (!r.rows.length) throw Object.assign(new Error('server not found'), { status: 404 });
    const [host, env, setupDone, agentHost, ip, os, ipath, tier, vs, owner, tags, cred, ver, tokExp] = r.rows[0];
    let state;
    if (cred === 'ACTIVE') state = vs === 'VERIFIED' ? 'ONLINE' : vs === 'OFFLINE' ? 'OFFLINE' : 'CONNECTING';
    else state = tokExp ? 'WAITING' : (cred === 'REVOKED' ? 'REVOKED' : 'EXPIRED');
    return {
      server_id: sid, state, label: host, environment: env, owner, tags,
      setup_done: Number(setupDone) === 1, setup_needed: Number(setupDone) !== 1 && (state === 'ONLINE' || state === 'CONNECTING'),
      token_expires_at: tokExp ? new Date(tokExp).toISOString() : null,
      agent: { hostname: agentHost, ip, os, install_dir: ipath, tier, version: ver },
    };
  } finally { conn.release(); }
}

async function completeServerSetup(serverId, { label, environment, owner, tags }) {
  const sid = Number(serverId);
  const name = strOrNull(label, 256);
  if (!name) throw Object.assign(new Error('a label is required'), { status: 400 });
  const env = ENVIRONMENTS.includes(String(environment || '').toUpperCase()) ? String(environment).toUpperCase() : null;
  if (!env) throw Object.assign(new Error('environment must be RND, DEV, TEST or PROD'), { status: 400 });
  const conn = await (await getPool()).getConnection();
  try {
    const dup = await conn.execute(`SELECT 1 FROM dbops_admin.reg_servers WHERE LOWER(hostname) = LOWER(:n) AND id <> :s`, { n: name, s: sid });
    if (dup.rows.length) throw Object.assign(new Error('another server already uses this label'), { status: 409 });
    const r = await conn.execute(
      `UPDATE dbops_admin.reg_servers SET hostname = :n, environment = :e, owner = :o, tags = :t, setup_done = 1 WHERE id = :s`,
      { n: name, e: env, o: strOrNull(owner, 255), t: strOrNull(tags, 1024), s: sid });
    if (!r.rowsAffected) throw Object.assign(new Error('server not found'), { status: 404 });
    await conn.commit();
    return { server_id: sid, label: name, environment: env };
  } catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } throw e; }
  finally { conn.release(); }
}


// ===========================================================================
// Batch 15 — Oracle ATP (wallet, agentless). The HUB connects (through atp.js -> the same Python collector/read scripts the
// agents use), and the result goes through the SAME ingestOneDb as a local agent's record: one definition of every fact,
// one ingest path. A cloud database hangs under ONE virtual server (connection_method = hub_direct) so the registry/tree
// structure is unchanged; that server never has an agent and is excluded from agent-health logic.
// ===========================================================================
const CLOUD_SERVER = 'Oracle ATP (cloud)';
const TYPE_LABEL = { CDB: 'CDB', PDB: 'PDB', NONCDB: 'Non-CDB' };

async function registerAtpDatabase({ name, environment, alias, user, identity, createdBy }) {
  const env = ENVIRONMENTS.includes(String(environment || '').toUpperCase()) ? String(environment).toUpperCase() : 'RND';
  const label = String(name || (identity && identity.name) || '').trim().slice(0, 128);
  if (!label) throw httpErr('a database name is required', 400);
  const conn = await (await getPool()).getConnection();
  try {
    let sv = await conn.execute(`SELECT id FROM dbops_admin.reg_servers WHERE connection_method = 'hub_direct' FETCH FIRST 1 ROWS ONLY`).catch((e) => { throw e; });
    let serverId;
    if (sv.rows.length) serverId = Number(sv.rows[0][0]);
    else {
      await conn.execute(
        `INSERT INTO dbops_admin.reg_servers (hostname, environment, connection_method, verification_status, created_by, setup_done, os)
         VALUES (:h, 'RND', 'hub_direct', 'VERIFIED', :u, 1, 'Autonomous Database (OCI)')`, { h: CLOUD_SERVER, u: createdBy || null });
      serverId = Number((await conn.execute(`SELECT id FROM dbops_admin.reg_servers WHERE hostname = :h ORDER BY id DESC FETCH FIRST 1 ROWS ONLY`, { h: CLOUD_SERVER })).rows[0][0]);
    }
    const dup = await conn.execute(`SELECT 1 FROM dbops_admin.reg_databases WHERE server_id = :s AND LOWER(db_name) = LOWER(:n)`, { s: serverId, n: label });
    if (dup.rows.length) throw httpErr('an ATP database with this name is already registered', 409);
    await conn.execute(
      `INSERT INTO dbops_admin.reg_databases (server_id, db_name, version, cdb_mode, role, environment, db_type, atp_alias, atp_user, cred_managed)
       VALUES (:s, :n, :v, :m, :r, :e, 'ATP', :a, :u, 0)`,
      { s: serverId, n: label, v: identity ? String(identity.version || '').slice(0, 32) || null : null,
        m: identity && TYPE_LABEL[identity.type] ? TYPE_LABEL[identity.type] : null, r: identity ? String(identity.role || '').slice(0, 32) || null : null,
        e: env, a: String(alias).slice(0, 128), u: String(user).slice(0, 128) });
    const id = Number((await conn.execute(`SELECT id FROM dbops_admin.reg_databases WHERE server_id = :s AND LOWER(db_name) = LOWER(:n)`, { s: serverId, n: label })).rows[0][0]);
    await conn.commit();
    return { id, serverId, name: label, environment: env };
  } catch (e) {
    try { await conn.rollback(); } catch (_) { /* ignore */ }
    if (/ORA-00904|ORA-02290/.test(String(e.message))) throw httpErr('apply migration 023 first (ATP columns / hub_direct connection method)', 500);
    throw e;
  } finally { conn.release(); }
}
async function setAtpWalletName(dbId, walletName) {
  const conn = await (await getPool()).getConnection();
  try { await conn.execute(`UPDATE dbops_admin.reg_databases SET atp_wallet_name = :w WHERE id = :i`, { w: walletName || null, i: Number(dbId) }); await conn.commit(); }
  catch (_) { /* cosmetic */ } finally { conn.release(); }
}
async function listAtpDatabases() {
  const conn = await (await getPool()).getConnection();
  try { return (await conn.execute(`SELECT id, db_name, environment FROM dbops_admin.reg_databases WHERE db_type = 'ATP' ORDER BY id`)).rows.map((r) => ({ id: Number(r[0]), name: r[1], environment: r[2] })); }
  catch (_) { return []; }          // migration 023 not applied: no ATP databases can exist
  finally { conn.release(); }
}
async function ingestAtpRecord(did, rec) {
  const conn = await (await getPool()).getConnection();
  try { await ingestOneDb(conn, { ...rec, database_id: Number(did) }); await conn.commit(); }
  catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } throw e; }
  finally { conn.release(); }
}
let atpBusy = false;
async function atpPollOnce() {
  if (atpBusy) return 0;
  atpBusy = true;
  try {
    const sch = await loadSchedule();
    if (sch.db && sch.db.enabled === false) return 0;
    const list = await listAtpDatabases();
    let n = 0;
    const queue = list.slice();
    const worker = async () => {
      while (queue.length) {
        const d = queue.shift();
        try { const rec = await atp.collectOne(d.id); await ingestAtpRecord(d.id, rec); n++; }
        catch (e) { console.error(`[atp] database ${d.id} (${d.name}): ${e.message}`); }
      }
    };
    await Promise.all([worker(), worker()]);     // at most two ATP connections at a time
    return n;
  } finally { atpBusy = false; }
}
function startAtpCollector() {
  atp.ensureDirs();
  const loop = async () => {
    let wait = 20;
    try { const sch = await loadSchedule(); wait = Math.max(10, (sch.db && sch.db.interval) || 20); await atpPollOnce(); }
    catch (e) { console.error('[atp] collector error:', e.message); }
    setTimeout(loop, wait * 1000).unref();      // the ONE shared `db` cadence: same interval as every agent's DB poll
  };
  setTimeout(loop, 8000).unref();
  setInterval(() => atp.sweepStaging(), 10 * 60 * 1000).unref();
}

// A live read of an ATP database: the SAME read_*.py script the agents run, executed by the hub, audited like any job.
async function runReadAtp(actionName, aid, ver, target, user, opts) {
  const conn = await (await getPool()).getConnection();
  let jobId;
  try {
    if (!opts.fresh) {
      const r = await conn.execute(
        `SELECT id, output FROM dbops_admin.act_run_log WHERE action_id = :aid AND target_type = 'DATABASE' AND target_id = :tid
            AND status = 'COMPLETED' AND finished_at > SYSTIMESTAMP - :cs/86400 ORDER BY id DESC FETCH FIRST 1 ROW ONLY`, { aid, tid: target.id, cs: READ_CACHE_S });
      if (r.rows.length && r.rows[0][1]) { try { return { job_id: Number(r.rows[0][0]), data: JSON.parse(String(r.rows[0][1]).trim().split('\n').filter(Boolean).pop()) }; } catch (_) { /* re-run */ } }
    }
    const ipp3 = await ipParts(conn);
    const ins = await conn.execute(
      `INSERT INTO dbops_admin.act_run_log (actor_user_id, target_type, target_id, action_id, action_version, parameters_used, status, started_at${ipp3.col})
       VALUES (:actor, 'DATABASE', :tid, :aid, :ver, '{"via":"hub-atp"}', 'RUNNING', SYSTIMESTAMP${ipp3.val}) RETURNING id INTO :rid`,
      { actor: (user.userId != null ? user.userId : user.id), tid: target.id, aid, ver, ...ipp3.binds, rid: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT } });
    jobId = Number(ins.outBinds.rid); await conn.commit();
    const r = await atp.runReadScript(actionName, target.id);
    const lines = String(r.stdout || '').trim().split('\n').filter(Boolean);
    const okRun = r.code === 0 && lines.length;
    let data = null; if (okRun) { try { data = JSON.parse(lines[lines.length - 1]); } catch (_) { /* treated as failure */ } }
    if (data) {
      await conn.execute(`UPDATE dbops_admin.act_run_log SET status = 'COMPLETED', finished_at = SYSTIMESTAMP, output = :o WHERE id = :id`, { o: { val: lines[lines.length - 1].slice(0, 900000), type: oracledb.STRING }, id: jobId });
      await conn.commit();
      return { job_id: jobId, data };
    }
    const why = (String(r.stderr || '').trim().split('\n').filter(Boolean).pop() || 'no output').slice(0, 400);
    await conn.execute(`UPDATE dbops_admin.act_run_log SET status = 'FAILED', finished_at = SYSTIMESTAMP, output = :o WHERE id = :id`, { o: why, id: jobId });
    await conn.commit();
    throw httpErr(`[error] ${actionName}: ${why}`, 502);
  } finally { conn.release(); }
}

// ---------------------------------------------------------------------------
// Batch 30 (F-2a) — ATP Object-Storage "Bucket" view. SELECT-only, MANUAL trigger only (no poller touches this).
// The bucket list is configuration (CFG_ATP_BUCKETS, migration 041); the browser only ever sends a bucket ID — the
// credential name and location URI are read from the registry here and never leave the hub.
// ---------------------------------------------------------------------------
async function listAtpBuckets(user) {
  const conn = await (await getPool()).getConnection();
  try {
    let buckets;
    try {
      buckets = (await conn.execute(`SELECT id, bucket_name, label FROM dbops_admin.cfg_atp_buckets WHERE is_active = 1 ORDER BY sort_order, id`)).rows
        .map((r) => ({ id: Number(r[0]), bucket: r[1], label: r[2] || r[1] }));
    } catch (e) {
      if (/ORA-00942/.test(String(e.message))) throw httpErr('apply migration 041 first (ATP bucket registry)', 500);
      throw e;
    }
    const databases = (await conn.execute(`SELECT id, db_name, environment FROM dbops_admin.reg_databases WHERE db_type = 'ATP' ORDER BY id`)).rows
      .map((r) => ({ id: Number(r[0]), name: r[1], environment: r[2] })).filter((d) => envScoped(user, d.environment));
    return { buckets, databases };
  } finally { conn.release(); }
}

const bucketBusy = new Map();     // database id -> true while a listing runs on it (one at a time per ATP database)
const bucketLast = new Map();     // database id -> last read finish time (ms); used by the pack cooldown
async function readAtpBucket(dbId, bucketId, user, opts = {}) {
  dbId = Number(dbId); bucketId = Number(bucketId);
  if (!Number.isInteger(dbId) || dbId <= 0 || !Number.isInteger(bucketId) || bucketId <= 0) throw httpErr('database_id and bucket_id are required', 400);
  let limit = Number(opts.limit); if (!Number.isFinite(limit) || limit < 1) limit = 500; limit = Math.min(Math.floor(limit), 2000);
  const conn = await (await getPool()).getConnection();
  let jobId, bucket, dbRow;
  try {
    const d = await conn.execute(`SELECT id, db_name, environment, db_type FROM dbops_admin.reg_databases WHERE id = :id`, { id: dbId });
    if (!d.rows.length) throw httpErr('unknown database', 404);
    dbRow = { id: Number(d.rows[0][0]), name: d.rows[0][1], environment: d.rows[0][2] };
    if (!envScoped(user, dbRow.environment)) throw httpErr('not scoped to this environment', 403);
    if (String(d.rows[0][3] || '') !== 'ATP') throw httpErr('the bucket view reads through an ATP database — this one is not an ATP database', 400);
    let b;
    try { b = await conn.execute(`SELECT id, bucket_name, label, location_uri, credential_name FROM dbops_admin.cfg_atp_buckets WHERE id = :id AND is_active = 1`, { id: bucketId }); }
    catch (e) { if (/ORA-00942/.test(String(e.message))) throw httpErr('apply migration 041 first (ATP bucket registry)', 500); throw e; }
    if (!b.rows.length) throw httpErr('unknown bucket', 404);
    bucket = { id: Number(b.rows[0][0]), name: b.rows[0][1], label: b.rows[0][2] || b.rows[0][1], location_uri: b.rows[0][3], credential_name: b.rows[0][4] };
    const ac = await conn.execute(
      `SELECT id, version FROM dbops_admin.act_catalog WHERE lower(name) = 'read_atp_bucket' AND is_active = 1 AND lane = 'READ'
          AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog WHERE lower(name) = 'read_atp_bucket' AND is_active = 1)`);
    if (!ac.rows.length) throw httpErr('read action not in catalog: read_atp_bucket (apply migration 041)', 500);
    const aid = Number(ac.rows[0][0]), ver = Number(ac.rows[0][1]);
    // protect the (critical) ATP: one listing at a time per database, and a short cooldown
    if (bucketBusy.get(dbId)) throw httpErr('a bucket listing is already running on this database — wait for it to finish', 429);
    bucketBusy.set(dbId, true);
    try {
      const ipp = await ipParts(conn);
      const ins = await conn.execute(
        `INSERT INTO dbops_admin.act_run_log (actor_user_id, target_type, target_id, action_id, action_version, parameters_used, status, started_at${ipp.col})
         VALUES (:actor, 'DATABASE', :tid, :aid, :ver, :pj, 'RUNNING', SYSTIMESTAMP${ipp.val}) RETURNING id INTO :rid`,
        { actor: (user.userId != null ? user.userId : user.id), tid: dbId, aid, ver, pj: JSON.stringify({ via: 'hub-atp', bucket_id: bucket.id, bucket: bucket.name, limit }), ...ipp.binds, rid: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT } });
      jobId = Number(ins.outBinds.rid); await conn.commit();
      let data;
      try { data = await atp.listBucketObjects(dbId, { credential_name: bucket.credential_name, location_uri: bucket.location_uri }, limit); }
      catch (e) { data = { ok: false, kind: 'other', message: String(e.message || e).slice(0, 300) }; }
      data.queried_at = new Date().toISOString();
      // the audit row keeps a SUMMARY only — never the listing itself (it can be large and is not secret-free)
      const summary = data.ok ? JSON.stringify({ ok: true, bucket: bucket.name, returned: data.returned, total: data.total, mode: data.mode })
                              : JSON.stringify({ ok: false, bucket: bucket.name, kind: data.kind, message: String(data.message || '').slice(0, 300) });
      await conn.execute(`UPDATE dbops_admin.act_run_log SET status = :st, finished_at = SYSTIMESTAMP, output = :o WHERE id = :id`,
        { st: data.ok ? 'COMPLETED' : 'FAILED', o: { val: summary, type: oracledb.STRING }, id: jobId });
      await conn.commit();
      return { job_id: jobId, database: { id: dbRow.id, name: dbRow.name }, bucket: { id: bucket.id, name: bucket.name, label: bucket.label }, data };
    } finally { bucketBusy.delete(dbId); }
  } finally { conn.release(); }
}

// Batch 31b (F-2c) — ATP Bucket BROWSER: list EVERY active bucket in one call; the browser groups the objects into backup sets.
// Same contract as readAtpBucket: SELECT-only (DBMS_CLOUD.LIST_OBJECTS via atp_tools.py), env-scoped, credential + URI read from
// CFG_ATP_BUCKETS here and never sent to the browser, ONE audit row per call (summary only), and the shared per-database busy lock —
// the buckets are listed one after another, never in parallel. No cooldown (a normal refresh must not 429).
// Paging is not needed: DBMS_CLOUD.LIST_OBJECTS lists the whole bucket from OCI on every call anyway, so an OFFSET loop would only
// re-list it N times. Instead the per-bucket cap is generous; a bucket bigger than the cap comes back with truncated=true.
const BUCKET_ALL_MAX = 20000;   // per bucket (atp_tools.py clamps to its own BUCKET_MAX — raised to 20000 by this batch)
async function readAtpBucketsAll(dbId, user) {
  dbId = Number(dbId);
  if (!Number.isInteger(dbId) || dbId <= 0) throw httpErr('database_id is required', 400);
  const conn = await (await getPool()).getConnection();
  try {
    const d = await conn.execute(`SELECT id, db_name, environment, db_type FROM dbops_admin.reg_databases WHERE id = :id`, { id: dbId });
    if (!d.rows.length) throw httpErr('unknown database', 404);
    const dbRow = { id: Number(d.rows[0][0]), name: d.rows[0][1], environment: d.rows[0][2] };
    if (!envScoped(user, dbRow.environment)) throw httpErr('not scoped to this environment', 403);
    if (String(d.rows[0][3] || '') !== 'ATP') throw httpErr('the bucket view reads through an ATP database — this one is not an ATP database', 400);
    let bl;
    try { bl = await conn.execute(`SELECT id, bucket_name, label, location_uri, credential_name FROM dbops_admin.cfg_atp_buckets WHERE is_active = 1 ORDER BY sort_order, id`); }
    catch (e) { if (/ORA-00942/.test(String(e.message))) throw httpErr('apply migration 041 first (ATP bucket registry)', 500); throw e; }
    const buckets = bl.rows.map((r) => ({ id: Number(r[0]), name: r[1], label: r[2] || r[1], location_uri: r[3], credential_name: r[4] }));
    const ac = await conn.execute(
      `SELECT id, version FROM dbops_admin.act_catalog WHERE lower(name) = 'read_atp_bucket' AND is_active = 1 AND lane = 'READ'
          AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog WHERE lower(name) = 'read_atp_bucket' AND is_active = 1)`);
    if (!ac.rows.length) throw httpErr('read action not in catalog: read_atp_bucket (apply migration 041)', 500);
    const aid = Number(ac.rows[0][0]), ver = Number(ac.rows[0][1]);
    if (bucketBusy.get(dbId)) throw httpErr('another read is already running on this database — wait for it to finish', 429);
    bucketBusy.set(dbId, true);
    try {
      const ipp = await ipParts(conn);
      const ins = await conn.execute(
        `INSERT INTO dbops_admin.act_run_log (actor_user_id, target_type, target_id, action_id, action_version, parameters_used, status, started_at${ipp.col})
         VALUES (:actor, 'DATABASE', :tid, :aid, :ver, :pj, 'RUNNING', SYSTIMESTAMP${ipp.val}) RETURNING id INTO :rid`,
        { actor: (user.userId != null ? user.userId : user.id), tid: dbId, aid, ver, pj: JSON.stringify({ via: 'hub-atp', scope: 'all', buckets: buckets.map((b) => b.name), limit: BUCKET_ALL_MAX }), ...ipp.binds, rid: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT } });
      const jobId = Number(ins.outBinds.rid); await conn.commit();
      const out = [];
      for (const b of buckets) {
        let data;
        try { data = await atp.listBucketObjects(dbId, { credential_name: b.credential_name, location_uri: b.location_uri }, BUCKET_ALL_MAX); }
        catch (e) { data = { ok: false, kind: 'other', message: String(e.message || e).slice(0, 300) }; }
        out.push({ ...data, id: b.id, name: b.name, label: b.label });     // id/name/label only — never the URI or the credential
      }
      const queried_at = new Date().toISOString();
      const okN = out.filter((x) => x.ok).length;
      // the audit row keeps a SUMMARY only — never the listing itself
      const summary = JSON.stringify({ ok: okN === out.length, scope: 'all', buckets: out.map((x) => (x.ok
        ? { bucket: x.name, returned: x.returned, total: x.total, truncated: !!x.truncated, mode: x.mode }
        : { bucket: x.name, kind: x.kind, message: String(x.message || '').slice(0, 200) })) });
      await conn.execute(`UPDATE dbops_admin.act_run_log SET status = :st, finished_at = SYSTIMESTAMP, output = :o WHERE id = :id`,
        { st: okN > 0 || out.length === 0 ? 'COMPLETED' : 'FAILED', o: { val: summary, type: oracledb.STRING }, id: jobId });
      await conn.commit();
      return { job_id: jobId, database: { id: dbRow.id, name: dbRow.name }, queried_at, buckets: out };
    } finally { bucketBusy.delete(dbId); }
  } finally { conn.release(); }
}

// Batch 31 (F-2b) — ATP "Resources" / "Analysis" packs. Same safety contract as the bucket view: SELECT-only (constants in atp_tools.py),
// MANUAL trigger, env-scoped, audited in ACT_RUN_LOG (summary only), and it shares the per-database busy lock + cooldown with the bucket view,
// so at most ONE read of any kind is in flight on a critical ATP database.
const ATP_PACKS = new Set(['resources', 'analysis']);
const PACK_COOLDOWN_MS = 5000;
async function readAtpPack(dbId, pack, user) {
  dbId = Number(dbId); pack = String(pack || '');
  if (!Number.isInteger(dbId) || dbId <= 0) throw httpErr('database_id is required', 400);
  if (!ATP_PACKS.has(pack)) throw httpErr('unknown monitoring pack', 400);
  const conn = await (await getPool()).getConnection();
  try {
    const d = await conn.execute(`SELECT id, db_name, environment, db_type FROM dbops_admin.reg_databases WHERE id = :id`, { id: dbId });
    if (!d.rows.length) throw httpErr('unknown database', 404);
    const dbRow = { id: Number(d.rows[0][0]), name: d.rows[0][1], environment: d.rows[0][2] };
    if (!envScoped(user, dbRow.environment)) throw httpErr('not scoped to this environment', 403);
    if (String(d.rows[0][3] || '') !== 'ATP') throw httpErr('these checks run through an ATP database — this one is not an ATP database', 400);
    const action = 'read_atp_' + pack;
    const ac = await conn.execute(
      `SELECT id, version FROM dbops_admin.act_catalog WHERE lower(name) = :n AND is_active = 1 AND lane = 'READ'
          AND version = (SELECT MAX(version) FROM dbops_admin.act_catalog WHERE lower(name) = :n AND is_active = 1)`, { n: action });
    if (!ac.rows.length) throw httpErr(`read action not in catalog: ${action} (apply migration 042)`, 500);
    const aid = Number(ac.rows[0][0]), ver = Number(ac.rows[0][1]);
    if (bucketBusy.get(dbId)) throw httpErr('another read is already running on this database — wait for it to finish', 429);
    if (Date.now() - (bucketLast.get(dbId) || 0) < PACK_COOLDOWN_MS) throw httpErr('please wait a moment before refreshing again', 429);
    bucketBusy.set(dbId, true);
    try {
      const ipp = await ipParts(conn);
      const ins = await conn.execute(
        `INSERT INTO dbops_admin.act_run_log (actor_user_id, target_type, target_id, action_id, action_version, parameters_used, status, started_at${ipp.col})
         VALUES (:actor, 'DATABASE', :tid, :aid, :ver, :pj, 'RUNNING', SYSTIMESTAMP${ipp.val}) RETURNING id INTO :rid`,
        { actor: (user.userId != null ? user.userId : user.id), tid: dbId, aid, ver, pj: JSON.stringify({ via: 'hub-atp', pack }), ...ipp.binds, rid: { type: oracledb.NUMBER, dir: oracledb.BIND_OUT } });
      const jobId = Number(ins.outBinds.rid); await conn.commit();
      let data;
      try { data = await atp.runPack(dbId, pack); }
      catch (e) { data = { ok: false, kind: 'other', message: String(e.message || e).slice(0, 300) }; }
      data.queried_at = new Date().toISOString();
      const secs = data.ok ? (data.sections || []) : [];
      const summary = data.ok
        ? JSON.stringify({ ok: true, pack, sections: secs.length, failed: secs.filter((x) => !x.ok).length, pending_grants: secs.filter((x) => x.pending_grants).length, duration_ms: data.duration_ms })
        : JSON.stringify({ ok: false, pack, kind: data.kind, message: String(data.message || '').slice(0, 300) });
      await conn.execute(`UPDATE dbops_admin.act_run_log SET status = :st, finished_at = SYSTIMESTAMP, output = :o WHERE id = :id`,
        { st: data.ok ? 'COMPLETED' : 'FAILED', o: { val: summary, type: oracledb.STRING }, id: jobId });
      await conn.commit();
      return { job_id: jobId, database: { id: dbRow.id, name: dbRow.name }, pack, data };
    } finally { bucketBusy.delete(dbId); bucketLast.set(dbId, Date.now()); }
  } finally { conn.release(); }
}

async function agentStatuses() {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      `SELECT s.id, s.verification_status, c.reported_version, c.last_heartbeat_at
       FROM dbops_admin.reg_servers s
       LEFT JOIN dbops_admin.agt_credentials c ON c.server_id = s.id`);
    const latest = latestAgentVersion();
    const out = {};
    for (const x of r.rows) {
      const rv = x[2] || null;
      out[Number(x[0])] = {
        status: x[1], version: rv, latest,
        update_available: !!(rv && latest && rv !== latest),
        last_heartbeat_at: x[3] ? new Date(x[3]).toISOString() : null,
      };
    }
    return out;
  } finally { conn.release(); }
}

export { getPool, generateInstall, enroll, ingestTelemetry, ingestDbTelemetry, currentServer,
         authenticateAgent, pollJobs, reportJobResult, sweepTimedOut, sweepExpiredPending, sweepOffline, triggerAction, listRecentJobs, activeCatalog, catalogStats,
         listCapacityTablespaces, listAuditLog, close, notifyEvent, listNotifications, markNotificationsRead, purgeNotifications,
         readLive, resolveLogTables, listLogTables, updatePackage, readCron, readCronScript, syncPdbs, listOratab, detectDatabase, testConnection, provisionDatabase, verifyDatabase, removeDatabase, removeServer, archHistory, backupHistory, ingestOneDb, listCollectors, setCollector, invalidateAgentConfig, getJob, streamAgentPackage, checkBootstrapToken, dbIdsForServer, agentStatuses, latestAgentVersion, fleetOverview, listAlerts, registerAtpDatabase, setAtpWalletName, listAtpDatabases, listAtpBuckets, readAtpBucket, readAtpBucketsAll, readAtpPack, startAtpCollector, atpPollOnce, sweepAbandonedSetups,
         envScoped, emitNotification,
         renderInstaller, installerErrorScript, quickAddServer, regenerateInstall, revokeCredential, serverSetupState, completeServerSetup, DEFAULT_AGENT_HOME
};
