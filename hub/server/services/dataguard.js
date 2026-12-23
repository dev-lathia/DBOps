// services/dataguard.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Data Guard group: primary + standbys, lag / gap tones, a short cache.
import { getPool } from '../db/pool.js';
import { DG_GAP_CRIT, DG_GAP_WARN, DG_GROUP_CACHE_MS, DG_LAG_CRIT_S, DG_LAG_WARN_S } from '../config/constants.js';
import { emitNotification } from './notifications.js';
import { assertDbScope, readDataGuard } from './reads.js';
import * as metRepo from '../db/repositories/met.js';   // D3c3: repository
import * as regRepo from '../db/repositories/reg.js';   // D3c3: repository
import * as dgRepo from '../db/repositories/dg.js';     // Batch 72
import * as secRepo from '../db/repositories/sec.js';   // Batch 72: the dbops-scheduler identity for the daily refresh
import { groupDoc } from './dgGroups.js';                 // Batch 72
import { readiness } from '../lib/dgChecks.js';           // Batch 72

export function dgGapTone(g) { return g == null ? 'unknown' : g <= 1 ? 'ok' : g > DG_GAP_CRIT ? 'crit' : 'warn'; }
export function dgLagTone(s) { return s == null ? 'unknown' : s >= DG_LAG_CRIT_S ? 'crit' : s >= DG_LAG_WARN_S ? 'warn' : 'ok'; }
export function dgWorst(...t) { const r = { ok: 0, unknown: 0, warn: 1, crit: 2 }; return t.reduce((a, b) => (r[b] || 0) > (r[a] || 0) ? b : a, 'unknown'); }
// Per-standby status line parts (v5): TRANSPORT ISSUE / TRANS GAP / APPLY STOPPED / APPLY GAP / OK
export function dgStatusParts(sb) {
  const parts = []; let crit = false; let warn = false;
  const mounted = sb.open_mode && /MOUNTED/i.test(String(sb.open_mode));
  const stale = sb.age_h != null && sb.age_h > 1;   // telemetry older than 1h -> the standby agent may be down
  if (sb.waiting) { parts.push('CONNECTING...'); crit = true; }
  else {
    // Transport not ACTIVE is an issue ONLY when the standby is actually open. On a MOUNTED (recovering)
    // standby, transport can legitimately be DEFERRED/idle — flag it, but not as critical.
    if (sb.transport_state && sb.transport_state !== 'ACTIVE') { parts.push('TRANSPORT ' + sb.transport_state); if (!mounted) crit = true; else warn = true; }
    if (sb.transport_gap != null && sb.transport_gap > DG_GAP_CRIT) { parts.push('TRANS GAP'); crit = true; }
    // Apply stopped is EXPECTED on a MOUNTED standby (recovery is paused by design) — not critical.
    if (sb.mrp_state === 'stopped') { parts.push('APPLY STOPPED'); if (!mounted) crit = true; else warn = true; }
    if (sb.apply_gap != null && sb.apply_gap > DG_GAP_CRIT) { parts.push('APPLY GAP'); crit = true; }
    if (stale) parts.push('STALE ' + Math.round(sb.age_h) + 'h');
  }
  if (!parts.length) parts.push('OK');
  let tone = crit ? 'crit' : warn ? 'warn' : (stale ? 'warn' : (sb.transport_gap != null && sb.transport_gap > 1 ? 'warn' : sb.apply_gap != null && sb.apply_gap > 1 ? 'warn' : 'ok'));
  return { parts, crit, tone };
}
// Resolve a destination (db_unique_name / destination) to a registry db row, via LIVE db_unique_name.
export async function dgResolveSibling(conn, anchorId, dest) {
  const keys = [dest.db_unique_name, dest.destination].map((x) => String(x || '').toUpperCase()).filter(Boolean);
  if (!keys.length) return null;
  return await regRepo.dgSibling(conn, anchorId, keys[0], keys[1] || keys[0]);   // D3c3 (an object since Batch 58)
}
// Given a standby's live facts, find the registered PRIMARY of its DR group so the group view can be
// re-anchored on the primary (archives/seq/DR_ALERT_HISTORY live there, not on a MOUNTED standby).
// Strategy (cheap, no cross-host agent dependency): the primary shares the standby's Oracle DB_NAME and has
// role PRIMARY. If the agent also reports primary_unique_name (broker-resolved), we prefer an exact match.
// Returns a db id, or null when no single primary can be determined.
export async function dgFindPrimary(conn, stbyDbId) {
  try {
    // The standby's primary is the registered LOCAL DB that shares its SID (or DB_NAME) with a PRIMARY role.
    // Purely registry-based (no cross-host agent dependency).
    const me = await regRepo.dbNameSidRole(conn, stbyDbId);   // D3c3
    if (!me) return null;
    const { dbName: dbn, sid, role } = me;
    if (!/STANDBY/i.test(String(role || ''))) return null;
    // Fetch all LOCAL primaries, then match in JS (avoids bind-in-conditional pitfalls in Oracle).
    const pris = await regRepo.localPrimaries(conn);
    const matches = pris.filter((r) =>
      (r.id !== stbyDbId) &&
      ((sid != null && String(r.sid).toUpperCase() === String(sid).toUpperCase()) ||
       (dbn != null && String(r.dbName).toUpperCase() === String(dbn).toUpperCase())));
    return matches.length === 1 ? matches[0].id : null;
  } catch (_) { return null; }
}
// Cache of the last composed DR-group document per db, so a NON-FRESH dggroup open returns instantly
// (the structure + last data) while a fresh recompose updates it in the background. Stale-while-revalidate.
export const DG_GROUP_CACHE = new Map();   // dbId -> { at: ms, doc }
export function dgGroupCacheGet(id) {
  const e = DG_GROUP_CACHE.get(Number(id));
  if (e && Date.now() - e.at < DG_GROUP_CACHE_MS) return e.doc;
  return null;
}
export function dgGroupCacheSet(id, doc) {
  DG_GROUP_CACHE.set(Number(id), { at: Date.now(), doc });
  if (DG_GROUP_CACHE.size > 200) {   // bounded: drop the oldest
    const oldest = [...DG_GROUP_CACHE.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) DG_GROUP_CACHE.delete(oldest[0]);
  }
}
export async function readDgGroup(id, user, opts) {
  await assertDbScope(id, user);
  const anchorId = Number(id);
  // Non-fresh open with a recent cached group: return it instantly (fast tab open / DB switch).
  if (!opts || !opts.fresh) {
    const cached = dgGroupCacheGet(anchorId);
    if (cached) return { data: cached, cached: true };
  }
  const conn = await (await getPool()).getConnection();
  let group = null;
  try {
    // Anchor live DG. Fresh so the group is current.
    let anchor = await readDataGuard(anchorId, user, Object.assign({}, opts, { fresh: true }));
    let ad = anchor.data || {};
    if (!ad.configured) return { data: { configured: false, reason: 'not configured', anchor_db: anchorId } };
    // A DR group is identified by its Data Guard configuration, NOT by which member you clicked.
    // If the anchor is a STANDBY, the group facts (current seq, archives, DR_ALERT_HISTORY) live on the
    // PRIMARY — so re-anchor on the primary and show the same group. The user still sees "you opened the
    // standby" via the viewedDb marker below.
    let viewedDb = null;
    if (ad.is_standby && ad.facts) {
      let primaryId = await dgFindPrimary(conn, anchorId);
      if (!primaryId) {   // Batch 72: the stored group knows the primary even when the registry guess can't
        const sg = await groupDoc(anchorId);
        const p = sg && sg.members.find((m) => String(m.role || '').toUpperCase() === 'PRIMARY' && m.database_id && m.database_id !== anchorId);
        if (p) primaryId = p.database_id;
      }
      if (primaryId && primaryId !== anchorId) {
        viewedDb = { db_id: anchorId, db_unique_name: ad.facts.db_unique_name, open_mode: ad.facts.open_mode, role: ad.facts.role };
        try {
          anchor = await readDataGuard(primaryId, user, Object.assign({}, opts, { fresh: true }));
          ad = anchor.data || {};
          if (ad.configured) {
            // carry the primary's db_id into the composed primary block
            ad._primary_db_id = primaryId;
          }
        } catch (_) {}
      }
    }
    const primaryDbId = (ad._primary_db_id || anchorId);
    const primary = {
      db_id: primaryDbId, name: ad.facts && ad.facts.db_unique_name, role: (ad.facts && ad.facts.role) || 'unknown',
      open_mode: ad.facts && ad.facts.open_mode, seq: (ad.primary_seq && ad.primary_seq[0] && ad.primary_seq[0].sequence) || null,
      protection: ad.facts && ad.facts.protection_mode, switchover: ad.facts && ad.facts.switchover_status,
      broker: ad.facts && ad.facts.broker, recent: (ad.recent_archives || []).slice(), // latest-first (agent returns DESC, like the DR monitor TUI)
      warnings: ad.warnings || [],
    };
    // Resolve + read each destination's sibling (the standby). Cap at 4 (v5 grid is 2x2).
    const dests = (ad.destinations || []).slice(0, 4);
    const standbys = []; const drift = [];
    for (const dest of dests) {
      let sib = await dgResolveSibling(conn, primaryDbId, dest);
      if (!sib) {   // Batch 72: a destination written as a TNS alias: the stored group may know the member's registered database
        try {
          const sg = await groupDoc(primaryDbId);
          const m = sg && sg.members.find((x) => x.database_id && x.database_id !== primaryDbId && [dest.db_unique_name, dest.destination].map((v) => String(v || '').toUpperCase()).includes(x.db_unique_name));
          if (m) sib = await dgResolveSibling(conn, primaryDbId, { db_unique_name: m.db_unique_name });
        } catch (_) { /* keep unresolved */ }
      }
      if (!sib) {
        standbys.push({ name: dest.db_unique_name || dest.destination, resolved: false, dest_status: dest.status, tone: 'unknown', status: ['UNRESOLVED'],
          error: 'no registered database matches this destination (db_unique_name ' + (dest.db_unique_name || dest.destination) + ')' });
        continue;
      }
      // Role drift: live role (cur) vs registry role (reg)
      const liveRole = String(sib.liveRole || '').toUpperCase();
      let sibDrift = null;
      try {
        const regRole = String((await regRepo.registeredRole(conn, sib.id)) || '').toUpperCase();
        const isStby = /STANDBY/.test(liveRole), isPri = liveRole === 'PRIMARY';
        const regStby = /STANDBY/.test(regRole), regPri = regRole === 'PRIMARY';
        if ((isStby !== regStby) || (isPri !== regPri)) sibDrift = { from: regRole || 'UNKNOWN', to: liveRole || 'UNKNOWN' };
      } catch (_) {}
      // Read the sibling's live DG (standby side).
      let sb = { resolved: true, name: sib.name, db_unique_name: sib.dbUniqueName, db_id: sib.id, role: liveRole || 'unknown',
        open_mode: sib.openMode, status: sib.status, age_h: sib.ageSecs != null ? Math.round(sib.ageSecs * 10) / 10 : null, drift: sibDrift };
      if (sibDrift) drift.push({ db_id: sib.id, name: sib.name, ...sibDrift });
      try {
        const r = await readDataGuard(sib.id, user, Object.assign({}, opts, { fresh: true }));
        const sd = r.data || {};
        const st = sd.standby || {};
        sb.received_seq = st.received_seq; sb.applied_seq = st.applied_seq; sb.apply_gap = st.apply_gap;
        sb.transport_lag_s = st.transport_lag_s; sb.apply_lag_s = st.apply_lag_s;
        sb.lag_age_s = st.lag_age_s; sb.datum_age_s = st.datum_age_s;   // agent >= 1.20.0: freshness of the lag values
        sb.mrp_state = st.mrp_state; sb.mrp = st.mrp; sb.rfs_count = st.rfs_count;
        sb._facts = sd.facts || null; sb._redo = sd.redo_logs || null;   // Batch 72: for the switchover readiness below
        sb.dest_status = dest.status; sb.waiting = !(st.received_seq);
        sb.transport_state = dest.status === 'VALID' ? 'ACTIVE' : (dest.status || 'UNKNOWN');
        // transport gap = primary seq - standby received seq (v5)
        sb.transport_gap = (primary.seq != null && st.received_seq != null) ? primary.seq - st.received_seq : null;
      } catch (e) {
        sb.read_error = String(e.message).split('\n')[0].slice(0, 200); sb.waiting = true;
      }
      const sp = dgStatusParts(sb); sb.status = sp.parts; sb.crit = sp.crit; sb.tone = sp.tone;
      standbys.push(sb);
    }
    // Recent logs with per-standby propagation (v5 widget): APPLIED / RECVD / MISSING
    const recent_logs = (primary.recent || []).map((lg) => {
      const per = {};
      for (const sb of standbys) {
        if (sb.received_seq == null) per[sb.name] = 'unknown';
        else if (lg.seq <= (sb.applied_seq != null ? sb.applied_seq : 0)) per[sb.name] = 'applied';
        else if (lg.seq <= sb.received_seq) per[sb.name] = 'recvd';
        else per[sb.name] = 'missing';
      }
      return { seq: lg.seq, at: lg.at, name: lg.name || null, per };
    });
    // Overall group tone = worst of standbys + primary dest tones
    const overall = dgWorst(...standbys.map((s) => s.tone || 'unknown'));
    // Record drift (transition + notification) — best effort, never breaks the read.
    for (const d of drift) {
      try {
        await metRepo.insertDgRoleTransition(conn, { databaseId: d.db_id, name: d.name, from: d.from, to: d.to });   // D3c3
        await conn.commit();
      } catch (_) {}
      try {
        await emitNotification(conn, { severity: 'warn', category: 'dataguard', title: 'DR role change: ' + d.name,
          message: 'Live role is now ' + d.to + ' (registry said ' + d.from + '). The DR group view has been recomposed.',
          databaseId: d.db_id, actorUserId: (user && user.id) || null,
          dedupeKey: 'dgrole:' + d.db_id + ':' + d.to, dedupeSecs: 3600 });
        await conn.commit();
      } catch (_) {}
    }
    // Batch 72: "ready to switch over?" per standby (read-only facts) + the stored group (members, checks, role changes)
    const ready = standbys.filter((s) => s.resolved).map((s) => readiness({ facts: ad.facts, redo_logs: ad.redo_logs },
      { name: s.name, facts: s._facts, redo_logs: s._redo, apply_lag_s: s.apply_lag_s, apply_gap: s.apply_gap, transport_gap: s.transport_gap, mrp_state: s.mrp_state },
      { lagS: DG_LAG_WARN_S, gap: DG_GAP_WARN }));
    for (const s of standbys) { delete s._facts; delete s._redo; }
    const stored = await groupDoc(primaryDbId);
    group = { configured: true, primary, standbys, recent_logs, overall, viewed_db: viewedDb, readiness: ready, stored_group: stored,
      history: ad.history || null,   // the primary's DR_ALERT_HISTORY (archives/seq/history live on the primary, not a standby)
      role_drift: drift.length ? drift : null,
      thresholds: { lag_warn_s: DG_LAG_WARN_S, lag_crit_s: DG_LAG_CRIT_S, gap_warn: DG_GAP_WARN, gap_crit: DG_GAP_CRIT },
      collected_at: new Date().toISOString() };
  } finally { conn.release(); }
  if (group) dgGroupCacheSet(anchorId, group);
  return { data: group };
}

