// lib/dgChecks.js — Batch 72 (E10): pure Data Guard judgements, unit-tested (test/alerts/dgChecks.test.mjs). No database.
//   mergeMembers   — combine what one database's Data Guard read reports with the stored members
//   groupChecks    — two primaries, members DBOps doesn't monitor, a standby whose primary isn't monitored
//   readiness      — "ready to switch over?" for each standby, from facts Oracle reports (read-only)

const U = (v) => (v == null || v === '' ? null : String(v).toUpperCase());
const isPrimary = (r) => U(r) === 'PRIMARY';
const isStandby = (r) => /STANDBY/.test(U(r) || '');

// read = the agent's read_dataguard result (facts, dg_config). byUnique = registered databases by live unique name.
// Returns the members to store: { db_unique_name, database_id, role (only when known), parent }. The reporting database's own role
// comes from V$DATABASE (authoritative); other members keep their DEST_ROLE from V$DATAGUARD_CONFIG (12c+) as a hint.
export function membersFromRead(read, byUnique) {
  const f = (read && read.facts) || {};
  const self = U(f.db_unique_name);
  const out = new Map();
  for (const m of (read && read.dg_config) || []) {
    const u = U(m.db_unique_name); if (!u) continue;
    const parent = U(m.parent); const reg = byUnique[u];
    out.set(u, { db_unique_name: u, database_id: reg ? reg.id : null, role: U(m.dest_role) || null, parent: parent && parent !== 'NONE' ? parent : null, self: false });
  }
  if (self) {
    const reg = byUnique[self]; const prev = out.get(self) || { db_unique_name: self, parent: null };
    out.set(self, { ...prev, database_id: reg ? reg.id : prev.database_id || null, role: U(f.role) || prev.role || null, self: true });
    const pri = U(f.primary_db_unique_name);
    if (isStandby(f.role) && pri && !out.has(pri)) out.set(pri, { db_unique_name: pri, database_id: byUnique[pri] ? byUnique[pri].id : null, role: 'PRIMARY', parent: null, self: false });
  }
  return [...out.values()];
}
// Compare with what is stored: which members are new, which reported a different role for THEMSELVES (a switchover / failover).
export function diffMembers(stored, incoming) {
  const by = new Map((stored || []).map((m) => [m.db_unique_name, m]));
  const changes = [];
  for (const m of incoming) {
    const s = by.get(m.db_unique_name);
    if (s && m.self && s.role && m.role && U(s.role) !== U(m.role)) changes.push({ member: m, old_role: s.role, new_role: m.role });
  }
  return { added: incoming.filter((m) => !by.has(m.db_unique_name)), changes };
}
export function groupChecks(members) {
  const checks = [];
  const pris = members.filter((m) => isPrimary(m.role));
  if (pris.length > 1) checks.push({ level: 'crit', kind: 'two_primaries', msg: `Two primaries in one Data Guard group: ${pris.map((m) => m.db_unique_name).join(', ')}` });
  for (const m of members.filter((x) => x.database_id == null)) checks.push({ level: 'info', kind: 'unregistered', member: m.db_unique_name, msg: `${m.db_unique_name} is in this Data Guard group but not registered in DBOps — add it to monitor it` });
  const known = new Set(members.filter((m) => m.database_id != null).map((m) => m.db_unique_name));
  for (const m of members.filter((x) => isStandby(x.role) && x.parent && !known.has(x.parent))) checks.push({ level: 'warn', kind: 'primary_unmonitored', member: m.db_unique_name, msg: `${m.db_unique_name} receives redo from ${m.parent}, which DBOps doesn't monitor` });
  return checks;
}
// primary = { facts, redo_logs }; standby = { name, facts, redo_logs, apply_lag_s, apply_gap, transport_gap, mrp_state }.
// Each item: { check, ok: true | false | null (unknown), detail }.
export function readiness(primary, standby, limits = { lagS: 300, gap: 3 }) {
  const pf = (primary && primary.facts) || {}; const sf = (standby && standby.facts) || {};
  const items = [];
  const add = (check, ok, detail) => items.push({ check, ok, detail });
  const ss = U(sf.switchover_status);
  add('Standby switchover status', ss == null ? null : /TO PRIMARY|SESSIONS ACTIVE/.test(ss), ss || 'not reported');
  const ps = U(pf.switchover_status);
  add('Primary switchover status', ps == null ? null : /TO STANDBY|SESSIONS ACTIVE/.test(ps), ps || 'not reported');
  const lag = standby ? standby.apply_lag_s : null;
  add('Apply lag', lag == null ? null : lag < limits.lagS, lag == null ? 'unknown' : lag + ' s');
  const gap = standby ? (standby.apply_gap != null ? standby.apply_gap : standby.transport_gap) : null;
  add('Archive gap', gap == null ? null : gap <= 1, gap == null ? 'unknown' : gap + ' log(s)');
  const mrp = standby ? standby.mrp_state : null;
  add('Redo apply running', mrp == null ? null : mrp !== 'stopped', mrp || 'unknown');
  const fl = U(pf.force_logging);
  add('Force logging on the primary', fl == null ? null : fl === 'YES', fl || 'not reported');
  const fb = U(sf.flashback_on);
  add('Flashback on the standby (fast reinstate)', fb == null ? null : fb === 'YES', fb || 'not reported');
  const rl = (standby && standby.redo_logs) || [];
  if (!rl.length) add('Standby redo logs', null, 'not reported');
  else {
    const short = rl.filter((t) => t.online_groups != null && (t.standby_logs || 0) < t.online_groups + 1);
    add('Standby redo logs (online groups + 1 per thread)', short.length === 0, rl.map((t) => `thread ${t.thread}: ${t.standby_logs || 0} for ${t.online_groups} online`).join('; '));
  }
  const known = items.filter((i) => i.ok !== null);
  const verdict = known.some((i) => i.ok === false) ? 'not_ready' : known.length === items.length ? 'ready' : 'unknown';
  return { standby: standby ? standby.name : null, verdict, items };
}
