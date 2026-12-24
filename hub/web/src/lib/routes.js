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
  overview: '/', 'servers-list': '/servers', fleet: '/fleet', etl: '/etl', capacity: '/capacity', alerts: '/alerts', audit: '/audit', profile: '/profile', about: '/about', maintenance: '/maintenance', reports: '/reports', broadcasts: '/broadcasts',   // about: Batch 67; maintenance: Batch 75; reports: Batch 77
  'admin-users': '/admin/users', 'admin-registry': '/admin/registry', 'admin-collectors': '/admin/collectors',
  'admin-credentials': '/admin/credentials', 'admin-settings': '/admin/settings', 'admin-notify': '/admin/notifications', 'admin-runbooks': '/admin/runbooks',   // admin-notify: Batch 76; admin-runbooks: Batch 79
};
const BY_PATH = Object.fromEntries(Object.entries(STATIC).map(([id, p]) => [p, id]));
const TAB_RE = /^[a-z_]{2,24}$/;
// Brand 2: every tab a database / PDB page can show (features/database/DatabaseDetail.jsx). A link to a tab that is not here is a 404.
// When a new tab is added there, add its name here too (web/test/routes.test.mjs checks the two lists agree).
export const DB_TABS = ['health', 'status', 'pdbs', 'tablespaces', 'sessions', 'objects', 'users', 'fragmentation', 'dataguard', 'archivelog', 'redo', 'backups',
  'bucket', 'privileges', 'instance', 'parameters', 'alertlog', 'downtime', 'resources', 'analysis',
  'overview', 'compute', 'workload', 'storage', 'autonomous', 'checks', 'performance', 'sql', 'replication', 'binlogs'];   // Batch 84: the ATP area (resources / analysis kept so old links open the ATP's first tab)
const ID_RE = /^[1-9]\d{0,9}$/;

const BASE = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL ? import.meta.env.BASE_URL : '/').replace(/\/+$/, '');
const withBase = (p) => (BASE && p.startsWith('/') && !p.startsWith(BASE + '/') && p !== BASE ? BASE + p : p);
const stripBase = (p) => (BASE && p.startsWith(BASE) ? p.slice(BASE.length) || '/' : p);

export function stateToPath(id, tab) {
  if (!id) return withBase('/');
  if (STATIC[id]) return withBase(STATIC[id]);
  let m;
  if ((m = /^db-(\d+)$/.exec(id))) return withBase('/db/' + m[1] + (tab && TAB_RE.test(tab) ? '/' + tab : ''));
  if ((m = /^pdb-(\d+)$/.exec(id))) return withBase('/pdb/' + m[1] + (tab && TAB_RE.test(tab) ? '/' + tab : ''));
  if ((m = /^srv-(\d+)$/.exec(id))) return withBase('/server/' + m[1]);
  if ((m = /^cron-(\d+)$/.exec(id))) return withBase('/server/' + m[1] + '/cron');
  if ((m = /^bucket-(\d+)$/.exec(id))) return withBase('/server/' + m[1] + '/bucket');
  return withBase('/go/' + encodeURIComponent(id));
}

