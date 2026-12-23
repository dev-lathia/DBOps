// services/dataguard.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Data Guard group: primary + standbys, lag / gap tones, a short cache.
import { getPool } from '../db/pool.js';
import { DG_GAP_CRIT, DG_GAP_WARN, DG_GROUP_CACHE_MS, DG_LAG_CRIT_S, DG_LAG_WARN_S } from '../config/constants.js';
import { emitNotification } from './notifications.js';
import { assertDbScope, readDataGuard } from './reads.js';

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
  const r = await conn.execute(
    `SELECT d.id, d.db_name, d.sid, d.server_id, d.environment, c.db_unique_name, c.db_role, c.open_mode, c.status,
            c.collected_at, (SYSDATE - CAST(c.collected_at AS DATE)) * 86400 AS age_h
     FROM dbops_admin.reg_databases d
     JOIN dbops_admin.cur_db_status c ON c.db_id = d.id
     WHERE d.id <> :aid AND UPPER(NVL(c.db_unique_name, '')) IN (:k1, :k2)`,
    { aid: anchorId, k1: keys[0], k2: keys[1] || keys[0] });
  const row = r.rows[0] || null;
  return row || null;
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
    const me = (await conn.execute(`SELECT db_name, sid, role FROM dbops_admin.reg_databases WHERE id = :me`, { me: stbyDbId })).rows;
    if (!me || me.length === 0) return null;
    const [dbn, sid, role] = me[0];   // SELECT db_name, sid, role
    if (!/STANDBY/i.test(String(role || ''))) return null;
    // Fetch all LOCAL primaries, then match in JS (avoids bind-in-conditional pitfalls in Oracle).
    const pris = (await conn.execute(`SELECT id, db_name, sid FROM dbops_admin.reg_databases WHERE db_type = 'LOCAL' AND upper(role) LIKE '%PRIMARY%'`)).rows;
    const matches = (pris || []).filter((r) =>
      (r[0] !== stbyDbId) &&
      ((sid != null && String(r[2]).toUpperCase() === String(sid).toUpperCase()) ||
       (dbn != null && String(r[1]).toUpperCase() === String(dbn).toUpperCase())));
    return matches.length === 1 ? matches[0][0] : null;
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
      const primaryId = await dgFindPrimary(conn, anchorId);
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
      const sib = await dgResolveSibling(conn, primaryDbId, dest);
      if (!sib) {
        standbys.push({ name: dest.db_unique_name || dest.destination, resolved: false, dest_status: dest.status, tone: 'unknown', status: ['UNRESOLVED'],
          error: 'no registered database matches this destination (db_unique_name ' + (dest.db_unique_name || dest.destination) + ')' });
        continue;
      }
      // Role drift: live role (cur) vs registry role (reg)
      const liveRole = String(sib[6] || '').toUpperCase();
      let sibDrift = null;
      try {
        const reg = await conn.execute(`SELECT role FROM dbops_admin.reg_databases WHERE id = :i`, { i: sib[0] });
        const regRole = reg.rows.length ? String(reg.rows[0][0] || '').toUpperCase() : '';
        const isStby = /STANDBY/.test(liveRole), isPri = liveRole === 'PRIMARY';
        const regStby = /STANDBY/.test(regRole), regPri = regRole === 'PRIMARY';
        if ((isStby !== regStby) || (isPri !== regPri)) sibDrift = { from: regRole || 'UNKNOWN', to: liveRole || 'UNKNOWN' };
      } catch (_) {}
      // Read the sibling's live DG (standby side).
      let sb = { resolved: true, name: sib[1], db_unique_name: sib[5], db_id: sib[0], role: liveRole || 'unknown',
        open_mode: sib[7], status: sib[8], age_h: sib[10] != null ? Math.round(sib[10] * 10) / 10 : null, drift: sibDrift };
      if (sibDrift) drift.push({ db_id: sib[0], name: sib[1], ...sibDrift });
      try {
        const r = await readDataGuard(sib[0], user, Object.assign({}, opts, { fresh: true }));
        const sd = r.data || {};
        const st = sd.standby || {};
        sb.received_seq = st.received_seq; sb.applied_seq = st.applied_seq; sb.apply_gap = st.apply_gap;
        sb.transport_lag_s = st.transport_lag_s; sb.apply_lag_s = st.apply_lag_s;
        sb.lag_age_s = st.lag_age_s; sb.datum_age_s = st.datum_age_s;   // agent >= 1.20.0: freshness of the lag values
        sb.mrp_state = st.mrp_state; sb.mrp = st.mrp; sb.rfs_count = st.rfs_count;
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
        await conn.execute(
          `INSERT INTO dbops_admin.met_status_transitions (entity_type, entity_id, entity_name, from_status, to_status, detail)
           VALUES ('DG_ROLE', :id, :nm, :f, :t, 'detected by DG group poll')`,
          { id: d.db_id, nm: d.name, f: d.from, t: d.to });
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
    group = { configured: true, primary, standbys, recent_logs, overall, viewed_db: viewedDb,
      history: ad.history || null,   // the primary's DR_ALERT_HISTORY (archives/seq/history live on the primary, not a standby)
      role_drift: drift.length ? drift : null,
      thresholds: { lag_warn_s: DG_LAG_WARN_S, lag_crit_s: DG_LAG_CRIT_S, gap_warn: DG_GAP_WARN, gap_crit: DG_GAP_CRIT },
      collected_at: new Date().toISOString() };
  } finally { conn.release(); }
  if (group) dgGroupCacheSet(anchorId, group);
  return { data: group };
}
