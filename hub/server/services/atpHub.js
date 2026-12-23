// services/atpHub.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// ATP databases reached directly by the hub: register, collect, live reads, buckets, packs.
import * as atp from '../atp.js';
import oracledb from 'oracledb';
import { getPool } from '../db/pool.js';
import { httpErr } from '../lib/util.js';
import { ATP_PACKS, BUCKET_ALL_MAX, CLOUD_SERVER, ENVIRONMENTS, PACK_COOLDOWN_MS, READ_CACHE_S, TYPE_LABEL } from '../config/constants.js';
import { loadSchedule } from './collectorsConfig.js';
import { envScoped, ipParts } from './agentBus.js';
import { ingestOneDb } from './ingest.js';

export async function registerAtpDatabase({ name, environment, alias, user, identity, createdBy }) {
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
export async function setAtpWalletName(dbId, walletName) {
  const conn = await (await getPool()).getConnection();
  try { await conn.execute(`UPDATE dbops_admin.reg_databases SET atp_wallet_name = :w WHERE id = :i`, { w: walletName || null, i: Number(dbId) }); await conn.commit(); }
  catch (_) { /* cosmetic */ } finally { conn.release(); }
}
export async function listAtpDatabases() {
  const conn = await (await getPool()).getConnection();
  try { return (await conn.execute(`SELECT id, db_name, environment FROM dbops_admin.reg_databases WHERE db_type = 'ATP' ORDER BY id`)).rows.map((r) => ({ id: Number(r[0]), name: r[1], environment: r[2] })); }
  catch (_) { return []; }          // migration 023 not applied: no ATP databases can exist
  finally { conn.release(); }
}
export async function ingestAtpRecord(did, rec) {
  const conn = await (await getPool()).getConnection();
  try { await ingestOneDb(conn, { ...rec, database_id: Number(did) }); await conn.commit(); }
  catch (e) { try { await conn.rollback(); } catch (_) { /* ignore */ } throw e; }
  finally { conn.release(); }
}
export let atpBusy = false;
export async function atpPollOnce() {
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
export function startAtpCollector() {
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
export async function runReadAtp(actionName, aid, ver, target, user, opts) {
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
export async function listAtpBuckets(user) {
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
export const bucketBusy = new Map();     // database id -> true while a listing runs on it (one at a time per ATP database)
export const bucketLast = new Map();     // database id -> last read finish time (ms); used by the pack cooldown
export async function readAtpBucket(dbId, bucketId, user, opts = {}) {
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
export async function readAtpBucketsAll(dbId, user) {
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
export async function readAtpPack(dbId, pack, user) {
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
