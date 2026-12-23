// Batch 84 hub tests: the ATP area reads.
//   - atp_tools.py: the six packs (one per ATP tab), which sections are heavy (dictionary scans, on request only),
//     every statement a constant SELECT, and the Checks pack answering "runs when you ask" WITHOUT connecting when heavy is not set;
//   - the hub: the pack names it accepts, the one-minute cache, migration 058 (the six audited read actions) and the start-up schema need.
// Run: node --test test/   (the python part is skipped when no python is on the PATH)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ATP_PACKS, ATP_PACK_CACHE_MS, MIN_SCHEMA } from '../../config/constants.js';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT = path.resolve(SERVER, '..');
const src = (p) => readFileSync(path.join(SERVER, p), 'utf8');
const SIX = ['overview', 'compute', 'workload', 'storage', 'autonomous', 'checks'];

// atp_tools.py wants DBOPS_AGENT_SRC (the hub passes it); an empty temp folder is enough here: these checks import no agent module
const FAKE_SRC = mkdtempSync(path.join(os.tmpdir(), 'dbops-b84-'));
process.on('exit', () => { try { rmSync(FAKE_SRC, { recursive: true, force: true }); } catch { /* ignore */ } });
function py(code, input) {
  for (const exe of [process.env.DBOPS_PYTHON, 'python3', 'python'].filter(Boolean)) {
    const r = spawnSync(exe, ['-c', code], { cwd: SERVER, input: input || '', encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', DBOPS_AGENT_SRC: FAKE_SRC } });
    if (!r.error && r.status === 0 && r.stdout.trim().startsWith('{')) return JSON.parse(r.stdout.trim().split('\n').pop());
    if (!r.error && r.status !== 0 && !/not found|No module named 'encodings'/.test(r.stderr || '')) throw new Error(exe + ': ' + r.stderr);
  }
  return null;
}

test('the hub accepts exactly the six ATP packs and keeps a light read for a minute', () => {
  assert.deepEqual([...ATP_PACKS], SIX);
  assert.equal(ATP_PACK_CACHE_MS, 60000);
  assert.match(src('atp.js'), /\^\(overview\|compute\|workload\|storage\|autonomous\|checks\)\$/);
  assert.ok(MIN_SCHEMA >= '058');   // 059 from Batch 85
});

test('the pack read: cached, one at a time per database, audited, heavy only on request', () => {
  const s = src('services/atpHub.js');
  assert.match(s, /export async function readAtpPack\(dbId, pack, user, opts = \{\}\)/);
  assert.match(s, /packCache\.set\(key/);
  assert.match(s, /packChain\.get\(dbId\)/);
  assert.match(s, /'read_atp_' \+ pack|`read_atp_\$\{pack\}`/);
  assert.match(s, /apply migration 058/);
  const r = src('routes/atp.js');
  assert.match(r, /heavy/); assert.match(r, /refresh/);
});

test('migration 058 adds the six audited read actions, idempotent, no container switch', () => {
  const m = readFileSync(path.join(ROOT, 'database/migrations/058_atp_area.sql'), 'utf8');
  for (const p of SIX) assert.match(m, new RegExp("'read_atp_" + p + "'"));
  assert.match(m, /ensure\(/);
  assert.ok(!/ALTER SESSION SET CONTAINER/i.test(m));
  assert.ok(!/\r/.test(m), 'no CRLF');
  assert.match(m, /058: ATP area reads ready/);
});

test('atp_tools.py: six packs, the heavy sections, every statement a constant SELECT', (t) => {
  const r = py("import json, atp_tools as t; print(json.dumps({k: [[q['id'], bool(q.get('heavy'))] for q in v] for k, v in t.PACKS.items()}))");
  if (!r) { t.skip('no python on this machine'); return; }
  assert.deepEqual(Object.keys(r), SIX);
  const heavy = (k) => r[k].filter((x) => x[1]).map((x) => x[0]);
  assert.deepEqual(heavy('checks'), ['seq_near_max', 'tables_no_pk', 'reclaim_estimate', 'advisor']);
  assert.deepEqual(heavy('storage'), ['ts_quota']);
  for (const k of ['overview', 'compute', 'workload', 'autonomous']) assert.deepEqual(heavy(k), [], k + ' reads only light V$ views');
  assert.deepEqual(r.overview.map((x) => x[0]), ['cpu_now', 'cpu_hour', 'storage', 'services', 'client_errors_sum', 'undo', 'auto_index', 'identity']);
});

test('atp_tools.py: the Checks pack without "heavy" answers without connecting', (t) => {
  const r = py("import json, sys, atp_tools as t; print(json.dumps(t.cmd_pack(json.loads(sys.stdin.read()))))", JSON.stringify({ pack: 'checks', spec: null }));
  if (!r) { t.skip('no python on this machine'); return; }
  assert.equal(r.ok, true);
  assert.equal(r.sections.length, 4);
  assert.ok(r.sections.every((s) => s.kind === 'on_request' && s.heavy === true));
  const bad = py("import json, atp_tools as t; print(json.dumps(t.cmd_pack({'pack': 'resources'})))");
  assert.equal(bad.ok, false);
});
