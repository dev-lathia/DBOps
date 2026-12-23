// design/components/canvas/MapCanvas.jsx — the map canvas (Batch 63, phase E1 / roadmap F-8, §3.1). React Flow (@xyflow/react,
// MIT) draws a pannable / zoomable canvas; dagre (MIT) lays the tree out left to right (canvas/graph.js).
// It takes exactly the props of the old SVG MindMap, so every map moves to it at once (MindMap.jsx loads it lazily):
//   root, c, defaultExpanded, onNodeClick (a leaf marked `drill`), onNodeAct (the ⋯ button of a node marked `act`; its tooltip is node.actLabel, default
//   'Details' — Batch 65: the Sessions blocking map is the only map that uses it), zoomable
// Interactions: drag the empty canvas to pan; zoom with the buttons / pinch (and the wheel in a modal map, `zoomable`);
// fit to screen; minimap; click a branch to open / close it (animated re-layout); focus mode (dim what is not on the
// selected node's path); search-to-node; keyboard (arrows move, Enter opens / drills, Esc clears); drag nodes to rearrange
// and "reset layout". Batch 83: right-click a node (Open, Expand / Fold, Focus on this, Hide, Copy name) or the empty canvas
// (Fit, Expand / Collapse all, Show hidden, Reset layout); "Reset layout" also shows hidden branches again. Read-only: the canvas never changes data, it only shows the tree it is given.
import '@xyflow/react/dist/style.css';
import { Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { Box, Braces, Copy, Crosshair, Database, Eye, File, Folder, FoldHorizontal, HardDrive, Hash, Layers, Link, ListOrdered, Lock, Maximize2, Radio, RotateCcw, Search,
  Shield, Table2, UnfoldHorizontal, User, Users, X, Zap, ZoomIn, ZoomOut } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { hexToRgba, prefersReducedMotion, statusColor } from '../../tokens';
import { useMenuOpen } from '../contextMenu';             // Batch 83: right-click a node / the empty canvas
import { mapNodeItems } from '../../../lib/menuModel';   // Batch 83
import { NODE_H, NODE_W, descendantsOf, findNodes, focusBranch, nodeKind, focusSet, indexTree, keyMove, layoutGraph, parentIds, reveal, visibleGraph } from './graph';

const ANIM_MS = 300;
// Batch 64 (F-7): one icon per kind of object (graph.js nodeKind)
const KIND_ICON = { table: Table2, index: ListOrdered, view: Eye, sequence: Hash, constraint: Lock, trigger: Zap, code: Braces, synonym: Link, schema: Folder,
  user: User, role: Users, tablespace: HardDrive, datafile: File, database: Database, partitions: Layers, profile: Shield, listener: Radio, peer: Copy, object: Box };
const KIND_LABEL = { table: 'Table', index: 'Index', view: 'View', sequence: 'Sequence', constraint: 'Constraint', trigger: 'Trigger', code: 'Code', synonym: 'Synonym',
  schema: 'Schema', user: 'User', role: 'Role', tablespace: 'Tablespace', datafile: 'Data file', database: 'Database', partitions: 'Partitions', profile: 'Profile',
  listener: 'Listener', peer: 'Data Guard peer', object: 'Object' };
const short = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s);