// Batch 72 (E10): refresh every Data Guard group once a day (and 10 minutes after the hub starts), so the stored groups and role
// changes stay current even when nobody opens the Data Guard tab. Runs as the dbops-scheduler identity, one database at a time.
const DG_SWEEP_MS = 24 * 3600 * 1000;
let dgSweepRunning = false;
export async function dgGroupSweep() {
  if (dgSweepRunning) return { skipped: true };
  dgSweepRunning = true; let done = 0, failed = 0;
  try {
    const conn = await (await getPool()).getConnection();
    let ids = [], sched = null;
    try { ids = await dgRepo.dgConfiguredDatabases(conn); const a = await secRepo.schedulerAccount(conn); if (a) sched = { id: a.id, userId: a.id, name: a.name, username: a.name, envs: ['ALL'], perms: [], roles: [] }; }
    finally { conn.release(); }
    if (!sched) return { skipped: true, reason: 'no dbops-scheduler identity' };
    for (const id of ids) {
      try { await readDataGuard(id, sched, { fresh: true }); done++; } catch (_) { failed++; }
      await new Promise((r) => setTimeout(r, 2000));
    }
    return { done, failed };
  } catch (e) { if (!/ORA-00942/.test(String(e && e.message))) console.error('[dg-groups] sweep:', e && e.message); return { error: true }; }
  finally { dgSweepRunning = false; }
}
export function startDgGroupSweep() {
  setTimeout(() => { dgGroupSweep().catch(() => {}); setInterval(() => { dgGroupSweep().catch(() => {}); }, DG_SWEEP_MS).unref(); }, 10 * 60 * 1000).unref();
}
