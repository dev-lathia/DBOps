// Batch 85 hub tests: the DBOps account on an ATP database and its wallet (feature plan 14.5 AT-15, AT-16).
//   - lib/atpAccess.js: the script (no ADMIN password, placeholder only, SELECT / CREATE SESSION grants only), the password rule,
//     the check summary and its verdicts, the wallet thresholds, the alerts, the LOW-service hint;
//   - config/atpGrants.json covers every V$ / DBA_ view the ATP packs read; atp_tools.py lists the same views;
//   - atp_tools.py: wallet expiry from the README (and the unzip answer carries it);
//   - atp.js: the credential file is swapped atomically, a wallet replace keeps the old one until the new one is in;
//   - the repository, the audit (never the password), the alert wiring and migration 059.
// Fake credentials in temp folders only. Run: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync, mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { fakeConn } from '../fakeConn.mjs';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT = path.resolve(SERVER, '..');
const src = (p) => readFileSync(path.join(SERVER, p), 'utf8');

// temp homes: the ATP folder (wallets / creds) and an empty agent source for atp_tools.py
const TMP = mkdtempSync(path.join(os.tmpdir(), 'dbops-b85-'));
process.env.DBOPS_ATP_HOME = path.join(TMP, 'atp');
const FAKE_SRC = path.join(TMP, 'agent'); mkdirSync(FAKE_SRC);
process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

