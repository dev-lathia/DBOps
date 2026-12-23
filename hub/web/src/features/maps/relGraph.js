// features/maps/relGraph.js — the relation map's pure part (moved from relations.jsx in Batch 64; relations.jsx re-exports it).
// One relations read {focus, nodes, edges} -> the tree the canvas draws. Unit-tested in web tests/test_canvas.mjs.
export const REL_IDENT = /^[A-Z][A-Z0-9_$#]{0,127}$/;
export const REL_GROUPS = [
  ['part_of', 'Lives in'], ['depends_on', 'Depends on'], ['used_by', 'Used by'], ['granted_to', 'Granted to'], ['index', 'Indexes'],
  ['constraint', 'Constraints'], ['trigger', 'Triggers'], ['sequence', 'Sequences'], ['partitions', 'Partitions'],   // Batch 64 (F-7): + constraints, triggers, sequences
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
  // Batch 64 (F-7): what each kind of object shows under its name (the type itself is the node's icon, and stays in the text)
  const sub = (n) => [n.kind || n.type, n.columns ? '(' + n.columns + ')' : null, n.index_type && n.index_type !== 'NORMAL' ? n.index_type.toLowerCase() : null,
    n.unique === 'UNIQUE' ? 'unique' : null, n.timing ? n.timing.toLowerCase() : null, n.event ? n.event.toLowerCase() : null, n.column ? 'identity of ' + n.column : null,
    n.status, n.validated === 'NOT VALIDATED' ? 'not validated' : null, n.privileges, n.gb != null ? n.gb + ' GB' : null, n.contents, n.open_mode, n.role, n.recovery].filter(Boolean).join(' · ');
  const tone = (n) => (/INVALID|UNUSABLE|ERROR|CLOSED|MOUNTED/i.test(n.status || '') ? 'crit'
    : /DISABLED/i.test(n.status || '') || n.validated === 'NOT VALIDATED' ? 'warn' : undefined);   // a switched-off constraint / trigger: amber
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
      children: ns.map((n) => ({ id: n.id, label: n.name, sublabel: sub(n), status: tone(n), drill: drillOf(n), type: n.type })) });
  }
  return { id: focus.id, label: focus.name, sublabel: sub(focus), type: focus.type, children: kids };
}
