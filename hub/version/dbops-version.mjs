#!/usr/bin/env node
// DBOps version tool (Batch 31c; Batch 67 adds `batch`). Plain Node, no packages, no network, no database.
// It keeps ONE file next to itself: VERSION.json (what DBOps version this installation is, and the history of releases).
// All paths are worked out from this script's own location, so the hub folder can be moved or installed anywhere.
//
//   node version/dbops-version.mjs show                      current version + the last 5 history entries
//   node version/dbops-version.mjs history                   the whole release history
//   node version/dbops-version.mjs detect [--agent-dir DIR]  read-only facts from disk: newest migration, served web bundle,
//                                                            agent __version__ (DIR, else $DBOPS_AGENT_SRC)
//   node version/dbops-version.mjs check --expect X.Y.Z      exit 0 if the current version is X.Y.Z, else exit 1 (a "where is DEV?" gate)
//   node version/dbops-version.mjs record --version X.Y.Z --name "..." --batches "32-38"
//                                         [--schema 043] [--agent 1.20.0] [--notes "..."]
//                                                            moves the current version forward and appends a history line.
//                                                            Refuses a version that is not higher than the current one.
//                                                            The batches noted with `batch` since the last release go into it.
//   node version/dbops-version.mjs batch --add 67 --name "..."
//                                                            notes one applied batch that belongs to the NEXT release (a phase
//                                                            ends with `record`); refuses a batch already noted.
import { readFileSync, writeFileSync, renameSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { userInfo, hostname } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));      // .../<hub>/version
const HUB = resolve(HERE, '..');                            // .../<hub>
const FILE = join(HERE, 'VERSION.json');
const SEMVER = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function die(msg, code = 2) { process.stderr.write('dbops-version: ' + msg + '\n'); process.exit(code); }
function args(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const k = a.slice(2); const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) die('missing value for --' + k); o[k] = v; i++; }
    else o._.push(a);
  }
  return o;
}
function cmp(a, b) { const x = SEMVER.exec(a), y = SEMVER.exec(b); for (let i = 1; i <= 3; i++) { const d = Number(x[i]) - Number(y[i]); if (d) return d; } return 0; }
function load() {
  if (!existsSync(FILE)) die('VERSION.json not found next to this script (' + FILE + ')');
  let j; try { j = JSON.parse(readFileSync(FILE, 'utf8')); } catch (e) { die('VERSION.json is not valid JSON: ' + e.message); }
  if (!j.current || !SEMVER.test(String(j.current.version || ''))) die('VERSION.json has no valid current.version');
  if (!Array.isArray(j.history)) die('VERSION.json has no history list');
  return j;
}
function save(j) {   // write a temp file, keep the previous file, then swap in one step
  const tmp = FILE + '.tmp';
  writeFileSync(tmp, JSON.stringify(j, null, 2) + '\n', { mode: 0o644 });
  if (existsSync(FILE)) copyFileSync(FILE, FILE + '.prev');
  renameSync(tmp, FILE);
}
function now() { const d = new Date(); const p = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset(); const s = off >= 0 ? '+' : '-'; const oa = Math.abs(off);
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + s + p(Math.floor(oa / 60)) + ':' + p(oa % 60); }
function line(h) {
  const when = h.applied_at ? 'applied ' + h.applied_at.slice(0, 16).replace('T', ' ') : (h.built ? 'built ' + h.built : '');
  return '  ' + h.version.padEnd(8) + ' ' + (h.name || '').padEnd(44) + ' batches ' + String(h.batches || '—').padEnd(10) + ' ' + when;
}
function detect(o) {
  const out = {};
  const mig = join(HUB, 'database', 'migrations');
  if (existsSync(mig)) {
    const nums = readdirSync(mig).map((f) => /^(\d{3})[a-z]?_.*\.sql$/i.exec(f)).filter(Boolean).map((m) => m[1]).sort();
    out.newest_migration_file = nums.length ? nums[nums.length - 1] : null;
  } else out.newest_migration_file = null;
  const assets = join(HUB, 'web', 'dist', 'assets');
  out.web_bundle = existsSync(assets) ? (readdirSync(assets).find((f) => /^index-.*\.js$/.test(f)) || null) : null;
  const adir = o['agent-dir'] || process.env.DBOPS_AGENT_SRC || null;
  out.agent_dir = adir;
  if (adir && existsSync(join(adir, 'dbops_agent.py'))) {
    const m = /^__version__\s*=\s*["']([^"']+)["']/m.exec(readFileSync(join(adir, 'dbops_agent.py'), 'utf8'));
    out.agent_version = m ? m[1] : null;
  } else out.agent_version = null;
  return out;
}

