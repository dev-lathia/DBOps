// The agent package's file list (services/install.js packageFileList), Batch 60 (D4a). Run: node --test test/install/package.test.mjs
// A throwaway agent source folder is built under the system temp folder; nothing connects anywhere (oracledb is stubbed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ORA = 'data:text/javascript,' + encodeURIComponent('export default { NUMBER: 2010, STRING: 2001, BIND_OUT: 3003, createPool: async () => ({}) };');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, n) { return s === 'oracledb' ? { url: ${JSON.stringify(ORA)}, shortCircuit: true } : n(s, c); }`), import.meta.url);

const SRC = fs.mkdtempSync(path.join(os.tmpdir(), 'dbops_pkg_'));
process.on('exit', () => fs.rmSync(SRC, { recursive: true, force: true }));
const put = (rel, body = '#\n') => { fs.mkdirSync(path.dirname(path.join(SRC, rel)), { recursive: true }); fs.writeFileSync(path.join(SRC, rel), body); };
put('dbops_agent.py', '__version__ = "1.23.0"\n');
for (const f of ['scripts/read_tablespaces.py', 'scripts/_sql.py', 'scripts/sql/tablespace_usage.sql', 'scripts/sql/tablespace_usage_datafile_only.sql',
  // never packaged: credentials and state, odd names, other file types, nested folders
  'db_credential.json', 'action_catalog.json', 'agent_credential', 'scripts/db_creds.json', 'scripts/Bad.py', 'scripts/sql/notes.md', 'scripts/sql/Upper.sql',
  'scripts/sql/x.sql.bak', 'scripts/sql/deeper/y.sql', 'sql/top_level.sql']) put(f);
process.env.DBOPS_AGENT_SRC = SRC;
process.env.DBOPS_PASSWORD = process.env.DBOPS_PASSWORD || 'test-fake-database';
console.error = () => {};
const SRV = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const install = await import(pathToFileURL(path.join(SRV, 'services', 'install.js')).href);

test('the package: dbops_agent.py, scripts/*.py and scripts/sql/*.sql — nothing else', () => {
  assert.deepEqual(install.packageFileList(), ['dbops_agent.py', 'scripts/_sql.py', 'scripts/read_tablespaces.py',
    'scripts/sql/tablespace_usage.sql', 'scripts/sql/tablespace_usage_datafile_only.sql']);
});
test('every packaged path is under scripts/ (or dbops_agent.py), so the updater already on a server installs it', () => {
  for (const f of install.packageFileList()) assert.ok(f === 'dbops_agent.py' || f.startsWith('scripts/'), f);
});
test('an agent source without scripts/sql still packages (an older agent tree)', () => {
  fs.rmSync(path.join(SRC, 'scripts', 'sql'), { recursive: true, force: true });
  assert.deepEqual(install.packageFileList(), ['dbops_agent.py', 'scripts/_sql.py', 'scripts/read_tablespaces.py']);
});
test('the agent version comes from dbops_agent.py', () => {
  assert.equal(install.latestAgentVersion(), '1.23.0');
});