// -> { id, tab } or null when the path means nothing to us (the shell then shows the overview)
export function pathToState(pathname) {
  const p = stripBase(String(pathname || '/')).replace(/\/+$/, '') || '/';
  if (BY_PATH[p]) return { id: BY_PATH[p], tab: null };
  const seg = p.split('/').filter(Boolean);
  if ((seg[0] === 'db' || seg[0] === 'pdb') && ID_RE.test(seg[1] || '') && seg.length <= 3) {
    if (seg[2] && !DB_TABS.includes(seg[2])) return null;          // Brand 2: an unknown tab is a 404, not a silent Health page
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

// ---------------------------------------------------------------------------------------------------------------- Brand 2: the 404
// Is this address a page of the app? ('/' and everything pathToState understands)
export function isKnownPath(pathname) { return pathToState(pathname) !== null; }

const editDistance = (a, b) => {
  a = String(a); b = String(b); const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};
// the nearest word, only when it is plausibly a typo (at most 2 edits, or 40 % of the word)
export function nearest(word, options) {
  const w = String(word || '').toLowerCase(); let best = null, bd = Infinity;
  for (const o of options) { const x = editDistance(w, o); if (x < bd) { bd = x; best = o; } }
  return best != null && bd <= Math.max(2, Math.floor(w.length * 0.4)) ? best : null;
}
const PAGE_LABEL = { overview: 'Overview', 'servers-list': 'Servers', capacity: 'Capacity', alerts: 'Alerts', audit: 'Audit', profile: 'Profile', about: 'About DBOps', maintenance: 'Maintenance',
  reports: 'Reports', broadcasts: 'Broadcasts', 'admin-users': 'Users', 'admin-registry': 'Registry', 'admin-collectors': 'Collectors', 'admin-credentials': 'Credentials', 'admin-settings': 'Settings', 'admin-notify': 'External notifications', 'admin-runbooks': 'Runbooks' };
const DB_TAB_LABEL = { pdbs: 'PDBs', dataguard: 'Data Guard', alertlog: 'Alert log' };
const tabLabel = (t) => DB_TAB_LABEL[t] || (t.charAt(0).toUpperCase() + t.slice(1));

// Trace an unknown address one part at a time, the way the 404 page shows it:
//   parts   [{ text, note, state }]  state: 'ok' (exists) | 'bad' (the first part that leads nowhere) | 'skip' (after it, not checked)
//   closest { path, label } | null   the nearest real page, only when the mistake looks like a typo or a part too many
//   gone    'database' | 'PDB' | 'server' | null   the address names something that is not (or no longer) in the registry
// servers = the registry (/api/registry/servers) or null when it could not be read (ids are then taken on trust).
export function traceAddress(pathname, servers) {
  const seg = String(pathname || '/').split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch (_) { return x; } });
  const parts = seg.map((text) => ({ text, note: '', state: 'skip' }));
  let closest = null; let i = 0; let gone = null;
  const ok = (note) => { parts[i].state = 'ok'; if (note) parts[i].note = note; i += 1; };
  const bad = (c) => { if (parts[i]) parts[i].state = 'bad'; closest = c || null; return { parts, closest, gone }; };
  const page = (id) => ({ path: STATIC[id], label: PAGE_LABEL[id] || id });
  const list = Array.isArray(servers) ? servers : null;
  const dbs = list ? list.flatMap((s) => (s.databases || []).map((d) => ({ id: String(d.id), name: d.name, pdbs: (d.pdbs || []).map((x) => ({ id: String(x.id), name: x.name })) }))) : null;
  if (!seg.length) return { parts, closest, gone };
  const first = seg[0].toLowerCase();
  const singles = Object.entries(STATIC).filter(([, p]) => p.split('/').length === 2 && p !== '/');           // /alerts, /servers, ...
  const admins = Object.entries(STATIC).filter(([, p]) => p.startsWith('/admin/'));
  if (first === 'admin') {
    ok(); if (i >= seg.length) return bad(page('admin-users'));
    const hit = admins.find(([, p]) => p === '/admin/' + seg[1]);
    if (!hit) { const n = nearest(seg[1], admins.map(([, p]) => p.slice(7))); return bad(n ? page(admins.find(([, p]) => p === '/admin/' + n)[0]) : null); }
    ok(); return bad(page(hit[0]));                                                    // /admin/users/extra
  }
  if (first === 'db' || first === 'pdb') {
    ok(); const id = seg[1];
    if (!ID_RE.test(id || '')) return bad(null);
    if (dbs) {
      const db = first === 'db' ? dbs.find((d) => d.id === id) : null;
      const pdb = first === 'pdb' ? dbs.flatMap((d) => d.pdbs.map((x) => ({ ...x, cdb: d.name }))).find((x) => x.id === id) : null;
      const hit = db || pdb; if (!hit) { gone = first === 'db' ? 'database' : 'PDB'; return bad(null); }
      ok(hit.name ? (pdb ? hit.cdb + ' › ' : '') + hit.name : '');
    } else ok();
    if (i >= seg.length) return { parts, closest, gone };
    const tab = seg[2].toLowerCase(); const base = '/' + first + '/' + id;
    if (!DB_TABS.includes(tab)) { const n = nearest(tab, DB_TABS); return bad(n ? { path: base + '/' + n, label: tabLabel(n) } : { path: base, label: 'Health' }); }
    ok(); return bad({ path: base + '/' + tab, label: tabLabel(tab) });
  }
  if (first === 'server') {
    ok(); const id = seg[1];
    if (!ID_RE.test(id || '')) return bad(null);
    const srv = list ? list.find((s) => String(s.id) === id) : { hostname: '' };
    if (!srv) { gone = 'server'; return bad(null); }
    ok(srv.hostname || '');
    if (i >= seg.length) return { parts, closest, gone };
    const base = '/server/' + id; const sub = seg[2].toLowerCase();
    if (sub !== 'cron' && sub !== 'bucket') { const n = nearest(sub, ['cron', 'bucket']); return bad(n ? { path: base + '/' + n, label: n === 'cron' ? 'Crontab' : 'Bucket' } : { path: base, label: 'Server' }); }
    ok(); return bad({ path: base + '/' + sub, label: sub === 'cron' ? 'Crontab' : 'Bucket' });
  }
  const single = singles.find(([, p]) => p === '/' + first);
  if (single) { ok(); return bad(page(single[0])); }                                   // /alerts/extra -> Alerts
  const n = nearest(first, [...singles.map(([, p]) => p.slice(1)), 'admin']);
  if (n === 'admin') return bad(page('admin-users'));
  return bad(n ? page(singles.find(([, p]) => p === '/' + n)[0]) : null);
}
