// services/atpHub.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// ATP databases reached directly by the hub: register, collect, live reads, buckets, packs.
import * as atp from '../atp.js';
import { getPool } from '../db/pool.js';
import { httpErr } from '../lib/util.js';
import { ATP_PACK_CACHE_MS, ATP_PACKS, ATP_SOFT_READS, BUCKET_ALL_MAX, CLOUD_SERVER, ENVIRONMENTS, PACK_COOLDOWN_MS, READ_CACHE_S, TYPE_LABEL } from '../config/constants.js';
import { loadSchedule } from './collectorsConfig.js';
import { envScoped, runLogClientIp } from './agentBus.js';
import { ingestOneDb } from './ingest.js';
import * as actRepo from '../db/repositories/act.js';   // D3c3: repository
import * as cfgRepo from '../db/repositories/cfg.js';   // D3c3: repository
import * as regRepo from '../db/repositories/reg.js';   // D3c3: repository

export async function registerAtpDatabase({ name, environment, alias, user, identity, createdBy }) {
  const env = ENVIRONMENTS.includes(String(environment || '').toUpperCase()) ? String(environment).toUpperCase() : 'RND';
  const label = String(name || (identity && identity.name) || '').trim().slice(0, 128);
  if (!label) throw httpErr('a database name is required', 400);
  const conn = await (await getPool()).getConnection();
  try {
    let serverId = await regRepo.hubDirectServerId(conn);   // D3c3
    if (serverId == null) {
      await regRepo.insertHubDirectServer(conn, CLOUD_SERVER, createdBy);
      serverId = await regRepo.newestServerIdByHostname(conn, CLOUD_SERVER);
    }
    if (await regRepo.atpNameTaken(conn, serverId, label)) throw httpErr('an ATP database with this name is already registered', 409);
    await regRepo.insertAtpDatabase(conn,
      { serverId, name: label, version: identity ? String(identity.version || '').slice(0, 32) || null : null,
        cdbMode: identity && TYPE_LABEL[identity.type] ? TYPE_LABEL[identity.type] : null, role: identity ? String(identity.role || '').slice(0, 32) || null : null,
        environment: env, alias: String(alias).slice(0, 128), user: String(user).slice(0, 128) });
    const id = await regRepo.newAtpDatabaseId(conn, serverId, label);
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
  try { await regRepo.setAtpWalletName(conn, dbId, walletName); await conn.commit(); }   // D3c3
  catch (_) { /* cosmetic */ } finally { conn.release(); }
}
export async function listAtpDatabases() {
  const conn = await (await getPool()).getConnection();
  try { return await regRepo.atpDatabases(conn); }   // D3c3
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
      const c = await actRepo.cachedAtpRead(conn, aid, target.id, READ_CACHE_S);   // D3c3
      if (c && c.output) { try { return { job_id: Number(c.id), data: JSON.parse(String(c.output).trim().split('\n').filter(Boolean).pop()) }; } catch (_) { /* re-run */ } }
    }
    const cip = await runLogClientIp(conn);
    jobId = await actRepo.startAtpRead(conn, { actorUserId: (user.userId != null ? user.userId : user.id), databaseId: target.id, actionId: aid, version: ver }, cip); await conn.commit();
    const r = await atp.runReadScript(actionName, target.id, target.params || null);   // Batch 66: the read's parameters (e.g. log-table owner) reach the script
    const lines = String(r.stdout || '').trim().split('\n').filter(Boolean);
    const okRun = r.code === 0 && lines.length;
    let data = null; if (okRun) { try { data = JSON.parse(lines[lines.length - 1]); } catch (_) { /* treated as failure */ } }
    if (data) {
      await actRepo.completeAtpRead(conn, jobId, lines[lines.length - 1].slice(0, 900000));
      await conn.commit();
      return { job_id: jobId, data };
    }
    const why = (String(r.stderr || '').trim().split('\n').filter(Boolean).pop() || 'no output').slice(0, 400);
    await actRepo.failAtpRead(conn, jobId, why);
    await conn.commit();
    // Batch 66 (DEV hand-edit, kept for the ATP-allowed reads only): a read that cannot run on ATP (view or table missing / not granted)
    // answers calmly with {available:false} so the tab shows "not available" instead of a red error. Core reads still fail loudly.
    if (ATP_SOFT_READS.has(actionName)) {
      const missing = /ORA-00942|ORA-01031|does not exist|insufficient privileges/i.test(String(r.stderr || '') + ' ' + why);
      return { job_id: jobId, data: { available: false, state: 'no_credential', message: missing ? 'Not available on this ATP database: the view or table does not exist here or is not granted to the DBOps account.' : 'Could not read on this ATP database: ' + why } };
    }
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
      buckets = await cfgRepo.listActiveBuckets(conn);   // D3c3
    } catch (e) {
      if (/ORA-00942/.test(String(e.message))) throw httpErr('apply migration 041 first (ATP bucket registry)', 500);
      throw e;
    }
    const databases = (await regRepo.atpDatabases(conn)).filter((d) => envScoped(user, d.environment));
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
    const d = await regRepo.atpTarget(conn, dbId);   // D3c3
    if (!d) throw httpErr('unknown database', 404);
    dbRow = { id: d.id, name: d.name, environment: d.environment };
    if (!envScoped(user, dbRow.environment)) throw httpErr('not scoped to this environment', 403);
    if (String(d.dbType || '') !== 'ATP') throw httpErr('the bucket view reads through an ATP database — this one is not an ATP database', 400);
    try { bucket = await cfgRepo.getActiveBucket(conn, bucketId); }   // D3c3
    catch (e) { if (/ORA-00942/.test(String(e.message))) throw httpErr('apply migration 041 first (ATP bucket registry)', 500); throw e; }
    if (!bucket) throw httpErr('unknown bucket', 404);
    const ac = await actRepo.atpBucketAction(conn);   // D3c3
    if (!ac) throw httpErr('read action not in catalog: read_atp_bucket (apply migration 041)', 500);
    const aid = ac.id, ver = ac.version;
    // protect the (critical) ATP: one listing at a time per database, and a short cooldown
    if (bucketBusy.get(dbId)) throw httpErr('a bucket listing is already running on this database — wait for it to finish', 429);
    bucketBusy.set(dbId, true);
    try {
      const cip = await runLogClientIp(conn);
      jobId = await actRepo.startAtpJob(conn, { actorUserId: (user.userId != null ? user.userId : user.id), databaseId: dbId, actionId: aid, version: ver,
        paramsJson: JSON.stringify({ via: 'hub-atp', bucket_id: bucket.id, bucket: bucket.name, limit }) }, cip); await conn.commit();
      let data;
      try { data = await atp.listBucketObjects(dbId, { credential_name: bucket.credential_name, location_uri: bucket.location_uri }, limit); }
      catch (e) { data = { ok: false, kind: 'other', message: String(e.message || e).slice(0, 300) }; }
      data.queried_at = new Date().toISOString();
      // the audit row keeps a SUMMARY only — never the listing itself (it can be large and is not secret-free)
      const summary = data.ok ? JSON.stringify({ ok: true, bucket: bucket.name, returned: data.returned, total: data.total, mode: data.mode })
                              : JSON.stringify({ ok: false, bucket: bucket.name, kind: data.kind, message: String(data.message || '').slice(0, 300) });
      await actRepo.finishAtpJob(conn, jobId, data.ok ? 'COMPLETED' : 'FAILED', summary);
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
    const d = await regRepo.atpTarget(conn, dbId);   // D3c3
    if (!d) throw httpErr('unknown database', 404);
    const dbRow = { id: d.id, name: d.name, environment: d.environment };
    if (!envScoped(user, dbRow.environment)) throw httpErr('not scoped to this environment', 403);
    if (String(d.dbType || '') !== 'ATP') throw httpErr('the bucket view reads through an ATP database — this one is not an ATP database', 400);
    let buckets;
    try { buckets = await cfgRepo.listActiveBucketsFull(conn); }   // D3c3
    catch (e) { if (/ORA-00942/.test(String(e.message))) throw httpErr('apply migration 041 first (ATP bucket registry)', 500); throw e; }
    const ac = await actRepo.atpBucketAction(conn);   // D3c3
    if (!ac) throw httpErr('read action not in catalog: read_atp_bucket (apply migration 041)', 500);
    const aid = ac.id, ver = ac.version;
    if (bucketBusy.get(dbId)) throw httpErr('another read is already running on this database — wait for it to finish', 429);
    bucketBusy.set(dbId, true);
    try {
      const cip = await runLogClientIp(conn);
      const jobId = await actRepo.startAtpJob(conn, { actorUserId: (user.userId != null ? user.userId : user.id), databaseId: dbId, actionId: aid, version: ver,
        paramsJson: JSON.stringify({ via: 'hub-atp', scope: 'all', buckets: buckets.map((b) => b.name), limit: BUCKET_ALL_MAX }) }, cip); await conn.commit();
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
      await actRepo.finishAtpJob(conn, jobId, okN > 0 || out.length === 0 ? 'COMPLETED' : 'FAILED', summary);
      await conn.commit();
      return { job_id: jobId, database: { id: dbRow.id, name: dbRow.name }, queried_at, buckets: out };
    } finally { bucketBusy.delete(dbId); }
  } finally { conn.release(); }
}
// Batch 84: the ATP tabs (Overview, Compute, Workload, Storage, Autonomous, Checks) each read one fixed pack.
//  - a light read (no heavy sections) is cached for a minute per database + pack: opening a tab again does not ask the ATP again;
//  - reads on one database run one after another (a queue, not a refusal: switching tabs quickly just waits a moment);
//  - a bucket listing running on the same database still refuses (429), as before;
//  - every real read is audited (ACT_RUN_LOG, summary only); a cached answer is not a new read.
export const packCache = new Map();      // `${dbId}:${pack}` -> { at, value }
// Batch 86: whoever wants to know what a pack read found (services/atpFindings.js keeps the findings). Set, not imported: no import cycle.
let packListener = null;
export function onPackRead(fn) { packListener = typeof fn === 'function' ? fn : null; }
const tellListener = (dbId, data) => { if (packListener && data && data.ok) Promise.resolve().then(() => packListener(dbId, data.sections || [])).catch((e) => console.error('[atp-findings] ' + String(e.message).split(/\r?\n/)[0])); };
const packChain = new Map();             // database id -> the promise of the last queued pack read
export function packCacheKey(dbId, pack) { return Number(dbId) + ':' + String(pack); }
export async function readAtpPack(dbId, pack, user, opts = {}) {
  dbId = Number(dbId); pack = String(pack || '');
  if (!Number.isInteger(dbId) || dbId <= 0) throw httpErr('database_id is required', 400);
  if (!ATP_PACKS.has(pack)) throw httpErr('unknown ATP read', 400);
  const heavy = !!opts.heavy;
  const conn = await (await getPool()).getConnection();
  let dbRow, aid, ver;
  try {
    const d = await regRepo.atpTarget(conn, dbId);   // D3c3
    if (!d) throw httpErr('unknown database', 404);
    dbRow = { id: d.id, name: d.name, environment: d.environment };
    if (!envScoped(user, dbRow.environment)) throw httpErr('not scoped to this environment', 403);
    if (String(d.dbType || '') !== 'ATP') throw httpErr('these checks run through an ATP database — this one is not an ATP database', 400);
    const action = 'read_atp_' + pack;
    const ac = await actRepo.atpPackAction(conn, action);   // D3c3
    if (!ac) throw httpErr(`read action not in catalog: ${action} (apply migration 058)`, 500);
    aid = ac.id; ver = ac.version;
  } finally { conn.release(); }
  const key = packCacheKey(dbId, pack);
  const hit = packCache.get(key);
  if (!heavy && !opts.refresh && hit && Date.now() - hit.at < ATP_PACK_CACHE_MS) return { ...hit.value, cached: true };
  if (bucketBusy.get(dbId)) throw httpErr('a bucket listing is running on this database — wait for it to finish', 429);
  if (opts.refresh && hit && Date.now() - hit.at < PACK_COOLDOWN_MS) return { ...hit.value, cached: true };
  const prev = packChain.get(dbId) || Promise.resolve();
  const mine = prev.catch(() => {}).then(() => runPackAudited(dbId, dbRow, pack, heavy, aid, ver, user));
  packChain.set(dbId, mine);
  try {
    const value = await mine;
    if (value.data && value.data.ok) packCache.set(key, { at: Date.now(), value });
    tellListener(dbId, value.data);
    return value;
  } finally { if (packChain.get(dbId) === mine) packChain.delete(dbId); bucketLast.set(dbId, Date.now()); }
}
// Batch 86: the nightly check reads a pack without a person: in the same per-database queue, not audited (like telemetry),
// not cached; what it found goes to the listener like any read. -> the pack answer { ok, sections, ... }
export async function sweepPack(dbId, pack, heavy) {
  dbId = Number(dbId);
  if (!ATP_PACKS.has(pack)) throw httpErr('unknown ATP read', 400);
  if (bucketBusy.get(dbId)) throw httpErr('a bucket listing is running on this database', 429);
  const prev = packChain.get(dbId) || Promise.resolve();
  const mine = prev.catch(() => {}).then(async () => {
    try { return await atp.runPack(dbId, pack, heavy); } catch (e) { return { ok: false, kind: 'other', message: String(e.message || e).slice(0, 300) }; }
  });
  packChain.set(dbId, mine);
  try { const data = await mine; tellListener(dbId, data); return data; }
  finally { if (packChain.get(dbId) === mine) packChain.delete(dbId); }
}
async function runPackAudited(dbId, dbRow, pack, heavy, aid, ver, user) {
  const conn = await (await getPool()).getConnection();
  try {
    const cip = await runLogClientIp(conn);
    const jobId = await actRepo.startAtpJob(conn, { actorUserId: (user.userId != null ? user.userId : user.id), databaseId: dbId, actionId: aid, version: ver,
      paramsJson: JSON.stringify({ via: 'hub-atp', pack, heavy }) }, cip); await conn.commit();
    let data;
    try { data = await atp.runPack(dbId, pack, heavy); }
    catch (e) { data = { ok: false, kind: 'other', message: String(e.message || e).slice(0, 300) }; }
    data.queried_at = new Date().toISOString();
    const secs = data.ok ? (data.sections || []) : [];
    const summary = data.ok
      ? JSON.stringify({ ok: true, pack, heavy, sections: secs.length, failed: secs.filter((x) => !x.ok && x.kind !== 'on_request').length, pending_grants: secs.filter((x) => x.pending_grants).length, duration_ms: data.duration_ms })
      : JSON.stringify({ ok: false, pack, kind: data.kind, message: String(data.message || '').slice(0, 300) });
    await actRepo.finishAtpJob(conn, jobId, data.ok ? 'COMPLETED' : 'FAILED', summary);
    await conn.commit();
    return { job_id: jobId, database: { id: dbRow.id, name: dbRow.name }, pack, data };
  } finally { conn.release(); }
}