const ORA = 'data:text/javascript,' + encodeURIComponent('export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003, DB_TYPE_CLOB: 2017 };');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(ORA)}, shortCircuit: true } : n(s, c); }`), import.meta.url);

const L = await import('../../lib/atpAccess.js');
const NOW = new Date('2026-12-08T12:00:00Z');
const DAY = 86400000;
const iso = (d) => new Date(NOW.getTime() + d * DAY).toISOString().slice(0, 19);

function py(args, input) {
  for (const exe of [process.env.DBOPS_PYTHON, 'python3', 'python'].filter(Boolean)) {
    const r = spawnSync(exe, args, { cwd: SERVER, input: input || '', encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', DBOPS_AGENT_SRC: FAKE_SRC } });
    if (!r.error && r.status === 0 && r.stdout.trim().startsWith('{')) return JSON.parse(r.stdout.trim().split('\n').pop());
    if (!r.error && r.status !== 0 && !/not found|No module named 'encodings'/.test(r.stderr || '')) throw new Error(exe + ': ' + r.stderr);
  }
  return null;
}

// ---------------------------------------------------------------- the script
test('the account script: placeholder twice, no ADMIN password, only CREATE SESSION / SELECT grants, every view', () => {
  const s = L.accountScript({ dbName: 'FINATP', alias: 'finatp_low', tables: [{ owner: 'dbops_log', table: 'rman_runs' }, { owner: 'X; DROP', table: 'T' }] });
  assert.equal(s.split(L.PASSWORD_TOKEN).length - 1, 2, 'the password placeholder appears exactly twice (CREATE USER / ALTER USER)');
  const code = s.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
  assert.doesNotMatch(code, /ADMIN\s+IDENTIFIED|CONNECT\s+ADMIN|admin\/|IDENTIFIED BY\s+(?!"<password>")/i);
  assert.equal((code.match(/GRANT SELECT ON SYS\.V_\$SESSION /g) || []).length, 1, 'each view granted once');
  assert.match(s, /CREATE PROFILE DBOPS_ATP_SVC LIMIT PASSWORD_LIFE_TIME 180/);
  assert.match(s, /CREATE USER DBOPS_ATP_MON IDENTIFIED BY "<password>" PROFILE DBOPS_ATP_SVC/);
  assert.match(s, /ALTER USER DBOPS_ATP_MON IDENTIFIED BY "<password>" ACCOUNT UNLOCK/);
  const grants = [...s.matchAll(/GRANT ([A-Z ]+?) (?:ON [A-Z0-9_$.]+ )?TO DBOPS_ATP_MON/g)].map((m) => m[1]);
  assert.ok(grants.length > 40);
  for (const g of grants) assert.ok(['CREATE SESSION', 'SELECT ANY DICTIONARY', 'SELECT'].includes(g), 'unexpected grant: ' + g);
  assert.doesNotMatch(code, /GRANT (DBA|RESOURCE|UNLIMITED|INSERT|UPDATE|DELETE|EXECUTE|ALTER|CREATE (?!SESSION))/);
  for (const o of L.grantObjects()) assert.ok(s.includes(L.grantLine(o, 'DBOPS_ATP_MON')), 'missing grant for ' + o);
  assert.match(s, /GRANT SELECT ON DBOPS_LOG\.RMAN_RUNS TO DBOPS_ATP_MON/);
  assert.doesNotMatch(s, /DROP/, 'a bad table name is dropped, never pasted');
  assert.equal(L.grantTarget('V$SESSION'), 'SYS.V_$SESSION');
  assert.equal(L.grantTarget('DBA_USERS'), 'SYS.DBA_USERS');
  for (const u of ['ADMIN', 'sys', 'SYSTEM']) assert.throws(() => L.accountScript({ user: u }), /built-in account/);
  assert.throws(() => L.accountScript({ user: 'dbops mon!' }), /start with a letter/);
  assert.match(L.accountScript({ user: 'dbops_mon' }), /CREATE USER DBOPS_MON /);
});

test('the password rule', () => {
  assert.deepEqual(L.passwordProblems('Abcdefgh2345xyz', 'DBOPS_ATP_MON'), []);
  assert.ok(L.passwordProblems('short1A').some((p) => /12 to 30/.test(p)));
  assert.ok(L.passwordProblems('alllowercase123').some((p) => /upper/.test(p)));
  assert.ok(L.passwordProblems('ALLUPPERCASE123').some((p) => /lower/.test(p)));
  assert.ok(L.passwordProblems('NoDigitsAtAllHere').some((p) => /digit/.test(p)));
  assert.ok(L.passwordProblems('Has"Quote12345').some((p) => /quote/.test(p)));
  assert.ok(L.passwordProblems('Has Space12345a').some((p) => /quote/.test(p)));
  assert.ok(L.passwordProblems('xDBOPS_ATP_MON9a', 'DBOPS_ATP_MON').some((p) => /user name/.test(p)));
});

// ---------------------------------------------------------------- the check, summarised
const objs = L.grantObjects();
const raw = (x = {}) => ({ ok: true, account: { username: 'DBOPS_ATP_MON', account_status: 'OPEN', expiry_date: iso(150) }, privileges: ['CREATE SESSION', 'SELECT ANY DICTIONARY'], roles: [],
  reads: objs.map((o) => ({ object: o, ok: true })), bucket: null, ...x });
test('summarizeCheck verdicts, in order: locked > ADMIN > more than read > password expiring > grants missing > ok', () => {
  const ok = L.summarizeCheck(raw(), { now: NOW });
  assert.equal(ok.verdict.tone, 'ok'); assert.equal(ok.readsOk, objs.length); assert.equal(ok.missing.length, 0); assert.equal(ok.daysLeft, 150);
  const miss = L.summarizeCheck(raw({ reads: objs.map((o) => ({ object: o, ok: o !== 'V$SQL' })) }), { now: NOW });
  assert.equal(miss.verdict.tone, 'info'); assert.deepEqual(miss.missing, ['V$SQL']); assert.deepEqual(miss.grantLines, ['GRANT SELECT ON SYS.V_$SQL TO DBOPS_ATP_MON']);
  assert.equal(miss.groups.find((g) => g.id === 'sessions').ok, miss.groups.find((g) => g.id === 'sessions').total - 1);
  const exp = L.summarizeCheck(raw({ account: { username: 'DBOPS_ATP_MON', account_status: 'OPEN', expiry_date: iso(5) } }), { now: NOW, warnDays: 14 });
  assert.equal(exp.verdict.tone, 'warn'); assert.match(exp.verdict.headline, /expires in 5 days/);
  const extra = L.summarizeCheck(raw({ privileges: ['CREATE SESSION', 'CREATE TABLE', 'UNLIMITED TABLESPACE', 'SELECT ANY DICTIONARY'], roles: ['CONNECT', 'RESOURCE'] }), { now: NOW });
  assert.equal(extra.verdict.tone, 'warn'); assert.deepEqual(extra.extraPrivs, ['CREATE TABLE', 'UNLIMITED TABLESPACE']); assert.deepEqual(extra.extraRoles, ['RESOURCE']);
  const admin = L.summarizeCheck(raw({ account: { username: 'ADMIN', account_status: 'OPEN' }, privileges: ['CREATE TABLE'] }), { now: NOW });
  assert.equal(admin.isAdmin, true); assert.match(admin.verdict.headline, /ADMIN/);
  const locked = L.summarizeCheck(raw({ account: { username: 'DBOPS_ATP_MON', account_status: 'LOCKED(TIMED)' } }), { now: NOW });
  assert.equal(locked.verdict.tone, 'crit');
  const grace = L.summarizeCheck(raw({ account: { username: 'DBOPS_ATP_MON', account_status: 'EXPIRED(GRACE)', expiry_date: iso(60) } }), { now: NOW });
  assert.notEqual(grace.verdict.tone, 'crit');
  const tables = L.summarizeCheck(raw({ reads: [...objs.map((o) => ({ object: o, ok: true })), { object: 'DBOPS_LOG.RMAN_RUNS', ok: false }] }), { now: NOW });
  assert.equal(tables.groups.at(-1).id, 'tables'); assert.deepEqual(tables.missing, ['DBOPS_LOG.RMAN_RUNS']);
  const failed = L.summarizeCheck({ ok: false, kind: 'auth', message: 'ORA-01017' });
  assert.deepEqual(failed, { ok: false, kind: 'auth', message: 'ORA-01017' });
});

test('wallet thresholds 60 / 30 / 7 days, expired, unknown; the LOW-service hint', () => {
  assert.equal(L.walletState(iso(200), NOW).tone, 'ok');
  assert.equal(L.walletState(iso(45), NOW).tone, 'info');
  assert.equal(L.walletState(iso(20), NOW).tone, 'warn');
  assert.equal(L.walletState(iso(6), NOW).tone, 'crit');
  const ex = L.walletState(iso(-2), NOW); assert.equal(ex.tone, 'crit'); assert.ok(ex.days < 0); assert.match(ex.text, /Expired/);
  assert.equal(L.walletState(null, NOW).days, null);
  assert.equal(L.walletState('not a date', NOW).days, null);
  assert.equal(L.serviceHint('finatp_low'), null);
  assert.match(L.serviceHint('finatp_high'), /HIGH.*LOW/);
  assert.equal(L.serviceHint('weird'), null);
});

test('accessAlerts: wallet, status, password, ADMIN, extra — stable keys, kind atp_access', () => {
  const base = { databaseId: 21, dbName: 'FINATP', env: 'PROD' };
  const a = L.accessAlerts([
    { ...base, username: 'ADMIN', isAdmin: 1, walletExpiresAt: iso(20) },
    { ...base, databaseId: 22, dbName: 'HRATP', username: 'DBOPS_ATP_MON', accountStatus: 'LOCKED', walletExpiresAt: iso(300) },
    { ...base, databaseId: 23, dbName: 'X', username: 'DBOPS_RO', expiryDate: iso(2), extraPrivs: 'CREATE TABLE', walletExpiresAt: iso(-1) },
    { ...base, databaseId: 24, dbName: 'Y', username: 'DBOPS_ATP_MON', expiryDate: iso(10), walletExpiresAt: null },
  ], { warnDays: 14, critDays: 3, now: NOW });
  const by = Object.fromEntries(a.map((x) => [x.key, x]));
  assert.equal(by['atp_access:db:21:wallet'].sev, 'warn');
  assert.equal(by['atp_access:db:21:admin'].sev, 'warn');
  assert.equal(by['atp_access:db:22:status'].sev, 'crit');
  assert.equal(by['atp_access:db:22:wallet'], undefined, 'a wallet 300 days away is quiet');
  assert.equal(by['atp_access:db:23:wallet'].sev, 'crit');
  assert.equal(by['atp_access:db:23:password'].sev, 'crit');
  assert.equal(by['atp_access:db:23:extra'].sev, 'info');
  assert.equal(by['atp_access:db:24:password'].sev, 'warn');
  assert.ok(a.every((x) => x.kind === 'atp_access' && x.db_id && x.host === 'Oracle ATP (cloud)'));
  assert.ok(a.every((x) => !/password\s*[:=]/i.test(x.msg)));
});

// ---------------------------------------------------------------- the view list covers the packs
test('atpGrants.json: valid names, and every V$ / DBA_ view the ATP packs read is in it', () => {
  const g = JSON.parse(src('config/atpGrants.json'));
  assert.equal(g.account, 'DBOPS_ATP_MON'); assert.equal(g.profile, 'DBOPS_ATP_SVC');
  for (const grp of g.groups) for (const o of grp.objects) assert.match(o, /^(G?V\$|DBA_)[A-Z0-9_$]+$/);
  const want = new Set(objs);
  const tools = src('atp_tools.py');
  const used = new Set([...tools.matchAll(/\b(?:FROM|JOIN)\s+((?:g?v\$|dba_)[a-z0-9_$]+)/gi)].map((m) => m[1].toUpperCase()));
  const missing = [...used].filter((o) => !want.has(o));
  assert.deepEqual(missing, [], 'views the packs read but the script never grants');
});

test('atp_tools.py: wallet expiry from the README, grant_objects = the JS list', { skip: !py(['-c', 'print("{}")']) }, () => {
  const w = path.join(TMP, 'w1'); mkdirSync(w);
  writeFileSync(path.join(w, 'README'), 'Wallet Expiry Date\n-------------------\nThis wallet was downloaded on 2026-11-29 10:00:00.0 UTC.\nThe SSL certificates provided in this wallet will expire on 2031-11-29 10:00:00.0 UTC.\n');
  const r = py(['atp_tools.py', 'expiry', w]);
  assert.deepEqual(r, { ok: true, expires_at: '2031-11-29T10:00:00', source: 'readme' });
  const none = path.join(TMP, 'w2'); mkdirSync(none);
  assert.deepEqual(py(['atp_tools.py', 'expiry', none]), { ok: true, expires_at: null, source: null });
  const g = py(['-c', 'import json, atp_tools; print(json.dumps({"o": atp_tools.grant_objects()}))']);
  assert.deepEqual(g.o, objs);
  assert.match(src('atp_tools.py'), /"expiry": wallet_expiry\(a\[2\]\)/);
  assert.match(src('atp_tools.py'), /SELECT COUNT\(\*\) FROM \(SELECT 1 FROM %s WHERE ROWNUM <= 1\)|ROWNUM <= 1/);
});

// ---------------------------------------------------------------- atp.js: the files
test('atp.js: the credential file is written atomically (0600, no temp left), a wallet replace swaps in the new one', async () => {
  const atp = await import('../../atp.js');
  assert.equal(atp.ATP_HOME, process.env.DBOPS_ATP_HOME);
  atp.saveCreds(21, { user: 'DBOPS_ATP_MON', password: 'Fake-Not-Real-1', alias: 'finatp_low', wallet_password: null });
  atp.saveCreds(21, { user: 'DBOPS_ATP_MON', password: 'Fake-Not-Real-2', alias: 'finatp_low', wallet_password: null });
  const credDir = path.join(atp.ATP_HOME, 'creds');
  assert.deepEqual(readdirSync(credDir), ['21.json']);
  if (process.platform !== 'win32') assert.equal(statSync(path.join(credDir, '21.json')).mode & 0o777, 0o600);
  assert.equal(atp.loadCreds(21).password, 'Fake-Not-Real-2');
  assert.deepEqual(atp.storedAccount(21), { user: 'DBOPS_ATP_MON', alias: 'finatp_low' });

  // a stored wallet and a staged replacement
  const wd = path.join(atp.ATP_HOME, 'wallets', '21'); mkdirSync(wd, { recursive: true });
  writeFileSync(path.join(wd, 'tnsnames.ora'), 'old'); writeFileSync(path.join(wd, '.meta.json'), JSON.stringify({ filename: 'Wallet_OLD.zip' }));
  const sid = 'a'.repeat(24); const sd = path.join(atp.ATP_HOME, 'staging', sid); mkdirSync(sd, { recursive: true });
  writeFileSync(path.join(sd, 'tnsnames.ora'), 'new'); writeFileSync(path.join(sd, '.meta.json'), JSON.stringify({ filename: 'Wallet_NEW.zip', expiry: { expires_at: '2031-01-01T00:00:00', source: 'readme' } }));
  const r = atp.replaceWalletForDb(21, sid);
  assert.deepEqual(r, { walletName: 'Wallet_NEW.zip', expiry: { expires_at: '2031-01-01T00:00:00', source: 'readme' } });
  assert.equal(readFileSync(path.join(wd, 'tnsnames.ora'), 'utf8'), 'new');
  assert.equal(existsSync(sd), false);
  assert.deepEqual(readdirSync(path.join(atp.ATP_HOME, 'wallets')), ['21'], 'the old wallet is gone once the new one is in');
  assert.throws(() => atp.replaceWalletForDb(21, 'b'.repeat(24)), /expired/);
  const info = await atp.walletInfo(21);
  assert.deepEqual(info, { name: 'Wallet_NEW.zip', expires_at: '2031-01-01T00:00:00', source: 'readme' });
});

// ---------------------------------------------------------------- repository
test('repository: save a check, read a row back (JSON as text, ISO dates, names)', async () => {
  const repo = await import('../../db/repositories/cur.js');
  const SQL = await import('../../db/sql/cur.js');
  const c = fakeConn();
  await repo.saveAtpCheck(c, '21', { username: 'DBOPS_ATP_MON', isAdmin: false, service: 'finatp_low', accountStatus: 'OPEN', expiry: '2027-06-01T00:00:00', readsOk: 49, readsTotal: 49, json: '{}', ok: true, by: 'axar' });
  assert.equal(c.calls[0].sql, SQL.ATP_ACCOUNT_MERGE_CHECK);
  assert.equal(c.calls[0].binds.d, 21); assert.equal(c.calls[0].binds.adm, 0); assert.equal(c.calls[0].binds.ok, 1); assert.equal(c.calls[0].binds.by, 'axar');
  assert.ok(!Object.values(c.calls[0].binds).some((v) => /Fake|password/i.test(String(v))));
  await repo.saveAtpWallet(c, 21, { expiresAt: '2031-01-01T00:00:00', source: 'readme', name: 'Wallet_X.zip' });
  assert.deepEqual(c.calls[1], { sql: SQL.ATP_ACCOUNT_MERGE_WALLET, binds: { d: 21, at: '2031-01-01T00:00:00', src: 'readme', nm: 'Wallet_X.zip' } });
  const T = new Date('2026-12-08T10:00:00Z');
  const row = [21, 'DBOPS_ATP_MON', 0, 'finatp_low', 'OPEN', T, 49, 49, null, '{"ok":true}', 1, null, T, 'axar', T, 'readme', 'Wallet_X.zip'];
  const r1 = await repo.atpAccount(fakeConn(() => ({ rows: [row] })), 21);
  assert.equal(r1.databaseId, 21); assert.equal(r1.isAdmin, false); assert.deepEqual(r1.result, { ok: true }); assert.equal(r1.checkedAt, T.toISOString()); assert.equal(r1.walletName, 'Wallet_X.zip');
  const all = await repo.atpAccounts(fakeConn(() => ({ rows: [[...row, 'FINATP', 'PROD']] })));
  assert.equal(all[0].dbName, 'FINATP'); assert.equal(all[0].env, 'PROD');
  assert.equal(await repo.atpAccount(fakeConn(), 99), null);
  assert.match(SQL.ATP_ACCOUNT_SELECT_ALL, /reg_databases/i);
});

// ---------------------------------------------------------------- audit + wiring
test('audit: the account change records user and alias, never the password; the grant check is a read', async () => {
  const audit = await import('../../audit.js');
  const ev = audit.eventFor({ method: 'POST', socket: {} }, '/api/atp/account', { database_id: 21, user: 'DBOPS_ATP_MON', password: 'Fake-Not-Real-3', alias: 'finatp_low' }, 200, { ok: true }, { userId: 1, username: 'axar' });
  assert.equal(ev.action, 'atp_account_changed');
  const det = typeof ev.detail === 'string' ? JSON.parse(ev.detail) : ev.detail;
  assert.deepEqual(Object.keys(det).sort(), ['alias', 'database_id', 'user']);
  assert.ok(!JSON.stringify(ev).includes('Fake-Not-Real-3'));
  const w = audit.eventFor({ method: 'POST', socket: {} }, '/api/atp/wallet/replace', { database_id: 21, stage_id: 'a'.repeat(24) }, 200, { ok: true }, { userId: 1, username: 'axar' });
  assert.equal(w.action, 'atp_wallet_replaced');
  assert.equal(audit.eventFor({ method: 'POST', socket: {} }, '/api/atp/check-grants', { database_id: 21 }, 200, {}, { userId: 1 }), null);
});

test('wiring: alert family / category / runbook, the daily check, the routes, the schema need', async () => {
  const { MIN_SCHEMA } = await import('../../config/constants.js');
  assert.ok(MIN_SCHEMA >= '059');   // 060 from Batch 86
  assert.match(src('lib/alertPlan.js'), /atp_access: 'atp'/);
  assert.match(src('lib/notifyMessage.js'), /atp_access: 'accounts'/);
  assert.match(src('lib/runbooks.js'), /\['atp_access', /);
  assert.match(src('lib/runbooks.js'), /atp_access: \{ title:/);
  const al = src('services/alerts.js');
  assert.match(al, /accessAlerts\(await accessAlertRows\(conn\)/); assert.match(al, /evaluated\.add\('atp'\)/);
  assert.match(src('index.js'), /startAtpAccessDaily\(\)/);
  const r = src('routes/atp.js');
  for (const p of ['/api/atp/access', '/api/atp/access/all', '/api/atp/account-script', '/api/atp/check-grants', '/api/atp/account', '/api/atp/wallet/replace']) assert.ok(r.includes(`'${p}'`), p);
  assert.match(r, /'\/api\/atp\/account-script'[\s\S]{0,120}manage\.settings/);
  assert.match(r, /'\/api\/atp\/check-grants'[\s\S]{0,120}view\.details/);
  const s = src('services/atpAccess.js');
  assert.match(s, /isReservedUser/); assert.match(s, /passwordProblems/);
  assert.doesNotMatch(s, /console\.\w+\([^)]*password/i, 'never logs a password');
  assert.match(s, /'read_atp_grants'/);
});

test('migration 059: the table, its grant to DBOPS_APP, the read action, LF only, no container switch', () => {
  const m = readFileSync(path.join(ROOT, 'database/migrations/059_atp_access.sql'), 'utf8');
  assert.doesNotMatch(m, /\r/);
  assert.doesNotMatch(m, /ALTER SESSION SET CONTAINER/i);
  assert.match(m, /CREATE TABLE cur_atp_account/i);
  assert.match(m, /ON DELETE CASCADE/i);
  assert.match(m, /GRANT SELECT, INSERT, UPDATE, DELETE ON cur_atp_account TO dbops_app/i);
  assert.match(m, /read_atp_grants/); assert.match(m, /'READ'/);
  assert.match(m, /059: ATP access ready/);
  assert.doesNotMatch(m, /password\s*=|IDENTIFIED BY/i);
});