const o = args(process.argv.slice(2));
const cmd = o._[0] || 'show';
if (cmd === 'show') {
  const j = load(); const c = j.current;
  console.log('DBOps ' + c.version + '  "' + (c.name || '') + '"');
  console.log('  hub ' + (c.hub || '—') + ' · web ' + (c.web || '—') + ' · agent ' + (c.agent || '—') + ' · schema ' + (c.schema || '—') + ' · last batch ' + (c.batch || '—'));
  console.log('  applied ' + (c.applied_at || '—') + ' by ' + (c.applied_by || '—') + ' on ' + (c.host || '—'));
  const pend = Array.isArray(j.pending_batches) ? j.pending_batches : [];
  if (pend.length) { console.log('Applied since ' + c.version + ' (next release):'); pend.forEach((p) => console.log('  batch ' + String(p.batch).padEnd(5) + ' ' + (p.name || '') + '  (' + String(p.applied_at || '').slice(0, 16).replace('T', ' ') + ')')); }
  console.log('Recent history:'); j.history.slice(-5).forEach((h) => console.log(line(h)));
} else if (cmd === 'history') {
  const j = load(); j.history.forEach((h) => console.log(line(h)));
} else if (cmd === 'detect') {
  console.log(JSON.stringify(detect(o), null, 2));
} else if (cmd === 'check') {
  if (!o.expect || !SEMVER.test(o.expect)) die('check needs --expect X.Y.Z');
  const j = load();
  if (j.current.version === o.expect) { console.log('OK: DBOps is ' + o.expect); process.exit(0); }
  console.log('MISMATCH: DBOps is ' + j.current.version + ', expected ' + o.expect); process.exit(1);
} else if (cmd === 'record') {
  for (const k of ['version', 'name', 'batches']) if (!o[k]) die('record needs --' + k);
  if (!SEMVER.test(o.version)) die('--version must be X.Y.Z');
  if (o.schema && !/^\d{3}$/.test(o.schema)) die('--schema must be 3 digits, e.g. 043');
  if (o.agent && !SEMVER.test(o.agent)) die('--agent must be X.Y.Z');
  const j = load();
  if (cmp(o.version, j.current.version) <= 0) die('refused: ' + o.version + ' is not higher than the current ' + j.current.version, 1);
  const c = {
    version: o.version, name: o.name, batch: String(o.batches).split(/[-,\s]+/).filter(Boolean).pop(),
    hub: o.version, web: o.version, agent: o.agent || j.current.agent || null, schema: o.schema || j.current.schema || null,
    applied_at: now(), applied_by: userInfo().username, host: hostname(),
  };
  const pend = Array.isArray(j.pending_batches) ? j.pending_batches : [];
  j.history.push({ version: c.version, name: c.name, batches: o.batches, schema: c.schema, agent: c.agent, applied_at: c.applied_at, notes: o.notes || null,
                   batch_list: pend.length ? pend : undefined });
  j.current = c;
  j.pending_batches = [];
  save(j);
  console.log('Recorded: DBOps ' + c.version + ' "' + c.name + '" (batches ' + o.batches + ')');
} else if (cmd === 'batch') {
  if (!o.add || !/^\d{1,4}[a-z]?$/.test(o.add)) die('batch needs --add <batch number>, e.g. --add 67');
  if (!o.name) die('batch needs --name');
  const j = load();
  const pend = Array.isArray(j.pending_batches) ? j.pending_batches : [];
  const seen = pend.some((p) => String(p.batch) === o.add) || String(j.current.batch) === o.add ||
               j.history.some((h) => Array.isArray(h.batch_list) && h.batch_list.some((p) => String(p.batch) === o.add));
  if (seen) die('refused: batch ' + o.add + ' is already noted', 1);
  pend.push({ batch: o.add, name: o.name, applied_at: now(), applied_by: userInfo().username });
  j.pending_batches = pend;
  save(j);
  console.log('Noted: batch ' + o.add + ' "' + o.name + '" (part of the release after ' + j.current.version + ')');
} else die('unknown command "' + cmd + '" (show | history | detect | check | record | batch)');
