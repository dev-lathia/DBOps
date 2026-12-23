// lib/alertPlan.js — the alert lifecycle DECISION, as pure functions (Batch 54). No database, no clock: services/alertLifecycle.js
// feeds it the open rows, the recently resolved rows, the live alerts and what was evaluated, and writes what it returns.
// Unit tests: test/alerts/lifecycle.test.mjs.
export const SEV_RANK = { crit: 0, warn: 1, info: 2 };
export const worseSev = (a, b) => ((SEV_RANK[a] ?? 9) <= (SEV_RANK[b] ?? 9) ? a : b);
// which check (family) produces each kind; a family that did not run holds its alerts
export const KIND_FAMILY = {
  no_data: 'db', db_down: 'db', db_crit: 'db', db_warn: 'db', config_gap: 'db', stale: 'db',
  tablespace: 'tablespace',
  fra: 'arch', archiver_stuck: 'arch', archive_dest: 'arch', noarchivelog: 'arch', redo_switch: 'arch',
  backup_failed: 'backup', no_backup: 'backup', backup_stale: 'backup', archbackup_stale: 'backup',
  server_offline: 'server', disk: 'server', cpu: 'server', mem: 'server',
  db_account: 'account', db_rotation: 'rotation',
  block_corruption: 'corruption',   // Batch 78
  forecast: 'forecast', dbops_health: 'dbops',   // Batch 79
  atp_access: 'atp',   // Batch 85: ATP wallet expiry, the DBOps account on an ATP
  atp_load: 'atpload', atp_storage: 'atpload', atp_finding: 'atpcheck',   // Batch 86: from the stored ATP samples / the kept ATP findings
};
// kinds that mean "we cannot see this target right now": the target's OTHER alerts are held while one of these is open
export const BLIND_KINDS = new Set(['server_offline', 'db_down', 'no_data', 'stale']);
const ent = (type, id) => type + ':' + id;
const entOf = (a) => (a.entity_type && a.entity_id != null ? ent(a.entity_type, a.entity_id) : null);

// The stable identity of a live alert (set by services/alerts.js), and its target.
export function identify(a) {
  const et = a.db_id != null ? 'DATABASE' : a.server_id != null ? 'SERVER' : 'OTHER';
  const eid = a.db_id != null ? a.db_id : a.server_id != null ? a.server_id : null;
  return { ...a, entity_type: et, entity_id: eid };
}

// plan({ open, recent, live, evaluated, known }) -> what to write.
//   open:      open rows (alrRepo.listOpen)            recent: rows resolved within the re-open window, newest first
//   live:      alerts evaluated now, each with .key     evaluated: Set of families that ran
//   known:     { DATABASE: Set(ids), SERVER: Set(ids) } of registered targets (only trusted for families that ran)
// Returns { insert: [a], reopen: [{ id, a, peak }], touch: [{ id, a, peak }], clearing: [id], resolve: [id],
//           removed: [id], held: [id] } — every open row ends up in exactly one of touch / clearing / resolve / removed / held.
export function plan({ open, recent, live, evaluated, known }) {
  const liveByKey = new Map();
  for (const a0 of live) { const a = identify(a0); const p = liveByKey.get(a.key); if (!p || SEV_RANK[a.sev] < SEV_RANK[p.sev]) liveByKey.set(a.key, a); }
  const blind = new Set([...liveByKey.values()].filter((a) => BLIND_KINDS.has(a.kind)).map(entOf).filter(Boolean));
  const openByKey = new Map(open.map((r) => [r.key, r]));
  const recentByKey = new Map(); for (const r of recent || []) if (!recentByKey.has(r.key)) recentByKey.set(r.key, r);
  const out = { insert: [], reopen: [], touch: [], clearing: [], resolve: [], removed: [], held: [] };
  for (const a of liveByKey.values()) {
    const o = openByKey.get(a.key);
    if (o) out.touch.push({ id: o.id, a, peak: worseSev(o.peak_sev, a.sev) });
    else if (recentByKey.has(a.key)) { const r = recentByKey.get(a.key); out.reopen.push({ id: r.id, a, peak: worseSev(r.peak_sev, a.sev) }); }
    else out.insert.push(a);
  }
  for (const r of open) {
    if (liveByKey.has(r.key)) continue;
    const fam = KIND_FAMILY[r.kind];
    if (!fam || !evaluated.has(fam)) { out.held.push(r.id); continue; }
    const k = known && known[r.entity_type];
    if (k && r.entity_id != null && !k.has(r.entity_id)) { out.removed.push(r.id); continue; }
    if (!BLIND_KINDS.has(r.kind) && blind.has(ent(r.entity_type, r.entity_id))) { out.held.push(r.id); continue; }
    if (r.clear_since) out.resolve.push(r.id); else out.clearing.push(r.id);
  }
  return out;
}
