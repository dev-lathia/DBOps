// atp.js — infrastructure for Oracle ATP (wallet) databases. NO database access of its own: registry/ingest live in agent.js.
// The hub (not an agent) connects to ATP, through the SAME Python collector/read scripts the agents use, via atp_tools.py.
//   _atp/staging/<stage_id>/      freshly uploaded + extracted wallet, not yet attached to a database (swept after 1 h)
//   _atp/wallets/<dbid>/          the wallet of a registered ATP database (0700 dir / 0600 files)
//   _atp/creds/<dbid>.json        {user, password, wallet_password, alias}  0600; AES-256-GCM when DBOPS_SECRET_KEY is set
// Secrets travel to Python on STDIN only — never argv, never env, never logged, never returned to the browser.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ATP_HOME = process.env.DBOPS_ATP_HOME || path.resolve(HERE, '..', '_atp');   // hub project tree; git-ignored
// Batch 66: no hard-coded fallback path (it pointed at another install's agent). The hub's own env (DBOPS_AGENT_SRC) says where the agent code is.
const AGENT_SRC = process.env.DBOPS_AGENT_SRC || '';
const PY = process.env.DBOPS_PYTHON || 'python3';
const TOOLS = path.join(HERE, 'atp_tools.py');
const MAX_ZIP = 2 * 1024 * 1024;
const STAGE_TTL_MS = 60 * 60 * 1000;
const STAGE_RE = /^[a-f0-9]{24}$/;

const dirs = { staging: path.join(ATP_HOME, 'staging'), wallets: path.join(ATP_HOME, 'wallets'), creds: path.join(ATP_HOME, 'creds') };
function ensureDirs() {
  for (const d of [ATP_HOME, ...Object.values(dirs)]) { fs.mkdirSync(d, { recursive: true, mode: 0o700 }); try { fs.chmodSync(d, 0o700); } catch (_) { /* ignore */ } }
}
const httpErr = (m, status = 400) => Object.assign(new Error(m), { status });

// ---------------------------------------------------------------- secrets at rest
function secretKey() { const s = process.env.DBOPS_SECRET_KEY; return s ? crypto.scryptSync(s, 'dbops-atp-v1', 32) : null; }
function sealCreds(obj) {
  const k = secretKey(); const plain = JSON.stringify(obj);
  if (!k) return JSON.stringify({ v: 1, enc: false, data: obj });
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return JSON.stringify({ v: 1, enc: true, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: ct.toString('base64') });
}
function openCreds(text) {
  const j = JSON.parse(text);
  if (!j.enc) return j.data;
  const k = secretKey();
  if (!k) throw httpErr('this credential is encrypted but DBOPS_SECRET_KEY is not set on the hub', 500);
  const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(j.iv, 'base64')); d.setAuthTag(Buffer.from(j.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(j.data, 'base64')), d.final()]).toString('utf8'));
}
function saveCreds(dbId, obj) {
  ensureDirs(); const f = path.join(dirs.creds, `${Number(dbId)}.json`);
  fs.writeFileSync(f, sealCreds(obj), { mode: 0o600 }); fs.chmodSync(f, 0o600);
}
function loadCreds(dbId) {
  const f = path.join(dirs.creds, `${Number(dbId)}.json`);
  if (!fs.existsSync(f)) throw httpErr('no stored credential for this ATP database', 404);
  return openCreds(fs.readFileSync(f, 'utf8'));
}

