// lib/alertGroups.js — Batch 79 (feature plan 1.7 #6, dependency grouping in the app): when a server is offline, the alerts of
// its databases are one problem, not many. groupByOutage(list) puts them under the server's "offline" alert:
//   [{ a, children: [] }, …]  — order kept; a child is any other alert on the same host (by server_id or host name).
// Messages already group the same way (Batch 76: one message per host within a minute). Pure; tests: web/test/knowledge.test.mjs.
const hostOf = (a) => String(a.host || a.source || '').toLowerCase();
export function groupByOutage(list) {
  const items = list || [];
  const parents = new Map();
  for (const a of items) if (a.kind === 'server_offline' && hostOf(a)) parents.set(hostOf(a), { a, children: [] });
  if (!parents.size) return items.map((a) => ({ a, children: [] }));
  const out = [];
  for (const a of items) {
    const p = parents.get(hostOf(a));
    if (a.kind === 'server_offline' && p && p.a === a) { out.push(p); continue; }
    if (p && a.kind !== 'server_offline') { p.children.push(a); continue; }
    out.push({ a, children: [] });
  }
  return out;
}
// "3 databases affected" — the distinct databases among the children (other server alerts are counted apart).
export function affectedText(children) {
  const dbs = new Set(children.filter((x) => x.db_id != null).map((x) => x.db_id)).size;
  const other = children.length - children.filter((x) => x.db_id != null).length;
  return [dbs ? `${dbs} database${dbs === 1 ? '' : 's'} affected` : null, other ? `${other} more alert${other === 1 ? '' : 's'} on the server` : null].filter(Boolean).join(' · ');
}
