// features/maps/relations.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
// Relation / object / tablespace maps and the map buttons.
import { ChevronRight, RefreshCw, Share2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { EmptyState, LiveErr, Modal, WarnNote } from '../../design/components/core';
import { SectionCard } from '../../design/components/card';
import { MindMap } from '../../design/components/MindMap';
import { fmtB, fmtNum } from '../../lib/format';
import { UnavailableCard } from '../database/states';
import { growTree } from './growTree';

// ===========================================================================
// Batch 27 Part B — the relation Map: ONE graph for every entity (object / tablespace / database / PDB), opened by a Map button.
// Shows the IMMEDIATE neighbourhood of one focus (read-only, capped); clicking a neighbour re-focuses on it (lazy expand, nothing walked recursively).
// Built on MindMap — there is no second graph component.
// ===========================================================================
export const REL_IDENT = /^[A-Z][A-Z0-9_$#]{0,127}$/;
export const REL_GROUPS = [
  ['part_of', 'Lives in'], ['depends_on', 'Depends on'], ['used_by', 'Used by'], ['granted_to', 'Granted to'], ['index', 'Indexes'], ['partitions', 'Partitions'],
  ['fk_parent', 'FK parents'], ['fk_child', 'FK children'], ['contains', 'Contains'], ['holds', 'Schemas with data'], ['largest', 'Largest segments'],
  ['peer', 'Data Guard peers'], ['listener', 'Listeners'],
  ['storage', 'Storage & profile'], ['has_role', 'Roles granted'], ['quota', 'Quotas'], ['owns', 'Owns'], ['owns_largest', 'Largest tables owned'], ['privs', 'Privileges'], ['held_by', 'Held by'],
];
// a map focus descriptor -> the query string of the read
export function relQuery(dbId, f) {
  const q = ['database_id=' + dbId, 'mode=' + f.mode];
  if (f.mode === 'object') q.push('owner=' + encodeURIComponent(f.owner), 'object=' + encodeURIComponent(f.object));
  if (f.mode === 'tablespace') q.push('tablespace=' + encodeURIComponent(f.tablespace));
  if (f.mode === 'principal') q.push('principal=' + encodeURIComponent(f.principal));
  if (f.pdbId) q.push('pdb_id=' + f.pdbId);
  return q.join('&');
}
export const relKey = (f) => [f.mode, f.owner || '', f.object || '', f.tablespace || '', f.principal || '', f.pdbId || ''].join('|');
// the graph (nodes + edges around one focus) -> the tree MindMap draws; neighbours that can be re-focused are marked `drill`
export function relTree(g, pdbs) {
  const byId = Object.fromEntries((g.nodes || []).map((n) => [n.id, n]));
  const focus = byId[g.focus && g.focus.id]; if (!focus) return null;
  const sub = (n) => [n.type, n.status, n.privileges, n.gb != null ? n.gb + ' GB' : null, n.contents, n.open_mode, n.role, n.recovery].filter(Boolean).join(' · ');
  const tone = (n) => (/INVALID|UNUSABLE|ERROR|CLOSED|MOUNTED/i.test(n.status || '') ? 'crit' : undefined);
  const drillOf = (n) => {
    if (n.id.startsWith('OBJ:')) { const [o, ...r] = n.id.slice(4).split('.'); const nm = r.join('.'); return REL_IDENT.test(o) && REL_IDENT.test(nm) ? { mode: 'object', owner: o, object: nm, label: n.name } : null; }
    if (n.id.startsWith('USER:') || n.id.startsWith('ROLE:')) return REL_IDENT.test(n.name) ? { mode: 'principal', principal: n.name, label: n.name } : null;
    if (n.id.startsWith('TS:')) return REL_IDENT.test(n.name) ? { mode: 'tablespace', tablespace: n.name, label: n.name } : null;
    if (n.id.startsWith('PDB:')) { const p = (pdbs || []).find((x) => String(x.name).toUpperCase() === n.name.toUpperCase()); return p ? { mode: 'database', pdbId: p.id, label: n.name } : null; }
    return null;
  };
  const kids = [];
  for (const [kind, label] of REL_GROUPS) {
    const ns = (g.edges || []).filter((e) => e.kind === kind && (e.from === focus.id || e.to === focus.id)).map((e) => byId[e.from === focus.id ? e.to : e.from]).filter(Boolean);
    if (!ns.length) continue;
    const more = g.truncated && g.truncated[kind];
    kids.push({ id: 'grp-' + kind, label: `${label} (${ns.length}${more ? '+' : ''})`, sublabel: more ? 'more not shown' : undefined,
      children: ns.map((n) => ({ id: n.id, label: n.name, sublabel: sub(n), status: tone(n), drill: drillOf(n) })) });
  }
  return { id: focus.id, label: focus.name, sublabel: sub(focus), children: kids };
}
export function MapButton({ c, onClick, title = 'Show relations', disabled }) {
  return (<button onClick={(e) => { e.stopPropagation(); if (!disabled) onClick(); }} title={disabled ? 'Names with lower-case or special characters are not supported by the map yet' : title} aria-label={title} disabled={disabled}
    className="focusable inline-flex items-center align-middle ml-2 p-0.5 rounded" style={{ color: disabled ? c.hairline : c.signal, opacity: disabled ? 0.6 : 1 }}><Share2 size={12} /></button>);
}
export function RelationMapModal({ c, dbId, start, pdbs, onClose }) {
  const [trail, setTrail] = useState([start]);
  const [st, setSt] = useState({ loading: true, data: null, error: null });
  const cache = useRef({});
  const tok = useRef(0);
  const cur = trail[trail.length - 1];
  const load = useCallback(async (f, fresh) => {
    const k = relKey(f); const my = ++tok.current;
    if (!fresh && cache.current[k]) { setSt({ loading: false, data: cache.current[k], error: null }); return; }
    setSt((s) => ({ loading: true, data: fresh ? s.data : null, error: null }));
    try { const d = (await api('/api/cur/live/relations?' + relQuery(dbId, f) + (fresh ? '&fresh=1' : ''))).relations; cache.current[k] = d; if (tok.current === my) setSt({ loading: false, data: d, error: null }); }
    catch (e) { if (tok.current === my) setSt((s) => ({ loading: false, data: null, error: e.message })); }
  }, [dbId]);
  useEffect(() => { load(cur, false); }, [cur, load]);
  const focusOf = (n) => Object.assign({}, n.drill, { pdbId: n.drill.pdbId != null ? n.drill.pdbId : cur.pdbId });
  // ⋯ on a node: restart the map from it (the trail above goes back)
  const recentre = (n) => { if (n && n.drill) setTrail((t) => [...t, focusOf(n)]); };
  // ↗ on a node: open its relations right here, to its right (Batch 63)
  const [grown, setGrown] = useState(() => new Map());
  useEffect(() => { setGrown(new Map()); }, [cur]);
  const grow = useCallback(async (n) => {
    if (!n || !n.drill || grown.has(n.id)) return;
    const f = focusOf(n); const k = relKey(f);
    setGrown((g) => new Map(g).set(n.id, { state: 'loading' }));
    try {
      const data = cache.current[k] || (await api('/api/cur/live/relations?' + relQuery(dbId, f))).relations;
      cache.current[k] = data;
      setGrown((g) => new Map(g).set(n.id, data && data.available === false ? { state: 'error', msg: data.message || 'not available' } : { state: 'ok', data }));
    } catch (e) { setGrown((g) => new Map(g).set(n.id, { state: 'error', msg: e.message })); }
  }, [grown, dbId, cur]);   // eslint-disable-line react-hooks/exhaustive-deps
  const d = st.data;
  const base = d && d.found !== false && d.nodes ? relTree(d, pdbs) : null;
  const tree = useMemo(() => (base ? growTree(base, grown, (data) => (data && data.found !== false && data.nodes ? relTree(data, pdbs) : null)) : null), [d, grown, pdbs]);   // eslint-disable-line react-hooks/exhaustive-deps
  const unavailable = d && d.available === false;
  return (
    <Modal open onClose={onClose} title="Relations" c={c} width={1040}>
      <div className="p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <nav className="flex items-center gap-1 text-xs flex-wrap" aria-label="Map trail">{trail.map((f, i) => (<span key={i} className="flex items-center gap-1">{i > 0 && <ChevronRight size={11} style={{ color: c.textTertiary }} />}
            <button onClick={() => setTrail((t) => t.slice(0, i + 1))} disabled={i === trail.length - 1} className="focusable mono px-1.5 py-0.5 rounded" style={{ color: i === trail.length - 1 ? c.textPrimary : c.signal, backgroundColor: i === trail.length - 1 ? c.raised : 'transparent' }}>{f.label || f.object || f.tablespace || f.principal || 'Database'}</button></span>))}</nav>
          <button onClick={() => load(cur, true)} disabled={st.loading} className="focusable flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, opacity: st.loading ? 0.6 : 1 }}><RefreshCw size={12} className={st.loading ? 'spin-once' : ''} />Refresh</button>
        </div>
        {st.loading && !d && <div className="p-10 text-center text-sm" style={{ color: c.textTertiary }}>Reading relations…</div>}
        {st.error && <LiveErr c={c} msg={st.error} />}
        {unavailable && <UnavailableCard c={c} u={d} tabLabel="The relation map" />}
        {d && d.found === false && <SectionCard c={c}><EmptyState c={c} title="Nothing found" subtitle={d.message} /></SectionCard>}
        {tree && (<>
          {tree.children.length === 0 ? <SectionCard c={c}><EmptyState c={c} title="No relations found" subtitle="This entity has no dependents, grants, indexes or other neighbours in this database." /></SectionCard>
            : <MindMap key={relKey(cur) + '|' + (d.nodes || []).length} root={tree} c={c} zoomable defaultExpanded={[tree.id, ...tree.children.map((k) => k.id)]} onNodeClick={grow} onNodeAct={recentre} />}
          <p className="text-[11px]" style={{ color: c.textTertiary }}>Read-only · click a node marked ↗ to open its relations right here, or its ⋯ to restart the map from it (the trail above goes back) · your first click on a branch folds the others; Expand all brings them back.
            {d.hidden_sys_refs ? ` ${d.hidden_sys_refs} reference(s) to SYS objects are hidden.` : ''}{d.truncated && d.truncated.nodes ? ' Node cap reached — the map is incomplete.' : ''}</p>
          <WarnNote c={c} list={d.warnings} />
        </>)}
      </div>
    </Modal>
  );
}
// ===========================================================================
// Batch 28 — maps for every tab whose data is a hierarchy or a relation. Entity maps (user / role, PDB, object) use the shared RelationMapModal;
// the tabs below already hold their data, so their map is built from it (no extra read): Data Guard topology, Redo layout, Instance memory.
// ===========================================================================
export function MapHeaderButton({ c, onClick, label = 'Map', title }) {
  return (<button onClick={onClick} title={title || 'Show as a map'} className="focusable flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Share2 size={12} />{label}</button>);
}
export function StaticMapModal({ c, title, root, note, onClose }) {
  return (
    <Modal open onClose={onClose} title={title} c={c} width={1040}>
      <div className="p-4 flex flex-col gap-3">
        <MindMap key={root.id} root={root} c={c} zoomable defaultExpanded={allParentIds(root)} />
        {note && <p className="text-[11px]" style={{ color: c.textTertiary }}>{note}</p>}
      </div>
    </Modal>
  );
}
export const mapTone = (t) => (t === 'crit' ? 'crit' : t === 'warn' ? 'warn' : t === 'ok' ? 'ok' : undefined);
export function redoLayoutTree(d) {
  const tone = (g) => (g.status === 'INACTIVE' && g.archived === 'NO' ? 'crit' : g.status === 'ACTIVE' ? 'warn' : undefined);
  const group = (g, pfx) => ({ id: `${pfx}g${g.group}`, label: `Group ${g.group} · ${fmtNum(g.size_mb, 0)} MB`, sublabel: [g.status, g.archived ? 'archived ' + g.archived : null, g.sequence != null ? 'seq ' + g.sequence : null].filter(Boolean).join(' · '), status: tone(g),
    children: (g.files || []).map((f, i) => ({ id: `${pfx}g${g.group}f${i}`, label: (f.path || '').split('/').pop() || f.path, sublabel: (f.path || '') + (f.in_fra ? ' · FRA' : '') + (f.status && f.status !== 'STALE' ? ' · ' + f.status : ''), status: f.status && f.status !== 'STALE' ? 'crit' : undefined })) });
  const threads = {}; (d.groups || []).forEach((g) => { (threads[g.thread] = threads[g.thread] || []).push(g); });
  const kids = Object.keys(threads).sort().map((t) => ({ id: 'rt' + t, label: 'Thread ' + t, sublabel: threads[t].length + ' group' + (threads[t].length === 1 ? '' : 's'), children: threads[t].map((g) => group(g, 'o')) }));
  if ((d.standby_groups || []).length) kids.push({ id: 'rsb', label: 'Standby redo logs', sublabel: d.standby_groups.length + ' groups', children: d.standby_groups.map((g) => group(g, 's')) });
  return { id: 'redo-root', label: 'Online redo', sublabel: (d.groups || []).length + ' groups', children: kids };
}
export function archivelogFlowTree(d) {
  const db = d.db || {}, fra = d.fra, ds = d.destinations || [], sa = d.standby_apply || [];
  const arch = { id: 'a-arch', label: 'Archiving', sublabel: db.log_mode || '—', status: db.log_mode === 'NOARCHIVELOG' ? 'crit' : undefined, children: ds.map((x) => {
    const ap = sa.find((y) => y.dest_id === x.dest_id); const bad = x.error || (x.status && !/^(VALID|DEFERRED)$/i.test(x.status));
    const kids = []; if (x.error) kids.push({ id: 'a-de' + x.dest_id, label: 'Error', sublabel: x.error, status: 'crit' });
    if (ap) kids.push({ id: 'a-da' + x.dest_id, label: 'Standby apply', sublabel: `${ap.recovery_mode || '—'} · archived ${ap.archived_seq ?? '—'} / applied ${ap.applied_seq ?? '—'}`, status: ap.gap > 5 ? 'crit' : ap.gap > 1 ? 'warn' : undefined });
    return { id: 'a-d' + x.dest_id, label: x.destination || ('dest ' + x.dest_id), sublabel: [x.target, x.status].filter(Boolean).join(' · '), status: bad ? 'crit' : undefined, children: kids };
  }) };
  const kids = [arch];
  if (fra && (fra.location || fra.limit_gb != null)) {
    const pct = fra.pct_used;
    kids.push({ id: 'a-fra', label: 'Fast Recovery Area', sublabel: `${fmtNum(fra.used_gb, 1)} / ${fmtNum(fra.limit_gb, 1)} GB · ${pct == null ? '—' : pct + '%'}`, status: pct >= 90 ? 'crit' : pct >= 80 ? 'warn' : undefined, children: [
      { id: 'a-floc', label: 'Location', sublabel: fra.location || '—' }, { id: 'a-frec', label: 'Reclaimable', sublabel: fmtNum(fra.reclaimable_gb, 1) + ' GB' }]
      .concat((fra.usage || []).map((u, i) => ({ id: 'a-fu' + i, label: u.type, sublabel: (u.pct_used ?? 0) + '% of the FRA' })))
      .concat(d.deletion_policy != null ? [{ id: 'a-pol', label: 'RMAN deletion policy', sublabel: String(d.deletion_policy) }] : []) });
  }
  const flags = [db.flashback_on ? 'flashback ' + db.flashback_on : null, db.force_logging ? 'force logging ' + db.force_logging : null].filter(Boolean).join(' · ');
  return { id: 'a-root', label: 'Archivelog flow', sublabel: [db.role, db.open_mode, flags].filter(Boolean).join(' · '), children: kids };
}
export function instanceMemoryTree(d) {
  const sga = d.sga || {}, pga = d.pga || {}, rc = d.ram_check || {};
  const kids = [
    { id: 'm-sga', label: 'SGA', sublabel: `${fmtB(sga.in_use)} of ${fmtB(sga.max)} · target ${fmtB(sga.target)}`, children: (sga.breakdown || []).map((b, i) => ({ id: 'm-sga' + i, label: b.label, sublabel: fmtB(b.bytes) })) },
    { id: 'm-pga', label: 'PGA', sublabel: `${fmtB(pga.in_use)} of ${fmtB(pga.target)}`, status: pga.over_allocations > 0 ? 'warn' : undefined, children: [
      { id: 'm-pga1', label: 'In use', sublabel: fmtB(pga.in_use) }, { id: 'm-pga2', label: 'Allocated', sublabel: fmtB(pga.allocated) }, { id: 'm-pga3', label: 'Target', sublabel: fmtB(pga.target) },
      { id: 'm-pga4', label: 'Limit (PGA_AGGREGATE_LIMIT)', sublabel: fmtB(pga.limit) + (pga.limit_ratio != null ? ` · ${pga.limit_ratio}× target` : ''), status: pga.limit_ratio != null && pga.limit_ratio < 2 ? 'warn' : undefined }] },
  ];
  if (rc.ram_bytes != null) kids.push({ id: 'm-ram', label: 'Server RAM', sublabel: `${fmtB(rc.planned_bytes)} planned of ${fmtB(rc.ram_bytes)} · ${rc.pct}%`, status: rc.level === 'crit' ? 'crit' : rc.level === 'warn' ? 'warn' : undefined });
  return { id: 'm-root', label: (d.instance && d.instance.name) || 'Instance', sublabel: d.mode || '', children: kids };
}
export function allParentIds(n, out = []) { if (n.children && n.children.length) { out.push(n.id); n.children.forEach((k) => allParentIds(k, out)); } return out; }
