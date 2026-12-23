// services/ingest.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Agent telemetry in: server metrics, databases, tablespaces, archivelog / RMAN, PDB inventory, DBOps accounts.
import { getPool } from '../db/pool.js';
import { badPayload, clip, isDbPct, isNum, isPct, round1, safeHexEqual, sha256hex } from '../lib/util.js';
import { ACCT_TS_RE, DBOPS_ACCT_RE, DOWNISH } from '../config/constants.js';
import { emitNotification } from './notifications.js';
import { recordAgentHost } from './install.js';
import * as AGT_SQL from '../db/sql/agt.js';   // D3c: SQL catalogue
import * as CFG_SQL from '../db/sql/cfg.js';   // D3c: SQL catalogue
import * as CUR_SQL from '../db/sql/cur.js';   // D3c: SQL catalogue
import * as MET_SQL from '../db/sql/met.js';   // D3c: SQL catalogue
import * as REG_SQL from '../db/sql/reg.js';   // D3c: SQL catalogue

// ===========================================================================
// 3. ingestTelemetry(payload)
//    Authenticates the credential, hard-binds identity to row, validates the payload,
//    then: UPSERT CUR_SERVER_STATUS, INSERT MET_SERVER_RAW, bump heartbeat/version,
//    and flip OFFLINE -> VERIFIED on recovery.
// ===========================================================================
// Validate + bound the per-mount list an agent sends. Returns null when absent (older agent), else a clean array.
export function cleanFilesystems(list) {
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
export async function ingestTelemetry(p) {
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
      AGT_SQL.AUTHENTICATE_AGENT_SELECT_CREDENTIALS,
      { sid: sid }
    );
    const credRow = c.rows[0];
    if (!credRow || !safeHexEqual(credRow[2], credHash))
      throw Object.assign(new Error('unauthorized'), { status: 401 });

    // 2. HARD identity binding: authenticated row's server_id must equal the claimed server_id
    if (Number(credRow[1]) !== sid)
      throw Object.assign(new Error('unauthorized'), { status: 401 });

    // 3. defense in depth: server_id must be a real REG_SERVERS row
    const s = await conn.execute(REG_SQL.AUTHENTICATE_AGENT_SELECT_SERVERS, { sid: sid });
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
      CUR_SQL.INGEST_TELEMETRY_MERGE_SERVER_STATUS,
      { sid: sid, st: status, cpu: cpu_pct, mem: mem_used_pct, megb: mem_used_gb, mtgb: mem_total_gb,
        l1: load_1, l5: load_5, l15: load_15, dr: disk_root_pct, du: du01, up: uptime }
    );

    // 5b. INSERT one raw point (Layer 1 — append-only)
    await conn.execute(
      MET_SQL.INGEST_TELEMETRY_INSERT_SERVER_RAW,
      { sid: sid, cpu: cpu_pct, mem: mem_used_pct, dr: disk_root_pct, du: du01,
        l1: load_1, l5: load_5, l15: load_15 }
    );

    // 5b2. every real partition: UPSERT the ones reported, drop the ones that vanished (best effort: needs migration 025)
    if (fsList) {
      try {
        for (const f of fsList) {
          await conn.execute(
            CUR_SQL.INGEST_TELEMETRY_MERGE_FILESYSTEM_STATUS,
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
      AGT_SQL.INGEST_TELEMETRY_UPDATE_CREDENTIALS,
      { rv: agent_version != null ? String(agent_version) : null, id: credRow[0] }
    );

    // 5d. OFFLINE -> VERIFIED (agent recovered)
    const sv = await conn.execute(REG_SQL.INGEST_TELEMETRY_SELECT_SERVERS, { sid: sid });
    if (sv.rows.length && sv.rows[0][0] === 'OFFLINE') {
      await conn.execute(
        REG_SQL.INGEST_TELEMETRY_UPDATE_SERVERS,
        { sid: sid }
      );
      const nm = await conn.execute(REG_SQL.INGEST_TELEMETRY_SELECT_SERVERS_2, { sid: sid });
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
export function deriveStatus({ cpu_pct, mem_used_pct, disk_root_pct, disk_u01_pct }) {
  const maxDisk = Math.max(disk_root_pct, disk_u01_pct != null ? disk_u01_pct : 0);
  if (maxDisk >= 95 || mem_used_pct >= 95 || cpu_pct >= 95) return 'CRIT';
  if (maxDisk >= 80 || mem_used_pct >= 80 || cpu_pct >= 90) return 'WARN';
  return 'OK';
}
export async function ingestDbTelemetry(p) {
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
      AGT_SQL.AUTHENTICATE_AGENT_SELECT_CREDENTIALS,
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
      REG_SQL.INGEST_DB_TELEMETRY_SELECT_DATABASES, { sid: sid }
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
export async function ingestOneDb(conn, db) {
  const did = Number(db.database_id);
  const dbStatus = String(db.status || 'UNKNOWN').toUpperCase();
  const istat = db.instance_status || null;
  const detail = clip(db.error || (db.config_gap ? '[config] ' + db.config_gap : null) || (Array.isArray(db.notes) && db.notes.length ? db.notes.join(' · ') : null), 600);

  // previous state (for the transition log + down_since)
  let prev = null;
  try {
    const r = await conn.execute(CUR_SQL.INGEST_ONE_DB_SELECT_DB_STATUS, { d: did });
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
      CUR_SQL.INGEST_ONE_DB_MERGE_DB_STATUS, binds);
  } catch (e) {
    if (!/ORA-00904|ORA-00957/.test(String(e.message))) throw e;
    // migration 020 not applied yet: legacy column set
    await conn.execute(
      CUR_SQL.INGEST_ONE_DB_MERGE_DB_STATUS_2,
      { dbid: did, st: dbStatus, istat, om: binds.om, ls: binds.ls, up: binds.up });
  }

  // 26c: is Data Guard configured here? A separate, tolerant statement: before migration 037 (column missing) it is skipped, and the main MERGE above is untouched.
  if (db.dg_configured === true || db.dg_configured === false) {
    try { await conn.execute(CUR_SQL.INGEST_ONE_DB_UPDATE_DB_STATUS, { dg: db.dg_configured ? 1 : 0, d: did }); }
    catch (e) { if (!/ORA-00904/.test(String(e.message))) throw e; }
  }

  // status transition log: a row ONLY when the state actually changed (went down, came back, degraded)
  const label = (st, is) => (DOWNISH.has(String(is || '').toUpperCase()) ? String(is).toUpperCase() : st);
  const toS = label(dbStatus, istat), fromS = prev ? label(prev[0], prev[1]) : null;
  if (toS !== fromS) {
    try {
      await conn.execute(
        MET_SQL.INGEST_ONE_DB_INSERT_STATUS_TRANSITIONS,
        { id: did, f: fromS, t: toS, d: detail });
    } catch (_) { /* migration 020 not applied yet */ }
    if (fromS !== null) {                       // the first-ever reading is not an "event"
      try {
        const q = await conn.execute(REG_SQL.INGEST_ONE_DB_SELECT_DATABASES, { id: did });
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
    MET_SQL.INGEST_ONE_DB_INSERT_DB_RAW,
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
          CUR_SQL.INGEST_ONE_DB_MERGE_PDB_STATUS,
          { d: did, n: nm, cid: Number.isFinite(Number(p.con_id)) ? Number(p.con_id) : null, om: clip(p.open_mode, 32),
            rs: clip(p.restricted, 8), os: clip(p.open_since, 24), sz: typeof p.size_gb === 'number' ? p.size_gb : null,
            rec: clip(p.recovery_status, 16) });
        if (!p.is_seed) {
          await conn.execute(
            REG_SQL.INGEST_ONE_DB_INSERT_PDBS,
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
          await conn.execute(CUR_SQL.INGEST_ONE_DB_DELETE_PDB_STATUS, { d: did });
          // also drop any rogue registry PDB rows for this db (a non-CDB must have zero)
          try { await conn.execute(REG_SQL.INGEST_ONE_DB_DELETE_PDBS, { d: did }); }
          catch (e2) { if (!/ORA-00942|ORA-41900/.test(String(e2.message))) throw e2; }
        }
      }
    } catch (e) { if (!/ORA-00904|ORA-00942/.test(String(e.message))) throw e; /* migration 020 not applied yet */ }
  } else if (DOWNISH.has(String(istat || '').toUpperCase()) || String(istat || '').toUpperCase() === 'UNKNOWN') {
    // R10: a DOWN or UNKNOWN database must not keep showing a stale (possibly wrong) PDB list — clear it so the UI
    // shows "unknown (down)" instead of last-known PDBs. It repopulates on the next healthy reading.
    try { await conn.execute(CUR_SQL.INGEST_ONE_DB_DELETE_PDB_STATUS, { d: did }); } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; }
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
      CUR_SQL.INGEST_ONE_DB_MERGE_TABLESPACE_STATUS,
      { dbid: did, tsn: tsName, st: tsStatus, pct: ts.used_pct, umb: usedMb, smb: sizeMb, ae: auto, fgb: freeGb });
    if (ts.used_pct != null) {          // never store a guess in the history the capacity predictions are built from
      await conn.execute(
        MET_SQL.INGEST_ONE_DB_INSERT_TABLESPACE_RAW,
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
        CUR_SQL.INGEST_ONE_DB_MERGE_ARCH_STATUS, v);
      if (v.pct != null || v.al != null) {
        await conn.execute(
          MET_SQL.INGEST_ONE_DB_INSERT_ARCH_RAW, { d: did, pct: v.pct, used: v.used, al: v.al, ag: v.ag, sw: v.sw });
      }
      if (Date.now() - (archTrimmed.get(did) || 0) > 3600e3) {       // keep the history bounded: 90 days, trimmed at most hourly per database
        archTrimmed.set(did, Date.now());
        await conn.execute(MET_SQL.INGEST_ONE_DB_DELETE_ARCH_RAW, { d: did });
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
        await conn.execute(MET_SQL.INGEST_ONE_DB_DELETE_RMAN_JOBS, { d: did, cutoff: rmanCutoff });
      }
    } catch (e) { if (!/ORA-00942/.test(String(e.message))) throw e; /* migration 030 not applied yet */ }
  }
}
export const archTrimmed = new Map();
export const rmanTrimmed = new Map();
export const rmanSeen = new Map();
// ===========================================================================
// 4. currentServer(serverId)
//    Read current-state (Layer 3) for the dashboard. Returns the exact shape
//    ServerDetail.jsx expects: { status, cpu_pct, mem_used_pct, mem_used_gb,
//    mem_total_gb, uptime, disk_root_pct, disk_u01_pct, collected_at }.
//    The live table uses `collected_at` (the UI is already wired to it).
// ===========================================================================
export async function currentServer(serverId) {
  const conn = await (await getPool()).getConnection();
  try {
    const r = await conn.execute(
      CUR_SQL.CURRENT_SERVER_SELECT_SERVER_STATUS,
      { sid: Number(serverId) }
    );
    if (r.rows.length === 0) return null;
    const row = r.rows[0];
    let filesystems = [];
    try {
      const f = await conn.execute(
        CUR_SQL.CURRENT_SERVER_SELECT_FILESYSTEM_STATUS, { sid: Number(serverId) });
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
export async function saveDbAccounts(conn, did, list) {
  const seen = [];
  // Phase C2: the policy turns "password set at" into the next rotation date (rotate at 150 of 180 days by default)
  let expd = 180, rot = 150;
  try { const p = (await conn.execute(CFG_SQL.SAVE_DB_ACCOUNTS_SELECT_CREDENTIAL_POLICY)).rows; if (p.length) { expd = Number(p[0][0]); rot = Number(p[0][1]); } } catch (_) {}
  const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
  for (const a of list.slice(0, 20)) {
    const u = String((a && a.username) || '').toUpperCase();
    if (!DBOPS_ACCT_RE.test(u)) continue;
    const ts = (v) => (ACCT_TS_RE.test(String(v || '')) ? String(v) : null);
    seen.push(u);
    await conn.execute(
      REG_SQL.SAVE_DB_ACCOUNTS_MERGE_DB_CREDENTIAL_META,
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
    await conn.execute(REG_SQL.SAVE_DB_ACCOUNTS_DELETE_DB_CREDENTIAL_META, { d: did });
  }
}
