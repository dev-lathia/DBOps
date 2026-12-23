// features/database/tabs/PrivilegesTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../../design/components/motion';
import { hexToRgba } from '../../../design/tokens';
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Search, Share2, X } from 'lucide-react';
import { api } from '../../../lib/api';
import { KpiTile, LiveEmpty, LiveErr, LiveSpinner, WarnNote } from '../../../design/components/core';
import { fmtNum } from '../../../lib/format';
import { SectionCard } from '../../../design/components/card';
import { MindMap } from '../../../design/components/MindMap';
import { DataTable } from '../../../design/components/DataTable';
import { Popover } from '../../../design/components/Popover';
import { REL_IDENT, RelationMapModal } from '../../maps/relations';
import { FindingList } from '../shared';

// ================= batch 25.5: Privileges — who has what (users, roles, system / object / role grants, effective access) =================
export const privChip = (c, text, tone) => { const col = tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : tone === 'ok' ? c.ok : tone === 'signal' ? c.signal : c.textTertiary; return <span className="text-[10px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: hexToRgba(col, 0.14), color: col, whiteSpace: 'nowrap' }}>{text}</span>; };
export function privFlatSys(g) {
  const out = []; let k = 0;
  ((g.direct && g.direct.sys) || []).forEach((s) => out.push({ _k: k++, privilege: s.privilege, admin: s.admin, source: 'Direct', via: '—', enabled: true }));
  (g.via_roles || []).forEach((v) => (v.sys || []).forEach((s) => out.push({ _k: k++, privilege: s.privilege, admin: s.admin, source: v.via_public ? 'PUBLIC role' : 'Role', via: v.path.slice(1).join(' → '), enabled: v.enabled })));
  ((g.public && g.public.sys) || []).forEach((s) => out.push({ _k: k++, privilege: s.privilege, admin: s.admin, source: 'PUBLIC', via: 'PUBLIC', enabled: true }));
  return out;
}
export function privFlatObj(g) {
  const out = []; let k = 0;
  ((g.direct && g.direct.objects) || []).forEach((o) => out.push({ _k: k++, owner: o.owner, object: o.object, type: o.type, privilege: o.privilege, grantable: o.grantable, grantor: o.grantor, source: 'Direct', via: '—', enabled: true }));
  (g.via_roles || []).forEach((v) => (v.objects || []).forEach((o) => out.push({ _k: k++, owner: o.owner, object: o.object, type: o.type, privilege: o.privilege, grantable: o.grantable, grantor: o.grantor, source: v.via_public ? 'PUBLIC role' : 'Role', via: v.path.slice(1).join(' → '), enabled: v.enabled })));
  ((g.public && g.public.objects) || []).forEach((o) => out.push({ _k: k++, owner: o.owner, object: o.object, type: o.type, privilege: o.privilege, grantable: false, grantor: o.grantor, source: 'PUBLIC', via: 'PUBLIC', enabled: true }));
  return out;
}
// R7: show what a role / PUBLIC node actually carries (its system privileges + objects), not just counts.
export const PRIVEE_MAX = 40;   // cap per-node children so a hugely-granted role doesn't flood the map
export function carryChildren(items, base) {
  const arr = (items || []).slice(0, PRIVEE_MAX);
  const out = arr.map((s, i) => {
    const name = s.privilege || (s.object ? `${s.owner}.${s.object}` : '');
    return { id: `${base}-${i}`, label: name + (s.admin ? ' (ADMIN)' : '') + (s.privilege && s.privilege !== (s.object ? `${s.owner}.${s.object}` : '') && !s.object ? '' : (s.type ? ' · ' + s.type : '')), sublabel: s.object ? s.privilege + (s.grantable ? ' (grantable)' : '') : (s.admin ? 'admin option' : '') };
  });
  const extra = (items || []).length - arr.length;
  if (extra > 0) out.push({ id: `${base}-more`, label: `+ ${extra} more`, sublabel: 'see the Grants list' });
  return out;
}
export function buildPrivTree(g) {
  const byRole = {};
  (g.via_roles || []).forEach((v) => {
    // what this role carries: its own system privileges + object grants
    const sysKids = carryChildren(v.sys, 'r-' + v.role + '-s');
    const objKids = carryChildren(v.objects, 'r-' + v.role + '-o');
    const carry = [];
    if (v.sys && v.sys.length) carry.push({ id: 'r-' + v.role + '-sys', label: `System (${v.sys.length})`, children: sysKids });
    if (objKids.length) carry.push({ id: 'r-' + v.role + '-obj', label: `Objects (${v.object_count})`, sublabel: v.objects_listed === false ? 'counts only' : undefined, children: objKids });
    byRole[v.role] = { id: 'r-' + v.role, label: v.role, sublabel: `${(v.sys || []).length} system · ${v.object_count} object${v.admin ? ' · admin option' : ''}${v.enabled ? '' : ' · not default'}`, status: v.role === 'DBA' ? 'crit' : v.admin ? 'warn' : undefined, children: carry.length ? carry : [] };
  });
  const top = [];
  (g.via_roles || []).forEach((v) => { const parent = v.path.length > 2 ? byRole[v.path[v.path.length - 2]] : null; (parent ? parent.children : top).push(byRole[v.role]); });
  const kids = [...top];
  if (g.public && (g.public.object_count || (g.public.sys || []).length)) {
    const pubCarry = [];
    if (g.public.sys && g.public.sys.length) pubCarry.push({ id: 'pub-sys', label: `System (${g.public.sys.length})`, children: carryChildren(g.public.sys, 'pub-s') });
    if (g.public.object_count || (g.public.objects || []).length) pubCarry.push({ id: 'pub-obj', label: `Objects (${g.public.object_count})`, children: carryChildren(g.public.objects, 'pub-o') });
    kids.push({ id: 'pub', label: 'PUBLIC', sublabel: `${g.public.object_count} object · ${(g.public.sys || []).length} system`, children: pubCarry });
  }
  return { id: 'root', label: g.principal, sublabel: `${String(g.kind || '').toLowerCase()} · ${g.totals.direct_sys} direct system · ${g.totals.direct_objects} direct object`, children: kids };
}
export function buildMembersTree(m) {
  const kids = [];
  if ((m.roles_holding || []).length) kids.push({ id: 'rh', label: 'Roles that contain it', sublabel: String(m.roles_holding.length), children: m.roles_holding.map((r) => ({ id: 'rh-' + r, label: r })) });
  kids.push({ id: 'us', label: 'Users', sublabel: `${m.users_total} in total`, children: (m.users || []).slice(0, 150).map((u) => ({ id: 'u-' + u.user, label: u.user, sublabel: u.path.length > 2 ? 'via ' + u.path.slice(1, -1).join(' → ') : 'direct', status: u.status && u.status !== 'OPEN' ? 'warn' : undefined })) });
  return { id: 'root', label: m.role, sublabel: 'role · members', children: kids };
}
export function PrivSection({ c, title, summary, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-lg" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="focusable w-full flex items-center gap-3 px-5 py-3 text-left rounded-lg">
        {open ? <ChevronDown size={14} style={{ color: c.textTertiary }} /> : <ChevronRight size={14} style={{ color: c.textTertiary }} />}
        <span className="text-sm font-medium shrink-0">{title}</span><span className="text-xs truncate" style={{ color: c.textTertiary }}>{summary}</span></button>
      {open && <div style={{ borderTop: `1px solid ${c.hairline}` }}>{children}</div>}
    </div>
  );
}
export function PrivPicker({ c, list, sel, onPick, q, setQ, filter, onRefresh, wide }) {
  const ft = (k, l) => (<button key={k} onClick={() => filter.setKinds({ ...filter.kinds, [k]: !filter.kinds[k] })} aria-pressed={!!filter.kinds[k]} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ backgroundColor: filter.kinds[k] ? hexToRgba(c.signal, 0.18) : c.raised, color: filter.kinds[k] ? c.textPrimary : c.textTertiary, border: `1px solid ${c.hairline}` }}>{l}</button>);
  const active = (Object.values(filter.kinds).some((v) => !v) ? 1 : 0) + (filter.showOra ? 1 : 0) + (filter.sortBy !== 'name' ? 1 : 0);
  return (
    <div>
      <div className="p-3 flex items-center gap-2">
        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md flex-1 min-w-0" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}><Search size={13} style={{ color: c.textTertiary }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a user or role…" aria-label="Find a user or role" autoFocus className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} />
          {q && <button onClick={() => setQ('')} aria-label="Clear search" className="focusable" style={{ color: c.textTertiary }}><X size={12} /></button>}</div>
        <Popover c={c} label="Filter" ariaLabel="Filter" align="right" width={280} badge={active || null}>
          <div className="p-3 flex flex-col gap-3">
            <div><p className="text-[11px] mb-1.5" style={{ color: c.textTertiary }}>Show</p><div className="flex gap-1 flex-wrap">{ft('USER', 'Users')}{ft('ROLE', 'Roles')}{ft('PUBLIC', 'PUBLIC')}
              <button onClick={() => filter.setShowOra(!filter.showOra)} aria-pressed={filter.showOra} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ backgroundColor: filter.showOra ? hexToRgba(c.signal, 0.18) : c.raised, color: filter.showOra ? c.textPrimary : c.textTertiary, border: `1px solid ${c.hairline}` }}>Oracle-maintained</button></div></div>
            <label className="flex flex-col gap-1.5 text-[11px]" style={{ color: c.textTertiary }}>Sort by
              <select value={filter.sortBy} onChange={(e) => filter.setSortBy(e.target.value)} aria-label="Sort" className="focusable text-xs px-2 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }}><option value="name">Name</option><option value="objects">Most object privileges</option><option value="system">Most system privileges</option></select></label>
          </div>
        </Popover>
        {onRefresh && <button onClick={onRefresh} aria-label="Refresh list" className="focusable p-1.5 rounded-md" style={{ color: c.textTertiary }}><RefreshMark size={13} /></button>}
      </div>
      <div style={{ maxHeight: wide ? 520 : 360, overflowY: 'auto', borderTop: `1px solid ${c.hairline}`, display: 'grid', gridTemplateColumns: wide ? 'repeat(2, minmax(0, 1fr))' : '1fr' }}>
        {list.length === 0 ? <p className="p-4 text-xs" style={{ color: c.textTertiary, gridColumn: '1 / -1' }}>Nothing matches.</p> : list.map((p) => (
          <button key={p.kind + p.name} onClick={() => onPick(p)} className="focusable row-hover w-full text-left px-4 py-2.5 flex flex-col gap-0.5" style={{ borderBottom: `1px solid ${c.hairline}`, backgroundColor: sel && sel.name === p.name ? c.raised : 'transparent' }}>
            <span className="flex items-center gap-1.5"><span className="text-sm mono truncate">{p.name}</span>{p.kind === 'ROLE' && privChip(c, 'role', 'signal')}{p.kind === 'PUBLIC' && privChip(c, 'everyone', 'warn')}{p.status && p.status !== 'OPEN' && privChip(c, p.status.toLowerCase(), 'warn')}</span>
            <span className="text-[10px]" style={{ color: c.textTertiary }}>{p.roles} roles · {p.sys_privs} system · {p.object_privs} object{p.members != null ? ` · ${p.members} grantees` : ''}</span>
          </button>))}
      </div>
    </div>
  );
}
export function PrivilegesTab({ c, dbId, pdbId }) {
  const read = useCallback(async (params, fresh) => {
    const p = new URLSearchParams({ database_id: String(dbId), ...params }); if (pdbId) p.set('pdb_id', String(pdbId)); if (fresh) p.set('fresh', '1');
    return (await api('/api/cur/live/privileges?' + p.toString())).privileges;
  }, [dbId, pdbId]);
  const [pr, setPr] = useState({ loading: true, data: null, error: null });
  const [sel, setSel] = useState(null); const [view, setView] = useState('grants'); const [mapOpen, setMapOpen] = useState(false);
  const [g, setG] = useState({ loading: false, data: null, error: null }); const [mem, setMem] = useState(null);
  const [q, setQ] = useState(''); const [kinds, setKinds] = useState({ USER: true, ROLE: true, PUBLIC: true }); const [showOra, setShowOra] = useState(false); const [sortBy, setSortBy] = useState('name');
  const loadP = useCallback(async (fresh) => { setPr((s) => ({ ...s, loading: true, error: null })); try { setPr({ loading: false, data: await read({ mode: 'principals' }, fresh), error: null }); } catch (e) { setPr({ loading: false, data: null, error: e.message }); } }, [read]);
  useEffect(() => { setSel(null); setG({ loading: false, data: null, error: null }); loadP(false); }, [loadP]);
  const loadG = useCallback(async (name, expand, fresh) => {
    setG((s) => ({ ...s, loading: true, error: null }));
    try { setG({ loading: false, data: await read(expand ? { mode: 'grants', principal: name, expand } : { mode: 'grants', principal: name }, fresh), error: null }); } catch (e) { setG({ loading: false, data: null, error: e.message }); }
  }, [read]);
  useEffect(() => { if (sel) { setMem(null); loadG(sel.name, null, false); } }, [sel, loadG]);
  useEffect(() => { if (view === 'map' && sel && sel.kind === 'ROLE' && !mem) read({ mode: 'members', principal: sel.name }).then(setMem).catch(() => setMem({ found: false })); }, [view, sel, mem, read]);
  if (pr.loading && !pr.data) return <LiveSpinner c={c} label="Reading the privileges…" />;
  if (pr.error && !pr.data) return <LiveErr c={c} msg={pr.error} />;
  const all = (pr.data && pr.data.principals) || []; const s = q.trim().toLowerCase();
  const list = all.filter((p) => kinds[p.kind] && (showOra || !p.oracle_maintained || p.kind === 'PUBLIC' || p.name === (sel && sel.name)) && (!s || p.name.toLowerCase().includes(s)))
    .sort((a, b) => (sortBy === 'objects' ? b.object_privs - a.object_privs : sortBy === 'system' ? b.sys_privs - a.sys_privs : a.name.localeCompare(b.name)));
  const seg = (id, label) => (<button key={id} onClick={() => setView(id)} aria-pressed={view === id} className="focusable text-xs px-3 py-1 rounded-md" style={{ backgroundColor: view === id ? c.raised : 'transparent', color: view === id ? c.textPrimary : c.textSecondary }}>{label}</button>);
  const segs = (<div className="flex gap-0.5 rounded-lg p-0.5 w-fit" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>{seg('grants', 'Grants')}{seg('check', 'Access check')}{seg('map', 'Grant map')}</div>);
  const filter = { kinds, setKinds, showOra, setShowOra, sortBy, setSortBy };
  const pick = (p) => setSel(p);
  const t = g.data && g.data.totals;
  const relOk = !!sel && sel.kind !== 'PUBLIC' && REL_IDENT.test(sel.name || '');
  const hint = `Read from the database's own grant views, live. ${pdbId ? 'This is the selected PDB (local grants).' : "This is the root / non-CDB container; common grants (C##) show here, PDB-local grants in each PDB's own Privileges tab."} Only object privileges record who granted them, so "granted by" appears there only.`;
  return (
    <div className="flex flex-col gap-4 min-w-0">
      {mapOpen && sel && <RelationMapModal c={c} dbId={dbId} start={{ mode: 'principal', principal: sel.name, pdbId: pdbId || null, label: sel.name }} pdbs={[]} onClose={() => setMapOpen(false)} />}
      <div className="flex items-center gap-3 flex-wrap">
        {sel ? (
          <Popover c={c} ariaLabel="Change user or role" width={380} label={<><span className="mono text-sm">{sel.name}</span>{sel.kind === 'ROLE' && privChip(c, 'role', 'signal')}{sel.kind === 'PUBLIC' && privChip(c, 'everyone', 'warn')}</>}>
            {(close) => <PrivPicker c={c} list={list} sel={sel} onPick={(p) => { pick(p); close(); }} q={q} setQ={setQ} filter={filter} onRefresh={() => loadP(true)} />}
          </Popover>
        ) : <span className="text-sm" style={{ color: c.textSecondary }}>Users & roles ({list.length})</span>}
        {sel && t && <span className="text-xs" style={{ color: c.textTertiary }}>{t.roles_total} roles · {t.effective_sys} system · {t.direct_objects} direct object privileges</span>}
        <span className="ml-auto flex items-center gap-2">
          {sel && <button onClick={() => setMapOpen(true)} disabled={!relOk} title={relOk ? "Show this " + (sel.kind === 'ROLE' ? 'role' : 'user') + "'s relations" : 'Not available for this principal'} className="focusable flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, opacity: relOk ? 1 : 0.5 }}><Share2 size={12} />Relations</button>}
          {segs}
        </span>
      </div>
      {sel && t && view === 'grants' && (
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
          <KpiTile c={c} label={sel.kind === 'ROLE' ? 'Role' : sel.kind === 'PUBLIC' ? 'Everyone' : 'User'} value={<span className="mono text-[22px]">{sel.name}</span>} sub={sel.oracle_maintained ? 'Oracle-maintained' : 'local principal'} />
          <KpiTile c={c} label="Roles (incl. nested)" value={fmtNum(t.roles_total, 0)} sub="granted directly or through other roles" />
          <KpiTile c={c} label="System privileges" value={fmtNum(t.effective_sys, 0)} sub="effective, from all paths" />
          <KpiTile c={c} label="Direct object privileges" value={fmtNum(t.direct_objects, 0)} sub="granted on named objects" />
        </div>)}
      {view === 'check' ? <PrivCheck c={c} read={read} sel={sel} />
        : !sel ? (<SectionCard c={c} title="Choose a user or role" action={<span className="text-[11px]" style={{ color: c.textTertiary }}>then see everything it can do — directly and through roles and PUBLIC</span>}>
            <PrivPicker c={c} list={list} sel={sel} onPick={pick} q={q} setQ={setQ} filter={filter} onRefresh={() => loadP(true)} wide />
          </SectionCard>)
        : view === 'map' ? <PrivMap c={c} g={g} sel={sel} mem={mem} />
        : <PrivGrants c={c} g={g} onExpand={(role) => loadG(sel.name, role, false)} onRefresh={() => loadG(sel.name, g.data && g.data.expanded, true)} />}
      <p className="text-[11px]" style={{ color: c.textTertiary }}>{hint}</p>
    </div>
  );
}
export function PrivGrants({ c, g, onExpand, onRefresh }) {
  const [sysF, setSysF] = useState({ q: '', source: '', admin: false }); const [objF, setObjF] = useState({ q: '', source: '', owner: '', priv: '', grantable: false });
  if (g.loading && !g.data) return <LiveSpinner c={c} label="Reading the privileges…" />;
  if (g.error && !g.data) return <LiveErr c={c} msg={g.error} />;
  const d = g.data; if (!d) return null;
  if (d.kind === 'NOT_FOUND') return <SectionCard c={c}><LiveEmpty c={c} title="Not found" subtitle={`${d.principal} is not a user or role in this container.`} /></SectionCard>;
  const t = d.totals || {}; const adminRoles = (d.via_roles || []).filter((v) => v.admin).length;
  const sys = privFlatSys(d).filter((x) => (!sysF.source || x.source === sysF.source) && (!sysF.admin || x.admin) && (!sysF.q || x.privilege.toLowerCase().includes(sysF.q.toLowerCase()) || x.via.toLowerCase().includes(sysF.q.toLowerCase())));
  const objAll = privFlatObj(d); const owners = [...new Set(objAll.map((o) => o.owner))].sort(); const privs = [...new Set(objAll.map((o) => o.privilege))].sort();
  const ol = objF.q.toLowerCase();
  const obj = objAll.filter((x) => (!objF.source || x.source === objF.source) && (!objF.owner || x.owner === objF.owner) && (!objF.priv || x.privilege === objF.priv) && (!objF.grantable || x.grantable) && (!ol || (x.owner + '.' + x.object).toLowerCase().includes(ol) || x.via.toLowerCase().includes(ol)));
  const selS = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const findings = [];
  if ((d.via_roles || []).some((v) => v.role === 'DBA')) findings.push({ level: 'crit', msg: `${d.principal} holds the DBA role${(d.via_roles || []).find((v) => v.role === 'DBA').path.length > 2 ? ' indirectly (' + (d.via_roles || []).find((v) => v.role === 'DBA').path.join(' → ') + ')' : ''} — full administrative access.` });
  if (adminRoles > 0 || (d.direct.sys || []).some((s) => s.admin) || (d.direct.roles || []).some((r) => r.admin)) findings.push({ level: 'warn', msg: 'Holds privileges or roles WITH ADMIN OPTION — it can pass them on to others.' });
  if ((d.direct.objects || []).some((o) => o.grantable)) findings.push({ level: 'warn', msg: 'Holds object privileges WITH GRANT OPTION.' });
  const notDefault = (d.via_roles || []).filter((v) => !v.enabled && !v.via_public);
  if (notDefault.length) findings.push({ level: 'info', msg: `${notDefault.map((v) => v.role).join(', ')} ${notDefault.length === 1 ? 'is' : 'are'} not a default role, so ${notDefault.length === 1 ? 'it is' : 'they are'} not active at login (only after SET ROLE).` });
  if (d.truncated && d.truncated.objects) findings.push({ level: 'warn', msg: 'The object-privilege list was cut at 3000 rows — narrow it with the filters or look at a specific object under Access check.' });
  const sysAll = privFlatSys(d); const sysAdmin = sysAll.filter((x) => x.admin).length;
  const grantableObj = objAll.filter((x) => x.grantable).length;
  const rolesSummary = [`${t.direct_roles ?? 0} direct`, `${Math.max(0, (t.roles_total ?? 0) - (t.direct_roles ?? 0))} inherited`, adminRoles ? `${adminRoles} with ADMIN OPTION` : null, notDefault.length ? `${notDefault.length} not active at login` : null].filter(Boolean).join(' · ');
  const sysSummary = [`${t.effective_sys ?? sysAll.length} effective`, `${(d.direct.sys || []).length} direct`, sysAdmin ? `${sysAdmin} with ADMIN OPTION` : null].filter(Boolean).join(' · ');
  const objSummary = [`${objAll.length}${d.truncated && d.truncated.objects ? '+' : ''} across ${owners.length} owner${owners.length === 1 ? '' : 's'}`, grantableObj ? `${grantableObj} with GRANT OPTION` : null, t.public_objects ? `${t.public_objects} via PUBLIC` : null].filter(Boolean).join(' · ');
  const kv = (l, v, tone) => (<div className="rounded-lg p-4" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}><p className="text-xs" style={{ color: c.textTertiary }}>{l}</p><p className="text-2xl mono mt-1" style={{ color: tone || c.textPrimary }}>{v}</p></div>);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2 flex-wrap"><h2 className="text-lg mono">{d.principal}</h2>{privChip(c, d.kind.toLowerCase(), 'signal')}{d.oracle_maintained && privChip(c, 'Oracle-maintained', 'muted')}{d.account_status && d.account_status !== 'OPEN' && privChip(c, d.account_status.toLowerCase(), 'warn')}
        <button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md ml-auto" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button></div>
      <WarnNote c={c} list={d.warnings} /><FindingList c={c} list={findings} />
      <div className="grid grid-cols-4 gap-4">{kv('Roles (direct / all)', `${t.direct_roles} / ${t.roles_total}`)}{kv('System privileges (effective)', t.effective_sys)}{kv('Direct object privileges', t.direct_objects)}{kv('Object privileges via PUBLIC', t.public_objects, t.public_objects ? c.warn : undefined)}</div>
      <PrivSection c={c} title={`Roles (${(d.via_roles || []).length})`} summary={rolesSummary}>
        <div className="tbl-scroll"><DataTable c={c} rows={d.via_roles || []} rowKey={(r) => r.role} empty="No roles." thClass="px-4 py-2" cols={[{ key: 'role', label: 'Role' }, { key: '_p', label: 'Reached through', get: (r) => r.path.slice(0, -1).join(' → ') }, { key: 'enabled', label: 'Active at login' }, { key: 'admin', label: 'Admin option' }, { key: '_s', label: 'System', type: 'num', get: (r) => (r.sys || []).length }, { key: 'object_count', label: 'Object', type: 'num' }]}
          renderRow={(r) => (
            <tr style={{ borderTop: `1px solid ${c.hairline}`, opacity: r.enabled ? 1 : 0.65 }}>
              <td className="px-4 py-2 mono text-xs">{r.role} {r.oracle_maintained && privChip(c, 'Oracle', 'muted')} {r.via_public && privChip(c, 'via PUBLIC', 'warn')}</td>
              <td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.path.slice(0, -1).join(' → ')}</td>
              <td className="px-4 py-2 text-xs">{r.enabled ? 'yes' : <span style={{ color: c.warn }}>no (SET ROLE)</span>}</td>
              <td className="px-4 py-2 text-xs">{r.admin ? privChip(c, 'admin option', 'warn') : '—'}</td>
              <td className="px-4 py-2 mono text-xs text-right">{(r.sys || []).length}</td>
              <td className="px-4 py-2 mono text-xs text-right">{r.object_count}{!r.objects_listed && r.object_count > 0 && <button onClick={() => onExpand(r.role)} className="focusable ml-2 underline" style={{ color: c.signal }}>list</button>}</td>
            </tr>)} /></div>
      </PrivSection>
      <PrivSection c={c} title={`System privileges (${sysAll.length})`} summary={sysSummary}>
        <div className="p-3 flex items-center gap-2 flex-wrap" style={{ borderBottom: `1px solid ${c.hairline}` }}>
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 220 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={sysF.q} onChange={(e) => setSysF({ ...sysF, q: e.target.value })} placeholder="Search privilege or role…" aria-label="Search system privileges" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
          <select value={sysF.source} onChange={(e) => setSysF({ ...sysF, source: e.target.value })} aria-label="System privilege source" className="focusable text-xs px-2 py-1.5 rounded-md" style={selS}><option value="">Any source</option><option>Direct</option><option>Role</option><option>PUBLIC</option></select>
          <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={sysF.admin} onChange={(e) => setSysF({ ...sysF, admin: e.target.checked })} style={{ accentColor: c.signal }} />Admin option only</label></div>
        <div className="tbl-scroll"><DataTable c={c} rows={sys} rowKey={(r) => r._k} empty="No system privileges match." thClass="px-4 py-2" cols={[{ key: 'privilege', label: 'Privilege' }, { key: 'admin', label: 'Admin option' }, { key: 'source', label: 'Source' }, { key: 'via', label: 'Through' }]}
          renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}`, opacity: r.enabled ? 1 : 0.65 }}><td className="px-4 py-2 mono text-xs">{r.privilege}</td><td className="px-4 py-2">{r.admin ? privChip(c, 'admin option', 'warn') : '—'}</td><td className="px-4 py-2 text-xs">{r.source === 'PUBLIC' ? privChip(c, 'PUBLIC', 'warn') : r.source}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.via}</td></tr>)} /></div>
      </PrivSection>
      <PrivSection c={c} title={`Object privileges (${objAll.length}${d.truncated && d.truncated.objects ? '+' : ''})`} summary={objSummary}>
        <div className="p-3 flex items-center gap-2 flex-wrap" style={{ borderBottom: `1px solid ${c.hairline}` }}>
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 220 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={objF.q} onChange={(e) => setObjF({ ...objF, q: e.target.value })} placeholder="Search owner.object or role…" aria-label="Search object privileges" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
          <select value={objF.owner} onChange={(e) => setObjF({ ...objF, owner: e.target.value })} aria-label="Object owner" className="focusable text-xs px-2 py-1.5 rounded-md" style={selS}><option value="">Any owner</option>{owners.map((o) => <option key={o}>{o}</option>)}</select>
          <select value={objF.priv} onChange={(e) => setObjF({ ...objF, priv: e.target.value })} aria-label="Privilege" className="focusable text-xs px-2 py-1.5 rounded-md" style={selS}><option value="">Any privilege</option>{privs.map((o) => <option key={o}>{o}</option>)}</select>
          <select value={objF.source} onChange={(e) => setObjF({ ...objF, source: e.target.value })} aria-label="Object privilege source" className="focusable text-xs px-2 py-1.5 rounded-md" style={selS}><option value="">Any source</option><option>Direct</option><option>Role</option><option>PUBLIC</option></select>
          <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={objF.grantable} onChange={(e) => setObjF({ ...objF, grantable: e.target.checked })} style={{ accentColor: c.signal }} />Grant option only</label></div>
        <div className="tbl-scroll"><DataTable c={c} rows={obj} rowKey={(r) => r._k} empty="No object privileges match." thClass="px-4 py-2" cols={[{ key: 'owner', label: 'Owner' }, { key: 'object', label: 'Object' }, { key: 'type', label: 'Type' }, { key: 'privilege', label: 'Privilege' }, { key: 'grantable', label: 'Grant option' }, { key: 'grantor', label: 'Granted by' }, { key: 'source', label: 'Source' }, { key: 'via', label: 'Through' }]}
          renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}`, opacity: r.enabled ? 1 : 0.65 }}><td className="px-4 py-2 mono text-xs">{r.owner}</td><td className="px-4 py-2 mono text-xs">{r.object}</td><td className="px-4 py-2 text-xs" style={{ color: c.textTertiary }}>{r.type || '—'}</td><td className="px-4 py-2 mono text-xs">{r.privilege}</td><td className="px-4 py-2">{r.grantable ? privChip(c, 'grant option', 'warn') : '—'}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.grantor || '—'}</td><td className="px-4 py-2 text-xs">{r.source === 'PUBLIC' ? privChip(c, 'PUBLIC', 'warn') : r.source}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.via}</td></tr>)} /></div>
        {(d.via_roles || []).some((v) => !v.objects_listed && v.object_count > 0) && <p className="px-4 py-3 text-[11px]" style={{ color: c.textTertiary }}>Object privileges held through Oracle-maintained roles are counted, not listed (there can be thousands) — use "list" next to a role above. PUBLIC shows only objects in application schemas ({d.public.object_count} PUBLIC object privileges in total).</p>}
      </PrivSection>
    </div>
  );
}
export function PrivCheck({ c, read, sel }) {
  const [f, setF] = useState({ owner: '', object: '', principal: '' }); const [st, setSt] = useState({ loading: false, data: null, error: null }); const [showOra, setShowOra] = useState(false); const [q, setQ] = useState('');
  const who = (f.principal || (sel ? sel.name : '')).trim();
  async function run() {
    setSt({ loading: true, data: null, error: null });
    try { const p = { mode: 'object', owner: f.owner, object: f.object }; if (who) p.principal = who; setSt({ loading: false, data: await read(p, true), error: null }); } catch (e) { setSt({ loading: false, data: null, error: e.message }); }
  }
  const d = st.data; const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const eff = d && d.found ? d.effective.filter((e) => (showOra || !e.oracle_maintained) && (!q || e.user.toLowerCase().includes(q.toLowerCase()) || e.access.some((a) => a.via.toLowerCase().includes(q.toLowerCase())))) : [];
  return (
    <div className="flex flex-col gap-4">
      <SectionCard c={c} title="Does this user / role have access to an object?">
        <div className="p-4 flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1 text-xs" style={{ color: c.textTertiary }}>Owner<input value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} aria-label="Owner" placeholder="APP_USER" className="text-sm px-3 py-1.5 rounded-md mono" style={inp} /></label>
          <label className="flex flex-col gap-1 text-xs" style={{ color: c.textTertiary }}>Object (table, view, package…)<input value={f.object} onChange={(e) => setF({ ...f, object: e.target.value })} aria-label="Object" placeholder="ORDERS" className="text-sm px-3 py-1.5 rounded-md mono" style={inp} /></label>
          <label className="flex flex-col gap-1 text-xs" style={{ color: c.textTertiary }}>User or role (optional)<input value={f.principal} onChange={(e) => setF({ ...f, principal: e.target.value })} aria-label="User or role" placeholder={sel ? sel.name + ' (selected)' : 'any'} className="text-sm px-3 py-1.5 rounded-md mono" style={inp} /></label>
          <button onClick={run} disabled={!f.owner || !f.object || st.loading} className="focusable text-xs px-4 py-2 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: !f.owner || !f.object ? 0.5 : 1 }}>{st.loading ? 'Checking…' : 'Check'}</button>
        </div>
      </SectionCard>
      {st.error && <LiveErr c={c} msg={st.error} />}
      {d && !d.found && <SectionCard c={c}><LiveEmpty c={c} title="Object not found" subtitle={`${d.owner}.${d.object} does not exist in this container.`} /></SectionCard>}
      {d && d.found && (<>
        {d.check && (
          <div className="rounded-lg p-4" style={{ backgroundColor: hexToRgba(d.check.answer ? c.ok : c.warn, 0.1), border: `1px solid ${hexToRgba(d.check.answer ? c.ok : c.warn, 0.4)}` }}>
            <p className="text-sm" style={{ color: d.check.answer ? c.ok : c.warn }}>{!d.check.exists ? `${d.check.principal} is not a user or role in this container.` : d.check.answer ? `YES — ${d.check.principal} can reach ${d.owner}.${d.object}` : `NO — ${d.check.principal} has no grant on ${d.owner}.${d.object}`}</p>
            {d.check.reasons.length > 0 && <ul className="mt-2 flex flex-col gap-1 text-xs mono" style={{ color: c.textPrimary }}>{d.check.reasons.map((r, i) => <li key={i}>{r.privilege} — {r.via}</li>)}</ul>}
          </div>)}
        <p className="text-xs" style={{ color: c.textTertiary }}>{d.owner}.{d.object} is a {String(d.type).toLowerCase()}. {d.note}</p>
        <SectionCard c={c} title={`Granted directly on this object (${d.direct.length})`}>
          <div className="tbl-scroll"><DataTable c={c} rows={d.direct.map((x, i) => ({ ...x, _k: i }))} rowKey={(r) => r._k} empty="Nothing is granted directly on this object." thClass="px-4 py-2" cols={[{ key: 'grantee', label: 'Granted to' }, { key: 'kind', label: 'Kind' }, { key: 'privilege', label: 'Privilege' }, { key: 'grantable', label: 'Grant option' }, { key: 'grantor', label: 'Granted by' }]}
            renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono text-xs">{r.grantee}</td><td className="px-4 py-2 text-xs" style={{ color: c.textTertiary }}>{r.kind.toLowerCase()}</td><td className="px-4 py-2 mono text-xs">{r.privilege}</td><td className="px-4 py-2">{r.grantable ? privChip(c, 'grant option', 'warn') : '—'}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.grantor}</td></tr>)} /></div>
        </SectionCard>
        <SectionCard c={c} title={`Everyone who can reach it (${d.effective_total} users)`}>
          <div className="p-3 flex items-center gap-2 flex-wrap" style={{ borderBottom: `1px solid ${c.hairline}` }}>
            <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 220 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search user or role…" aria-label="Search who has access" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
            <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={showOra} onChange={(e) => setShowOra(e.target.checked)} style={{ accentColor: c.signal }} />Include Oracle-maintained users</label>
            {d.public.length > 0 && <span className="text-xs">{privChip(c, 'PUBLIC', 'warn')} <span style={{ color: c.warn }}>everyone has {[...new Set(d.public.map((p) => p.privilege))].join(', ')} through PUBLIC</span></span>}</div>
          <div className="tbl-scroll"><DataTable c={c} rows={eff} rowKey={(r) => r.user} empty="No users." thClass="px-4 py-2" cols={[{ key: 'user', label: 'User' }, { key: 'status', label: 'Status' }, { key: '_n', label: 'Privileges', get: (r) => r.access.map((a) => a.privilege).join(', ') }, { key: '_v', label: 'Why', get: (r) => r.access[0].via }]}
            renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono text-xs">{r.user}{r.oracle_maintained && <> {privChip(c, 'Oracle', 'muted')}</>}</td><td className="px-4 py-2 text-xs" style={{ color: r.status === 'OPEN' ? c.textSecondary : c.warn }}>{r.status}</td><td className="px-4 py-2 mono text-xs">{[...new Set(r.access.map((a) => a.privilege))].join(', ')}</td><td className="px-4 py-2 text-xs" style={{ color: c.textSecondary }}>{r.access.slice(0, 3).map((a) => a.via).join(' · ')}{r.count > 3 ? ` · +${r.count - 3} more` : ''}</td></tr>)} /></div>
        </SectionCard>
      </>)}
    </div>
  );
}
export function PrivMap({ c, g, sel, mem }) {
  if (g.loading && !g.data) return <LiveSpinner c={c} label="Reading the privileges…" />;
  if (g.error && !g.data) return <LiveErr c={c} msg={g.error} />;
  const d = g.data; if (!d || d.kind === 'NOT_FOUND') return <SectionCard c={c}><LiveEmpty c={c} title="Nothing to map" /></SectionCard>;
  return (
    <div className="flex flex-col gap-4">
      <SectionCard c={c} title={`${d.principal} → roles → what they carry`}>
        <div className="p-4"><p className="text-[11px] mb-2" style={{ color: c.textTertiary }}>Click a role to expand the roles inside it. Red = DBA, amber = held WITH ADMIN OPTION, "not default" = not active at login.</p>
          <MindMap key={'g-' + d.principal} root={buildPrivTree(d)} c={c} defaultExpanded={['root']} /></div>
      </SectionCard>
      {sel.kind === 'ROLE' && (
        <SectionCard c={c} title={`Who holds ${sel.name} (members)`}>
          <div className="p-4">{!mem ? <LiveSpinner c={c} label="Reading the privileges…" compact /> : mem.found === false ? <p className="text-xs" style={{ color: c.textTertiary }}>No member information.</p> : <MindMap key={'m-' + sel.name} root={buildMembersTree(mem)} c={c} defaultExpanded={['root', 'us']} />}</div>
        </SectionCard>)}
    </div>
  );
}
