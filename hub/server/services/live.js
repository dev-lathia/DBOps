// services/live.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// readLive: the one entry point the API uses for a database tab's live data (dispatches to reads / Data Guard).
import { httpErr } from '../lib/util.js';
import { READ_KINDS } from '../config/constants.js';
import { readAlertHistory, readDataGuard, readDowntime, readLogicalBackups, readRelations, runRead } from './reads.js';
import { readDgGroup } from './dataguard.js';

export async function readLive(kind, databaseId, user, opts = {}) {
  const name = READ_KINDS[kind];
  if (!name) throw httpErr('unknown read kind: ' + kind, 400);
  const id = Number(databaseId);
  if (!Number.isInteger(id) || id <= 0) throw httpErr('database_id required', 400);
  if (kind === 'logicalbackups') return readLogicalBackups(id, user, opts);
  if (kind === 'alerthistory') return readAlertHistory(id, user, opts);
  if (kind === 'downtime') return readDowntime(id, user, opts);
  if (kind === 'dataguard') return readDataGuard(id, user, opts);
  if (kind === 'dggroup') return readDgGroup(id, user, opts);
  if (kind === 'relations') return readRelations(id, user, opts);
  return runRead(name, { type: 'DATABASE', id, pdbId: opts.pdbId || null, params: opts.params || null }, user, opts);
}
