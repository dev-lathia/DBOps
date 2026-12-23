// services/dgGroups.js — Batch 72 (E10): stored Data Guard groups. After every Data Guard read the hub records what Oracle reported
// (DBID + DB_NAME = the group; V$DATAGUARD_CONFIG = its members; V$DATABASE = the reporting member's own role) and notices role
// changes (switchover / failover) by comparing a member's own report with the stored one. Read by the Data Guard tab (groupDoc).
// Best effort: a failure here never breaks the read that triggered it. Before migration 049 it does nothing.
import { getPool } from '../db/pool.js';
import * as dgRepo from '../db/repositories/dg.js';
import { diffMembers, groupChecks, membersFromRead } from '../lib/dgChecks.js';

export async function recordDgRead(dbId, data) {
  const f = data && data.facts;
  const dbid = f && /^\d{1,20}$/.test(String(f.dbid || '')) ? Number(f.dbid) : null;
  if (!dbid || !f.db_name) return null;
  const conn = await (await getPool()).getConnection();
  try {
    const byU = await dgRepo.databasesByUniqueName(conn);
    const { groupId } = await dgRepo.ensureGroup(conn, dbid, String(f.db_name).toUpperCase().slice(0, 30));
    const stored = await dgRepo.groupMembers(conn, groupId);
    const incoming = membersFromRead(data, byU);
    const { changes } = diffMembers(stored, incoming);
    const storedBy = new Map(stored.map((m) => [m.db_unique_name, m]));
    const changed = new Set(changes.map((c) => c.member.db_unique_name));
    for (const m of incoming) {
      const s = storedBy.get(m.db_unique_name);
      if (!s) await dgRepo.insertMember(conn, groupId, m);
      // a member's own report is authoritative; another member's view of it only fills an empty role
      else await dgRepo.updateMember(conn, groupId, { ...m, role: m.self ? m.role : (s.role ? null : m.role) }, changed.has(m.db_unique_name));
    }
    for (const ch of changes) await dgRepo.insertRoleChange(conn, groupId, ch.member, ch.old_role, ch.new_role);
    await conn.commit();
    return { group_id: groupId, role_changes: changes.length };
  } catch (e) {
    try { await conn.rollback(); } catch (_) { /* ignore */ }
    if (!/ORA-00942/.test(String(e && e.message))) console.error('[dg-groups] record:', e && e.message);
    return null;
  } finally { conn.release(); }
}
// The stored group of a database for the Data Guard tab: members, checks, last role changes. null when not known yet.
export async function groupDoc(dbId) {
  const conn = await (await getPool()).getConnection();
  try {
    const g = await dgRepo.groupOfDatabase(conn, Number(dbId));
    if (!g) return null;
    const members = await dgRepo.groupMembers(conn, g.group_id);
    return { ...g, members, checks: groupChecks(members), role_changes: await dgRepo.recentRoleChanges(conn, g.group_id) };
  } catch (e) {
    if (!/ORA-00942/.test(String(e && e.message))) console.error('[dg-groups] doc:', e && e.message);
    return null;
  } finally { conn.release(); }
}
