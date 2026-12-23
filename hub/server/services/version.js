// services/version.js — Batch 67: "what exactly is this DBOps?" for the About page and the startup check.
// Reads version/VERSION.json (written only by version/dbops-version.mjs) and version/RELEASE-NOTES.json next to the hub
// folder, the schema the migration runner recorded (DBOPS_SCHEMA_VERSION), and the agents' reported versions.
// Read-only: nothing here writes a file or a row.
import fs from 'node:fs';
import path from 'node:path';
import { HERE } from '../paths.js';
import { getPool } from '../db/pool.js';
import { MIN_AGENT_VERSION, MIN_SCHEMA } from '../config/constants.js';
import { agentStatuses, latestAgentVersion } from './install.js';
import * as verRepo from '../db/repositories/ver.js';

const VERSION_DIR = path.resolve(HERE, '..', 'version');   // <hub>/version, worked out from this file's place (no fixed path)
const SEMVER = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function cmpVersion(a, b) {
  const x = SEMVER.exec(String(a || '')), y = SEMVER.exec(String(b || ''));
  if (!x || !y) return null;
  for (let i = 1; i <= 3; i++) { const d = Number(x[i]) - Number(y[i]); if (d) return d; }
  return 0;
}
function readJson(name) {
  try { return JSON.parse(fs.readFileSync(path.join(VERSION_DIR, name), 'utf8')); } catch (_) { return null; }
}
export async function schemaState() {
  const conn = await (await getPool()).getConnection();
  try {
    const rows = await verRepo.schemaVersionRows(conn);
    const newest = verRepo.newestNumber(rows);
    return { newest, required: MIN_SCHEMA, ok: newest != null && newest >= MIN_SCHEMA, recorded: rows.length, last: rows.length ? rows[rows.length - 1] : null };
  } catch (e) {
    const missing = /ORA-00942/.test(String(e && e.message));
    return { newest: null, required: MIN_SCHEMA, ok: false, recorded: 0, error: missing ? 'DBOPS_SCHEMA_VERSION not found (migration 043 / the runner not applied?)' : String(e && e.message).slice(0, 200) };
  } finally { conn.release(); }
}
// Everything the About page shows. Agents: one row per server with its reported version; below MIN_AGENT_VERSION = must update.
export async function versionInfo() {
  const v = readJson('VERSION.json');
  const notes = readJson('RELEASE-NOTES.json') || {};
  const schema = await schemaState();
  let agents = [];
  try {
    const st = await agentStatuses();
    agents = Object.entries(st).map(([serverId, a]) => ({
      server_id: Number(serverId), version: a.version || null, status: a.status || null, last_heartbeat_at: a.last_heartbeat_at || null,
      update_available: !!a.update_available,
      must_update: !!(a.version && cmpVersion(a.version, MIN_AGENT_VERSION) != null && cmpVersion(a.version, MIN_AGENT_VERSION) < 0),
    }));
  } catch (_) { agents = []; }
  const warnings = [];
  if (!v) warnings.push('version/VERSION.json is missing next to the hub (Batch 31c installs it).');
  if (!schema.ok) warnings.push(schema.error || ('The database schema is ' + (schema.newest || 'unknown') + '; this hub needs ' + MIN_SCHEMA + ' or newer. Run database/dbops_migrate.sh.'));
  const behind = agents.filter((a) => a.must_update).length;
  if (behind) warnings.push(behind + (behind > 1 ? ' agents are' : ' agent is') + ' older than ' + MIN_AGENT_VERSION + ' and must be updated.');
  return {
    product: 'DBOps',
    current: v ? v.current : null,
    pending_batches: v && Array.isArray(v.pending_batches) ? v.pending_batches : [],
    history: v && Array.isArray(v.history) ? v.history : [],
    rule: v ? v.rule || null : null,
    notes,
    schema,
    agents: { latest: latestAgentVersion(), min: MIN_AGENT_VERSION, list: agents },
    warnings,
  };
}
// Called once at startup: a loud, clear log line instead of strange errors later. The hub keeps running (the About page shows it too).
export async function startupVersionCheck(log = console) {
  try {
    const i = await versionInfo();
    const cur = i.current ? i.current.version : 'unknown';
    log.log('[version] DBOps ' + cur + ' · schema ' + (i.schema.newest || '?') + ' (needs ' + MIN_SCHEMA + ') · agent package ' + (i.agents.latest || '?'));
    for (const w of i.warnings) log.error('[version] WARNING: ' + w);
  } catch (e) { log.error('[version] check failed: ' + (e && e.message)); }
}