// ---- one node: a small card (label, sublabel, status edge) with its buttons
const CardNode = memo(function CardNode({ data }) {
  const { node, c, depth, hasKids, isOpen, kids, selected, match, dim, onToggle, onDrill, onAct } = data;
  const root = depth === 0;
  const edge = root ? c.signal : node.status ? statusColor(c, node.status) : c.hairline;
  const ring = selected ? `0 0 0 2px ${c.signal}` : match ? `0 0 0 2px ${c.warn}` : 'none';
  const click = (e) => { e.stopPropagation(); data.onSelect(node.id); if (hasKids) onToggle(node.id); else if (node.drill && onDrill) onDrill(node); };
  const kind = nodeKind(node.type);
  const Icon = kind ? KIND_ICON[kind] : null;
  const title = (kind ? KIND_LABEL[kind] + ': ' : '') + node.label + (node.sublabel ? ' — ' + node.sublabel : '');
  return (
    <div onClick={click} data-tip={title} role="button" aria-label={title + (hasKids ? (isOpen ? ' (open)' : ' (closed)') : '')}
      style={{ width: NODE_W, height: NODE_H, borderRadius: 8, border: `1.3px solid ${edge}`, boxShadow: ring, opacity: dim ? 0.22 : 1,
        backgroundColor: root ? hexToRgba(c.signal, 0.16) : c.surface, color: c.textPrimary, display: 'flex', alignItems: 'center', gap: 6, padding: '0 8px 0 10px',
        cursor: hasKids || (node.drill && onDrill) ? 'pointer' : 'default', transition: 'opacity 200ms ease' }}>
      <Handle type="target" position={Position.Left} isConnectable={false} style={{ opacity: 0, pointerEvents: 'none' }} />
      {Icon && <Icon size={13} aria-label={KIND_LABEL[kind]} style={{ color: root ? c.signal : node.status ? statusColor(c, node.status) : c.textTertiary, flexShrink: 0 }} />}
      <div style={{ flex: 1, minWidth: 0, lineHeight: 1.15 }}>
        <div style={{ fontSize: 11.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{short(node.label, 30)}</div>
        {node.sublabel && <div style={{ fontSize: 9.5, color: c.textTertiary, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{node.sublabel}</div>}
      </div>
      {node.act && onAct && (
        <button onClick={(e) => { e.stopPropagation(); onAct(node); }} data-tip={node.actLabel || 'Details'} aria-label={(node.actLabel || 'Details') + ' for ' + node.label} className="nodrag"
          style={{ width: 18, height: 18, borderRadius: 9, border: `1px solid ${c.signal}`, backgroundColor: c.raised, color: c.signal, fontSize: 11, lineHeight: '14px', flexShrink: 0 }}>⋯</button>)}
      {!hasKids && node.drill && onDrill && <span style={{ color: c.signal, fontSize: 12, flexShrink: 0 }} aria-hidden="true">↗</span>}
      {hasKids && (
        <span style={{ minWidth: 18, height: 18, padding: '0 4px', borderRadius: 9, border: `1px solid ${c.hairline}`, backgroundColor: c.raised, color: c.textSecondary,
          fontSize: 10, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }} aria-hidden="true">{isOpen ? '−' : '+' + kids}</span>)}
      <Handle type="source" position={Position.Right} isConnectable={false} style={{ opacity: 0, pointerEvents: 'none' }} />
    </div>
  );
});
const NODE_TYPES = { card: CardNode };

function ToolBtn({ c, onClick, label, children, active, disabled }) {
  return (
    <button onClick={onClick} data-tip={label} aria-label={label} aria-pressed={active ? true : undefined} disabled={disabled} className="focusable"
      style={{ width: 26, height: 24, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 6, opacity: disabled ? 0.45 : 1,
        color: active ? c.onSignal : c.textSecondary, backgroundColor: active ? c.signal : 'transparent' }}>{children}</button>);
}

function Canvas({ root, c, defaultExpanded, onNodeClick, onNodeAct, zoomable }) {
  const rf = useReactFlow();
  const idx = useMemo(() => indexTree(root), [root]);
  const [expanded, setExpanded] = useState(() => new Set(defaultExpanded || [root.id]));
  const [selected, setSelected] = useState(null);
  const [focusOn, setFocusOn] = useState(false);
  const [query, setQuery] = useState('');
  const [hit, setHit] = useState(0);
  const [moved, setMoved] = useState({});            // node id -> position the user dragged it to ("reset layout" clears)
  const [hidden, setHidden] = useState(() => new Set());   // Batch 83: branches hidden from the right-click menu ("reset layout" shows them)
  const openMenu = useMenuOpen();
  const [animating, setAnimating] = useState(false);
  const animT = useRef(null);
  const wrap = useRef(null);
  // Batch 65: a narrow canvas (phone, split window) stacks the search box under the toolbar and drops the minimap
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = wrap.current; if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < 600)); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const reduced = prefersReducedMotion();

  const vis = useMemo(() => {
    const v = visibleGraph(idx, root.id, expanded); if (!hidden.size) return v;
    const gone = new Set(); hidden.forEach((id) => { if (idx.has(id)) { gone.add(id); descendantsOf(idx, id).forEach((k) => gone.add(k)); } });
    return { nodes: v.nodes.filter((id) => !gone.has(id)), edges: v.edges.filter((e) => !gone.has(e.source) && !gone.has(e.target)) };
  }, [idx, root.id, expanded, hidden]);
  const lay = useMemo(() => layoutGraph(vis), [vis]);
  const matches = useMemo(() => findNodes(idx, query), [idx, query]);
  const matchSet = useMemo(() => new Set(matches), [matches]);
  const lit = useMemo(() => (focusOn && selected ? focusSet(idx, selected) : null), [focusOn, selected, idx]);

  const relayout = useCallback((fn) => {
    if (!reduced) { setAnimating(true); clearTimeout(animT.current); animT.current = setTimeout(() => setAnimating(false), ANIM_MS + 40); }
    fn();
  }, [reduced]);
  useEffect(() => () => clearTimeout(animT.current), []);
  // The map opens as the caller asks (usually fully open, for the overview). The FIRST click on a branch other than the root
  // focuses it once (its path and subtree stay open, every other branch folds); after that a click only toggles that node.
  const pristine = useRef(true);
  const toggle = useCallback((id) => {
    const e = idx.get(id);
    if (pristine.current && e && e.parentId != null) {
      pristine.current = false;
      relayout(() => setExpanded(focusBranch(idx, id)));
      return;
    }
    pristine.current = false;
    relayout(() => setExpanded((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }));
  }, [relayout, idx]);
  const expandAll = useCallback(() => { pristine.current = false; relayout(() => setExpanded(new Set(parentIds(idx)))); }, [relayout, idx]);
  const collapseAll = useCallback(() => { pristine.current = false; setFocusOn(false); relayout(() => setExpanded(new Set([root.id]))); }, [relayout, root.id]);
  // A node whose children arrive later (the relation map grows in place when a neighbour is opened) opens by itself.
  const hadKids = useRef(null);
  useEffect(() => {
    const now = new Set([...idx].filter(([, e]) => e.childIds.length).map(([id]) => id));
    if (hadKids.current) {
      const fresh = [...now].filter((id) => !hadKids.current.has(id));
      if (fresh.length) {
        relayout(() => setExpanded((s) => { const n = new Set(s); fresh.forEach((id) => { n.add(id); for (const k of idx.get(id).childIds) if (idx.get(k).childIds.length) n.add(k); }); return n; }));
        // bring the new branch into view (pan, never zoom in past where the user is)
        const ids = [fresh[0], ...descendantsOf(idx, fresh[0])].map((id) => ({ id }));
        setTimeout(() => rf.fitView({ nodes: ids, padding: 0.25, maxZoom: Math.max(rf.getZoom(), 0.5), duration: reduced ? 0 : 350 }), ANIM_MS + 60);
      }
    }
    hadKids.current = now;
  }, [idx, relayout, rf, reduced]);

  const nodes = useMemo(() => vis.nodes.map((id) => {
    const e = idx.get(id);
    const hasKids = e.childIds.length > 0;
    return {
      id, type: 'card', position: moved[id] || lay.pos[id], width: NODE_W, height: NODE_H, draggable: true, selectable: false,   // fixed size: the minimap / fit need it
      data: { node: e.node, c, depth: e.depth, hasKids, isOpen: expanded.has(id), kids: e.childIds.length, selected: selected === id, match: matchSet.has(id),
        dim: lit ? !lit.has(id) : false, onToggle: toggle, onDrill: onNodeClick, onAct: onNodeAct, onSelect: setSelected },
    };
  }), [vis, idx, lay, moved, c, expanded, selected, matchSet, lit, toggle, onNodeClick, onNodeAct]);
  const edges = useMemo(() => vis.edges.map((e) => ({ ...e, type: 'default', selectable: false, focusable: false,
    style: { stroke: lit && !(lit.has(e.source) && lit.has(e.target)) ? hexToRgba(c.hairline, 0.35) : c.hairline, strokeWidth: 1.4 } })), [vis, lit, c]);

  const onNodesChange = useCallback((changes) => {
    const upd = {};
    for (const ch of changes) if (ch.type === 'position' && ch.position) upd[ch.id] = ch.position;
    if (Object.keys(upd).length) setMoved((m) => ({ ...m, ...upd }));
  }, []);

  const fit = useCallback(() => rf.fitView({ padding: 0.15, maxZoom: 1, duration: reduced ? 0 : 300 }), [rf, reduced]);
  const centreOn = useCallback((id, pos) => {
    const p = pos || moved[id] || lay.pos[id]; if (!p) return;
    rf.setCenter(p.x + NODE_W / 2, p.y + NODE_H / 2, { zoom: Math.max(rf.getZoom(), 0.9), duration: reduced ? 0 : 350 });
  }, [rf, moved, lay, reduced]);

  // search: Enter / the button go to the next match (opening the branches above it)
  const goMatch = useCallback((step) => {
    if (!matches.length) return;
    const i = ((hit + step) % matches.length + matches.length) % matches.length;
    const id = matches[i];
    setHit(i); setSelected(id);
    const nextExp = reveal(idx, expanded, id);
    if (nextExp.size !== expanded.size) relayout(() => setExpanded(nextExp));
    const p = moved[id] || layoutGraph(visibleGraph(idx, root.id, nextExp)).pos[id];
    setTimeout(() => centreOn(id, p), 30);
  }, [matches, hit, idx, expanded, relayout, moved, root.id, centreOn]);
  useEffect(() => { setHit(0); }, [query]);

  // keyboard (the canvas wrapper has focus): arrows move, Enter opens / drills, Esc clears focus mode, search and selection
  const onKey = useCallback((ev) => {
    if (ev.target && ev.target.tagName === 'INPUT') return;
    if (ev.key === 'Escape') {            // clear what the canvas holds first; with nothing left, Esc reaches the modal (closes it)
      if (!(query || focusOn || selected)) return;
      ev.stopPropagation();
      if (query) setQuery(''); else if (focusOn) setFocusOn(false); else setSelected(null);
      return;
    }
    const cur = selected || root.id;
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const e = idx.get(cur); if (!e) return;
      if (e.childIds.length) toggle(cur); else if (e.node.drill && onNodeClick) onNodeClick(e.node);
      return;
    }
    if (!/^Arrow/.test(ev.key)) return;
    ev.preventDefault();
    if (!selected) { setSelected(root.id); return; }
    if (ev.key === 'ArrowRight' && idx.get(cur).childIds.length && !expanded.has(cur)) toggle(cur);
    const nx = keyMove(idx, cur, ev.key);
    if (nx !== cur) { setSelected(nx); setTimeout(() => centreOn(nx), ev.key === 'ArrowRight' ? ANIM_MS : 0); }
  }, [selected, root.id, idx, toggle, onNodeClick, expanded, centreOn, query, focusOn]);

  const height = Math.max(narrow ? 300 : 240, Math.min(zoomable ? 600 : 480, lay.height + (narrow ? 100 : 70)));
  const bar = { backgroundColor: c.surface, border: `1px solid ${c.hairline}`, borderRadius: 8 };
  const dark = c.mode !== 'light';
  return (
    <div ref={wrap} tabIndex={0} onKeyDown={onKey} className={'dbops-canvas focusable' + (animating ? ' animating' : '')} aria-label="Map canvas — arrows move between nodes, Enter opens or drills, Esc clears"
      style={{ position: 'relative', height, borderRadius: 6, border: `1px solid ${c.hairline}`, backgroundColor: c.void, outline: 'none' }}>
      <style>{`.dbops-canvas.animating .react-flow__node{transition:transform ${ANIM_MS}ms ease}.dbops-canvas .react-flow__attribution{display:none}`}</style>
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={NODE_TYPES} onNodesChange={onNodesChange} colorMode={dark ? 'dark' : 'light'}
        nodesConnectable={false} elementsSelectable={false} panOnDrag zoomOnPinch zoomOnScroll={!!zoomable} preventScrolling={!!zoomable} zoomOnDoubleClick={false}
        minZoom={0.2} maxZoom={2} fitView fitViewOptions={{ padding: 0.15, maxZoom: 1 }} onPaneClick={() => setSelected(null)}
        onNodeContextMenu={(ev, n) => openMenu(ev, (x) => { const en = idx.get(n.id); if (!en) return null; const node = en.node;
          return mapNodeItems({ label: node.label, root: n.id === root.id, hasKids: en.childIds.length > 0, isOpen: expanded.has(n.id),
            canOpen: !!((node.drill && onNodeClick) || (node.act && onNodeAct)), openLabel: node.drill && onNodeClick ? 'Open' : node.actLabel || 'Details' }, x.act,
          { open: () => (node.drill && onNodeClick ? onNodeClick(node) : onNodeAct && onNodeAct(node)), toggle: () => toggle(n.id),
            focus: () => { setSelected(n.id); setFocusOn(true); setTimeout(() => centreOn(n.id), 30); }, hide: () => relayout(() => setHidden((h) => new Set([...h, n.id]))) }); })}
        onPaneContextMenu={(ev) => openMenu(ev, () => ({ title: 'Map', items: [
          { id: 'fit', label: 'Fit to screen', icon: 'focus', run: fit }, { id: 'exp', label: 'Expand all', icon: 'branch', run: expandAll }, { id: 'col', label: 'Collapse all', icon: 'branch', run: collapseAll },
          { id: 'show', label: 'Show hidden branches (' + hidden.size + ')', icon: 'eyeoff', show: hidden.size > 0, run: () => relayout(() => setHidden(new Set())) },
          { id: 'reset', label: 'Reset layout', icon: 'refresh', show: Object.keys(moved).length > 0 || hidden.size > 0, run: () => { setMoved({}); setHidden(new Set()); setTimeout(fit, 30); } }] }))} proOptions={{ hideAttribution: true }}
        style={{ backgroundColor: c.void }}>
        {!narrow && <MiniMap pannable zoomable={!!zoomable} position="bottom-right" style={{ width: 150, height: 96, backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}
          nodeColor={(n) => (n.data.node.status ? statusColor(c, n.data.node.status) : n.data.depth === 0 ? c.signal : c.raised)} nodeStrokeWidth={0}
          maskColor={hexToRgba(c.void, 0.6)} ariaLabel="Overview of the map" />}
      </ReactFlow>
      <div className="flex items-center gap-0.5 px-1 py-0.5" style={{ position: 'absolute', top: 8, right: 8, zIndex: 5, ...bar }}>
        <ToolBtn c={c} label="Zoom out" onClick={() => rf.zoomOut({ duration: reduced ? 0 : 200 })}><ZoomOut size={13} /></ToolBtn>
        <ToolBtn c={c} label="Zoom in" onClick={() => rf.zoomIn({ duration: reduced ? 0 : 200 })}><ZoomIn size={13} /></ToolBtn>
        <ToolBtn c={c} label="Fit to screen" onClick={fit}><Maximize2 size={13} /></ToolBtn>
        <ToolBtn c={c} label="Expand all" onClick={expandAll}><UnfoldHorizontal size={13} /></ToolBtn>
        <ToolBtn c={c} label="Collapse all" onClick={collapseAll}><FoldHorizontal size={13} /></ToolBtn>
        <ToolBtn c={c} label={selected ? 'Focus mode: dim what is not connected to the selected node' : 'Focus mode (select a node first)'} active={focusOn} disabled={!selected} onClick={() => setFocusOn((f) => !f)}><Crosshair size={13} /></ToolBtn>
        <ToolBtn c={c} label="Reset layout" disabled={!Object.keys(moved).length && !hidden.size} onClick={() => { setMoved({}); setHidden(new Set()); setTimeout(fit, 30); }}><RotateCcw size={13} /></ToolBtn>
      </div>
      <div className="flex items-center gap-1 px-2" style={{ position: 'absolute', top: narrow ? 42 : 8, left: 8, zIndex: 5, height: 28, width: narrow ? 'calc(100% - 16px)' : 230, ...bar }}>
        <Search size={12} style={{ color: c.textTertiary, flexShrink: 0 }} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); goMatch(e.shiftKey ? -1 : matches.length && selected === matches[hit] ? 1 : 0); } if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); wrap.current && wrap.current.focus(); } }}
          placeholder="Find a node…" aria-label="Find a node in the map" className="text-xs bg-transparent outline-none flex-1 min-w-0" style={{ color: c.textPrimary }} />
        {query && <span className="text-[10px] mono" style={{ color: matches.length ? c.textTertiary : c.crit, flexShrink: 0 }}>{matches.length ? `${hit + 1}/${matches.length}` : '0'}</span>}
        {query && <button onClick={() => setQuery('')} aria-label="Clear search" className="focusable" style={{ color: c.textTertiary, flexShrink: 0 }}><X size={12} /></button>}
      </div>
    </div>
  );
}

export default function MapCanvas(props) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}
