// features/sidebar/InfraNav.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
// The sidebar: environment / server / CDB / PDB tree, environment jump, dock.
import { Archive, Bell, BookOpen, CheckCircle2, ChevronRight, Clock, Cloud, Database, FileText, Folder, GitBranch, GitMerge, HardDrive, Info, KeyRound, LayoutDashboard, Layers, List, Plus, RefreshCw, Server, Settings, ShieldCheck, TrendingUp, User, Users } from 'lucide-react';
import { getDemoEngine, isDemoEnabled, setDemoEngine } from '../../demo/mockFetch';
import { envHue, hexToRgba, prefersReducedMotion } from '../../design/tokens';
import { Collapse, StatusDot } from '../../design/components/core';
import { DbMark } from '../../design/components/motion';
import { filterInfra, infraAncestors } from '../../lib/infraTree';
import { useEffect, useRef, useState } from 'react';

// Demo registry used automatically when no backend is reachable (or the real registry is
// empty), so this file is viewable/testable standalone. Real /api/registry/servers rows
// are used instead the moment they exist — this is purely a fallback.
export const kindIcon = { health: ShieldCheck, fragmentation: HardDrive, overview: LayoutDashboard, group: Folder, server: Server, database: Database, pdb: Database, tablespaces: HardDrive, sessions: Users, objects: List, users: User, dataguard: GitBranch, backups: Archive, bucket: Archive, alertlog: Bell, alerts: Bell, audit: ShieldCheck, capacity: TrendingUp, cron: Clock, 'admin-users': ShieldCheck, 'admin-collectors': RefreshCw, 'admin-settings': Settings, 'admin-credentials': KeyRound };
export const SIDEBAR_MIN = 232, SIDEBAR_MAX = 480, SIDEBAR_DEFAULT = 288;
export const clampSidebarW = (w) => { const n = Number(w); return Number.isFinite(n) ? Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(n))) : SIDEBAR_DEFAULT; };
export function loadCollapsed() { try { const v = JSON.parse(localStorage.getItem('dbops_tree_closed') || 'null'); if (Array.isArray(v)) return new Set(v.map(String)); } catch (_e) {} return new Set(['admin']); }
// ---- Sidebar rendering (Batch 34 / Quiet Signal §7.3): structure from rails + type, not tinted boxes.
// Environment = section header with an identity dot + a 2px identity rail; server / CDB / PDB = rows on 1px rails;
// selection = the same lime marker at every level. Expand/collapse animates (grid rows) and is remembered (Batch 32).
export function Chev({ open, c, onClick, label }) {
  return (<span role="button" tabIndex={-1} aria-label={label} onClick={(e) => { e.stopPropagation(); onClick(); }} className="inline-flex shrink-0 items-center justify-center rounded" style={{ width: 16, height: 16, color: c.textTertiary, cursor: 'pointer' }}><ChevronRight size={13} className={'chev' + (open ? ' open' : '')} /></span>);
}
export const Spacer = () => <span className="shrink-0" style={{ width: 16 }} />;
export function SelMark({ c }) { return <span className="absolute left-0 top-1.5 bottom-1.5 rounded-full" style={{ width: 2, backgroundColor: c.signal }} />; }
export function treeRow(c, sel, extra) { return { backgroundColor: sel ? c.raised : 'transparent', color: sel ? c.textPrimary : c.textSecondary, ...(extra || {}) }; }
export function EnvBadge({ c, env: shown }) {
  const env = shown.base || shown;
  if (!env.servers.length) return <span className="text-[11px] mono" style={{ color: c.textTertiary }}>—</span>;
  const crit = env.servers.filter((s) => s.status === 'crit').length, warn = env.servers.filter((s) => s.status === 'warn').length;
  const tip = `${env.servers.length} server${env.servers.length === 1 ? '' : 's'}` + (crit + warn ? ` · ${crit + warn} need${crit + warn === 1 ? 's' : ''} attention` : env.status === 'ok' ? ' · healthy' : ' · no data yet');
  return (
    <span className="inline-flex items-center gap-2 text-[11px] mono" data-tip={tip}>
      {crit > 0 && <span className="inline-flex items-center gap-1" style={{ color: c.crit }}><span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: c.crit }} />{crit}</span>}
      {warn > 0 && <span className="inline-flex items-center gap-1" style={{ color: c.warn }}><span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: c.warn }} />{warn}</span>}
      {crit + warn === 0 && <span className="inline-flex items-center gap-1" style={{ color: env.status === 'ok' ? hexToRgba(c.ok, 0.9) : c.textTertiary }}>{env.status === 'ok' ? <CheckCircle2 size={11} /> : null}{env.servers.length}</span>}
    </span>
  );
}
export function NavRow({ c, icon: Icon, label, active, onClick, badge, badgeTone, right, title, indent = 0, dataTour }) {
  return (
    <button onClick={onClick} data-tour={dataTour} data-tip={title || label} aria-current={active ? 'page' : undefined} className="focusable relative w-full flex items-center gap-2.5 h-8 rounded-lg text-left row-hover" style={{ paddingLeft: 10 + indent, paddingRight: 8, ...treeRow(c, active) }}>
      {active && <SelMark c={c} />}
      {Icon && <Icon size={15} strokeWidth={1.75} style={{ color: active ? c.textPrimary : c.textTertiary }} />}
      <span className="text-[13px] flex-1 truncate">{label}</span>
      {badge > 0 && <span className="text-[11px] mono px-1.5 rounded-full" style={{ backgroundColor: hexToRgba(badgeTone === 'crit' ? c.crit : c.warn, 0.16), color: badgeTone === 'crit' ? c.crit : c.warn }}>{badge}</span>}
      {right}
    </button>
  );
}
export function PdbItem({ c, p, selectedId, onSelect }) {
  const sel = selectedId === p.id;
  return (
    <button onClick={() => onSelect({ id: p.id, kind: 'pdb' })} data-cm={p.id} data-tip={p.label + ' · PDB' + (p.note ? ' · ' + p.note : '')} aria-current={sel ? 'page' : undefined} className="focusable relative w-full flex items-center gap-2 h-7 pl-2.5 pr-2 rounded-md text-left row-hover" style={treeRow(c, sel)}>
      {sel && <SelMark c={c} />}
      <DbMark status={p.status} id={p.id} />
      <span className="text-[13px] flex-1 truncate mono" style={{ letterSpacing: 0 }}>{p.label}</span>
      {p.note && <span className="text-[11px]" style={{ color: c.warn }}>{p.note}</span>}
    </button>
  );
}
export function CdbContainer({ c, d, isOpen, toggle, selectedId, onSelect }) {
  const sel = selectedId === d.id; const has = d.children.length > 0; const childSel = d.children.some((p) => p.id === selectedId);
  return (
    <div className="rounded-lg" style={{ backgroundColor: isOpen && has ? hexToRgba(c.raised, c.mode === 'light' ? 0.7 : 0.45) : 'transparent' }}>
      <button onClick={() => { onSelect({ id: d.id, kind: 'database' }); if (!isOpen && has) toggle(d.id); }} data-cm={d.id} data-tip={d.label + ' · CDB' + (d.role ? ' · ' + d.role : '')} aria-current={sel ? 'page' : undefined} aria-expanded={has ? isOpen : undefined}
        className="focusable relative w-full flex items-center gap-1.5 h-8 pl-1 pr-2 rounded-lg text-left row-hover" style={treeRow(c, sel)}>
        {sel && <SelMark c={c} />}
        {has ? <Chev c={c} open={isOpen} onClick={() => toggle(d.id)} label={isOpen ? 'Collapse CDB' : 'Expand CDB'} /> : <Spacer />}
        <Database size={14} strokeWidth={1.75} style={{ color: sel || childSel ? c.textPrimary : c.textTertiary }} />
        <span className="text-[13px] font-medium flex-1 truncate mono" style={{ letterSpacing: 0, color: sel || childSel ? c.textPrimary : undefined }}>{d.label}</span>
        <span className="text-[10px] font-semibold tracking-wider" style={{ color: c.textTertiary }}>CDB</span>
        {has && !isOpen && <span className="text-[11px] mono" style={{ color: c.textTertiary }}>{d.children.length}</span>}
        <DbMark status={d.status} id={d.id} />
      </button>
      {has && (<Collapse open={isOpen}>
        <div className="ml-[13px] pl-1.5 pb-1 pr-0.5 flex flex-col gap-px" style={{ borderLeft: `1px solid ${c.hairline}` }}>
          {d.children.map((p) => <PdbItem key={p.id} c={c} p={p} selectedId={selectedId} onSelect={onSelect} />)}
        </div>
      </Collapse>)}
    </div>
  );
}
export function ServerContainer({ c, s, isOpen, toggle, selectedId, onSelect }) {
  const open = isOpen(s.id); const sel = selectedId === s.id; const Icon = s.cloud ? Cloud : Server;
  const has = s.dbs.length > 0 || s.utils.length > 0;
  return (
    <div>
      <button onClick={() => { onSelect({ id: s.id, kind: 'server' }); if (!open) toggle(s.id); }} data-cm={s.id} data-tip={s.label + (s.cloud ? ' · cloud (hub-direct)' : '')} aria-current={sel ? 'page' : undefined} aria-expanded={open}
        className="focusable relative w-full flex items-center gap-1.5 h-8 pl-1 pr-2 rounded-lg text-left row-hover" style={treeRow(c, sel)}>
        {sel && <SelMark c={c} />}
        <Chev c={c} open={open} onClick={() => toggle(s.id)} label={open ? 'Collapse server' : 'Expand server'} />
        <Icon size={14} strokeWidth={1.75} style={{ color: sel ? c.textPrimary : c.textTertiary }} />
        <span className="text-[13px] flex-1 truncate">{s.label}</span>
        {s.issues > 0 && <span className="text-[11px] mono px-1.5 rounded-full" data-tip={`${s.issues} database${s.issues === 1 ? '' : 's'} / PDB${s.issues === 1 ? '' : 's'} need attention`} style={{ backgroundColor: hexToRgba(s.status === 'crit' ? c.crit : c.warn, 0.16), color: s.status === 'crit' ? c.crit : c.warn }}>{s.issues}</span>}
        <StatusDot status={s.status} c={c} size={6} />
      </button>
      {has && (<Collapse open={open}>
        <div className="ml-[13px] pl-1.5 py-0.5 flex flex-col gap-px" style={{ borderLeft: `1px solid ${c.hairline}` }}>
          {s.dbs.map((d) => (d.isCdb
            ? <CdbContainer key={d.id} c={c} d={d} isOpen={isOpen(d.id)} toggle={toggle} selectedId={selectedId} onSelect={onSelect} />
            : (<button key={d.id} onClick={() => onSelect({ id: d.id, kind: 'database' })} data-cm={d.id} data-tip={d.label + (d.atp ? ' · ATP' : ' · non-CDB')} aria-current={selectedId === d.id ? 'page' : undefined} className="focusable relative w-full flex items-center gap-1.5 h-8 pl-1 pr-2 rounded-lg text-left row-hover" style={treeRow(c, selectedId === d.id)}>
                {selectedId === d.id && <SelMark c={c} />}
                <Spacer />
                <Database size={14} strokeWidth={1.75} style={{ color: selectedId === d.id ? c.textPrimary : c.textTertiary }} />
                <span className="text-[13px] flex-1 truncate mono" style={{ letterSpacing: 0 }}>{d.label}</span>
                {d.atp && <span className="text-[10px] font-semibold tracking-wider px-1 rounded" style={{ color: c.textSecondary, border: `1px solid ${c.hairline}` }}>ATP</span>}
                <DbMark status={d.status} id={d.id} />
              </button>)))}
          {s.utils.map((u) => { const UI = kindIcon[u.kind] || Folder; const on = selectedId === u.id; return (
            <button key={u.id} onClick={() => onSelect({ id: u.id, kind: u.kind })} aria-current={on ? 'page' : undefined} className="focusable relative w-full flex items-center gap-1.5 h-7 pl-1 pr-2 rounded-lg text-left row-hover" style={treeRow(c, on, { color: on ? c.textPrimary : c.textTertiary })}>
              {on && <SelMark c={c} />}<Spacer /><UI size={13} strokeWidth={1.75} /><span className="text-xs flex-1 truncate">{u.label}</span>
            </button>); })}
        </div>
      </Collapse>)}
    </div>
  );
}
// diamond per environment, right of the INFRASTRUCTURE label: click = open that environment and scroll it to the top of the panel
export function EnvJump({ c, e, onJump, active }) {
  const env = e.base || e; const hue = envHue(c, env.env); const empty = env.servers.length === 0;
  const issue = env.status === 'crit' ? c.crit : env.status === 'warn' ? c.warn : null;
  return (
    <button onClick={onJump} disabled={empty} className="jump focusable relative h-6 w-6 flex items-center justify-center rounded-md" aria-label={`Jump to ${env.label}`} aria-current={active ? 'true' : undefined}
      data-tip={empty ? `${env.label} — no servers` : `Jump to ${env.label} · ${env.servers.length} server${env.servers.length === 1 ? '' : 's'}${issue ? ' · needs attention' : ''}${active ? ' · you are here' : ''}`} style={{ cursor: empty ? 'default' : 'pointer' }}>
      <span className={'block' + (active ? ' diamond-glow' : '')} style={{ width: 9, height: 9, transform: active ? 'rotate(45deg) scale(1.15)' : 'rotate(45deg)', borderRadius: 1.5, backgroundColor: empty ? 'transparent' : hue,
        border: empty ? `1.5px solid ${hexToRgba(hue, 0.5)}` : 'none', '--glow': hexToRgba(hue, 0.85), '--glow-soft': hexToRgba(hue, 0.25), boxShadow: active ? undefined : 'none', opacity: empty ? 1 : active ? 1 : 0.75 }} />
      {issue && <span className="absolute rounded-full" style={{ top: 2, right: 2, width: 5, height: 5, backgroundColor: issue, boxShadow: `0 0 0 1.5px ${c.surface}` }} />}
    </button>
  );
}
export function EnvContainer({ c, e, isOpen, toggle, selectedId, onSelect, searching, flash }) {
  const empty = e.servers.length === 0; const open = !empty && isOpen(e.id); const hue = envHue(c, e.env);
  return (
    <section id={'env-sec-' + e.env} aria-label={e.label} style={{ opacity: empty ? 0.55 : 1, scrollMarginTop: 4 }}>
      <button onClick={() => !empty && toggle(e.id)} disabled={empty} aria-expanded={empty ? undefined : open} className={'focusable w-full flex items-center gap-2 h-7 px-2 rounded-md text-left row-hover' + (flash ? ' env-flash' : '')} style={{ cursor: empty ? 'default' : 'pointer', '--flash': hexToRgba(hue, 0.7), '--flash-bg': hexToRgba(hue, 0.12) }} data-tip={empty ? `${e.label} — no servers` : e.label}>
        <span className="inline-block rounded-full shrink-0" style={{ width: 7, height: 7, backgroundColor: hue, boxShadow: `0 0 0 3px ${hexToRgba(hue, 0.16)}` }} />
        <span className="eyebrow flex-1 truncate" style={{ color: c.textSecondary }}>{e.label}</span>
        <EnvBadge c={c} env={e} />
        {!empty && <ChevronRight size={13} className={'chev' + (open ? ' open' : '')} style={{ color: c.textTertiary }} />}
      </button>
      {!empty && (<Collapse open={open}>
        <div className="ml-[10px] pl-1.5 mt-0.5 mb-1 flex flex-col gap-px" style={{ borderLeft: `2px solid ${hexToRgba(hue, 0.4)}` }}>
          {e.servers.map((s) => <ServerContainer key={s.id} c={c} s={s} isOpen={searching ? () => true : isOpen} toggle={toggle} selectedId={selectedId} onSelect={onSelect} />)}
        </div>
      </Collapse>)}
    </section>
  );
}
export function DockBtn({ c, icon: Icon, label, active, onClick, badge, badgeTone, open }) {
  return (
    <button onClick={onClick} data-tip={label} aria-label={label} aria-current={active ? 'page' : undefined} aria-expanded={open} className="focusable relative flex flex-col items-center justify-center gap-1 h-12 rounded-lg row-hover min-w-0" style={{ backgroundColor: active || open ? c.raised : 'transparent', color: active || open ? c.textPrimary : c.textTertiary }}>
      {active && <span className="absolute top-0 left-1/2 -translate-x-1/2 rounded-full" style={{ width: 18, height: 2, backgroundColor: c.signal }} />}
      <Icon size={16} strokeWidth={1.75} />
      <span className="text-[11px] leading-none truncate max-w-full px-1">{label}</span>
      {badge > 0 && <span className="absolute top-1 right-2 text-[10px] mono px-1 rounded-full leading-[14px]" style={{ backgroundColor: badgeTone === 'crit' ? c.crit : c.warn, color: badgeTone === 'crit' ? '#fff' : '#1A1200', minWidth: 14, textAlign: 'center' }}>{badge}</span>}
    </button>
  );
}
export function InfraNav({ c, envs, query, collapsed, toggle, selectedId, onSelect, alertCrit, alertWarn, showAudit }) {
  const shown = filterInfra(envs, query);
  const searching = !!String(query || '').trim();
  const isOpen = (id) => searching || !collapsed.has(id);
  const [flash, setFlash] = useState(null); const flashT = useRef(null);
  const [adminMenu, setAdminMenu] = useState(false); const dockRef = useRef(null);
  const activeEnv = (infraAncestors(envs).get(selectedId) || [])[0] || null;
  useEffect(() => {
    if (!adminMenu) return undefined;
    const away = (e) => { if (dockRef.current && !dockRef.current.contains(e.target)) setAdminMenu(false); };
    const esc = (e) => { if (e.key === 'Escape') setAdminMenu(false); };
    document.addEventListener('mousedown', away); window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc); };
  }, [adminMenu]);
  function jump(e) {
    if (!e.servers.length) return;
    if (collapsed.has(e.id)) toggle(e.id);
    clearTimeout(flashT.current); setFlash(null);
    // scroll the PANEL (one scroller) so the section header sits just under the sticky INFRASTRUCTURE row — now, and again after the expand animation
    const go = (smooth) => { const el = document.getElementById('env-sec-' + e.env); const sc = el && el.closest('[data-sidebar-scroll]'); if (!el || !sc) return;
      const head = sc.querySelector('[data-infra-head]'); const off = (head ? head.offsetHeight : 0) + 4;
      sc.scrollTo({ top: sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - off, behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' }); };
    requestAnimationFrame(() => { setFlash(e.id); go(true); setTimeout(() => go(true), 230); flashT.current = setTimeout(() => setFlash(null), 1200); });
  }
  const adminItems = [['admin-users', 'Users & roles', kindIcon['admin-users']], ['admin-registry', 'Registry', Plus], ['admin-collectors', 'Collectors', kindIcon['admin-collectors']], ['admin-credentials', 'Database accounts', kindIcon['admin-credentials']], ['admin-settings', 'System settings', kindIcon['admin-settings']], ['admin-notify', 'External notifications', Bell], ['admin-runbooks', 'Runbooks', BookOpen], ['about', 'About DBOps', Info]];   // about: Batch 67
  const inAdmin = String(selectedId || '').startsWith('admin-');
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div data-sidebar-scroll className="flex-1 min-h-0 overflow-y-auto px-1 pb-3">
        <div className="flex flex-col gap-px mb-2">
          <NavRow c={c} icon={LayoutDashboard} label="Overview" active={selectedId === 'overview'} onClick={() => onSelect({ id: 'overview', kind: 'overview' })} />
          <NavRow c={c} icon={Server} label="All servers" active={selectedId === 'servers-list'} onClick={() => onSelect({ id: 'servers-list', kind: 'nav' })} />
          {isDemoEnabled() && (
            <>
              <NavRow c={c} icon={Layers} label="Fleet rollup" dataTour="nav-fleet" active={selectedId === 'fleet'} onClick={() => onSelect({ id: 'fleet', kind: 'nav' })} />
              <NavRow c={c} icon={GitMerge} label="ETL & GoldenGate" dataTour="nav-etl" active={selectedId === 'etl'} onClick={() => onSelect({ id: 'etl', kind: 'nav' })} />
            </>
          )}
        </div>
        {isDemoEnabled() && (
          <div className="px-2 mb-2" data-tour="engine-switch">
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg" style={{ backgroundColor: c.void, border: `1px solid ${c.hairline}` }}>
              {[['oracle', 'Oracle + ATP'], ['mysql', 'MySQL (v5.0)']].map(([id, lbl]) => {
                const on = getDemoEngine() === id;
                return (
                  <button key={id} type="button" onClick={() => { setDemoEngine(id); window.location.href = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/'; }}
                    className="focusable py-1 rounded-md text-[11px] font-medium" style={{ backgroundColor: on ? c.raised : 'transparent', color: on ? c.signal : c.textTertiary }}>
                    {lbl}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div data-infra-head className="sticky top-0 z-[2] flex items-center justify-between pl-2 pr-0.5 py-1.5" style={{ backgroundColor: c.surface }}>
          <p className="eyebrow" style={{ color: c.textTertiary }}>Infrastructure</p>
          <div className="flex items-center" role="toolbar" aria-label="Jump to an environment">{envs.map((e) => <EnvJump key={e.id} c={c} e={e} active={activeEnv === e.id} onJump={() => jump(e)} />)}</div>
        </div>
        <nav aria-label="Infrastructure" data-tour="infra-tree" className="flex flex-col gap-1 mt-0.5">
          {shown.map((e) => <EnvContainer key={e.id} c={c} e={e} isOpen={isOpen} toggle={toggle} selectedId={selectedId} onSelect={onSelect} searching={searching} flash={flash === e.id} />)}
          {searching && shown.length === 0 && <p className="text-xs px-3 py-4 text-center" style={{ color: c.textTertiary }}>Nothing matches “{query}”.</p>}
        </nav>
      </div>
      <div ref={dockRef} data-tour="sidebar-dock" className="relative pt-1.5 px-0.5 grid gap-0.5" style={{ borderTop: `1px solid ${c.hairline}`, gridTemplateColumns: `repeat(${showAudit ? 4 : 3}, minmax(0, 1fr))` }}>
        {adminMenu && (
          <div role="menu" aria-label="Admin" className="pop-in absolute left-0 right-0 bottom-full mb-2 p-1.5 rounded-xl flex flex-col gap-px z-20" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadowPop }}>
            <p className="eyebrow px-2.5 pt-1 pb-1.5" style={{ color: c.textTertiary }}>Admin</p>
            {adminItems.map(([id, label, I]) => <NavRow key={id} c={c} icon={I} label={label} active={selectedId === id} onClick={() => { setAdminMenu(false); onSelect({ id, kind: id }); }} />)}
          </div>
        )}
        <DockBtn c={c} icon={TrendingUp} label="Capacity" active={selectedId === 'capacity'} onClick={() => onSelect({ id: 'capacity', kind: 'capacity' })} />
        <DockBtn c={c} icon={Bell} label="Alerts" active={selectedId === 'alerts'} onClick={() => onSelect({ id: 'alerts', kind: 'alerts' })} badge={alertCrit + alertWarn} badgeTone={alertCrit ? 'crit' : 'warn'} />
        {showAudit && <DockBtn c={c} icon={FileText} label="Audit" active={selectedId === 'audit'} onClick={() => onSelect({ id: 'audit', kind: 'audit' })} />}
        <DockBtn c={c} icon={Settings} label="Admin" active={inAdmin} open={adminMenu} onClick={() => setAdminMenu((v) => !v)} />
      </div>
    </div>
  );
}
