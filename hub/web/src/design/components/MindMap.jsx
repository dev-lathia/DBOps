// design/components/MindMap.jsx — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// The current tree-style map (the canvas replacement is Phase E).
import { useState } from 'react';
import { hexToRgba, statusColor } from '../tokens';

// ================================================================
// MIND MAP
// ================================================================
export function layoutMindMap(root, expanded) {
  const positions = {}; let maxDepth = 0; const cursor = { y: 0 };
  function walk(node, depth) {
    maxDepth = Math.max(maxDepth, depth);
    const isOpen = expanded.has(node.id);
    const hasKids = node.children && node.children.length > 0;
    if (!hasKids || !isOpen) { const y = cursor.y; positions[node.id] = { x: depth, y, depth, node }; cursor.y += 1; return y; }
    const childYs = node.children.map((ch) => walk(ch, depth + 1));
    const y = (childYs[0] + childYs[childYs.length - 1]) / 2;
    positions[node.id] = { x: depth, y, depth, node };
    return y;
  }
  walk(root, 0);
  return { positions, maxDepth, rows: Math.max(cursor.y, 1) };
}
export function MindMap({ root, c, defaultExpanded, onNodeClick, onNodeAct, zoomable }) {
  const [expanded, setExpanded] = useState(() => new Set(defaultExpanded || [root.id]));
  const [scale, setScale] = useState(1);                 // 27B: zoom (only offered when `zoomable`)
  const { positions, maxDepth, rows } = layoutMindMap(root, expanded);
  const NODE_W = 208, NODE_H = 40, COL_W = 272, ROW_H = 52;
  const width = (maxDepth + 1) * COL_W + 40;
  const height = rows * ROW_H + 40;
  function toggle(id) { setExpanded((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  function collectEdges(node) { const edges = []; if (expanded.has(node.id) && node.children) node.children.forEach((ch) => { edges.push([node.id, ch.id]); edges.push(...collectEdges(ch)); }); return edges; }
  function collectVisible(node) { const list = [node]; if (expanded.has(node.id) && node.children) node.children.forEach((ch) => list.push(...collectVisible(ch))); return list; }
  const edges = collectEdges(root); const nodes = collectVisible(root);
  const vh = Math.max(height, 200);
  return (
    <div className="relative">
    {zoomable && (<div className="absolute flex items-center gap-1 rounded-md px-1 py-0.5 z-10" style={{ right: 10, top: 8, backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
      <button onClick={() => setScale((x) => Math.max(0.5, Math.round((x - 0.15) * 100) / 100))} className="focusable text-xs px-1.5" style={{ color: c.textSecondary }} aria-label="Zoom out">−</button>
      <button onClick={() => setScale(1)} className="focusable text-[10px] mono px-1" style={{ color: c.textTertiary }} aria-label="Reset zoom">{Math.round(scale * 100)}%</button>
      <button onClick={() => setScale((x) => Math.min(1.6, Math.round((x + 0.15) * 100) / 100))} className="focusable text-xs px-1.5" style={{ color: c.textSecondary }} aria-label="Zoom in">+</button></div>)}
    <div className="overflow-auto rounded-md" style={{ maxHeight: 560, backgroundColor: c.void, border: `1px solid ${c.hairline}` }}>
      <svg width={width * scale} height={vh * scale} viewBox={`0 0 ${width} ${vh}`} style={{ display: 'block' }}>
        <g transform="translate(20,20)">
          {edges.map(([pid, cid]) => { const p = positions[pid], ch = positions[cid]; if (!p || !ch) return null; const x1 = p.x * COL_W + NODE_W, y1 = p.y * ROW_H + NODE_H / 2, x2 = ch.x * COL_W, y2 = ch.y * ROW_H + NODE_H / 2, mx = (x1 + x2) / 2; return <path key={pid + '>' + cid} d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`} fill="none" stroke={c.hairline} strokeWidth="1.4" />; })}
          {nodes.map((node) => {
            const pos = positions[node.id]; if (!pos) return null;
            const hasKids = node.children && node.children.length > 0, isOpen = expanded.has(node.id);
            const px = pos.x * COL_W, py = pos.y * ROW_H;
            const fill = pos.depth === 0 ? hexToRgba(c.signal, 0.16) : c.surface;
            const stroke = pos.depth === 0 ? c.signal : (node.status ? statusColor(c, node.status) : c.hairline);
            return (
              <g key={node.id} style={{ transform: `translate(${px}px, ${py}px)`, transition: 'transform 280ms ease' }}>
                <title>{node.label + (node.sublabel ? ' — ' + node.sublabel : '')}</title>
                <rect width={NODE_W} height={NODE_H} rx="8" fill={fill} stroke={stroke} strokeWidth="1.3" onClick={() => (hasKids ? toggle(node.id) : node.drill && onNodeClick && onNodeClick(node))} style={{ cursor: hasKids || (node.drill && onNodeClick) ? 'pointer' : 'default' }} />
                {node.drill && onNodeClick && !hasKids && <text x={NODE_W - 18} y={NODE_H / 2 + 0.5} fontSize="12" fill={c.signal} dominantBaseline="central" style={{ pointerEvents: 'none' }}>↗</text>}
                <text x={10} y={node.sublabel ? 15 : NODE_H / 2} fontSize="11.5" fill={c.textPrimary} dominantBaseline="central" style={{ pointerEvents: 'none' }}>{node.label && node.label.length > 26 ? node.label.slice(0, 25) + '…' : node.label}</text>
                {node.sublabel && <text x={10} y={27} fontSize="9.5" fill={c.textTertiary} dominantBaseline="central" style={{ pointerEvents: 'none' }}>{node.sublabel.length > 30 ? node.sublabel.slice(0, 29) + '…' : node.sublabel}</text>}
                {node.act && onNodeAct && (<g onClick={() => onNodeAct(node)} style={{ cursor: 'pointer' }} transform={`translate(${NODE_W - (hasKids ? 40 : 18)}, ${NODE_H / 2 - 9})`}><title>Details &amp; actions</title><circle r="9" cx="9" cy="9" fill={c.raised} stroke={c.signal} /><text x="9" y="9.5" textAnchor="middle" dominantBaseline="central" fontSize="11" fill={c.signal} style={{ pointerEvents: 'none' }}>⋯</text></g>)}
                {hasKids && (<g onClick={() => toggle(node.id)} style={{ cursor: 'pointer' }} transform={`translate(${NODE_W - 18}, ${NODE_H / 2 - 9})`}><circle r="9" cx="9" cy="9" fill={c.raised} stroke={c.hairline} /><text x="9" y="9.5" textAnchor="middle" dominantBaseline="central" fontSize="11" fill={c.textSecondary} style={{ pointerEvents: 'none' }}>{isOpen ? '−' : '+'}</text></g>)}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
    </div>
  );
}
