// design/components/canvas/graph.js — the pure part of the map canvas (Batch 63, phase E1 / F-8). No React here, so it is
// unit-tested on its own (web tests/test_canvas.mjs). The canvas draws a TREE (the same input the old MindMap took):
//   node = { id, label, sublabel?, status?: 'crit'|'warn'|'ok', drill?, act?, children?: node[] }
// and shows the nodes of the expanded branches, laid out left-to-right by dagre (MIT).
import dagre from '@dagrejs/dagre';

export const NODE_W = 208;
export const NODE_H = 44;

// id -> { node, parentId, depth, childIds } for the WHOLE tree (collapsed branches included: search and keyboard use it).
export function indexTree(root) {
  const idx = new Map();
  // A repeated id is drawn once, where it first appears; a later copy (or a node listed under itself) is NOT a child of the
  // later parent — so no walk over childIds can ever loop.
  const walk = (node, parentId, depth) => {
    const entry = { node, parentId, depth, childIds: [] };
    idx.set(node.id, entry);
    for (const k of (node.children || [])) {
      if (!k || k.id == null || idx.has(k.id)) continue;
      entry.childIds.push(k.id);
      walk(k, node.id, depth + 1);
    }
  };
  if (!root) return idx;
  walk(root, null, 0);
  return idx;
}

// The ids every parent node of the tree (to start fully expanded).
export function allParents(root) {
  const out = [];
  const walk = (n) => { if (n && n.children && n.children.length) { out.push(n.id); n.children.forEach(walk); } };
  walk(root);
  return out;
}

// What is visible with this set of expanded ids: nodes in tree order, and an edge parent -> child for each visible child.
export function visibleGraph(idx, rootId, expanded) {
  const nodes = [], edges = [];
  const walk = (id) => {
    const e = idx.get(id); if (!e) return;
    nodes.push(id);
    if (!expanded.has(id)) return;
    for (const k of e.childIds) { if (!idx.has(k) || idx.get(k).parentId !== id) continue; edges.push({ id: id + '>' + k, source: id, target: k }); walk(k); }
  };
  walk(rootId);
  return { nodes, edges };
}

// dagre layout, left to right. Returns id -> { x, y } (top-left, as React Flow positions nodes) and the graph's size.
export function layoutGraph(vis, opts = {}) {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: opts.rankdir || 'LR', nodesep: opts.nodesep ?? 14, ranksep: opts.ranksep ?? 64, marginx: 8, marginy: 8 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const id of vis.nodes) g.setNode(id, { width: NODE_W, height: NODE_H });
  for (const e of vis.edges) g.setEdge(e.source, e.target);
  dagre.layout(g);
  const pos = {};
  let w = 0, h = 0;
  for (const id of vis.nodes) {
    const n = g.node(id);
    pos[id] = { x: n.x - NODE_W / 2, y: n.y - NODE_H / 2 };
    w = Math.max(w, n.x + NODE_W / 2); h = Math.max(h, n.y + NODE_H / 2);
  }
  return { pos, width: w, height: h };
}

export function ancestorsOf(idx, id) {
  const out = [];
  let p = idx.get(id) && idx.get(id).parentId;
  while (p != null) { out.push(p); p = idx.get(p) && idx.get(p).parentId; }
  return out;
}
export function descendantsOf(idx, id) {
  const out = [];
  const walk = (k) => { const e = idx.get(k); if (!e) return; for (const c of e.childIds) { out.push(c); walk(c); } };
  walk(id);
  return out;
}
// Focus mode: the selected node, the path up to the root and everything below it stay lit; the rest is dimmed.
export function focusSet(idx, id) {
  if (!idx.has(id)) return null;
  return new Set([id, ...ancestorsOf(idx, id), ...descendantsOf(idx, id)]);
}

// Search: the ids whose label or sublabel contains the query (case-insensitive), in tree order.
export function findNodes(idx, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const out = [];
  for (const [id, e] of idx) {
    const t = ((e.node.label || '') + ' ' + (e.node.sublabel || '')).toLowerCase();
    if (t.includes(q)) out.push(id);
  }
  return out;
}

// Keyboard: arrows move between nodes. Left = parent; Right = first child (the caller expands first); Up / Down = the
// previous / next sibling. Returns the id to select, or the same id when there is nowhere to go.
export function keyMove(idx, id, key) {
  const e = idx.get(id); if (!e) return id;
  if (key === 'ArrowLeft') return e.parentId != null ? e.parentId : id;
  if (key === 'ArrowRight') return e.childIds.length ? e.childIds[0] : id;
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    if (e.parentId == null) return id;
    const sib = idx.get(e.parentId).childIds;
    const i = sib.indexOf(id) + (key === 'ArrowUp' ? -1 : 1);
    return i >= 0 && i < sib.length ? sib[i] : id;
  }
  return id;
}

// The first click on a branch of a fully opened map focuses it (Batch 63): the path from the root to it stays open, its own
// subtree opens fully, every other branch folds. Later clicks only toggle the node clicked.
export function focusBranch(idx, id) {
  const open = new Set([id, ...ancestorsOf(idx, id)]);
  for (const d of descendantsOf(idx, id)) if (idx.get(d).childIds.length) open.add(d);
  return open;
}
// Ids that are parents in the whole tree ("Expand all").
export function parentIds(idx) {
  return [...idx].filter(([, e]) => e.childIds.length).map(([id]) => id);
}

// Batch 64 (F-7): the kind of a node, from its Oracle object type, for the icon on its card (null = no icon: maps without types).
const KINDS = [
  [/^TABLE( PARTITION| SUBPARTITION)?$/, 'table'], [/^(INDEX|LOB ?INDEX)/, 'index'], [/^(MATERIALIZED )?VIEW$/, 'view'], [/^SEQUENCE$/, 'sequence'],
  [/^CONSTRAINT$/, 'constraint'], [/^TRIGGER$/, 'trigger'], [/^(PACKAGE|PACKAGE BODY|PROCEDURE|FUNCTION|TYPE|TYPE BODY|JAVA .*|LIBRARY)$/, 'code'],
  [/^SYNONYM$/, 'synonym'], [/^SCHEMA$/, 'schema'], [/^USER$/, 'user'], [/^ROLE$/, 'role'], [/^TABLESPACE$/, 'tablespace'], [/^DATAFILE$/, 'datafile'],
  [/^(PDB|DATABASE)$/, 'database'], [/^PARTITIONS$/, 'partitions'], [/^PROFILE$/, 'profile'], [/^LISTENER$/, 'listener'], [/^PEER$/, 'peer'],
  [/^LOBSEGMENT$/, 'table'],
];
export function nodeKind(type) {
  const t = String(type || '').trim().toUpperCase();
  if (!t) return null;
  for (const [re, k] of KINDS) if (re.test(t)) return k;
  return 'object';
}

// The expanded set with every ancestor of `id` opened (search and keyboard reveal a node in a collapsed branch).
export function reveal(idx, expanded, id) {
  const next = new Set(expanded);
  for (const a of ancestorsOf(idx, id)) next.add(a);
  return next;
}
