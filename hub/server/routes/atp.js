// routes/atp.js — moved verbatim from index.js handleApiImpl (Batch 48, code reform D3b). The route blocks are unchanged;
// they run inside atpRoutes() with the same six request names, and fall through (NOT_HANDLED) when none of them matches.
// ATP: buckets, bucket objects, packs, wallet upload, test, register.
import { requirePerm } from '../http/helpers.js';
import * as agent from '../agent.js';
import * as atp from '../atp.js';
import * as audit from '../audit.js';
import { checkGrants, getAccess, listAccess, replaceWallet, scriptFor, useAccount } from '../services/atpAccess.js';   // Batch 85
import { historyAll, historyView, setAutoscale } from '../services/atpHistory.js';   // Batch 86
import { findingsView, runNow } from '../services/atpFindings.js';   // Batch 86
import { NOT_HANDLED } from './notHandled.js';

export async function atpRoutes({ req, res, pathname, body, sess0, send }) {
  // ===== Batch 30 (F-2a): ATP Object-Storage "Bucket" view — READ-ONLY (a SELECT over DBMS_CLOUD.LIST_OBJECTS), manual trigger only =====
  // view.details like every other live read; env-scoped to the ATP database; audited in ACT_RUN_LOG. The browser sends IDs only.
  if (pathname === '/api/atp/buckets' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await agent.listAtpBuckets(guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/atp/bucket-objects' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const sp = new URL(req.url, 'http://x').searchParams;
    try { return send(200, await agent.readAtpBucket(sp.get('database_id'), sp.get('bucket_id'), guard.user, { limit: sp.get('limit') })); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  // Batch 31b (F-2c): ATP Bucket browser — every active bucket in one read (same SELECT-only path, one audit row, busy lock shared).
  if (pathname === '/api/atp/bucket-objects/all' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const sp = new URL(req.url, 'http://x').searchParams;
    try { return send(200, await agent.readAtpBucketsAll(sp.get('database_id'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  // Batch 66: which ATP tabs can really read (the others are greyed out with the reason). SELECT-only, fail-soft, cached 6 h; refresh=1 re-checks.
  if (pathname === '/api/atp/tab-check' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const sp = new URL(req.url, 'http://x').searchParams;
    try { return send(200, await agent.atpTabCheck(sp.get('database_id'), guard.user, sp.get('refresh') === '1')); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  // Batch 31 / 84: the ATP tabs' packs — fixed SELECT-only queries, env-scoped, audited; light sections cached a minute, heavy=1 runs the
  // dictionary scans of that tab (asked for on its card), refresh=1 skips the cache.
  if (pathname === '/api/atp/pack' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const sp = new URL(req.url, 'http://x').searchParams;
    try { return send(200, await agent.readAtpPack(sp.get('database_id'), sp.get('pack'), guard.user, { heavy: sp.get('heavy') === '1', refresh: sp.get('refresh') === '1' })); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  // ===== Batch 85 (feature plan 14.5 AT-15, AT-16): the DBOps account on an ATP database and its wallet =====
  // Reading what DBOps knows and running the grant check (SELECT-only, audited as read_atp_grants) = view.details, env-scoped.
  // The script, changing the account and replacing the wallet = manage.settings. A password is never returned, logged or audited.
  if (pathname === '/api/atp/access' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await getAccess(new URL(req.url, 'http://x').searchParams.get('database_id'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/atp/access/all' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await listAccess(guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/atp/account-script' && req.method === 'GET') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    const sp = new URL(req.url, 'http://x').searchParams;
    try { return send(200, await scriptFor(sp.get('database_id'), sp.get('user'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/atp/check-grants' && req.method === 'POST') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await checkGrants(body && body.database_id, guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/atp/account' && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const r = await useAccount(body && body.database_id, body || {}, guard.user);
      audit.annotate({ label: r.database ? r.database.name : null, flags: { applied: !!r.ok } });
      return send(200, r);
    } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/atp/wallet/replace' && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const r = await replaceWallet(body && body.database_id, body && body.stage_id, guard.user);
      audit.annotate({ label: r.database ? r.database.name : null, flags: { applied: !!r.ok } });
      return send(200, r);
    } catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  // ===== Batch 86 (feature plan 14.5 AT-3, AT-4, AT-5): stored ATP samples, the auto-scaling timeline, the kept findings =====
  // Reading = view.details, env-scoped (stored rows only; nothing asks the ATP). "Run all checks now" = view.details too: the same
  // SELECT-only pack reads a person can start from the tabs, each audited. Setting auto-scaling on / off = manage.settings, audited.
  if (pathname === '/api/atp/history' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    const sp = new URL(req.url, 'http://x').searchParams;
    try { return send(200, await historyView(sp.get('database_id'), sp.get('range'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/atp/history/all' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await historyAll(guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/atp/history/autoscale' && req.method === 'PUT') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try {
      const r = await setAutoscale(body && body.database_id, body ? body.autoscale : undefined, guard.user);
      audit.annotate({ label: r.database ? r.database.name : null });
      return send(200, r);
    } catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/atp/findings' && req.method === 'GET') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await findingsView(new URL(req.url, 'http://x').searchParams.get('database_id'), guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }
  if (pathname === '/api/atp/findings/run' && req.method === 'POST') {
    const guard = requirePerm(req, 'view.details');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await runNow(body && body.database_id, guard.user)); }
    catch (e) { return send(e.status || 500, { error: e.message }); }
  }

  // ===== Batch 15: Oracle ATP (wallet) — all admin-only; secrets never returned =====
  if (pathname === '/api/atp/wallet' && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await atp.stageWallet(body && body.__raw, body && body.filename)); }
    catch (e) { return send(e.status || 400, { error: e.message }); }
  }
  if (pathname === '/api/atp/test' && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    try { return send(200, await atp.testStage(body || {})); }
    catch (e) { return send(e.status || 400, { error: e.message }); }
  }
  if (pathname === '/api/atp/databases' && req.method === 'POST') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    const b = body || {}; let reg = null;
    try {
      if (!b.stage_id || !b.alias || !b.user || !b.password) return send(400, { error: 'wallet, service, user and password are required' });
      const t = b.skip_test ? null : await atp.testStage(b);          // identity is learned from the database when it is reachable
      reg = await agent.registerAtpDatabase({ name: b.name, environment: b.environment, alias: b.alias, user: b.user, identity: t && t.ok ? t.identity : null, createdBy: guard.user.userId });
      const { walletName } = atp.commitStage({ stage_id: b.stage_id, dbId: reg.id, alias: b.alias, user: b.user, password: b.password, wallet_password: b.wallet_password });
      await agent.setAtpWalletName(reg.id, walletName);
      agent.atpPollOnce().catch(() => {});                              // first telemetry right away, not after the next cycle
      return send(200, { ok: true, database: reg, verified: !!(t && t.ok), test: t ? { ok: t.ok, kind: t.kind, message: t.message } : null });
    } catch (e) {
      if (reg) { try { await agent.removeDatabase(reg.id, guard.user); } catch (_) { /* best effort rollback of the registry row */ } }
      return send(e.status || 400, { error: e.message });
    }
  }
  if (/^\/api\/atp\/stage\/[a-f0-9]{24}$/.test(pathname) && req.method === 'DELETE') {
    const guard = requirePerm(req, 'manage.settings');
    if (guard.err) return send(guard.err.code, guard.err);
    atp.discardStage(pathname.split('/')[4]); return send(200, { ok: true });
  }

  return NOT_HANDLED;
}