// ---------------------------------------------------------------- python
function runPy(script, args, stdinObj, timeoutMs) {
  return new Promise((resolve) => {
    if (!AGENT_SRC) { resolve({ code: null, stdout: '', stderr: 'DBOPS_AGENT_SRC is not set in the hub environment (server/dbops_env.sh)' }); return; }
    const p = spawn(PY, [script, ...args], { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8', DBOPS_AGENT_SRC: AGENT_SRC, PYTHONDONTWRITEBYTECODE: '1', ORACLE_HOME: process.env.ORACLE_HOME, ORACLE_BASE: process.env.ORACLE_BASE, DBOPS_ATP_PREFER: process.env.DBOPS_ATP_PREFER } });
    let out = '', err = '', done = false;
    const t = setTimeout(() => { if (!done) { try { p.kill('SIGKILL'); } catch (_) { /* gone */ } resolve({ code: null, stdout: out, stderr: 'timed out after ' + Math.round(timeoutMs / 1000) + 's' }); done = true; } }, timeoutMs);
    p.stdout.on('data', (d) => { out += d; if (out.length > 4e6) p.kill('SIGKILL'); });
    p.stderr.on('data', (d) => { err += d; if (err.length > 1e5) err = err.slice(-5e4); });
    p.on('error', (e) => { if (!done) { done = true; clearTimeout(t); resolve({ code: null, stdout: '', stderr: 'cannot start ' + PY + ': ' + e.message }); } });
    p.on('close', (code) => { if (!done) { done = true; clearTimeout(t); resolve({ code, stdout: out, stderr: err }); } });
    if (stdinObj !== undefined) p.stdin.end(typeof stdinObj === 'string' ? stdinObj : JSON.stringify(stdinObj)); else p.stdin.end();
  });
}
const lastJson = (s) => { const l = String(s || '').trim().split('\n').filter(Boolean).pop(); return l ? JSON.parse(l) : null; };

// ---------------------------------------------------------------- wallet staging
function stageDir(id) { if (!STAGE_RE.test(String(id || ''))) throw httpErr('unknown wallet upload — upload the wallet zip again', 400); return path.join(dirs.staging, id); }
async function stageWallet(buf, filename) {
  ensureDirs();
  if (!Buffer.isBuffer(buf) || !buf.length) throw httpErr('no file received');
  if (buf.length > MAX_ZIP) throw httpErr('the file is too large to be a wallet (limit 2 MB)', 413);
  const safeName = String(filename || 'wallet.zip').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 120);
  const id = crypto.randomBytes(12).toString('hex');
  const dir = stageDir(id); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const zip = path.join(dir, '.upload.zip'); fs.writeFileSync(zip, buf, { mode: 0o600 });
  const r = await runPy(TOOLS, ['unzip', zip, dir], undefined, 30000);
  try { fs.rmSync(zip, { force: true }); } catch (_) { /* ignore */ }
  let j = null; try { j = lastJson(r.stdout); } catch (_) { /* fallthrough */ }
  if (!j || !j.ok) { fs.rmSync(dir, { recursive: true, force: true }); throw httpErr((j && j.message) || 'could not read the wallet zip: ' + (r.stderr || '').slice(0, 160)); }
  if (!j.services.length) { fs.rmSync(dir, { recursive: true, force: true }); throw httpErr('the wallet has no database services in tnsnames.ora'); }
  fs.writeFileSync(path.join(dir, '.meta.json'), JSON.stringify({ filename: safeName, at: Date.now() }), { mode: 0o600 });
  return { stage_id: id, filename: safeName, services: j.services.map(({ alias, host, port, service_name }) => ({ alias, host, port, service_name })), wallet: j.wallet };
}
async function stageServices(id) {
  const r = await runPy(TOOLS, ['services', stageDir(id)], undefined, 15000);
  const j = lastJson(r.stdout); return j && j.ok ? j.services : [];
}
function specFor({ dir, alias, user, password, wallet_password }) {
  return { user, password, dsn: alias, config_dir: dir, wallet_password: wallet_password || undefined, timeout: 15 };
}
async function testStage({ stage_id, alias, user, password, wallet_password }) {
  const dir = stageDir(stage_id);
  if (!fs.existsSync(dir)) throw httpErr('the wallet upload expired — upload it again', 410);
  if (!(await stageServices(stage_id)).some((s) => s.alias === alias)) throw httpErr('that service is not in the uploaded wallet');
  if (!user || !password) throw httpErr('database user and password are required');
  const r = await runPy(TOOLS, ['test'], specFor({ dir, alias, user, password, wallet_password }), 40000);
  let j = null; try { j = lastJson(r.stdout); } catch (_) { /* fallthrough */ }
  return j || { ok: false, kind: 'other', message: 'the test could not run: ' + (r.stderr || 'no output').slice(0, 160) };
}
// attach a staged wallet to a registered database id and store its credentials
function commitStage({ stage_id, dbId, alias, user, password, wallet_password }) {
  ensureDirs();
  const src = stageDir(stage_id); if (!fs.existsSync(src)) throw httpErr('the wallet upload expired — upload it again', 410);
  const dest = path.join(dirs.wallets, String(Number(dbId)));
  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(src, dest); fs.chmodSync(dest, 0o700);
  saveCreds(dbId, { user, password, wallet_password: wallet_password || null, alias });
  let walletName = null; try { walletName = JSON.parse(fs.readFileSync(path.join(dest, '.meta.json'), 'utf8')).filename; } catch (_) { /* optional */ }
  return { walletName };
}
function discardStage(id) { try { fs.rmSync(stageDir(id), { recursive: true, force: true }); } catch (_) { /* ignore */ } }
function sweepStaging() {
  try { ensureDirs(); for (const d of fs.readdirSync(dirs.staging)) { const p = path.join(dirs.staging, d); if (Date.now() - fs.statSync(p).mtimeMs > STAGE_TTL_MS) fs.rmSync(p, { recursive: true, force: true }); } } catch (_) { /* ignore */ }
}
function removeFiles(dbId) {
  const id = String(Number(dbId));
  try { fs.rmSync(path.join(dirs.wallets, id), { recursive: true, force: true }); fs.rmSync(path.join(dirs.creds, id + '.json'), { force: true }); } catch (_) { /* ignore */ }
}
function hasFiles(dbId) { return fs.existsSync(path.join(dirs.creds, `${Number(dbId)}.json`)) && fs.existsSync(path.join(dirs.wallets, String(Number(dbId)))); }

// ---------------------------------------------------------------- registered databases
function specForDb(dbId) {
  const c = loadCreds(dbId);
  return specFor({ dir: path.join(dirs.wallets, String(Number(dbId))), alias: c.alias, user: c.user, password: c.password, wallet_password: c.wallet_password });
}
async function collectOne(dbId, timeoutMs = 45000) {
  const r = await runPy(TOOLS, ['collect'], { spec: specForDb(dbId), database_id: Number(dbId) }, timeoutMs);
  let j = null; try { j = lastJson(r.stdout); } catch (_) { /* fallthrough */ }
  if (!j || j.ok === false) {
    return { database_id: Number(dbId), status: 'WARN', instance_status: 'UNKNOWN', open_mode: null, listener_status: 'UNKNOWN', uptime: null, tablespaces: [], pdbs: null, access: 'ATP',
             error: 'the ATP collector failed: ' + ((j && j.message) || r.stderr || 'no output').slice(0, 200) };
  }
  return j;
}
// run an existing read_*.py script against ATP (the script connects through _dbread's --atp path; spec on stdin)
// Batch 66: `params` (from the hub's own registry, e.g. the log-table owner/name) are passed as --key value, the same form the agent uses;
// keys and values are checked here and again by the script (ident_arg), and nothing comes from the browser unchecked.
const PARAM_KEY_RE = /^[a-z][a-z0-9_]{0,30}$/;
const PARAM_VAL_RE = /^[A-Za-z0-9_$#.:\- ]{0,128}$/;
async function runReadScript(scriptName, dbId, params = null, timeoutMs = 60000) {
  if (!/^(read_[a-z_]+|resolve_logtables)$/.test(scriptName)) throw httpErr('invalid read action', 400);
  if (!AGENT_SRC) throw httpErr('DBOPS_AGENT_SRC is not set in the hub environment (server/dbops_env.sh)', 500);
  const script = path.join(AGENT_SRC, 'scripts', scriptName + '.py');
  if (!fs.existsSync(script)) throw httpErr('read script not found on the hub: ' + scriptName, 500);
  const args = ['--atp'];
  for (const [k, v] of Object.entries(params || {})) {
    if (v == null || k === 'pdb' || k === 'dbsid' || k === 'dsn') continue;           // ATP has no PDB / SID / DSN parameters
    if (!PARAM_KEY_RE.test(k) || !PARAM_VAL_RE.test(String(v))) throw httpErr('invalid read parameter: ' + k, 400);
    args.push('--' + k.toLowerCase().replace(/_/g, '-'), String(v));   // same key form as the agent (dbops_agent.py)
  }
  const spec = specForDb(dbId);
  const r = await runPy(script, args, spec, timeoutMs);
  return r;
}

// Batch 30 — list ONE Object-Storage bucket through the ATP connection (SELECT-only; see atp_tools.py cmd_bucket).
// `bucket` = {credential_name, location_uri} from the registry (CFG_ATP_BUCKETS) — never from the browser.
async function listBucketObjects(dbId, bucket, limit = 500, timeoutMs = 90000) {
  const r = await runPy(TOOLS, ['bucket'], { spec: specForDb(dbId), bucket, limit }, timeoutMs);
  let j = null; try { j = lastJson(r.stdout); } catch (_) { /* fallthrough */ }
  return j || { ok: false, kind: 'other', message: 'the bucket listing could not run: ' + (r.stderr || 'no output').slice(0, 200) };
}

// Batch 31 / 84 — run a FIXED pack (one per ATP tab) on an ATP database. Only the pack NAME and the heavy flag cross from the hub; the SELECTs are
// constants in atp_tools.py. heavy = also run the sections that scan the dictionary (only when the user asks on that card).
async function runPack(dbId, pack, heavy = false, timeoutMs = 180000) {
  if (!/^(overview|compute|workload|storage|autonomous|checks)$/.test(String(pack))) throw httpErr('unknown monitoring pack', 400);
  const r = await runPy(TOOLS, ['pack'], { spec: specForDb(dbId), pack, heavy: !!heavy }, timeoutMs);
  let j = null; try { j = lastJson(r.stdout); } catch (_) { /* fallthrough */ }
  return j || { ok: false, kind: 'other', message: 'the monitoring run could not start: ' + (r.stderr || 'no output').slice(0, 200) };
}

export { runPack, listBucketObjects, ensureDirs, stageWallet, testStage, commitStage, discardStage, sweepStaging, removeFiles, hasFiles, collectOne, runReadScript, saveCreds, loadCreds, ATP_HOME, MAX_ZIP, STAGE_RE, sealCreds, openCreds };
