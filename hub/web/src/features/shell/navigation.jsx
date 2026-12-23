// features/shell/navigation.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
// Breadcrumbs, search, command palette, notifications, live chip, theme toggle, fleet strip.
import { GOTO_HINT } from '../../lib/shortcuts';   // Batch 70
import { AlertTriangle, Bell, BellRing, BookOpen, Megaphone, CalendarDays, CheckCircle2, ChevronRight, Circle, Clock, Cloud, CornerDownLeft, Database, FileText, Info, KeyRound, LayoutDashboard, Moon, Plus, RefreshCw, Search, Server, Settings, Sparkles, Sun, TrendingUp, User, Users, X } from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chip, StatusDot } from '../../design/components/core';
import { envHue, healthTint, hexToRgba } from '../../design/tokens';
import { dbLabel, timeAgo } from '../../lib/format';
import { dbHealth, isDownState } from '../../lib/health';
import { ENV_META } from '../../lib/constants';
import { createPortal } from 'react-dom';
import { Select } from '../../design/components/forms';
import { useContextMenu } from '../../design/components/contextMenu';   // Batch 83
import { bellItems } from '../../lib/menuModel';                         // Batch 83

export function nodeMatches(node, q) {
  if (!q) return true;
  const query = q.toLowerCase();
  if (node.label.toLowerCase().includes(query)) return true;
  if (node.children) return node.children.some((ch) => nodeMatches(ch, query));
  return false;
}
export function getPath(selectedId, dbTab, servers) {
  if (selectedId === 'overview') return [{ id: 'overview', label: 'Overview' }];
  if (selectedId === 'servers-list') return [{ id: 'servers-list', label: 'Servers' }];
  if (selectedId === 'alerts') return [{ id: 'alerts', label: 'Alerts' }];
  if (selectedId === 'capacity') return [{ id: 'capacity', label: 'Capacity planning' }];
  if (selectedId === 'audit') return [{ id: 'audit', label: 'Audit log' }];
  if (selectedId === 'profile') return [{ id: 'profile', label: 'Profile settings' }];
  if (selectedId === 'about') return [{ id: 'about', label: 'About DBOps' }];   // Batch 67
  if (selectedId === 'maintenance') return [{ id: 'maintenance', label: 'Planned downtime' }];   // Batch 75
  if (selectedId === 'reports') return [{ id: 'reports', label: 'Reports' }];   // Batch 77
  if (selectedId === 'broadcasts') return [{ id: 'broadcasts', label: 'Broadcasts' }];   // Batch 80
  if (selectedId === 'admin-users') return [{ id: 'admin', label: 'Admin', clickable: false }, { id: 'admin-users', label: 'Users & roles' }];
  if (selectedId === 'admin-registry') return [{ id: 'admin', label: 'Admin', clickable: false }, { id: 'admin-registry', label: 'Registry' }];
  if (selectedId === 'admin-collectors') return [{ id: 'admin', label: 'Admin', clickable: false }, { id: 'admin-collectors', label: 'Collectors' }];
  if (selectedId === 'admin-settings') return [{ id: 'admin', label: 'Admin', clickable: false }, { id: 'admin-settings', label: 'System settings' }];
  if (selectedId === 'admin-notify') return [{ id: 'admin', label: 'Admin', clickable: false }, { id: 'admin-notify', label: 'External notifications' }];   // Batch 76
  if (selectedId === 'admin-runbooks') return [{ id: 'admin', label: 'Admin', clickable: false }, { id: 'admin-runbooks', label: 'Runbooks' }];   // Batch 79
  if (selectedId === 'admin-credentials') return [{ id: 'admin', label: 'Admin', clickable: false }, { id: 'admin-credentials', label: 'Database accounts' }];
  const tabLabelMap = { health: 'Health', pdbs: 'PDBs', info: null, tablespaces: 'Tablespaces', sessions: 'Sessions', objects: 'Objects', users: 'Users', dataguard: 'Data Guard', archivelog: 'Archivelog', redo: 'Redo', backups: 'Backups', alertlog: 'Alert log', downtime: 'Downtime', resources: 'Resources', analysis: 'Analysis' };
  if (typeof selectedId === 'string' && selectedId.startsWith('bucket-')) {
    const s = (servers || []).find((x) => x.id === Number(selectedId.replace('bucket-', '')));
    return [{ id: 'servers-list', label: 'Servers', clickable: false }, { id: `srv-${s ? s.id : ''}`, label: s ? s.hostname : 'ATP' }, { id: selectedId, label: 'Bucket' }];
  }
  if (typeof selectedId === 'string' && selectedId.startsWith('cron-')) {
    const s = (servers || []).find((x) => x.id === Number(selectedId.replace('cron-', '')));
    return [{ id: 'servers-list', label: 'Servers', clickable: false }, { id: `srv-${s ? s.id : ''}`, label: s ? s.hostname : selectedId }, { id: selectedId, label: 'Cron jobs' }];
  }
  if (typeof selectedId === 'string' && selectedId.startsWith('pdb-')) {
    for (const s of servers || []) {
      for (const d of s.databases || []) {
        for (const p of d.pdbs || []) {
          if (`pdb-${p.id}` === selectedId) {
            const path = [{ id: 'servers-list', label: 'Servers', clickable: false }, { id: `srv-${s.id}`, label: s.hostname }, { id: `db-${d.id}`, label: d.name }, { id: selectedId, label: p.name }];
            if (tabLabelMap[dbTab]) path.push({ id: `${selectedId}-${dbTab}`, label: tabLabelMap[dbTab] });
            return path;
          }
        }
      }
    }
  }
  // Live: build the DB / server breadcrumb from the registry tree (no dummy data).
  if (typeof selectedId === 'string' && selectedId.startsWith('db-')) {
    for (const s of servers || []) {
      for (const d of s.databases || []) {
        if (`db-${d.id}` === selectedId) {
          const p = [{ id: 'servers-list', label: 'Servers', clickable: false }, { id: `srv-${s.id}`, label: s.hostname }, { id: selectedId, label: d.name, tab: 'health' }];
          if (tabLabelMap[dbTab]) p.push({ id: `${selectedId}-${dbTab}`, label: tabLabelMap[dbTab] });
          return p;
        }
      }
    }
  }
  if (typeof selectedId === 'string' && selectedId.startsWith('srv-')) {
    const s = (servers || []).find((x) => `srv-${x.id}` === selectedId);
    if (s) return [{ id: 'servers-list', label: 'Servers', clickable: false }, { id: selectedId, label: s.hostname }];
  }
  return [{ id: 'overview', label: 'Overview' }];
}
export function Breadcrumb({ path, onNavigate, c }) {
  return (<nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs whitespace-nowrap min-w-0 overflow-hidden">{path.map((seg, i) => (<span key={i} className="flex items-center gap-1.5 shrink-0">{i > 0 && <ChevronRight size={11} style={{ color: c.textTertiary }} />}<button disabled={seg.clickable === false} onClick={() => onNavigate(seg)} className="focusable rounded px-0.5 disabled:cursor-default hover:underline underline-offset-4" style={{ color: i === path.length - 1 ? c.textSecondary : c.textTertiary, backgroundColor: 'transparent' }}>{seg.label}</button></span>))}</nav>);
}
export function GlobalSearch({ c, servers, onNavigate, onQueryChange }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  function change(v) { setQ(v); setOpen(true); }
  function clear() { setQ(''); }
  const items = [];
  servers.forEach((s) => { items.push({ id: `srv-${s.id}`, label: s.hostname, sub: 'Server' }); (s.databases || []).forEach((d) => items.push({ id: `db-${d.id}`, label: d.name + ' (' + s.hostname + ')', sub: 'Database' })); });
  items.push({ id: 'admin-users', label: 'Users & roles', sub: 'Admin' }, { id: 'admin-registry', label: 'Registry', sub: 'Admin' }, { id: 'admin-collectors', label: 'Collectors', sub: 'Admin' }, { id: 'admin-credentials', label: 'Database accounts', sub: 'Admin' }, { id: 'admin-settings', label: 'System settings', sub: 'Admin' }, { id: 'admin-notify', label: 'External notifications', sub: 'Admin' }, { id: 'admin-runbooks', label: 'Runbooks', sub: 'Admin' });
  const matches = q ? items.filter((i) => i.label.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [];
  return (
    <div className="relative flex-1 max-w-md mx-6">
      <div className="flex items-center gap-2 px-3 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
        <Search size={13} style={{ color: c.textTertiary }} />
        <input value={q} onChange={(e) => change(e.target.value)} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} placeholder="Go to a server, database or page…" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} />
        {q && <button onMouseDown={(e) => e.preventDefault()} onClick={clear} className="focusable shrink-0" style={{ color: c.textTertiary }}><X size={13} /></button>}
      </div>
      {open && matches.length > 0 && (
        <div className="absolute left-0 right-0 mt-1 rounded-md overflow-hidden z-40 transition-colors duration-150" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
          {matches.map((m) => (<button key={m.id} onMouseDown={() => { onNavigate(m.id); clear(); setOpen(false); }} className="row-hover focusable flex items-center justify-between w-full text-left px-3 py-2 text-sm transition-colors duration-150"><span>{m.label}</span><span className="text-xs" style={{ color: c.textTertiary }}>{m.sub}</span></button>))}
        </div>
      )}
    </div>
  );
}
export function NotificationBell({ c, n, onNavigate, team, TeamList, onOpenTeam }) {   // team / TeamList / onOpenTeam: Batch 80
  const [open, setOpen] = useState(false); const [only, setOnly] = useState('all'); const ref = useRef(null);
  const close = useCallback(() => { setOpen(false); if (n.unread > 0) n.markRead(); }, [n]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) close(); };
    const esc = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', away); window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc); };
  }, [open, close]);
  const sevCol = (s) => (s === 'crit' ? c.crit : s === 'warn' ? c.warn : s === 'ok' ? c.ok : c.signal);
  const teamN = (team && team.unseen) || 0;   // Batch 80
  const items = n.items.filter((x) => only === 'all' || (only === 'problems' ? x.severity === 'crit' || x.severity === 'warn' : true));
  const go = (x) => { if (x.databaseId != null) onNavigate('db-' + x.databaseId); else if (x.serverId != null) onNavigate('srv-' + x.serverId); close(); };
  const cm = useContextMenu((e, m) => { const el = e.target.closest ? e.target.closest('[data-bi]') : null; const x = el ? items[Number(el.getAttribute('data-bi'))] : null; return x ? bellItems(x, m.act, () => go(x)) : null; });   // Batch 83
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => (open ? close() : setOpen(true))} className="focusable relative p-1.5 rounded-md transition-colors duration-150" data-tip="Notifications" aria-label="Notifications" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
        {n.unread + teamN > 0 ? <BellRing size={14} style={{ color: c.signal }} /> : <Bell size={14} style={{ color: c.textSecondary }} />}
        {n.unread + teamN > 0 && <span className="absolute -top-1.5 -right-1.5 text-[10px] mono px-1 rounded-full" style={{ backgroundColor: n.unread ? c.crit : c.signal, color: n.unread ? '#fff' : c.onSignal, minWidth: 16, textAlign: 'center' }}>{n.unread + teamN > 99 ? '99+' : n.unread + teamN}</span>}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 rounded-lg shadow-xl z-50 flex flex-col" style={{ width: 400, maxHeight: 520, backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
          <div className="flex items-center justify-between px-4 py-3" style={{ borderBottom: `1px solid ${c.hairline}` }}>
            <h2 className="text-sm font-medium">Notifications</h2>
            <div className="flex items-center gap-2">
              <div className="flex gap-1 rounded-md p-0.5" style={{ backgroundColor: c.raised }}>{[['all', 'All'], ['problems', 'Problems'], ...(team ? [['team', 'Team' + (teamN ? ' · ' + teamN : '')]] : [])].map(([v, l]) => <Chip key={v} c={c} active={only === v} onClick={() => setOnly(v)}>{l}</Chip>)}</div>
              {only !== 'team' && <button onClick={() => n.markRead()} disabled={n.unread === 0} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ color: n.unread ? c.signal : c.textTertiary }}>Mark all read</button>}
            </div>
          </div>
          <div style={{ overflowY: 'auto' }} {...cm}>
            {only === 'team' && TeamList ? <TeamList c={c} team={team} onOpenAll={(id) => { close(); onOpenTeam(id); }} />
              : !n.ready ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Notifications need migration 025 on the database.</p>
              : items.length === 0 ? <p className="p-6 text-sm text-center" style={{ color: c.textTertiary }}>{only === 'problems' ? 'No problems reported.' : 'No events yet.'}</p>
              : items.map((x) => { const Icon = x.severity === 'ok' ? CheckCircle2 : x.severity === 'info' ? Circle : AlertTriangle; const unread = x.id > n.lastSeen; return (
                <button key={x.id} data-bi={items.indexOf(x)} onClick={() => go(x)} className="focusable row-hover w-full text-left flex items-start gap-3 px-4 py-3" style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: unread ? hexToRgba(sevCol(x.severity), 0.06) : 'transparent' }}>
                  <span className="mt-0.5 shrink-0" style={{ color: sevCol(x.severity) }}><Icon size={14} /></span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-2"><span className="text-xs font-medium truncate" style={{ color: c.textPrimary }}>{x.title}</span>{unread && <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: c.signal }} />}</span>
                    {x.message && <span className="block text-[11px] mt-0.5" style={{ color: c.textSecondary, wordBreak: 'break-word' }}>{x.message}</span>}
                    <span className="flex items-center gap-2 mt-1 text-[10px]" style={{ color: c.textTertiary }}><span>{timeAgo(x.at)}</span>{x.env && <span className="mono px-1 rounded" style={{ backgroundColor: c.raised }}>{x.env}</span>}<span>{x.category}</span></span>
                  </span>
                </button>); })}
          </div>
        </div>
      )}
    </div>
  );
}
// Fleet strip — one segment per database, coloured by health, on every page (design doc §7.2). Healthy = dim; problems stand out.
export function FleetStrip({ c, fleet, onNavigate }) {
  const dbs = (fleet && fleet.data && fleet.data.databases) || [];
  if (!dbs.length) return null;
  const order = { crit: 0, warn: 1, unknown: 2, ok: 3 };
  const list = [...dbs].map((d) => ({ d, h: dbHealth(d) })).sort((a, b) => (order[a.h] ?? 9) - (order[b.h] ?? 9) || String(a.d.name).localeCompare(String(b.d.name)));
  const bad = list.filter((x) => x.h === 'crit' || x.h === 'warn').length;
  return (
    <div className="px-6 flex items-center gap-3" style={{ height: 18 }}>
      <div className="fleet-strip flex-1 flex gap-[3px]" role="list" aria-label={`Fleet health: ${dbs.length} databases, ${bad} need attention`}>
        {list.map(({ d, h }) => (
          <button key={d.id} role="listitem" data-cm={'db-' + d.id} onClick={() => onNavigate('db-' + d.id)} data-tip={`${dbLabel({ name: d.name, host: d.host })} · ${h === 'ok' ? 'healthy' : h === 'unknown' ? 'no data' : isDownState(d.instance_status) ? d.instance_status : h === 'crit' ? 'critical' : 'warning'}`}
            aria-label={`${d.name} ${h}`} className="flex-1 h-full rounded-full" style={{ minWidth: 6, backgroundColor: healthTint(c, h) }} />
        ))}
      </div>
      <span className="text-[11px] mono shrink-0" style={{ color: bad ? (list[0].h === 'crit' ? c.crit : c.warn) : c.textTertiary }}>{bad ? `${bad} of ${dbs.length} need attention` : `${dbs.length} healthy`}</span>
    </div>
  );
}
export function LiveChip({ c, interval, setInterval: setIv, elapsed, options }) {
  const on = interval !== 'off';
  return (
    <label className="relative flex items-center gap-2 h-8 pl-2.5 pr-1.5 rounded-lg cursor-pointer" data-tip="Auto-refresh interval" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
      <span className={on ? 'breathe' : ''} style={{ width: 7, height: 7, borderRadius: 999, backgroundColor: on ? c.signal : c.textTertiary }} />
      <span className="text-xs" style={{ color: c.textSecondary }}>{on ? 'Live' : 'Paused'}<span className="mono ml-1.5" style={{ color: c.textTertiary }}>{elapsed}s</span></span>
      <Select value={interval} onChange={(e) => setIv(e.target.value)} aria-label="Auto-refresh interval" className="bare text-xs bg-transparent outline-none cursor-pointer" style={{ color: c.textPrimary, border: 'none' }}>
        {options.map(([v, l]) => <option key={v} value={v} style={{ color: '#111' }}>{l}</option>)}
      </Select>
    </label>
  );
}
export function ThemeToggle({ c, mode, onToggle }) {
  return (
    <button onClick={onToggle} aria-label={mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} data-tip={mode === 'dark' ? 'Light theme' : 'Dark theme'} className="focusable h-8 w-8 flex items-center justify-center rounded-lg overflow-hidden" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
      <span key={mode} className="pop-in inline-flex" style={{ color: c.textSecondary }}>{mode === 'dark' ? <Sun size={15} /> : <Moon size={15} />}</span>
    </button>
  );
}
// ---- Command palette (Ctrl/⌘K): jump to any page / server / database / PDB, or run a shell action ----
export function paletteItems({ servers, fleet, perms, actions }) {
  const fd = Object.fromEntries((((fleet && fleet.data) || {}).databases || []).map((d) => [d.id, d]));
  const out = [];
  const pages = [['overview', 'Overview', LayoutDashboard], ['servers-list', 'All servers', Server], ['capacity', 'Capacity', TrendingUp], ['alerts', 'Alerts', Bell], ['maintenance', 'Planned downtime', Clock], ['reports', 'Reports — daily, weekly, monthly', CalendarDays], ['broadcasts', 'Broadcasts — messages to the team', Megaphone],   // reports: Batch 77
    ...(perms.includes('view.audit') ? [['audit', 'Audit log', FileText]] : []), ['admin-users', 'Users & roles', Users], ['admin-registry', 'Registry — add servers & databases', Plus],
    ['admin-collectors', 'Collectors', RefreshCw], ['admin-credentials', 'Database accounts', KeyRound], ['admin-settings', 'System settings', Settings], ['admin-notify', 'External notifications — email, Google Chat, webhooks', BellRing], ['admin-runbooks', 'Runbooks — what to do per alert', BookOpen], ['profile', 'Profile & appearance', User], ['about', "About DBOps — versions & what's new", Info]];
  for (const [id, label, icon] of pages) out.push({ group: 'Pages', id, label, icon, hint: GOTO_HINT[id], hay: label });   // hint: Batch 70
  for (const s of servers || []) {
    const env = String(s.environment || '').toUpperCase();
    out.push({ group: 'Servers', id: 'srv-' + s.id, label: s.hostname, sub: (ENV_META[env] || {}).label || env || '', env, icon: s.connectionMethod === 'hub_direct' ? Cloud : Server, mono: true, hay: s.hostname + ' ' + env + ' ' + ((ENV_META[env] || {}).label || '') });
    for (const d of s.databases || []) {
      const h = dbHealth(fd[d.id]);
      out.push({ group: 'Databases', id: 'db-' + d.id, label: d.name, sub: s.hostname, env, health: fd[d.id] ? h : null, icon: Database, mono: true, hay: d.name + ' ' + s.hostname + ' ' + env });
      for (const p of d.pdbs || []) out.push({ group: 'Databases', id: 'pdb-' + p.id, label: p.name, sub: `PDB in ${d.name} · ${s.hostname}`, env, icon: Database, mono: true, pdb: true, hay: p.name + ' ' + d.name + ' ' + s.hostname + ' pdb' });
    }
  }
  for (const a of actions) out.push({ group: 'Actions', id: 'act:' + a.id, label: a.label, icon: a.icon, run: a.run, hint: a.hint, hay: a.label + ' ' + (a.keywords || '') });
  return out;
}
export function CommandPalette({ c, open, onClose, servers, fleet, perms, actions, onNavigate }) {
  const [q, setQ] = useState(''); const [act, setAct] = useState(0); const listRef = useRef(null); const inputRef = useRef(null);
  useEffect(() => { if (open) { setQ(''); setAct(0); setTimeout(() => inputRef.current && inputRef.current.focus(), 0); } }, [open]);
  const all = useMemo(() => (open ? paletteItems({ servers, fleet, perms, actions }) : []), [open, servers, fleet, perms, actions]);
  const results = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return all.filter((x) => x.group === 'Pages' || x.group === 'Actions').slice(0, 14);
    const scored = [];
    for (const it of all) {
      const hay = it.hay.toLowerCase(); if (!words.every((w) => hay.includes(w))) continue;
      const l = it.label.toLowerCase(); const score = (l === words[0] ? 0 : l.startsWith(words[0]) ? 1 : l.includes(words[0]) ? 2 : 3) + (it.group === 'Pages' ? 0.5 : 0);
      scored.push([score, it]);
    }
    const order = { Databases: 0, Servers: 1, Pages: 2, Actions: 3 };
    return scored.sort((a, b) => order[a[1].group] - order[b[1].group] || a[0] - b[0]).slice(0, 40).map((x) => x[1]);
  }, [q, all]);
  useEffect(() => { setAct(0); }, [q]);
  useEffect(() => { const el = listRef.current && listRef.current.querySelector('[data-active="1"]'); if (el) el.scrollIntoView({ block: 'nearest' }); }, [act]);
  if (!open) return null;
  const choose = (it) => { if (!it) return; onClose(); if (it.run) it.run(); else onNavigate(it.id); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAct((a) => Math.min(results.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAct((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(results[act]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };
  let lastGroup = null;
  return createPortal(
    <div className="overlay fixed inset-0 z-[80] flex justify-center px-4" style={{ backgroundColor: 'rgba(5,7,9,0.55)', paddingTop: '12vh' }} onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Command palette" onMouseDown={(e) => e.stopPropagation()} className="pop-in w-full flex flex-col rounded-2xl overflow-hidden self-start" style={{ maxWidth: 640, backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadowPop, maxHeight: '70vh' }}>
        <div className="flex items-center gap-3 px-4 h-14" style={{ borderBottom: `1px solid ${c.hairline}` }}>
          <Search size={17} style={{ color: c.textTertiary }} />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Jump to a database, server or page — or run an action…" aria-label="Command palette search"
            role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-activedescendant={results[act] ? 'cmdk-' + act : undefined}
            className="bare flex-1 min-w-0 bg-transparent text-[15px] outline-none" style={{ color: c.textPrimary }} />
          <kbd className="k">Esc</kbd>
        </div>
        <div ref={listRef} id="cmdk-list" role="listbox" className="flex-1 overflow-y-auto p-2">
          {results.length === 0 && <p className="text-sm text-center py-10" style={{ color: c.textTertiary }}>Nothing matches “{q}”.</p>}
          {results.map((it, i) => {
            const head = it.group !== lastGroup ? <p key={'h' + it.group} className="eyebrow px-2.5 pt-2.5 pb-1" style={{ color: c.textTertiary }}>{it.group}</p> : null; lastGroup = it.group;
            const on = i === act; const I = it.icon || Circle;
            return (<Fragment key={it.id}>{head}
              <div id={'cmdk-' + i} role="option" aria-selected={on} data-active={on ? '1' : '0'} onMouseMove={() => setAct(i)} onClick={() => choose(it)}
                className="relative flex items-center gap-3 px-2.5 h-10 rounded-lg cursor-pointer" style={{ backgroundColor: on ? c.raised : 'transparent' }}>
                {on && <span className="absolute left-0 top-2 bottom-2 rounded-full" style={{ width: 2, backgroundColor: c.signal }} />}
                <I size={15} style={{ color: on ? c.textPrimary : c.textTertiary, opacity: it.pdb ? 0.7 : 1 }} />
                <span className={'text-sm truncate ' + (it.mono ? 'mono' : '')} style={{ color: c.textPrimary }}>{it.label}</span>
                {it.sub && <span className="text-xs truncate" style={{ color: c.textTertiary }}>{it.sub}</span>}
                <span className="ml-auto flex items-center gap-2 shrink-0">
                  {it.env && <span className="inline-block rounded-full" data-tip={it.env} style={{ width: 6, height: 6, backgroundColor: envHue(c, it.env) }} />}
                  {it.health && <StatusDot status={it.health} c={c} size={6} />}
                  {it.hint && <kbd className="k">{it.hint}</kbd>}
                  {on && <CornerDownLeft size={13} style={{ color: c.textTertiary }} />}
                </span>
              </div></Fragment>);
          })}
        </div>
        <div className="flex items-center gap-4 px-4 h-9 text-[11px]" style={{ borderTop: `1px solid ${c.hairline}`, color: c.textTertiary }}>
          <span><kbd className="k">↑</kbd> <kbd className="k">↓</kbd> move</span><span><kbd className="k">↵</kbd> open</span><span><kbd className="k">Esc</kbd> close</span>
          <span className="ml-auto inline-flex items-center gap-1.5"><Sparkles size={12} /><kbd className="k">/</kbd> filter sidebar · <kbd className="k">[</kbd> fold it</span>
        </div>
      </div>
    </div>, document.body);
}
export const isMac = () => { try { return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent); } catch (_e) { return false; } };
