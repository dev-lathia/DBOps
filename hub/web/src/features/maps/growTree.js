// features/maps/growTree.js — the relation map growing in place (Batch 63, phase E1). Pure (no React), unit-tested in
// web tests/test_canvas.mjs. toTree(data) turns one relations read into a tree, or null when it found nothing
// (relations.jsx passes relTree behind that check).
// Batch 63 (phase E1): the map GROWS IN PLACE. Opening a neighbour (↗) loads its relations and attaches them to the right of
// that node; the rest of the map stays. grown: path id -> { state: 'loading' | 'error' | 'ok', data?, msg? }.
// Ids below an opened node are prefixed with its path id (one object can sit in two branches); a neighbour that is already an
// ancestor on its own path is shown as "shown above" and not opened again (no loops). Every openable node also gets the ⋯
// action "restart the map from here" (the old behaviour, with the trail).
export function growTree(base, grown, toTree) {
  const graft = (n, pfx, chain, parentId) => {
    const rid = n.rid || n.id;
    const isEntity = !String(rid).startsWith('grp-');
    const seen = isEntity && chain.has(rid);                  // an ancestor on this path (e.g. a self-referencing FK)
    const id = pfx ? pfx + '>' + rid : seen ? parentId + '>' + rid : n.id;
    const out = { ...n, id, rid, drill: seen ? null : n.drill, act: !seen && n.drill ? true : undefined,
      sublabel: seen ? [n.sublabel, 'shown above'].filter(Boolean).join(' · ') : n.sublabel };
    const nextChain = isEntity ? new Set([...chain, rid]) : chain;
    if (n.children) out.children = n.children.map((k) => graft(k, pfx, nextChain, id));
    const g = !seen && n.drill && grown.get(id);
    if (g && g.state === 'loading') out.sublabel = [n.sublabel, 'loading…'].filter(Boolean).join(' · ');
    if (g && g.state === 'error') { out.sublabel = 'could not load: ' + g.msg; out.status = 'warn'; }
    if (g && g.state === 'ok') {
      const sub = g.data ? toTree(g.data) : null;            // toTree returns null when the read found nothing
      const kids = sub ? sub.children : [];
      out.children = kids.length ? kids.map((k) => graft(k, id, nextChain, id)) : [{ id: id + '>none', rid: 'grp-none', label: 'No further relations', sublabel: (g.data && g.data.message) || undefined }];
    }
    return out;
  };
  return graft(base, '', new Set(), null);
}
