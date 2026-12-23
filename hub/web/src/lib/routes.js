// lib/routes.js — Batch 46 (code reform D2): the app's page state <-> a readable URL. Pure, no React, unit-tested.
// The shell keeps its two pieces of navigation state (selectedId + dbTab); these functions only translate them, so every
// existing navigation (sidebar, palette, breadcrumbs, rail, links inside pages) keeps working unchanged.
//
//   /                       overview            /servers   /capacity   /alerts   /audit   /profile   /about   /reports (?kind=weekly)
//   /admin/<users|registry|collectors|credentials|settings>
//   /server/12              a server            /server/12/cron    its crontab      /server/12/bucket   its bucket view
//   /db/10/tablespaces      a database + tab    /pdb/101/sessions  a PDB + tab
// Anything else the shell may select in future is kept reversible as /go/<id>.

const STATIC = {
  overview: '/', 'servers-list': '/servers', capacity: '/capacity', alerts: '/alerts', audit: '/audit', profile: '/profile', about: '/about', maintenance: '/maintenance', reports: '/reports',   // about: Batch 67; maintenance: Batch 75; reports: Batch 77
  'admin-users': '/admin/users', 'admin-registry': '/admin/registry', 'admin-collectors': '/admin/collectors',
  'admin-credentials': '/admin/credentials', 'admin-settings': '/admin/settings', 'admin-notify': '/admin/notifications',   // admin-notify: Batch 76
};
const BY_PATH = Object.fromEntries(Object.entries(STATIC).map(([id, p]) => [p, id]));
const TAB_RE = /^[a-z_]{2,24}$/;
const ID_RE = /^[1-9]\d{0,9}$/;

export function stateToPath(id, tab) {
  if (!id) return '/';
  if (STATIC[id]) return STATIC[id];
  let m;
  if ((m = /^db-(\d+)$/.exec(id))) return '/db/' + m[1] + (tab && TAB_RE.test(tab) ? '/' + tab : '');
  if ((m = /^pdb-(\d+)$/.exec(id))) return '/pdb/' + m[1] + (tab && TAB_RE.test(tab) ? '/' + tab : '');
  if ((m = /^srv-(\d+)$/.exec(id))) return '/server/' + m[1];
  if ((m = /^cron-(\d+)$/.exec(id))) return '/server/' + m[1] + '/cron';
  if ((m = /^bucket-(\d+)$/.exec(id))) return '/server/' + m[1] + '/bucket';
  return '/go/' + encodeURIComponent(id);
}

// -> { id, tab } or null when the path means nothing to us (the shell then shows the overview)
export function pathToState(pathname) {
  const p = String(pathname || '/').replace(/\/+$/, '') || '/';
  if (BY_PATH[p]) return { id: BY_PATH[p], tab: null };
  const seg = p.split('/').filter(Boolean);
  if ((seg[0] === 'db' || seg[0] === 'pdb') && ID_RE.test(seg[1] || '') && seg.length <= 3) {
    if (seg[2] && !TAB_RE.test(seg[2])) return null;
    return { id: seg[0] + '-' + seg[1], tab: seg[2] || 'health' };
  }
  if (seg[0] === 'server' && ID_RE.test(seg[1] || '')) {
    if (seg.length === 2) return { id: 'srv-' + seg[1], tab: null };
    if (seg.length === 3 && seg[2] === 'cron') return { id: 'cron-' + seg[1], tab: null };
    if (seg.length === 3 && seg[2] === 'bucket') return { id: 'bucket-' + seg[1], tab: null };
    return null;
  }
  if (seg[0] === 'go' && seg.length === 2) {
    try { const id = decodeURIComponent(seg[1]); return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? { id, tab: null } : null; } catch (_) { return null; }
  }
  return null;
}

// Does a selected id point at something the registry knows? (A bookmarked link to a removed database must not
// leave the user on a page that silently shows something else.)
export function idExists(id, servers) {
  if (!id || STATIC[id]) return true;
  let m;
  const list = servers || [];
  if ((m = /^db-(\d+)$/.exec(id))) return list.some((s) => (s.databases || []).some((d) => String(d.id) === m[1]));
  if ((m = /^pdb-(\d+)$/.exec(id))) return list.some((s) => (s.databases || []).some((d) => (d.pdbs || []).some((x) => String(x.id) === m[1])));
  if ((m = /^(?:srv|cron|bucket)-(\d+)$/.exec(id))) return list.some((s) => String(s.id) === m[1]);
  return true;
}
