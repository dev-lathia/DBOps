// features/maps/growTree.js — the relation map growing in place (Batch 63, phase E1). Pure (no React), unit-tested in
// web tests/test_canvas.mjs. toTree(data) turns one relations read into a tree, or null when it found nothing
// (relations.jsx passes relTree behind that check).
// Batch 63 (phase E1): the map GROWS IN PLACE. Opening a neighbour (↗) loads its relations and attaches them to the right of
// that node; the rest of the map stays. grown: path id -> { state: 'loading' | 'error' | 'ok', data?, msg? }.
// Ids below an opened node are prefixed with its path id (one object can sit in two branches); a neighbour that is already an
// ancestor on its own path is shown as "shown above" and not opened again (no loops).
// Batch 65: the ⋯ "restart the map from here" action and its trail are gone (they threw the grown map away). And every node
// now knows its CONTAINER: a node's drill gets pdbId from the node it was grown from (a tablespace / user / object found inside
// PDB PRODAPP is asked for in PRODAPP, not in the CDB root). pdb = the container of the map's own focus (null = the CDB root /
// a non-CDB); a PDB node's own drill.pdbId wins.
export function growTree(base, grown, toTree, pdb = null) {
  const graft = (n, pfx, chain, parentId, ctx) => {
    const rid = n.rid || n.id;
    const isEntity = !String(rid).startsWith('grp-');
    const seen = isEntity && chain.has(rid);                  // an ancestor on this path (e.g. a self-referencing FK)
    const id = pfx ? pfx + '>' + rid : seen ? parentId + '>' + rid : n.id;
    const drill = seen || !n.drill ? null : n.drill.pdbId == null && ctx != null ? { ...n.drill, pdbId: ctx } : n.drill;
    const out = { ...n, id, rid, drill, sublabel: seen ? [n.sublabel, 'shown above'].filter(Boolean).join(' · ') : n.sublabel };
    delete out.act;
    const nextChain = isEntity ? new Set([...chain, rid]) : chain;
    if (n.children) out.children = n.children.map((k) => graft(k, pfx, nextChain, id, ctx));
    const g = !seen && n.drill && grown.get(id);
    if (g && g.state === 'loading') out.sublabel = [n.sublabel, 'loading…'].filter(Boolean).join(' · ');
    if (g && g.state === 'error') { out.sublabel = 'could not load: ' + g.msg; out.status = 'warn'; }
    if (g && g.state === 'ok') {
      const sub = g.data ? toTree(g.data) : null;            // toTree returns null when the read found nothing
      const kids = sub ? sub.children : [];
      const inner = drill && drill.pdbId != null ? drill.pdbId : ctx;   // what was read for this node was read in ITS container
      out.children = kids.length ? kids.map((k) => graft(k, id, nextChain, id, inner)) : [{ id: id + '>none', rid: 'grp-none', label: 'No further relations', sublabel: (g.data && g.data.message) || undefined }];
    }
    return out;
  };
  return graft(base, '', new Set(), null, pdb == null ? null : pdb);
}
