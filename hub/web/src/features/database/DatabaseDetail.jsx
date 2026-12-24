// features/database/DatabaseDetail.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
// One database / PDB page: hero, tab strip, the not-open / standby / down states, and the tab switch.
import { useToast } from '../../design/components/toast';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { hexToRgba, prefersReducedMotion } from '../../design/tokens';
import { AlertTriangle, Clock, Database } from 'lucide-react';
import { fmtNum, fmtSince, timeOnly } from '../../lib/format';
import { DataAgeBadge, EnvChip, RefreshBadge, ToneChip } from '../../design/components/core';
import { PickChips } from '../../design/components/forms';
import { InstanceControlCard, InstanceDialog } from './InstanceControl';
import { dbHealth, isDownState } from '../../lib/health';
import { ExportCtx } from '../../design/components/card';
import { useDbDetail } from '../../hooks/useDbDetail';
import { StandbyMountedCard, UnavailableCard } from './states';
import { MapButton, RelationMapModal } from '../maps/relations';
import { AtpTab } from '../atp/AtpArea';   // Batch 84: the ATP area (Overview, Compute, Workload, Storage, Autonomous, Checks)
import { AccessDialog } from '../atp/AtpAccess';   // Batch 85: the DBOps account and the wallet
import { useHandoff } from '../../hooks/useHandoff';
import { BucketView } from '../bucket/BucketView';
import { HealthTab } from './tabs/HealthTab';
import { PdbsTab } from './tabs/PdbsTab';
import { TablespacesTab } from './tabs/TablespacesTab';
import { SessionsTabLive } from './tabs/SessionsTab';
import { ObjectsTabLive } from './tabs/ObjectsTab';
import { DbUsersTabLive } from './tabs/UsersTab';
import { FragTabLive } from './tabs/FragmentationTab';
import { BackupsTab } from './tabs/BackupsTab';
import { PrivilegesTab } from './tabs/PrivilegesTab';
import { InstanceTab } from './tabs/InstanceTab';
import { ParametersTab } from './tabs/ParametersTab';
import { AlertLogTab } from './tabs/AlertLogTab';
import { DowntimeTab } from './tabs/DowntimeTab';
import { ErrorBoundary } from '../../design/components/ErrorBoundary';   // Batch 45 (D1c)
import { RedoTab } from './tabs/RedoTab';
import { ArchivelogTab } from './tabs/ArchivelogTab';
import { isDemoEnabled } from '../../demo/mockFetch';
import { DbPerfTab, DbSqlConsoleTab } from '../../demo/FutureViews';
import { MysqlTabView } from '../../demo/MysqlViews';
import { DataGuardTabLive } from './tabs/DataGuardTab';

