// services/atpAccess.js — Batch 85 (feature plan 14.5 AT-15, AT-16): the DBOps account on each ATP database, and its wallet.
//   getAccess / listAccess   what DBOps knows: who it logs in as (never the password), the service, the wallet's expiry, the last check
//   scriptFor                "Show me the script": the CREATE USER + grants script for ADMIN to run once (lib/atpAccess.js accountScript)
//   checkGrants              "Check grants": one SELECT ... WHERE ROWNUM <= 1 per view through the stored account, audited as read_atp_grants;
//                            the result goes to CUR_ATP_ACCOUNT (migration 059) and the tab check / pack caches are forgotten
//   useAccount               "Use this account": test the new user / password / service through this database's wallet, then swap them in
//   replaceWallet            "Replace wallet": test the stored account through the newly uploaded wallet, then swap the wallet in
//   startAtpAccessDaily      once a day per ATP database the same check runs by itself (no person: not in ACT_RUN_LOG, like telemetry)
// The ADMIN password is never asked for, stored or used. A password reaches the hub only in "Use this account", on its way to the sealed
// credential file; it is never logged, audited or returned.
import * as atp from '../atp.js';
import { getPool } from '../db/pool.js';
import { httpErr } from '../lib/util.js';
import { envScoped, runLogClientIp } from './agentBus.js';
import { forgetAtpTabCheck } from './reads.js';
import { packCache } from './atpHub.js';
import { ACCOUNT, PASSWORD_TOKEN, PROFILE, accountScript, cleanUser, isReservedUser, passwordProblems, serviceHint, summarizeCheck, walletState } from '../lib/atpAccess.js';
import * as actRepo from '../db/repositories/act.js';
import * as cfgRepo from '../db/repositories/cfg.js';
import * as curRepo from '../db/repositories/cur.js';
import * as regRepo from '../db/repositories/reg.js';

const CHECK_COOLDOWN_MS = 20000;            // a person's "Check grants" at most every 20 s per database
const DAILY_MS = 24 * 3600 * 1000;
const lastCheck = new Map();                // database id -> ms of the last check started (any kind)
const running = new Map();                  // database id -> the promise of a running check

async function withConn(fn) { const conn = await (await getPool()).getConnection(); try { return await fn(conn); } finally { conn.release(); } }
const missingTable = (e) => /ORA-00942/.test(String((e && e.message) || ''));

