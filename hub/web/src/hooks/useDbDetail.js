// hooks/useDbDetail.js — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
// Live tab data with the stale-while-revalidate cache (28C).
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';

// ---- Objects / Users tabs (shared demo dataset; see file header note) ----
export const LIVE_BY_TAB = { health: ['health'], tablespaces: ['tablespaces'], storage: ['tablespaces'], sessions: ['sessions'], objects: ['objects'], users: ['users', 'profiles'], fragmentation: ['fragmentation'], dataguard: ['dataguard'], archivelog: ['archivelog'], redo: ['redo'], backups: ['backups'], instance: ['instance'], parameters: ['parameters'] };
export const LIVE_INIT = { loading: true, refreshing: false, error: null, data: null };
// 28C — last successful read per database + container + kind, kept for this browser session only (memory, cleared on sign-out). Opening a tab again shows
// it at once and refreshes behind it; entries older than the TTL are ignored so an old picture is never presented as current.
export const LIVE_CACHE = new Map(); export const LIVE_CACHE_TTL = 15 * 60 * 1000;
export const liveKey = (dbId, pdbId, kind) => dbId + '|' + (pdbId || 0) + '|' + kind;
export function liveCacheGet(dbId, pdbId, kind) { const e = LIVE_CACHE.get(liveKey(dbId, pdbId, kind)); return e && Date.now() - e.at < LIVE_CACHE_TTL ? e : null; }
// what to show the instant a database page opens: the cached reading of the tab you are on (before even the base status has arrived)
export function seedLive(dbId, pdbId, tab) {
  const m = {};
  (LIVE_BY_TAB[tab] || []).forEach((k) => { if (pdbId && LIVE_ROOT_ONLY.has(k)) return; const hit = liveCacheGet(dbId, pdbId, k); if (hit) m[k] = { loading: false, refreshing: true, stale: true, at: hit.at, error: null, data: hit.data }; });
  return m;
}
export function liveCachePut(dbId, pdbId, kind, data) { LIVE_CACHE.set(liveKey(dbId, pdbId, kind), { data, at: Date.now() }); if (LIVE_CACHE.size > 120) LIVE_CACHE.delete(LIVE_CACHE.keys().next().value); }
export const LIVE_ROOT_ONLY = new Set(['archivelog', 'redo', 'backups', 'instance', 'parameters']);
export function useDbDetail(dbId, tab, tick, pdbId, pausedRef) {
  const [state, setState] = useState({ loading: true, error: null, data: {} });
  const [ts, setTs] = useState({ loading: true, error: null, rows: [] });
  const [live, setLive] = useState(() => seedLive(dbId, pdbId, tab));           // kind -> {loading, refreshing, stale, at, error, data}
  const [pc, setPc] = useState({ loading: true, list: null });   // PDB inventory from telemetry (CUR_PDB_STATUS)
  const tabRef = useRef(tab); tabRef.current = tab;

  // Live reads are agent-routed jobs scoped to THIS database_id, so they are fetched only
  // for the tab you are looking at (not six at once) and keep showing old data while refreshing.
  const loadKind = useCallback((kind, fresh) => {
    if (dbId == null || (pausedRef && pausedRef.current)) return;      // a DOWN database answers nothing — don't queue doomed jobs
    if (pdbId && LIVE_ROOT_ONLY.has(kind)) return;                     // instance-level reads do not exist for a PDB
    setLive((m) => {
      const hit = !(m[kind] && m[kind].data) ? liveCacheGet(dbId, pdbId, kind) : null;                    // nothing on screen yet -> seed from the cache
      const prev = hit ? { data: hit.data, at: hit.at, stale: true } : (m[kind] || LIVE_INIT);
      return { ...m, [kind]: { ...prev, loading: !prev.data, refreshing: !!prev.data, error: null, unavailable: prev.data ? prev.unavailable : null } };
    });
    api('/api/cur/live/' + kind + '?database_id=' + dbId + (pdbId && kind !== 'pdbs' ? '&pdb_id=' + pdbId : '') + (fresh ? '&fresh=1' : ''))
      .then((d) => { const x = d[kind]; const un = x && x.available === false && (x.state === 'not_open' || x.state === 'no_credential') ? { state: x.state, message: x.message } : null;   // 26c: calm state, never a red error
        if (!un && x) liveCachePut(dbId, pdbId, kind, x);
        setLive((m) => ({ ...m, [kind]: { loading: false, refreshing: false, stale: false, at: Date.now(), error: null, data: un ? null : x, unavailable: un } })); })
      .catch((e) => setLive((m) => ({ ...m, [kind]: { ...(m[kind] || LIVE_INIT), loading: false, refreshing: false, error: e.message, data: (m[kind] && m[kind].data) || null } })));
  }, [dbId, pdbId]);

  const loadBase = useCallback(() => {
    api('/api/cur/db?id=' + dbId).then((d) => setState({ loading: false, error: null, data: d.db || {} })).catch((e) => setState({ loading: false, error: e.message, data: {} }));
    api('/api/cur/pdbs?database_id=' + dbId).then((d) => setPc({ loading: false, list: d.pdbs || [] })).catch(() => setPc({ loading: false, list: [] }));
    api('/api/cur/tablespaces?database_id=' + dbId).then((d) => setTs({ loading: false, error: null, rows: d.tablespaces || [] })).catch((e) => setTs({ loading: false, error: e.message, rows: [] }));
  }, [dbId]);

  // switching database: drop the previous database's data, then load the base + current tab
  useEffect(() => { setLive(seedLive(dbId, pdbId, tabRef.current)); setState({ loading: true, error: null, data: {} }); setTs({ loading: true, error: null, rows: [] }); setPc({ loading: true, list: null }); loadBase(); }, [dbId, pdbId, loadBase]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (state.loading) return; (LIVE_BY_TAB[tab] || []).forEach((k) => loadKind(k)); }, [dbId, tab, loadKind, state.loading]);   // eslint-disable-line react-hooks/exhaustive-deps

  // manual refresh, after-write refresh and the auto-refresh tick all bypass the short read cache
  const reload = useCallback(() => { loadBase(); (LIVE_BY_TAB[tabRef.current] || []).forEach((k) => loadKind(k, true)); }, [loadBase, loadKind]);
  useEffect(() => { if (tick > 0) reload(); }, [tick]);   // eslint-disable-line react-hooks/exhaustive-deps
  const g = (k) => live[k] || LIVE_INIT;
  const meta = (t) => { const ks = (LIVE_BY_TAB[t] || []).map((k) => live[k]).filter(Boolean); if (!ks.length) return null; const withData = ks.filter((x) => x.data); return { refreshing: ks.some((x) => x.refreshing), stale: ks.some((x) => x.refreshing && x.stale), error: (ks.find((x) => x.error && x.data) || {}).error || null, at: withData.length ? Math.min(...withData.map((x) => x.at || Date.now())) : null }; };   // 28C
  const unav = (t) => { for (const k of (LIVE_BY_TAB[t] || [])) { const x = live[k]; if (x && x.unavailable) return x.unavailable; } return null; };   // 26c
  return { meta, unav, state, ts, sess: g('sessions'), objs: g('objects'), users: g('users'), frag: g('fragmentation'), dg: g('dataguard'), df: g('datafiles'), tsl: g('tablespaces'), health: g('health'), pdbs: g('pdbs'), arch: g('archivelog'), redo: g('redo'), backups: g('backups'), lbk: g('logicalbackups'), inst: g('instance'), prm: g('parameters'), profs: g('profiles'), pdbCur: pc, loadKind, reload };
}
