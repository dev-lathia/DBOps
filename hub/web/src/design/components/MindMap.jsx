// design/components/MindMap.jsx — every map in the app (Relations, Objects / tablespaces, Data Guard, Redo, Archivelog flow,
// Instance memory, the blocking-session tree, the privilege maps). Batch 63 (phase E1 / roadmap F-8): the old fixed SVG tree is
// replaced by the canvas (design/components/canvas/MapCanvas.jsx — React Flow + dagre). The props are unchanged:
//   root, c, defaultExpanded, onNodeClick, onNodeAct, zoomable
// The canvas is loaded on first use (its own chunk), so pages without a map do not download it.
import { Suspense, lazy } from 'react';

const MapCanvas = lazy(() => import('./canvas/MapCanvas'));

export function MindMap(props) {
  const { c } = props;
  return (
    <Suspense fallback={<div className="flex items-center justify-center text-xs rounded-md" style={{ height: 240, color: c.textTertiary, backgroundColor: c.void, border: `1px solid ${c.hairline}` }}>Loading map…</div>}>
      <MapCanvas {...props} />
    </Suspense>
  );
}