async function target(dbId, user) {
  const id = Number(dbId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('database_id is required', 400);
  const d = await withConn((c) => regRepo.atpAccessTarget(c, id));
  if (!d) throw httpErr('unknown database', 404);
  if (user && !envScoped(user, d.environment)) throw httpErr('not scoped to this environment', 403);
  if (String(d.dbType || '') !== 'ATP') throw httpErr('this is not an ATP database', 400);
  return d;
}
function forget(dbId) {
  forgetAtpTabCheck(dbId);
  for (const k of [...packCache.keys()]) if (k.startsWith(Number(dbId) + ':')) packCache.delete(k);
}
// the log tables DBOps found on this database (Backups / Alert log / Downtime) and the bucket credential names: both are read by the check
async function checkInputs(dbId) {
  return withConn(async (c) => {
    let tables = []; let credentials = [];
    try { tables = (await regRepo.logTables(c, dbId, '-')).filter((t) => t.resolved && t.owner && t.table).map((t) => ({ owner: t.owner, table: t.table })); } catch (_) { /* none yet */ }
    try { credentials = [...new Set((await cfgRepo.listActiveBucketsFull(c)).map((b) => b.credential_name || b.credentialName).filter(Boolean))]; } catch (_) { /* migration 041 not applied */ }
    return { tables, credentials };
  });
}
const warnDaysOf = async () => withConn(async (c) => { try { const w = await cfgRepo.readWarnDays(c); return w != null ? Number(w) : 14; } catch (_) { return 14; } });

// keep CUR_ATP_ACCOUNT's wallet columns in step with the wallet on disk
async function syncWallet(dbId, row) {
  let w = null; try { w = await atp.walletInfo(dbId); } catch (_) { return null; }
  const at = w.expires_at ? String(w.expires_at).slice(0, 19) : null;
  const stored = row && row.walletExpiresAt ? String(row.walletExpiresAt).slice(0, 19) : null;
  if (!row || stored !== at || (row.walletName || null) !== (w.name || null)) {
    try { await withConn(async (c) => { await curRepo.saveAtpWallet(c, dbId, { expiresAt: at, source: w.source, name: w.name }); await c.commit(); }); } catch (e) { if (!missingTable(e)) throw e; }
  }
  return w;
}
function viewOf(d, row, w, services, account, warnDays) {
  const check = row && row.result ? summarizeCheck(row.result, { warnDays }) : row && !row.checkOk && row.checkMessage ? { ok: false, message: row.checkMessage } : null;
  return {
    database: { id: d.id, name: d.name, environment: d.environment },
    account: { user: (account && account.user) || d.user || null, alias: (account && account.alias) || d.alias || null, hint: serviceHint((account && account.alias) || d.alias), recommended: ACCOUNT, profile: PROFILE },
    services: services || [],
    wallet: { name: (w && w.name) || d.walletName || null, expires_at: w ? w.expires_at : row ? row.walletExpiresAt : null, source: w ? w.source : row ? row.walletSource : null,
      ...walletState(w ? w.expires_at : row ? row.walletExpiresAt : null) },
    check, checked_at: row ? row.checkedAt : null, checked_by: row ? row.checkedBy : null,
  };
}

export async function getAccess(dbId, user) {
  const d = await target(dbId, user);
  let row = null; try { row = await withConn((c) => curRepo.atpAccount(c, d.id)); } catch (e) { if (!missingTable(e)) throw e; throw httpErr('apply migration 059 first (CUR_ATP_ACCOUNT)', 500); }
  const w = await syncWallet(d.id, row);
  let account = null; try { account = atp.storedAccount(d.id); } catch (_) { /* no credential file: shown as not set up */ }
  const services = await atp.walletServicesForDb(d.id).catch(() => []);
  return viewOf(d, row, w, services, account, await warnDaysOf());
}

// the ATP node page: one line per ATP database the person may see (no live read: stored rows + the wallet files' dates)
export async function listAccess(user) {
  const dbs = (await withConn((c) => regRepo.atpDatabases(c)).catch(() => [])).filter((d) => envScoped(user, d.environment));
  let rows = []; try { rows = await withConn((c) => curRepo.atpAccounts(c)); } catch (e) { if (!missingTable(e)) throw e; }
  const byId = new Map(rows.map((r) => [r.databaseId, r])); const warnDays = await warnDaysOf();
  const out = [];
  for (const d of dbs) {
    const row = byId.get(d.id) || null; const w = await syncWallet(d.id, row);
    const check = row && row.result ? summarizeCheck(row.result, { warnDays }) : null;
    out.push({ database_id: d.id, user: row ? row.username : null, is_admin: row ? row.isAdmin : null, verdict: check && check.ok ? check.verdict : null,
      reads_ok: check && check.ok ? check.readsOk : null, reads_total: check && check.ok ? check.readsTotal : null, checked_at: row ? row.checkedAt : null,
      wallet: { expires_at: w ? w.expires_at : row ? row.walletExpiresAt : null, ...walletState(w ? w.expires_at : row ? row.walletExpiresAt : null) } });
  }
  return { databases: out };
}

export async function scriptFor(dbId, userName, user) {
  const d = await target(dbId, user);
  const u = cleanUser(userName || ACCOUNT);
  if (isReservedUser(u)) throw httpErr(u + ' is a built-in account; DBOps needs its own (for example ' + ACCOUNT + ')', 400);
  const { tables } = await checkInputs(d.id);
  return { user: u, profile: PROFILE, placeholder: PASSWORD_TOKEN, script: accountScript({ dbName: d.name, alias: d.alias, user: u, tables }) };
}

// the check itself. via: 'person' (audited in ACT_RUN_LOG as read_atp_grants) | 'use-account' (audited) | 'daily' (not audited)
async function runCheck(d, user, via) {
  const inputs = await checkInputs(d.id);
  let jobId = null;
  if (via !== 'daily') {
    jobId = await withConn(async (c) => {
      const ac = await actRepo.atpPackAction(c, 'read_atp_grants');
      if (!ac) throw httpErr('read action not in catalog: read_atp_grants (apply migration 059)', 500);
      const cip = await runLogClientIp(c);
      const id = await actRepo.startAtpJob(c, { actorUserId: (user.userId != null ? user.userId : user.id), databaseId: d.id, actionId: ac.id, version: ac.version,
        paramsJson: JSON.stringify({ via: 'hub-atp', check: 'grants', trigger: via }) }, cip);
      await c.commit(); return id;
    });
  }
  let raw;
  try { raw = await atp.runGrantCheck(d.id, { tables: inputs.tables.map((t) => t.owner + '.' + t.table), credentials: inputs.credentials }); }
  catch (e) { raw = { ok: false, kind: 'other', message: String((e && e.message) || e).slice(0, 300) }; }
  const sum = summarizeCheck(raw, { warnDays: await warnDaysOf() });
  const by = via === 'daily' ? 'DBOps (daily)' : String((user && (user.username || user.name)) || 'person').slice(0, 100);
  await withConn(async (c) => {
    try {
      await curRepo.saveAtpCheck(c, d.id, sum.ok
        ? { ok: true, username: sum.user, isAdmin: sum.isAdmin, service: sum.service, accountStatus: sum.accountStatus,
          expiry: sum.expiryDate ? sum.expiryDate.slice(0, 19) : null, readsOk: sum.readsOk, readsTotal: sum.readsTotal,
          extraPrivs: sum.extraPrivs.join(', ').slice(0, 1000) || null, json: JSON.stringify({ ok: true, account: raw.account, privileges: raw.privileges, roles: raw.roles, reads: raw.reads, bucket: raw.bucket }), by }
        : { ok: false, message: String(sum.message || '').slice(0, 400), json: JSON.stringify({ ok: false, kind: sum.kind, message: String(sum.message || '').slice(0, 300) }), by });
    } catch (e) { if (!missingTable(e)) throw e; }
    if (jobId != null) {
      await actRepo.finishAtpJob(c, jobId, sum.ok ? 'COMPLETED' : 'FAILED', JSON.stringify(sum.ok
        ? { ok: true, user: sum.user, reads_ok: sum.readsOk, reads_total: sum.readsTotal, admin: sum.isAdmin, extra_privs: sum.extraPrivs.length, tone: sum.verdict.tone }
        : { ok: false, kind: sum.kind, message: String(sum.message || '').slice(0, 300) }));
    }
    await c.commit();
  });
  forget(d.id);
  return { ...sum, checked_at: new Date().toISOString(), job_id: jobId };
}
function serialised(d, fn) {
  const prev = running.get(d.id) || Promise.resolve();
  const mine = prev.catch(() => {}).then(fn);
  running.set(d.id, mine);
  return mine.finally(() => { if (running.get(d.id) === mine) running.delete(d.id); });
}
export async function checkGrants(dbId, user) {
  const d = await target(dbId, user);
  const last = lastCheck.get(d.id);
  if (last && Date.now() - last < CHECK_COOLDOWN_MS) throw httpErr('a check ran a moment ago on this database — wait a few seconds', 429);
  lastCheck.set(d.id, Date.now());
  return serialised(d, () => runCheck(d, user, 'person'));
}

export async function useAccount(dbId, body, user) {
  const d = await target(dbId, user);
  const b = body || {};
  const u = cleanUser(b.user);
  if (u === 'ADMIN') throw httpErr('DBOps does not use ADMIN. Create its own account with "Show me the script".', 400);
  if (isReservedUser(u)) throw httpErr(u + ' is a built-in account; DBOps needs its own', 400);
  const pw = String(b.password || '');
  const probs = passwordProblems(pw, u);
  if (probs.length) throw httpErr('the password needs ' + probs.join(', '), 400);
  const services = await atp.walletServicesForDb(d.id);
  const alias = String(b.alias || d.alias || '');
  if (!services.includes(alias)) throw httpErr('pick a service from this database\'s wallet', 400);
  const t = await atp.testAccountForDb(d.id, { user: u, password: pw, alias });
  if (!t || !t.ok) return { ok: false, test: { ok: false, kind: (t && t.kind) || 'other', message: String((t && t.message) || 'the login did not work').slice(0, 300) } };
  atp.useAccountForDb(d.id, { user: u, password: pw, alias });
  await withConn(async (c) => { await regRepo.setAtpUserAlias(c, d.id, u, alias); await c.commit(); });
  forget(d.id);
  lastCheck.set(d.id, Date.now());
  const check = await serialised(d, () => runCheck({ ...d, user: u, alias }, user, 'use-account'));
  return { ok: true, database: { id: d.id, name: d.name }, user: u, alias, check };
}

export async function replaceWallet(dbId, stageId, user) {
  const d = await target(dbId, user);
  const t = await atp.testWalletForDb(d.id, stageId);
  if (!t || !t.ok) return { ok: false, test: { ok: false, kind: (t && t.kind) || 'other', message: String((t && t.message) || 'the login through the new wallet did not work').slice(0, 300) } };
  const r = atp.replaceWalletForDb(d.id, stageId);
  await withConn(async (c) => {
    await regRepo.setAtpWalletName(c, d.id, r.walletName);
    try { await curRepo.saveAtpWallet(c, d.id, { expiresAt: r.expiry.expires_at ? String(r.expiry.expires_at).slice(0, 19) : null, source: r.expiry.source, name: r.walletName }); } catch (e) { if (!missingTable(e)) throw e; }
    await c.commit();
  });
  forget(d.id);
  return { ok: true, database: { id: d.id, name: d.name }, wallet: { name: r.walletName, expires_at: r.expiry.expires_at, source: r.expiry.source, ...walletState(r.expiry.expires_at) } };
}

// rows for services/alerts.js (kind atp_access)
export async function accessAlertRows(conn) {
  return (await curRepo.atpAccounts(conn)).map((r) => ({ databaseId: r.databaseId, dbName: r.dbName, env: r.env, username: r.checkOk ? r.username : null,
    isAdmin: r.isAdmin ? 1 : 0, accountStatus: r.accountStatus, expiryDate: r.expiryDate, walletExpiresAt: r.walletExpiresAt, extraPrivs: r.extraPrivs }));
}

// once an hour: every ATP database whose last check is older than a day (or never ran) is checked again, one at a time
export async function atpAccessDailyOnce(now = Date.now()) {
  let rows = []; try { rows = await withConn((c) => curRepo.atpAccounts(c)); } catch (e) { if (missingTable(e)) return 0; throw e; }
  const byId = new Map(rows.map((r) => [r.databaseId, r]));
  const dbs = await withConn((c) => regRepo.atpDatabases(c)).catch(() => []);
  let n = 0;
  for (const db of dbs) {
    const row = byId.get(db.id);
    const at = row && row.checkedAt ? new Date(row.checkedAt).getTime() : 0;
    if (now - at < DAILY_MS || !atp.hasFiles(db.id)) continue;
    const d = await target(db.id, null).catch(() => null); if (!d) continue;
    await serialised(d, () => runCheck(d, null, 'daily')).catch((e) => console.error(`[atp-access] database ${db.id}: ${String(e.message).split(/\r?\n/)[0]}`));
    lastCheck.set(db.id, Date.now()); n++;
  }
  return n;
}
export function startAtpAccessDaily() {
  const loop = async () => {
    try { await atpAccessDailyOnce(); } catch (e) { console.error('[atp-access] daily check:', String(e.message).split(/\r?\n/)[0]); }
    setTimeout(loop, 3600 * 1000).unref();
  };
  setTimeout(loop, 90 * 1000).unref();      // after the first telemetry round
}