export function DbDownPanel({ c, db, info, canRun, canMaint = false, isAdmin = false, isPdbCtx, isAtp = false, onDone }) {
  const st = String((info && info.instance_status) || '').toUpperCase();
  const [confirm, setConfirm] = useState(false); const [mode, setMode] = useState('open');   // Batch 81: the start goes through the start / stop dialog
  const title = isAtp ? 'The ATP database cannot be reached' : st === 'DOWN' ? 'Instance is not running' : st === 'LISTENER_DOWN' ? 'Listener is not answering' : 'Database cannot be reached';
  const canStart = !isAtp && st === 'DOWN' && canRun && db.sid && db.serverId;
  return (
    <div className="rounded-xl fade-up" style={{ backgroundColor: hexToRgba(c.crit, 0.07), border: `1px solid ${hexToRgba(c.crit, 0.45)}`, animation: 'crit-glow 2.4s ease-in-out infinite' }}>
      <div className="p-6 flex items-start gap-5">
        <div className="shrink-0 h-12 w-12 rounded-xl flex items-center justify-center" style={{ backgroundColor: hexToRgba(c.crit, 0.16), color: c.crit }}><AlertTriangle size={24} /></div>
        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-semibold tracking-widest uppercase" style={{ color: c.crit }}>{isPdbCtx ? 'Parent CDB is down' : 'Critical'}</p>
          <h2 className="text-xl font-semibold mt-0.5">{isPdbCtx ? `${db.parentDb || 'The CDB'} — ` : ''}{title}</h2>
          <p className="text-sm mt-2" style={{ color: c.textSecondary, wordBreak: 'break-word' }}>{(info && info.status_detail) || 'No further detail was reported by the agent.'}</p>
          <div className="flex flex-wrap gap-2 mt-4 text-xs">
            {[['State', st || 'UNKNOWN'], ['Down since', info && info.down_since ? fmtSince(info.down_since) + ' (hub time)' : '—'], ['Last status update', info ? timeOnly(info.collected_at) : '—'], ['Version', (info && info.db_version) || db.version || '—'], ['Role', (info && info.db_role) || db.role || '—']].map(([k, v]) => (
              <span key={k} className="px-2.5 py-1 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}><span style={{ color: c.textTertiary }}>{k} </span><span className="mono">{v}</span></span>))}
          </div>
          {!isPdbCtx && (
            <div className="flex flex-wrap items-center gap-3 mt-5">
              {!isAtp && st === 'DOWN' && (<>
                <PickChips c={c} value={mode} onChange={(v) => canStart && setMode(v)} ariaLabel="Start mode" options={[['open', 'Start (open)', { hint: 'STARTUP' }], ['mount', 'Mount only', { hint: 'STARTUP MOUNT' }], ['nomount', 'No mount', { hint: 'STARTUP NOMOUNT' }]]} />
                <button disabled={!canStart} onClick={() => setConfirm(true)} className="focusable inline-flex items-center text-[13px] px-4 h-8 rounded-lg font-medium" style={{ backgroundColor: canStart ? c.crit : c.raised, color: canStart ? '#fff' : c.textTertiary }}>Start database…</button>
                {!canStart && <span className="text-xs" style={{ color: c.textTertiary }}>{!canRun ? 'Your role cannot run actions.' : !db.sid ? 'This database has no SID in the registry.' : 'Not available.'}</span>}
              </>)}
              {isAtp && <span className="text-xs" style={{ color: c.textSecondary }}>An Autonomous Database is started and stopped in the OCI console, not from DBOps. Check the network route from the hub, the wallet and the credentials.</span>}
              {!isAtp && st !== 'DOWN' && <span className="text-xs" style={{ color: c.textSecondary }}>The instance process may still be running — check the listener (<span className="mono">lsnrctl status</span>) before starting anything.</span>}
              <button onClick={onDone} className="focusable inline-flex items-center text-xs px-3 h-8 rounded-lg" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textSecondary }}>Check again</button>
            </div>)}
        </div>
      </div>
      <InstanceDialog c={c} open={confirm} op="start" startMode={mode} db={db} canMaint={canMaint} isAdmin={isAdmin} onClose={() => setConfirm(false)} onDone={onDone} />
    </div>
  );
}
export function SidGapBanner({ c, db, dbId, text, canAdmin, onSaved }) {
  const toast = useToast(); const [sid, setSid] = useState(db.sid || ''); const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { await api(`/api/registry/databases/${dbId}/sid`, { method: 'POST', body: JSON.stringify({ sid: sid.trim() }) }); toast.ok('SID saved — PDB discovery runs on the next database poll.'); if (onSaved) await onSaved(); }
    catch (e) { toast.err(e.message); }
    setBusy(false);
  }
  return (
    <div className="rounded-xl px-4 py-3 flex flex-wrap items-center gap-3 fade-up" style={{ backgroundColor: hexToRgba(c.warn, 0.09), border: `1px solid ${hexToRgba(c.warn, 0.4)}` }}>
      <span style={{ color: c.warn }}><AlertTriangle size={16} /></span>
      <div className="flex-1 min-w-[260px]"><p className="text-xs font-semibold" style={{ color: c.warn }}>Configuration gap — PDBs cannot be discovered</p><p className="text-xs mt-0.5" style={{ color: c.textSecondary }}>{text}</p></div>
      {canAdmin && (<div className="flex items-center gap-2"><input value={sid} onChange={(e) => setSid(e.target.value)} placeholder="ORACLE_SID (as in oratab)" className="text-xs mono px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary, width: 200 }} />
        <button disabled={busy || !sid.trim()} onClick={save} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy || !sid.trim() ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save SID'}</button></div>)}
    </div>
  );
}
// ---- Database page (Batch 35 / Quiet Signal phase 2) ----
export const HEALTH_WORD = { ok: 'Healthy', warn: 'Needs attention', crit: 'Critical', unknown: 'No data yet' };
export function DbHero({ c, db, info, health, chips, kind, role, standby, env, parent, onMap, mapTitle }) {
  const col = health === 'crit' ? c.crit : health === 'warn' ? c.warn : health === 'ok' ? c.ok : c.textTertiary;
  return (
    <div className="rounded-2xl overflow-hidden fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${health === 'crit' ? hexToRgba(c.crit, 0.45) : c.hairline}`, boxShadow: c.shadow }}>
      <div className="px-5 pt-5 pb-4 flex items-start gap-4" style={{ background: `linear-gradient(180deg, ${hexToRgba(col, 0.08)}, ${hexToRgba(col, 0)} 90%)` }}>
        <span className="h-12 w-12 rounded-2xl flex items-center justify-center shrink-0" style={{ backgroundColor: hexToRgba(col, 0.14), color: col, boxShadow: `inset 0 0 0 1px ${hexToRgba(col, 0.3)}` }}><Database size={22} strokeWidth={1.75} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 min-w-0"><h2 className="text-[24px] leading-tight font-semibold mono tracking-tight truncate">{db.name}</h2>{onMap && <MapButton c={c} title={mapTitle} onClick={onMap} />}</div>
          <div className="flex items-center gap-2 flex-wrap mt-2">
            <ToneChip c={c} tone={health}>{HEALTH_WORD[health] || HEALTH_WORD.unknown}</ToneChip>
            <span className="text-[11px] font-semibold tracking-wider px-2 py-0.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{kind}</span>
            {role && <span className="text-[11px] font-semibold tracking-wider px-2 py-0.5 rounded-md" style={{ backgroundColor: standby ? hexToRgba(c.warn, 0.14) : c.raised, color: standby ? c.warn : c.textSecondary }}>{role}</span>}
            {env && <EnvChip c={c} env={env} />}
            {parent && <span className="text-xs" style={{ color: c.textTertiary }}>in <span className="mono" style={{ color: c.textSecondary }}>{parent}</span></span>}
          </div>
        </div>
        {info && <span className="text-[11px] mono shrink-0 mt-1.5 inline-flex items-center gap-1.5" style={{ color: c.textTertiary }} data-tip="when the agent last reported this database"><Clock size={11} />{timeOnly(info.collected_at)}</span>}
      </div>
      <dl className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', borderTop: `1px solid ${c.hairline}` }}>
        {chips.map((x) => (<div key={x.l} className="px-5 py-3 min-w-0"><dt className="eyebrow" style={{ color: c.textTertiary }}>{x.l}</dt><dd className="text-[13px] mono mt-1 truncate" data-tip={String(x.v)} data-tip-cut="1" style={{ color: c.textPrimary }}>{x.v}</dd></div>))}
      </dl>
    </div>
  );
}
// underline tabs with a sliding lime indicator; ← → move between tabs; the wheel-stepping on the bar (v5) is kept by the caller
export function TabStrip({ c, tabs, sel, onPick, barRef }) {
  const btns = useRef({}); const [ind, setInd] = useState(null);
  const measure = useCallback(() => { const b = btns.current[sel]; if (b) setInd({ left: b.offsetLeft, width: b.offsetWidth }); }, [sel]);
  useEffect(() => {
    measure();
    const b = btns.current[sel]; const bar = barRef.current;
    if (b && bar) { const x = b.offsetLeft - bar.scrollLeft; if (x < 16 || x + b.offsetWidth > bar.clientWidth - 28) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); }
  }, [sel, tabs.length, measure, barRef]);
  useEffect(() => { window.addEventListener('resize', measure); const t = setTimeout(measure, 300); return () => { window.removeEventListener('resize', measure); clearTimeout(t); }; }, [measure]);   // fonts load late: re-measure once
  const onKey = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault(); const live = tabs.filter((t) => !t.disabled); const i = live.findIndex((t) => t.id === sel); const n = live[Math.min(live.length - 1, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)))];
    if (n) { onPick(n.id); setTimeout(() => btns.current[n.id] && btns.current[n.id].focus(), 0); }
  };
  return (
    <div ref={barRef} role="tablist" aria-label="Database sections" onKeyDown={onKey} data-tip="Scroll here to step through tabs" className="noscrollbar relative flex gap-0.5 overflow-x-auto min-w-0 flex-1"
      style={{ WebkitMaskImage: 'linear-gradient(90deg, #000 calc(100% - 32px), transparent)', maskImage: 'linear-gradient(90deg, #000 calc(100% - 32px), transparent)' }}>
      {tabs.map((t) => { const on = t.id === sel; return (
        <button key={t.id} ref={(el) => { btns.current[t.id] = el; }} role="tab" aria-selected={on} aria-disabled={t.disabled ? true : undefined} tabIndex={on ? 0 : -1}
          onClick={() => { if (!t.disabled) onPick(t.id); }} data-tip={t.disabled ? (t.why || 'Not available here') : undefined}
          className="tab focusable relative shrink-0 px-3 h-11 text-[13px] font-medium rounded-t-md" style={{ color: on ? c.textPrimary : c.textTertiary, opacity: t.disabled ? 0.38 : 1, cursor: t.disabled ? 'not-allowed' : undefined }}>{t.label}</button>); })}
      {ind && <span aria-hidden="true" className="absolute bottom-0 rounded-full pointer-events-none" style={{ height: 2, left: ind.left + 8, width: Math.max(0, ind.width - 16), backgroundColor: c.signal, boxShadow: `0 0 12px ${hexToRgba(c.signal, 0.55)}`, transition: 'left 240ms cubic-bezier(.2,.8,.2,1), width 240ms cubic-bezier(.2,.8,.2,1)' }} />}
    </div>
  );
}
export function DatabaseDetail({ db, tab, setTab, c, scope = 'root', scrollRef, viewSearch, canRun = false, canAdmin = false, canMaint = false, isAdmin = false, onRegistryChanged, tick = 0, onNavigate }) {
  const toast = useToast();
  const isPdb = scope === 'pdb';
  const dbId = isPdb ? db.parentDbId : db.id;      // a PDB is read through its CDB's agent
  const pdbId = isPdb ? db.id : null;
  const pausedRef = useRef(false);
  const d = useDbDetail(dbId, tab, tick, pdbId, pausedRef);

  const live = d;
  const info = (live && live.state.data && live.state.data.db_id != null) ? live.state.data : null;   // CUR_DB_STATUS row (telemetry)
  const pdbCur = live.pdbCur.list;
  const pdbList = (pdbCur || []).filter((x) => !x.is_seed);
  const pdbRow = isPdb ? pdbList.find((x) => String(x.name).toUpperCase() === String(db.name).toUpperCase()) : null;
  const instState = String((info && info.instance_status) || '').toUpperCase();
  const dbDown = isDownState(instState);
  const pdbClosed = isPdb && !dbDown && !!pdbRow && !String(pdbRow.open_mode || '').toUpperCase().startsWith('READ');
  const role = (info && info.db_role) || db.role || '';
  const standby = /STANDBY/i.test(role);
  const readable = String((info && info.open_mode) || '').toUpperCase().startsWith('READ');
  const mountedStandby = !isPdb && standby && !readable && /^MOUNTED$/i.test(String((info && (info.open_mode || info.instance_status)) || ''));   // 26c: a recovering physical standby — healthy, fixed views only
  const dgHidden = !!info && info.dg_configured === false && !standby && !isPdb;                                                                // 26c: only an explicit "not configured" hides the tab
  const isAtp = !isPdb && db.dbType === 'ATP';       // reached by the hub through a wallet: no OS, no agent, no instance lifecycle
  const isMysql = !isPdb && (db.dbType === 'MYSQL' || db.engine === 'MYSQL');
  // Batch 66: on an ATP database, ask the hub once which tabs can really read (SELECT-only, cached 6 h on the hub); the others are greyed out with the reason.
  const [atpCheck, setAtpCheck] = useState(null);
  const [accessOpen, setAccessOpen] = useState(false);   // Batch 85
  useHandoff('dbops.atpAccess', (id) => { if (Number(id) === Number(dbId)) setAccessOpen(true); });
  const recheckAtp = useCallback((fresh) => {
    if (!isAtp) { setAtpCheck(null); return () => {}; }
    let on = true;
    api('/api/atp/tab-check?database_id=' + encodeURIComponent(dbId) + (fresh ? '&refresh=1' : '')).then((r) => { if (on) setAtpCheck((r && r.tabs) || {}); }).catch(() => { if (on) setAtpCheck({}); });
    return () => { on = false; };
  }, [isAtp, dbId]);
  useEffect(() => recheckAtp(false), [recheckAtp]);
  const mapOk = !isAtp && !dbDown && !pdbClosed && !mountedStandby;                           // 27B: the dictionary must be readable (bequeath, open database)
  const isCdb = !isPdb && (info && info.is_cdb != null ? info.is_cdb : /^cdb$/i.test(db.cdbMode || ''));
  pausedRef.current = dbDown || pdbClosed;

  // Intelligent tab set: only what makes sense for THIS kind of database in THIS state.
  //  PDB        -> data views (no instance-level things)
  //  CDB root   -> instance views + PDBs (objects/fragmentation live in the PDBs, the root only holds Oracle's own objects)
  //  non-CDB    -> everything
  //  standby    -> no fragmentation/objects (identical to the primary); sessions/tablespaces/users only when it is open read-only
  //  down       -> a single status panel instead of a row of empty tabs
  const T = (id, label) => ({ id, label });
  let tabs;
  if (dbDown || pdbClosed) tabs = [T('health', 'Status')];
  else if (isMysql) tabs = [T('health', 'InnoDB & Health'), T('tablespaces', 'Schemas & Storage'), T('sessions', 'Threads'), T('replication', 'Replication'), T('binlogs', 'Binary Logs'), T('users', 'Users & Grants'), T('backups', 'Backups'), T('parameters', 'Variables'), T('performance', 'Performance'), T('sql', 'SQL Console')];
  else if (isAtp) tabs = [T('overview', 'Overview'), T('compute', 'Compute'), T('workload', 'Workload'), T('storage', 'Storage'), T('autonomous', 'Autonomous'), T('checks', 'Checks'), T('sessions', 'Sessions'), T('objects', 'Objects'), T('users', 'Users'), T('fragmentation', 'Fragmentation'), T('backups', 'Backups'), T('bucket', 'Bucket'), T('privileges', 'Privileges'), T('instance', 'Instance'), T('parameters', 'Parameters'), T('alertlog', 'Alert log'), T('downtime', 'Downtime')];   // Batch 84: the ATP area replaces Health / Resources / Analysis; Tablespaces sits under Storage; tabs that cannot read are greyed out (atpCheck, Batch 66)
  else if (isPdb) tabs = [T('health', 'Health'), T('tablespaces', 'Tablespaces'), T('sessions', 'Sessions'), T('objects', 'Objects'), T('users', 'Users'), T('fragmentation', 'Fragmentation'), T('privileges', 'Privileges'), T('backups', 'Backups'), T('downtime', 'Downtime')];
  else if (mountedStandby) tabs = [T('dataguard', 'Data Guard'), T('status', 'Status'), T('instance', 'Instance'), T('parameters', 'Parameters')];
  else if (standby) tabs = [T('health', 'Health'), ...(readable ? [T('tablespaces', 'Tablespaces'), T('sessions', 'Sessions'), T('users', 'Users')] : []), T('dataguard', 'Data Guard'), ...(readable ? [T('archivelog', 'Archivelog'), T('redo', 'Redo')] : []), T('backups', 'Backups'), T('privileges', 'Privileges'), T('instance', 'Instance'), T('parameters', 'Parameters'), T('alertlog', 'Alert log')];
  else if (isCdb) tabs = [T('health', 'Health'), T('pdbs', `PDBs${pdbList.length ? ' (' + pdbList.length + ')' : ''}`), T('tablespaces', 'Tablespaces'), T('sessions', 'Sessions'), T('users', 'Users'), T('dataguard', 'Data Guard'), T('archivelog', 'Archivelog'), T('redo', 'Redo'), T('backups', 'Backups'), T('privileges', 'Privileges'), T('instance', 'Instance'), T('parameters', 'Parameters'), T('alertlog', 'Alert log'), T('downtime', 'Downtime')];
  else tabs = [T('health', 'Health'), T('tablespaces', 'Tablespaces'), T('sessions', 'Sessions'), T('objects', 'Objects'), T('users', 'Users'), T('fragmentation', 'Fragmentation'), T('dataguard', 'Data Guard'), T('archivelog', 'Archivelog'), T('redo', 'Redo'), T('backups', 'Backups'), T('privileges', 'Privileges'), T('instance', 'Instance'), T('parameters', 'Parameters'), T('alertlog', 'Alert log'), T('downtime', 'Downtime')];
  if (isDemoEnabled() && !dbDown && !pdbClosed && !isMysql && !tabs.some((t) => t.id === 'performance')) {
    tabs = [...tabs, T('performance', 'Performance'), T('sql', 'SQL Console')];
  }
  if (dgHidden) tabs = tabs.filter((t) => t.id !== 'dataguard');
  if (isAtp && atpCheck) tabs = tabs.map((t) => (atpCheck[t.id] && atpCheck[t.id].available === false ? { ...t, disabled: true, why: atpCheck[t.id].why } : t));   // Batch 66 (option c)
  const selTab = tabs.find((t) => t.id === tab && !t.disabled) ? tab : tabs[0].id;   // the tab the user picked (drives the tab bar); a greyed tab is never selected
  const unavail = (isAtp && (selTab === 'backups' || selTab === 'bucket')) ? null : d.unav(selTab);   // 26c; on ATP the Backups tab explains its own parts
  const activeTab = unavail ? '__unavailable' : selTab;                        // what renders: the calm card instead of the tab
  // the hook loads the reads of `tab`; when the effective tab differs (a mounted standby has no Health tab; Data Guard may be hidden) follow it
  useEffect(() => { if ((mountedStandby || dgHidden) && tab !== selTab) setTab(selTab); }, [mountedStandby, dgHidden, tab, selTab]);   // eslint-disable-line react-hooks/exhaustive-deps

  // magnetic wheel-scroll tab select (kept from v5)
  const [mapFocus, setMapFocus] = useState(null);                                              // 27B: the open relation Map (a focus descriptor) or null
  const tabBarRef = useRef(null);
  const wheelAccum = useRef(0);
  const wheelLocked = useRef(false);
  useEffect(() => {
    const el = tabBarRef.current;
    if (!el) return;
    function onWheel(e) {
      const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(delta) < 1) return;
      e.preventDefault();
      if (wheelLocked.current) return;
      wheelAccum.current += delta;
      if (Math.abs(wheelAccum.current) > 55) {
        const dir = wheelAccum.current > 0 ? 1 : -1;
        wheelAccum.current = 0;
        const idx = tabs.findIndex((t) => t.id === selTab);
        const next = tabs[Math.min(tabs.length - 1, Math.max(0, idx + dir))];
        if (next && next.id !== activeTab) {
          setTab(next.id); wheelLocked.current = true;
          setTimeout(() => { wheelLocked.current = false; }, 260);
        }
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [tabs, activeTab, setTab]);

  const v = (x) => (x == null || x === '' ? '—' : x);
  const sizeTxt = (g) => (g != null ? fmtNum(g, 2) + ' GB' : '—');
  const chips = !info ? [{ l: 'Telemetry', v: 'not received yet' }, { l: 'Host', v: v(db.hostname) }]
    : isPdb
      ? [{ l: 'PDB status', v: pdbRow ? v(pdbRow.open_mode) : (dbDown ? 'unknown (CDB down)' : '—') }, { l: 'Restricted', v: pdbRow ? v(pdbRow.restricted) : '—' }, { l: 'Open since', v: pdbRow && pdbRow.open_since ? fmtSince(pdbRow.open_since) : '—' }, { l: 'PDB size', v: sizeTxt(pdbRow && pdbRow.size_gb) },
         { l: 'CDB', v: v(db.parentDb) }, { l: 'CDB status', v: v(info.instance_status) }, { l: 'CDB uptime', v: v(info.uptime) }, { l: 'Log mode', v: v(info.log_mode) }, { l: 'Version', v: v(info.db_version || db.version) }, { l: 'Role', v: v(role) }, { l: 'Host', v: v(info.host_name || db.hostname) }]
      : [{ l: 'Status', v: v(info.instance_status) }, { l: 'Open mode', v: v(info.open_mode) }, { l: 'Log mode', v: v(info.log_mode) }, { l: 'Uptime', v: v(info.uptime) }, { l: 'Version', v: v(info.db_version || db.version) },
         { l: 'Type', v: isAtp ? 'ATP' : isCdb ? 'CDB' : 'Non-CDB' }, ...(isAtp ? [{ l: 'Access', v: 'hub → ATP (wallet)' }] : []), ...(isCdb ? [{ l: 'PDBs', v: String(pdbList.length) }] : []), { l: 'Role', v: v(role) }, { l: 'Total size', v: sizeTxt(info.db_size_gb) }, { l: 'Host', v: v(info.host_name || db.hostname) }, ...(info.db_unique_name && info.db_unique_name.toUpperCase() !== String(db.name).toUpperCase() ? [{ l: 'Unique name', v: info.db_unique_name }] : [])];
  const health = dbDown ? 'crit' : pdbClosed ? 'warn' : info ? dbHealth(info) : 'unknown';
  const known = new Set(((db.pdbs) || []).map((x) => String(x.name).toUpperCase()));
  const unregistered = !isPdb && canAdmin ? pdbList.filter((x) => !known.has(String(x.name).toUpperCase()) && !x.registered_id) : [];
  const ctxLines = [['Database', isPdb ? `${db.name} (PDB of ${db.parentDb})` : db.name], ['Type', isPdb ? 'PDB' : isAtp ? 'ATP' : isCdb ? 'CDB' : 'Non-CDB'], ['Host', v(db.hostname)], ['Environment', v(db.environment)], ['Role', v(role)], ['Version', v((info && info.db_version) || db.version)], ['Section', (tabs.find((t) => t.id === activeTab) || {}).label || '']];

  return (
    <ExportCtx.Provider value={{ lines: ctxLines }}>
    <div className="flex flex-col gap-5">
      <DbHero c={c} db={db} info={info} health={health} chips={chips} kind={isPdb ? 'PDB' : isAtp ? 'ATP' : isCdb ? 'CDB' : info ? 'NON-CDB' : '…'} role={!isPdb && role ? String(role).toUpperCase() : null} standby={standby} env={db.environment} parent={isPdb ? db.parentDb : null}
        onMap={mapOk ? () => setMapFocus({ mode: 'database', pdbId: isPdb ? pdbId : null, label: db.name }) : null} mapTitle={isPdb ? 'Show this PDB\'s relations' : 'Show this database\'s relations'} />

      {unregistered.length > 0 && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-md text-xs" style={{ backgroundColor: hexToRgba(c.signal, 0.1), color: c.textPrimary, border: `1px solid ${hexToRgba(c.signal, 0.3)}` }}>
          <span>{unregistered.length} pluggable database{unregistered.length > 1 ? 's' : ''} found that {unregistered.length > 1 ? 'are' : 'is'} not in the tree yet: <span className="mono">{unregistered.map((x) => x.name).join(', ')}</span></span>
          <button onClick={async () => { try { const r = await api('/api/registry/databases/' + dbId + '/sync-pdbs', { method: 'POST' }); if (onRegistryChanged) await onRegistryChanged(); toast.ok(r.added && r.added.length ? 'Added to tree: ' + r.added.join(', ') : 'Nothing new to add'); } catch (e) { toast.err(e.message); } }} className="focusable px-3 py-1 rounded-md shrink-0" style={{ backgroundColor: c.signal, color: c.onSignal }}>Add to tree</button>
        </div>
      )}

      {!isPdb && !dbDown && info && String(info.status_detail || '').startsWith('[config]') && (
        <SidGapBanner c={c} db={db} dbId={dbId} text={String(info.status_detail).slice(9)} canAdmin={canAdmin} onSaved={async () => { if (onRegistryChanged) await onRegistryChanged(); live.reload(); }} />)}

      {(dbDown || (pdbClosed)) && info && (pdbClosed
        ? <div className="rounded-xl p-6 fade-up" style={{ backgroundColor: hexToRgba(c.warn, 0.08), border: `1px solid ${hexToRgba(c.warn, 0.4)}` }}><p className="text-[11px] font-semibold tracking-widest uppercase" style={{ color: c.warn }}>PDB not open</p><h2 className="text-lg font-semibold mt-1">{db.name} is {pdbRow.open_mode}</h2><p className="text-sm mt-2" style={{ color: c.textSecondary }}>A closed PDB has no readable sessions, tablespaces or objects. Open it with <span className="mono">ALTER PLUGGABLE DATABASE {db.name} OPEN;</span> from the CDB. (A dashboard action for this is planned.)</p></div>
        : <DbDownPanel c={c} db={isPdb ? { ...db, name: db.name } : db} info={info} canRun={canRun} canMaint={canMaint} isAdmin={isAdmin} isPdbCtx={isPdb} isAtp={isAtp} onDone={() => live.reload()} />)}

      {!(dbDown || pdbClosed) && (<div className="sticky top-0 z-10 -mx-6 px-6 flex items-end justify-between gap-3" style={{ backgroundColor: c.void, borderBottom: `1px solid ${c.hairline}` }}>
        <TabStrip c={c} tabs={tabs} sel={selTab} onPick={setTab} barRef={tabBarRef} />
        <div className="pb-3 shrink-0 flex items-center gap-2">
          {isAtp && <button type="button" onClick={() => setAccessOpen(true)} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ color: c.textSecondary, border: `1px solid ${c.hairline}` }} data-tip="How DBOps logs in, what it can read, the wallet">DBOps access</button>}
          {isAtp && tabs.some((t) => t.disabled) && <button onClick={() => recheckAtp(true)} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ color: c.textTertiary, border: `1px solid ${c.hairline}` }} data-tip="Some tabs are greyed out because their read is not available on this ATP database. Check again (for example after a grant).">Re-check tabs</button>}
          <RefreshBadge c={c} meta={d.meta(selTab)} />
          {(() => { const m = d.meta(selTab); return m && m.at && !m.refreshing && !m.error ? <DataAgeBadge c={c} live at={m.at} /> : null; })()}
        </div>
      </div>)}


      {/* Batch 45 (D1c): a tab that throws shows a contained error card; the hero and the tab strip stay usable */}
      <ErrorBoundary c={c} scope="tab" label={(tabs.find((t) => t.id === selTab) || {}).label || activeTab} resetKey={activeTab + ':' + dbId}>
      {isMysql && isDemoEnabled() && !['performance', 'sql'].includes(activeTab) ? (
        <MysqlTabView c={c} db={db} tab={activeTab} />
      ) : (
      <>
      {activeTab === 'pdbs' && !dbDown && <PdbsTab c={c} pdbs={pdbCur} loading={live.pdbCur.loading} cdbSizeGb={info ? info.db_size_gb : null} onOpenPdb={(id) => onNavigate && onNavigate(`pdb-${id}`)} onMap={mapOk ? ((p) => setMapFocus({ mode: 'database', pdbId: p.registered_id, label: p.name })) : null} />}

      {mapFocus && <ErrorBoundary c={c} scope="map" label={mapFocus.label} resetKey={JSON.stringify(mapFocus)} onClose={() => setMapFocus(null)}><RelationMapModal c={c} dbId={dbId} start={mapFocus} pdbs={(db && db.pdbs) || []} onClose={() => setMapFocus(null)} /></ErrorBoundary>}
      {/* Batch 81: start / stop — the Instance tab and the standby's Status tab (never a PDB, never ATP) */}
      {((activeTab === 'instance' && !isPdb) || (activeTab === 'status' && mountedStandby)) && !isAtp && info && !dbDown && <InstanceControlCard c={c} db={db} info={info} canRun={canRun} canMaint={canMaint} isAdmin={isAdmin} onDone={() => live.reload()} />}
      {activeTab === 'status' && mountedStandby && <StandbyMountedCard c={c} info={info} />}
      {activeTab === '__unavailable' && <UnavailableCard c={c} u={unavail} tabLabel={(tabs.find((t) => t.id === selTab) || {}).label} onRetry={() => live.reload()} />}
      {activeTab === 'health' && !dbDown && !pdbClosed && !mountedStandby && (
        <HealthTab c={c} onMap={mapOk ? ((o, n) => setMapFocus({ mode: 'object', owner: o, object: n, pdbId: pdbId || null, label: o + '.' + n })) : null} onRefresh={() => live && live.reload()} data={live ? live.health.data : null} loading={live ? live.health.loading : true} error={live ? live.health.error : null} />
      )}

      {activeTab === 'tablespaces' && (
        <TablespacesTab c={c} dbId={dbId} onMap={mapOk ? ((t) => setMapFocus({ mode: 'tablespace', tablespace: t.ts_name, pdbId: pdbId || null, label: t.ts_name })) : null} noCapacity={isPdb} tick={tick} onRefresh={() => live && live.reload()} data={live ? live.tsl.data : null} loading={live ? live.tsl.loading : true} error={live ? live.tsl.error : null} />
      )}

      {activeTab === 'sessions' && (
        <SessionsTabLive c={c} dbId={dbId} dbName={db.name} env={db.environment} canRun={canRun} pdbId={pdbId} onRefresh={() => live && live.reload()} data={live ? live.sess.data : null} loading={live ? live.sess.loading : true} error={live ? live.sess.error : null} />
      )}

      {activeTab === 'objects' && <ObjectsTabLive c={c} onMap={mapOk ? ((o) => setMapFocus({ mode: 'object', owner: o.owner, object: o.object_name, pdbId: pdbId || null, label: o.owner + '.' + o.object_name })) : null} onRefresh={() => live && live.reload()} data={live ? live.objs.data : null} loading={live ? live.objs.loading : true} error={live ? live.objs.error : null} />}

      {activeTab === 'users' && <DbUsersTabLive c={c} onMap={mapOk ? ((u) => setMapFocus({ mode: 'principal', principal: u.username, pdbId: pdbId || null, label: u.username })) : null} onRefresh={() => live && live.reload()} data={live ? live.users.data : null} profiles={live ? live.profs.data : null} loading={live ? live.users.loading : true} error={live ? live.users.error : null} />}

      {activeTab === 'fragmentation' && <FragTabLive c={c} onMap={mapOk ? ((o, n) => setMapFocus({ mode: 'object', owner: o, object: n, pdbId: pdbId || null, label: o + '.' + n })) : null} data={live ? live.frag.data : null} loading={live ? live.frag.loading : true} error={live ? live.frag.error : null} />}

      {activeTab === 'dataguard' && (!isPdb && <DataGuardTabLive c={c} dbId={dbId} env={db.environment} onRefresh={() => live && live.reload()} data={live ? live.dg.data : null} loading={live ? live.dg.loading : true} error={live ? live.dg.error : null} />)}

      {activeTab === 'archivelog' && !isPdb && !isAtp && <ArchivelogTab c={c} dbId={dbId} dbName={db.name} env={db.environment} canRun={canRun} onRefresh={() => live && live.reload()} onChanged={() => live && live.reload()} data={live ? live.arch.data : null} loading={live ? live.arch.loading : true} error={live ? live.arch.error : null} />}

      {activeTab === 'redo' && !isPdb && !isAtp && <RedoTab c={c} dbId={dbId} dbName={db.name} env={db.environment} canRun={canRun} onRefresh={() => live && live.reload()} onChanged={() => live && live.reload()} data={live ? live.redo.data : null} loading={live ? live.redo.loading : true} error={live ? live.redo.error : null} />}

      {isAtp && ['overview', 'compute', 'workload', 'autonomous', 'checks'].includes(activeTab) && <AtpTab key={activeTab + dbId} c={c} dbId={dbId} tab={activeTab} onTab={setTab} canManage={canAdmin} />}
      {isAtp && activeTab === 'storage' && (
        <AtpTab key={'storage' + dbId} c={c} dbId={dbId} tab="storage" onTab={setTab}>
          <TablespacesTab c={c} dbId={dbId} noCapacity={false} tick={tick} onRefresh={() => live && live.reload()} data={live ? live.tsl.data : null} loading={live ? live.tsl.loading : true} error={live ? live.tsl.error : null} />
        </AtpTab>)}
      {activeTab === 'backups' && <BackupsTab c={c} live={live} dbId={dbId} pdbId={pdbId} isPdb={isPdb} isAtp={isAtp} dbName={db.name} canRun={canRun} onRefresh={() => live && live.reload()} />}
      {activeTab === 'bucket' && isAtp && <BucketView c={c} dbId={dbId} onlyDb={db.name} />}
      {activeTab === 'privileges' && <PrivilegesTab c={c} dbId={dbId} pdbId={pdbId} />}
      {activeTab === 'instance' && !isPdb && <InstanceTab c={c} onRefresh={() => live && live.reload()} data={live ? live.inst.data : null} loading={live ? live.inst.loading : true} error={live ? live.inst.error : null} />}
      {activeTab === 'parameters' && !isPdb && <ParametersTab c={c} onRefresh={() => live && live.reload()} data={live ? live.prm.data : null} loading={live ? live.prm.loading : true} error={live ? live.prm.error : null} />}

      {activeTab === 'alertlog' && !isPdb && <AlertLogTab c={c} dbId={dbId} dbName={db.name} canRun={canRun} />}
      {activeTab === 'downtime' && !standby && <DowntimeTab c={c} dbId={dbId} pdbId={pdbId} />}
      {activeTab === 'performance' && isDemoEnabled() && <DbPerfTab c={c} db={db} />}
      {activeTab === 'sql' && isDemoEnabled() && <DbSqlConsoleTab c={c} db={db} />}
      </>)}
      </ErrorBoundary>
      {isAtp && <AccessDialog c={c} dbId={dbId} open={accessOpen} onClose={() => { setAccessOpen(false); recheckAtp(false); }} canManage={canAdmin} />}
    </div>
    </ExportCtx.Provider>
  );
}
