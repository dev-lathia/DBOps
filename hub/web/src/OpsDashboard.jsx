import { HubLinkCard } from './design/components/motion';
import { isDemoEnabled } from './demo/mockFetch';
import { EtlPipelinePage, FleetRollupPage, ServerToolsSection } from './demo/FutureViews';
import { onReconnect } from './lib/hubLink';
import { useState, useEffect, useRef, Fragment, useCallback, createContext, useContext, useMemo, cloneElement } from 'react';
import {
  LayoutDashboard, Folder, Server, Database, HardDrive, Users, User, GitBranch, Archive,
  Bell, ShieldCheck, Settings, ChevronRight, ChevronDown, ChevronLeft, Search, RefreshCw,
  Sun, Moon, XCircle, Plus, TrendingUp, TrendingDown, Minus, LogOut, Clock, Trash2,
  X, Copy, Share2, List, Maximize2, CheckCircle2, AlertTriangle, MinusCircle, Circle,
 CloudUpload, Cloud, ArrowUp, CornerDownLeft, Sparkles, ArrowDown, Filter, Power, PowerOff, FileText, Download, BellRing, Info, Calendar, KeyRound,} from 'lucide-react';
import { createPortal } from 'react-dom';
import { Lockup } from './brand.jsx';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, LineChart, Line, ReferenceLine, ReferenceArea, ComposedChart, Area, Legend } from 'recharts';
// ---- code reform D1a (Batch 43): shared helpers and the design kit live in lib/ and design/ ----
import { ENV_META, ENV_OPTIONS, ENV_ORDER, STEP_LABELS, envLabel } from './lib/constants';
import { _pad2, ago, dbLabel, fmtAgeH, fmtAxis, fmtB, fmtBytes, fmtDate, fmtDateTime, fmtDur, fmtMin, fmtMs, fmtNum, fmtSecs, fmtSince, fmtTime, timeAgo, timeOnly } from './lib/format';
import { actionSummary, api, runAction } from './lib/api';
import { dbHealth, isDownState, serverHealth } from './lib/health';
import { buildInfra, filterInfra, infraAncestors } from './lib/infraTree';
import { BK_KIND_ORDER, BK_SCHED, BK_TYPES, bucketCoverage, bucketSetsCsv, groupIntoSets } from './lib/bucketParser';
import { copyText } from './lib/exportTables';
import { cronHuman, cronParse } from './lib/cron';
import { CAT_HUES, envHue, healthTint, hexToRgba, palettes, prefersReducedMotion, riskTone, seqFill } from './design/tokens';
import { GLOBAL_STYLE } from './design/globalStyle';
import { ToastCtx, ToastHost, useToast } from './design/components/toast';
import { Bar1, Chip, Collapse, ConfirmDialog, CountUp, EmptyState, EnvChip, Field, KpiCard, KpiTile, LiveEmpty, LiveErr, LiveSpinner, Modal, ProdAck, RefreshBadge, SegBar, SevChip, SplitBar, StatusDot, TabSearch, Toggle, ToneChip, WarnNote } from './design/components/core';
import { ExportCtx, SectionCard, SqlCell } from './design/components/card';
import { Donut, HeatStrip } from './design/components/charts';
import { MindMap } from './design/components/MindMap';
import { ErrorBoundary } from './design/components/ErrorBoundary';   // Batch 45 (D1c)
import { initialRoute, useUrlSync } from './hooks/useUrlSync';      // Batch 46 (D2): real URLs, Back / Forward
// ---- code reform D1b (Batch 44): hooks in hooks/, pages and tabs in features/; this file is now the app shell ----
import { useSystemDark } from './hooks/useSystemDark';
import { useRegistry } from './hooks/useRegistry';
import { useFleet } from './hooks/useFleet';
import { LIVE_CACHE } from './hooks/useDbDetail';
import { FONT_PX, loadPrefs } from './hooks/usePrefs';
import { useNotifications } from './hooks/useNotifications';
import { useTeam } from './hooks/useTeam';   // Batch 80
import { Composer } from './features/team/Composer';   // Batch 80
import { ImportantBanner, TeamBellList, TeamButton } from './features/team/TeamShell';   // Batch 80
import { BroadcastsPage, focusBroadcast } from './features/team/BroadcastsPage';   // Batch 80
import { stateToPath } from './lib/routes';   // Batch 80: the page a broadcast links to
import { PipCtx } from './hooks/usePip';
import { titleWithCount, useBrandStatus } from './hooks/useBrandStatus';   // Brand 1: the logo, tab icon, title and app badge follow open alerts
import { PostConnectForm, RegistryPage, SetupBanner } from './features/registry/RegistryPage';
import { AdminUsersPage } from './features/admin/AdminUsersPage';
import { AdminSettingsPage } from './features/admin/AdminSettingsPage';
import { NotificationsPage } from './features/admin/NotificationsPage';   // Batch 76
import { AdminRunbooksPage } from './features/admin/AdminRunbooksPage';   // Batch 79
import { ReportPage } from './features/reports/ReportPage';               // Batch 77
import { AdminCollectorsPage } from './features/admin/AdminCollectorsPage';
import { AdminCredentialsPage } from './features/admin/AdminCredentialsPage';
import { ProfilePage } from './features/profile/ProfilePage';
import { AboutPage, WhatsNewBanner } from './features/about/AboutPage';   // Batch 67
import { ShortcutSheet } from './features/shell/ShortcutSheet';   // Batch 70
import { MaintenanceBar, MaintenancePage, PlannedThisWeek } from './features/maintenance/MaintenancePage';   // Batch 75
import { createSequence } from './lib/shortcuts';                  // Batch 70
import { Overview } from './features/overview/Overview';
import { AlertsPage } from './features/alerts/AlertsPage';
import { ServersListPage } from './features/servers/ServersListPage';
import { ServerDetail } from './features/servers/ServerDetail';
import { AtpNodePage } from './features/atp/AtpNodePage';   // Batch 84
import { CapacityPage } from './features/capacity/CapacityPage';
import { AuditLogPage } from './features/audit/AuditLogPage';
import { CronPage } from './features/cron/CronPage';
import { BucketView } from './features/bucket/BucketView';
import { InfraNav, SIDEBAR_DEFAULT, clampSidebarW, loadCollapsed } from './features/sidebar/InfraNav';
import { Breadcrumb, CommandPalette, FleetStrip, LiveChip, NotificationBell, ThemeToggle, getPath, isMac } from './features/shell/navigation';
import { DrPipWatch } from './features/database/tabs/DataGuardTab';
import { DatabaseDetail } from './features/database/DatabaseDetail';
import { InstanceDialog } from './features/database/InstanceControl';   // Batch 83: Start / stop… from the right-click menu
import { MenuHost } from './design/components/contextMenu';             // Batch 83: the right-click menu
import { dbItems, pageItems, serverItems } from './lib/menuModel';     // Batch 83
import { handoff } from './hooks/useHandoff';                           // Batch 83


































































































































// Brand 2: onProgress({ registry, fleet, alerts, crit, warn }) tells App how far the first load is (the Boot meter's steps and the
// Power on welcome line); brandBuild = the app opened fast (no Boot meter), so the sidebar logo builds itself once in miniature.
// onNotFound = a bookmarked database / server is no longer registered: App shows the 404 page for that address.
export default function OpsConsoleV3({ user, onLogout, onProgress, onNotFound, brandBuild = false }) {
  // theme = the user's choice ('dark' | 'light' | 'system'); mode = what is actually shown
  const [theme, setThemeRaw] = useState(() => { try { return localStorage.getItem('dbops_theme_override') || (isDemoEnabled() ? 'light' : 'dark'); } catch (_e) { return isDemoEnabled() ? 'light' : 'dark'; } });
  const setTheme = (v) => { try { localStorage.setItem('dbops_theme_override', v); } catch (_e) {} setThemeRaw(v); };
  const sysDark = useSystemDark();
  const mode = theme === 'system' ? (sysDark ? 'dark' : 'light') : (theme === 'light' ? 'light' : 'dark');
  const c = palettes[mode];
  useEffect(() => { try { document.body.style.backgroundColor = c.void; document.documentElement.style.colorScheme = mode; } catch (_e) {} }, [mode]);   // eslint-disable-line react-hooks/exhaustive-deps
  const { servers, loading: regLoading, reload, demo } = useRegistry();
  useEffect(() => { LIVE_CACHE.clear(); }, [user && user.username]);       // 28C: the live-read cache belongs to one signed-in user
  const [tick, setTick] = useState(0);
  const [setupFor, setSetupFor] = useState(null);   // server whose post-connect form is open (from the banner)   // bumped by auto/manual refresh so the open view re-reads its live data
  const fleet = useFleet(tick);
  // Picture-in-Picture DR watch: which DB's DR group is being watched (null = off). Persisted per-browser.
  const [pipDb, setPipDb] = useState(() => { try { const s = localStorage.getItem('dbops_pip_db'); return s ? Number(s) : null; } catch (_) { return null; } });
  const setPip = (id) => { setPipDb(id); try { if (id == null) localStorage.removeItem('dbops_pip_db'); else localStorage.setItem('dbops_pip_db', String(id)); } catch (_) {} };
  const startPip = (id, label) => setPip(id);   // start/ensure PiP for a db
  const pipLabel = useMemo(() => { if (!pipDb) return ''; const s = servers.find((x) => (x.databases || []).some((d) => d.id === pipDb)); return (s && (s.databases || []).find((d) => d.id === pipDb) || {}).name || String(pipDb); }, [pipDb, servers]);
  // single source of truth: if discovery knows PDBs the registry tree does not (or vice versa), refresh the registry NOW
  // instead of waiting for its own timer — the tree, counts, header and PDBs tab must never disagree.
  const regSig = servers.flatMap((s) => (s.databases || []).map((d) => d.id + ':' + (d.pdbs || []).map((p) => p.id).sort().join(','))).sort().join('|');
  const fleetSig = ((fleet.data && fleet.data.databases) || []).filter((d) => d.pdb_list).map((d) => d.id + ':' + d.pdb_list.filter((p) => p.registered_id != null).map((p) => p.registered_id).sort().join(',')).sort().join('|');
  useEffect(() => {
    if (!fleet.data || !fleetSig) return;
    const reg = Object.fromEntries(regSig.split('|').filter(Boolean).map((x) => x.split(':')));
    const bad = fleetSig.split('|').filter(Boolean).some((x) => { const [id, p] = x.split(':'); return p && (reg[id] || '') !== p; });
    if (bad) reload();
  }, [fleetSig, regSig]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Batch 46 (D2): the first page comes from the address (bookmark / shared link); useUrlSync keeps them in step after that
  const [selectedId, setSelectedId] = useState(() => initialRoute().id);
  const [dbTab, setDbTab] = useState(() => initialRoute().tab);
  useUrlSync({ selectedId, dbTab, setSelectedId, setDbTab, servers, regLoading, onMissing: onNotFound });
  // Batch 32: sidebar expansion = the set of COLLAPSED container ids, remembered across navigation and reloads
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  useEffect(() => { try { localStorage.setItem('dbops_tree_closed', JSON.stringify([...collapsed])); } catch (_e) {} }, [collapsed]);
  // selecting anything (tree, breadcrumb, overview link, search) opens the containers above it
  useEffect(() => {
    const anc = infraAncestors(buildInfra(servers, null)).get(selectedId);
    if (anc && anc.some((x) => collapsed.has(x))) setCollapsed((cur) => { const n = new Set(cur); anc.forEach((x) => n.delete(x)); return n; });
  }, [selectedId, servers]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [sideW, setSideW] = useState(() => clampSidebarW(loadPrefs().sidebarW));
  const [resizing, setResizing] = useState(false);
  const [prefs, setPrefsState] = useState(loadPrefs);
  const setPrefs = (patch) => setPrefsState((p) => { const n = { ...p, ...patch }; try { localStorage.setItem('dbops_prefs', JSON.stringify(n)); } catch (_e) {} return n; });
  const [sidebarOpen, setSidebarOpen] = useState(() => loadPrefs().sidebar !== 'collapsed');
  const [hoverOpen, setHoverOpen] = useState(false); const hoverTimer = useRef(null);
  const [toasts, setToasts] = useState([]);
  const toastApi = useMemo(() => { const push = (kind, msg) => { const id = Date.now() + Math.random(); setToasts((t) => [...t.slice(-3), { id, kind, msg, dur: kind === 'err' ? 8000 : 4500 }]); }; return { ok: (m) => push('ok', m), err: (m) => push('err', m), info: (m) => push('info', m) }; }, []);
  const notif = useNotifications(toastApi);
  const team = useTeam(toastApi);   // Batch 80
  const [composeOpen, setComposeOpen] = useState(false);   // Batch 80: Tell the team
  useEffect(() => {
    const onTell = () => setComposeOpen(true);
    window.addEventListener('dbops:tell', onTell);
    return () => window.removeEventListener('dbops:tell', onTell);
  }, []);
  const [composeFor, setComposeFor] = useState(null);      // Batch 83: { view, draft } when the right-click menu tells the team about something else
  const [instFor, setInstFor] = useState(null);            // Batch 83: { db, op } — Start / stop… from the right-click menu
  const [search, setSearch] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Brand 2: Ctrl K on the 404 page comes here with the search open
  useEffect(() => { try { if (sessionStorage.getItem('dbops_open_palette')) { sessionStorage.removeItem('dbops_open_palette'); setPaletteOpen(true); } } catch (_e) { /* ignore */ } }, []);
  const [keysOpen, setKeysOpen] = useState(false);          // Batch 70: the "?" sheet
  const keySeq = useRef(createSequence());                  // Batch 70: "G then …"
  const keyAct = useRef({});                                // Batch 70: latest navigate / refresh for the key handler
  // keyboard (design doc §8.2): Ctrl/⌘K palette · "/" sidebar filter · "[" fold the sidebar — ignored while typing
  useEffect(() => {
    function onKey(e) {
      if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen((v) => !v); return; }
      const t = e.target; const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') { e.preventDefault(); setSidebarOpen(true); setTimeout(() => { const el = document.getElementById('sidebar-filter'); if (el) el.focus(); }, 60); return; }
      if (e.key === '[') { e.preventDefault(); setSidebarOpen((v) => !v); return; }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;   // a pop-up is open: its own keys win
      const r = keySeq.current(e.key);                                            // Batch 70 (E14)
      if (r.type === 'goto') { e.preventDefault(); keyAct.current.go && keyAct.current.go(r.id); }
      else if (r.type === 'help') { e.preventDefault(); setKeysOpen(true); }
      else if (r.type === 'refresh') { e.preventDefault(); keyAct.current.refresh && keyAct.current.refresh(); }
      else if (r.type === 'tell') { e.preventDefault(); setComposeOpen(true); }   // Batch 80
    }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);
  const viewSearch = '';   // global view-filter removed: each tab has its own search
  const [elapsed, setElapsed] = useState(0);
  const [refreshInterval, setRefreshInterval] = useState(() => loadPrefs().refresh || '30');
  const [spinning, setSpinning] = useState(false);
  const spinTimeout = useRef(null);
  const mainScrollRef = useRef(null);

  const userRole = (user && user.roles && user.roles[0]) || '';
  const roleColor = c.signal;   // the avatar is "you" — lime, never a status colour

  useEffect(() => { document.documentElement.style.fontSize = (FONT_PX[prefs.fontSize] || 16) + 'px'; }, [prefs.fontSize]);
  // Brand 3 (reduced-motion audit): Profile › Reduce motion also covers what renders outside the app frame (pop-ups, palette,
  // menus, the sign-in moments), so the class goes on <html> too; the entry moments read it there (features/entry/useReducedMotion.js).
  useEffect(() => { document.documentElement.classList.toggle('reduce-motion', !!prefs.reduceMotion); try { window.dispatchEvent(new Event('dbops-motion')); } catch (_e) { /* ignore */ } }, [prefs.reduceMotion]);
  // Brand 3: when the hub answers again after being lost, read everything once so the screen is current
  const reloadRef = useRef(reload); reloadRef.current = reload;
  useEffect(() => onReconnect(() => { reloadRef.current(); setTick((n) => n + 1); }), []);
  useEffect(() => { const t = setInterval(() => setElapsed((e) => e + 1), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { if (refreshInterval === 'off') return; const t = setInterval(() => { reload(); setTick((n) => n + 1); doRefresh(); }, Number(refreshInterval) * 1000); return () => clearInterval(t); }, [refreshInterval]);

  function doRefresh() { setElapsed(0); setSpinning(true); clearTimeout(spinTimeout.current); spinTimeout.current = setTimeout(() => setSpinning(false), 600); }
  function toggleExpand(id) { setCollapsed((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  function startResize(e) {
    e.preventDefault(); const x0 = e.clientX, w0 = sideW; let last = w0; setResizing(true);
    const move = (ev) => { last = clampSidebarW(w0 + ev.clientX - x0); setSideW(last); };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); setResizing(false); setPrefs({ sidebarW: last }); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  }
  function handleSelect(node) { if (node.parentPdbId) { setSelectedId(node.parentPdbId); setDbTab(node.kind); return; } if (node.parentDbId) { setSelectedId(node.parentDbId); setDbTab(node.kind); return; } if (node.kind === 'database') setDbTab('health'); if (node.kind === 'pdb') setDbTab('health'); setSelectedId(node.id); }
  function navigateTo(id, tab) { if (id && id.startsWith('db-')) setDbTab(tab || 'health'); setSelectedId(id); }
  function handleBreadcrumbNav(seg) { if (seg.clickable === false) return; setSelectedId(seg.id); }

  const infra = buildInfra(servers, fleet.data);
  const alertCounts = (fleet.data && fleet.data.counts && fleet.data.counts.alerts) || {};
  const path = getPath(selectedId, dbTab, servers);
  const pageTitle = (path.find((p) => p.id === selectedId) || path[path.length - 1]).label;
  const brand = useBrandStatus(alertCounts.crit || 0, alertCounts.warn || 0);
  const loadedAlerts = !!(fleet.data && fleet.data.counts) || !!fleet.error;
  useEffect(() => { if (onProgress) onProgress({ registry: !regLoading, fleet: !fleet.loading, alerts: loadedAlerts, crit: alertCounts.crit || 0, warn: alertCounts.warn || 0 }); },
    [regLoading, fleet.loading, loadedAlerts, alertCounts.crit, alertCounts.warn]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { document.title = titleWithCount(pageTitle + ' · DBOps', brand.count); } catch (_e) {} });   // browser tab shows where you are (+ open alerts)
  const selectedServer = servers.find((s) => `srv-${s.id}` === selectedId);
  const selectedDb = servers.flatMap((s) => (s.databases || []).map((d) => ({ ...d, hostname: s.hostname, serverId: s.id, environment: d.environment || s.environment }))).find((d) => `db-${d.id}` === selectedId);
  const selectedPdb = (() => { if (!selectedId.startsWith('pdb-')) return null; for (const s of servers) for (const d of s.databases || []) for (const p of d.pdbs || []) if (`pdb-${p.id}` === selectedId) return { ...p, hostname: s.hostname, parentDb: d.name, parentDbId: d.id, version: d.version, role: d.role, cdbMode: 'PDB', environment: d.environment || s.environment }; return null; })();

  keyAct.current = { go: (id) => navigateTo(id), refresh: () => { reload(); setTick((n) => n + 1); doRefresh(); } };   // Batch 70: read by the key handler
  const canMaint = (user && user.perms || []).includes('manage.maintenance');   // Batch 75
  // ---- Batch 83: the right-click menu. Every item calls the same function as its button (navigate, copy, Tell the team, the plan
  // form on the Maintenance page, the start / stop dialog); the menu only offers what this user may do.
  const permsNow = (user && user.perms) || [];
  const isAdminNow = ((user && user.roles) || []).some((r) => String(r).toLowerCase() === 'admin');
  const menuCan = { maint: canMaint, run: permsNow.includes('run.actions'), admin: isAdminNow, ack: permsNow.includes('ack.alerts'), username: (user && user.username) || '' };
  const copyIt = (text, what) => copyText(String(text == null ? '' : text)).then((ok) => (ok ? toastApi.ok((what || 'Text') + ' copied') : toastApi.err('Copy was blocked by the browser. Open DBOps over https, or select the text and press Ctrl+C.')));
  const absUrl = (id, tab) => window.location.origin + stateToPath(id, tab);
  const menuAct = {
    go: (id, tab) => { if (/^(db|pdb)-/.test(id)) setDbTab(tab || 'health'); setSelectedId(id); },
    newTab: (id, tab) => { try { window.open(absUrl(id, tab), '_blank', 'noopener'); } catch (_e) { /* blocked */ } },
    copy: copyIt,
    copyLink: (id, tab) => copyIt(id ? absUrl(id, tab) : window.location.href, 'Link'),
    tell: (view, draft) => { setComposeFor(view || draft ? { view: view ? { ...view, path: view.path || stateToPath(view.id) } : null, draft: draft || '' } : null); setComposeOpen(true); },
    refresh: () => { reload(); setTick((n) => n + 1); doRefresh(); },
    keys: () => setKeysOpen(true),
    plan: (scope_type, scope_id) => { handoff('dbops.plan', { scope_type, scope_id }); setSelectedId('maintenance'); },
    atpAccess: (dbId) => { handoff('dbops.atpAccess', dbId); setSelectedId('db-' + dbId); },   // Batch 85: the database page opens its Access dialog
    instance: (db, op) => { const s = servers.find((x) => (x.databases || []).some((d) => d.id === db.id)); const d = s && (s.databases || []).find((x) => x.id === db.id); if (d) setInstFor({ op, db: { ...d, hostname: s.hostname, serverId: s.id, environment: d.environment || s.environment } }); },
  };
  const fleetDb = (id) => ((fleet.data && fleet.data.databases) || []).find((x) => x.id === id);
  const menuResolve = (key) => {
    const m = /^(db|pdb|srv)-(\d+)$/.exec(String(key || '')); if (!m) return null; const id = Number(m[2]);
    for (const s of servers) {
      const env = s.environment || null;
      if (m[1] === 'srv' && s.id === id) return serverItems({ id, host: s.hostname, env, cloud: s.connectionMethod === 'hub_direct' }, menuAct, menuCan);
      for (const d of s.databases || []) {
        if (m[1] === 'db' && d.id === id) { const f = fleetDb(id);
          return dbItems({ id, name: d.name, env: d.environment || env, host: s.hostname, atp: d.dbType === 'ATP', cdb: String(d.cdbMode || '').toUpperCase() === 'CDB' || (d.pdbs || []).length > 0, sid: d.sid, connectionRef: d.connectionRef, down: !!(f && isDownState(f.instance_status)) }, menuAct, menuCan); }
        if (m[1] === 'pdb') for (const p of d.pdbs || []) if (p.id === id) return dbItems({ id, name: p.name, env: d.environment || env, host: s.hostname, isPdb: true, parentName: d.name }, menuAct, menuCan);
      }
    }
    return null;
  };
  let content;
  if (regLoading && servers.length === 0) content = <div className="p-20 text-center text-sm" style={{ color: c.textTertiary }}>Loading registry…</div>;
  else if (selectedId === 'overview') content = (<div className="flex flex-col gap-5"><SetupBanner c={c} servers={servers} onOpen={setSetupFor} /><Overview c={c} fleet={fleet} onNavigate={navigateTo} /><PlannedThisWeek c={c} planned={fleet && fleet.data ? fleet.data.planned : null} servers={servers} onOpen={() => navigateTo('maintenance')} /></div>);
  else if (selectedId === 'maintenance') content = <MaintenancePage c={c} servers={servers} canManage={canMaint} />;   // Batch 75
  else if (selectedId === 'servers-list') content = <ServersListPage c={c} servers={servers} fleet={fleet} onNavigate={navigateTo} />;
  else if (selectedId === 'fleet' && isDemoEnabled()) content = <FleetRollupPage c={c} />;
  else if (selectedId === 'etl' && isDemoEnabled()) content = <EtlPipelinePage c={c} />;
  else if (selectedId === 'alerts') content = <AlertsPage c={c} onNavigate={navigateTo} canAct={(user && user.perms || []).includes('ack.alerts')} canMaint={canMaint} canRunbook={(user && user.perms || []).includes('manage.settings')} />;
  else if (selectedId === 'about') content = <AboutPage c={c} servers={servers} />;
  else if (selectedId === 'broadcasts') content = <BroadcastsPage c={c} team={team} canEdit={(user && user.perms || []).includes('manage.settings')} onNavigate={navigateTo} onCompose={() => setComposeOpen(true)} />;   // Batch 80
  else if (selectedId === 'reports') content = <ReportPage c={c} />;   // Batch 77: the report emails' "Open in DBOps"
  else if (selectedId === 'profile') content = <ProfilePage c={c} user={user} theme={theme} setTheme={setTheme} prefs={prefs} setPrefs={setPrefs} />;
  else if (selectedId === 'admin-users') content = <AdminUsersPage c={c} />;
  else if (selectedId === 'admin-registry') content = <RegistryPage c={c} servers={servers} reload={reload} canAdmin={(user && user.perms || []).includes('manage.settings')} onOpenSetup={setSetupFor} />;
  else if (selectedId === 'admin-collectors') content = <AdminCollectorsPage c={c} />;
  else if (selectedId === 'admin-credentials') content = <AdminCredentialsPage c={c} perms={(user && user.perms) || []} />;
  else if (selectedId === 'admin-notify') content = (user && user.perms || []).includes('manage.settings') ? <NotificationsPage c={c} /> : <p className="text-xs" style={{ color: c.textTertiary }}>External notifications are managed by admins.</p>;   // Batch 76
  else if (selectedId === 'admin-runbooks') content = <AdminRunbooksPage c={c} canEdit={(user && user.perms || []).includes('manage.settings')} />;   // Batch 79: everyone may read, admins write
  else if (selectedId === 'admin-settings') content = <AdminSettingsPage c={c} theme={theme} setTheme={setTheme} refreshInterval={refreshInterval} setRefreshInterval={setRefreshInterval} canEdit={(user && user.perms || []).includes('manage.settings')} />;
  else if (selectedId === 'capacity') content = <CapacityPage c={c} servers={servers} onNavigate={navigateTo} />;
  else if (selectedId === 'audit') content = <AuditLogPage c={c} />;
  else if (selectedId.startsWith('bucket-')) content = <BucketView c={c} />;
  else if (selectedId.startsWith('cron-')) content = <CronPage c={c} tick={tick} server={servers.find((x) => `cron-${x.id}` === selectedId)} canManage={(user && user.perms || []).includes('manage.crontab') && (user && user.perms || []).includes('run.actions')} />;
  else if (selectedPdb) content = <DatabaseDetail db={selectedPdb} tab={dbTab} setTab={setDbTab} c={c} scope="pdb" scrollRef={mainScrollRef} viewSearch={viewSearch} tick={tick} />;
  else if (selectedDb) content = (<div className="flex flex-col gap-4"><MaintenanceBar c={c} scope="DATABASE" id={selectedDb.id} canManage={canMaint} /><DatabaseDetail db={selectedDb} tab={dbTab} setTab={setDbTab} c={c} scope="root" scrollRef={mainScrollRef} viewSearch={viewSearch} tick={tick} onNavigate={navigateTo} canAdmin={(user && user.perms || []).includes('manage.settings')} onRegistryChanged={reload} canRun={(user && user.perms || []).includes('run.actions')} canMaint={canMaint} isAdmin={((user && user.roles) || []).some((r) => String(r).toLowerCase() === 'admin')} /></div>);
  else if (selectedServer && selectedServer.connectionMethod === 'hub_direct') content = <AtpNodePage c={c} server={selectedServer} fleetDbs={fleet.data ? fleet.data.databases : null} onNavigate={navigateTo} canManage={(user && user.perms || []).includes('manage.settings')} />;   // Batch 84
  else if (selectedServer) content = (<div className="flex flex-col gap-4"><MaintenanceBar c={c} scope="SERVER" id={selectedServer.id} canManage={canMaint} /><ServerDetail server={selectedServer} c={c} canRun={(user && user.perms || []).includes('run.actions')} canAdmin={(user && user.perms || []).includes('manage.settings')} onRegistryChanged={reload} onNavigate={navigateTo} />{isDemoEnabled() && <ServerToolsSection c={c} server={selectedServer} />}</div>);
  else content = <Overview c={c} fleet={fleet} onNavigate={navigateTo} />;

  const userPerms = (user && user.perms) || [];
  const railItems = [{ id: 'overview', icon: LayoutDashboard, label: 'Overview' }, { id: 'servers-list', icon: Server, label: 'All servers' }, { id: 'capacity', icon: TrendingUp, label: 'Capacity' }, { id: 'alerts', icon: Bell, label: 'Alerts' }, { id: 'audit', icon: ShieldCheck, label: 'Audit log', show: userPerms.includes('view.audit') }, { id: 'admin-users', icon: Users, label: 'Users & roles' }].filter((r) => r.show !== false);
  const sidebarBody = (overlay) => (
    <div className="h-full flex flex-col pt-4 pb-2 px-2" style={{ backgroundColor: c.surface }}>
      <div className="px-2.5 mb-4 flex items-center justify-between">
        <button data-brand-anchor={overlay ? undefined : ''} onClick={() => navigateTo('overview')} className="focusable flex items-center gap-2.5 rounded-lg" data-tip="Overview" aria-label="Overview"><Lockup height={26} tone={brand.tone} textColor={c.textPrimary} build={brandBuild && !overlay} /></button>
        <button onClick={() => { if (overlay) { setSidebarOpen(true); setHoverOpen(false); } else setSidebarOpen(false); }} className="focusable h-7 w-7 flex items-center justify-center rounded-md row-hover" style={{ color: c.textTertiary }} data-tip={overlay ? 'Pin open' : 'Collapse  [ '} aria-label={overlay ? 'Pin the sidebar open' : 'Collapse the sidebar'}>{overlay ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}</button></div>
      <div className="px-1.5 mb-3"><div className="flex items-center gap-2 px-2.5 h-8 rounded-lg" style={{ backgroundColor: c.raised, border: `1px solid ${search ? hexToRgba(c.signal, 0.5) : 'transparent'}` }}><Search size={13} className="shrink-0" style={{ color: c.textTertiary }} /><input id="sidebar-filter" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setSearch(''); e.currentTarget.blur(); } }} placeholder="Filter infrastructure" aria-label="Filter infrastructure" className="bare bg-transparent text-[13px] flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} />{search ? <button onClick={() => setSearch('')} aria-label="Clear filter" className="focusable shrink-0" style={{ color: c.textTertiary }}><X size={13} /></button> : <kbd className="k">/</kbd>}</div></div>
      <InfraNav c={c} envs={infra} query={search} collapsed={collapsed} toggle={toggleExpand} selectedId={selectedId} onSelect={handleSelect} alertCrit={alertCounts.crit || 0} alertWarn={alertCounts.warn || 0} showAudit={((user && user.perms) || []).includes('view.audit')} />
    </div>
  );
  const refreshOptions = [['off', 'Off'], ['5', '5s'], ['10', '10s'], ['30', '30s'], ['60', '1m'], ['300', '5m']];

  return (
    <ToastCtx.Provider value={toastApi}>
    <PipCtx.Provider value={{ activeFor: pipDb, start: startPip, stop: () => setPip(null) }}>
    <MenuHost c={c} app={{ act: menuAct, can: menuCan, toast: toastApi, resolve: menuResolve, page: () => pageItems(menuAct) }}>
    <div data-mode={c.mode} className={"app-root w-full h-screen flex overflow-hidden" + (prefs.reduceMotion ? " reduce-motion" : "")} style={{ backgroundColor: c.void, color: c.textPrimary, '--c-signal-a': hexToRgba(c.signal, 0.28), '--shadow-hover': c.shadowHover, '--c-void': c.void, '--c-surface': c.surface, '--c-raised': c.raised, '--c-hairline': c.hairline, '--c-text-primary': c.textPrimary, '--c-text-secondary': c.textSecondary, '--c-text-tertiary': c.textTertiary, '--c-signal': c.signal, '--c-shadow-pop': c.shadowPop }}>
      <style>{GLOBAL_STYLE}</style>
      <aside className="shrink-0 h-full relative" style={{ width: sidebarOpen ? sideW : 64, borderRight: `1px solid ${c.hairline}`, transition: resizing ? 'none' : 'width 220ms cubic-bezier(.2,.8,.2,1)', zIndex: 30, backgroundColor: c.surface, userSelect: resizing ? 'none' : undefined }}
        onMouseEnter={() => { if (sidebarOpen) return; clearTimeout(hoverTimer.current); hoverTimer.current = setTimeout(() => setHoverOpen(true), 120); }}
        onMouseLeave={() => { clearTimeout(hoverTimer.current); hoverTimer.current = setTimeout(() => setHoverOpen(false), 250); }}>
        {sidebarOpen && <div role="separator" aria-orientation="vertical" aria-label="Resize sidebar" data-tip="Drag to resize · double-click to reset" onMouseDown={startResize} onDoubleClick={() => { setSideW(SIDEBAR_DEFAULT); setPrefs({ sidebarW: SIDEBAR_DEFAULT }); }} className="absolute top-0 h-full" style={{ right: -3, width: 6, cursor: 'col-resize', zIndex: 35, backgroundColor: resizing ? hexToRgba(c.signal, 0.5) : 'transparent' }} />}
        {sidebarOpen ? sidebarBody(false) : (
          <>
            <div className="h-full flex flex-col items-center py-4" style={{ backgroundColor: c.surface }}>
              <button data-brand-anchor="" onClick={() => navigateTo('overview')} className="focusable mb-3 rounded-lg" data-tip="Overview" aria-label="Overview"><Lockup height={26} tone={brand.tone} showName={false} build={brandBuild} /></button>
              <button onClick={() => { setSidebarOpen(true); setHoverOpen(false); }} className="focusable p-1.5 rounded-md mb-4 transition-colors duration-150" style={{ color: c.textTertiary }} data-tip="Pin open" aria-label="Pin open"><ChevronRight size={15} /></button>
              <div className="flex flex-col gap-1">{railItems.filter((it) => it.show !== false).map((it) => (<button key={it.id} onClick={() => navigateTo(it.id)} className="focusable relative p-2 rounded-lg row-hover" style={{ backgroundColor: selectedId === it.id ? c.raised : 'transparent', color: selectedId === it.id ? c.textPrimary : c.textTertiary }} data-tip={it.label} aria-label={it.label}>{selectedId === it.id && <span className="absolute -left-2 top-2 bottom-2 rounded-full" style={{ width: 2, backgroundColor: c.signal }} />}<it.icon size={17} /></button>))}</div>
            </div>
            {hoverOpen && (<div className="absolute left-0 top-0 h-full overflow-hidden" style={{ width: sideW, backgroundColor: c.surface, borderRight: `1px solid ${c.hairline}`, boxShadow: c.shadowPop, animation: 'sidebar-in 180ms cubic-bezier(.2,.8,.2,1)', zIndex: 40 }}>{sidebarBody(true)}</div>)}
          </>
        )}
      </aside>
      <main className="flex-1 flex flex-col min-w-0 h-full relative">
        <header className="shrink-0 flex items-center gap-4 px-6 h-16" style={{ borderBottom: `1px solid ${c.hairline}`, backgroundColor: c.void }}>
          <div className="min-w-0 flex-1">
            {path.length > 1 && <Breadcrumb path={path} onNavigate={handleBreadcrumbNav} c={c} />}
            <div className="flex items-center gap-2 min-w-0"><h1 className="text-[18px] font-semibold tracking-tight truncate">{pageTitle}</h1>{demo && <span className="text-[10px] px-1.5 py-0.5 rounded mono shrink-0" style={{ backgroundColor: hexToRgba(c.warn, 0.16), color: c.warn }}>DEMO DATA</span>}</div>
          </div>
          <button onClick={() => setPaletteOpen(true)} className="focusable hidden md:flex items-center gap-2.5 h-9 pl-3 pr-2 rounded-lg w-[300px] lg:w-[360px] shrink-0 row-hover" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, color: c.textTertiary }} aria-label="Open the command palette">
            <Search size={14} /><span className="text-[13px] flex-1 text-left">Search or jump to…</span><kbd className="k">{isMac() ? '⌘' : 'Ctrl'}</kbd><kbd className="k">K</kbd>
          </button>
          <div className="flex items-center gap-2 shrink-0">
            <LiveChip c={c} interval={refreshInterval} setInterval={setRefreshInterval} elapsed={elapsed} options={refreshOptions} />
            <button onClick={() => { reload(); setTick((n) => n + 1); doRefresh(); }} aria-label="Refresh now" data-tip="Refresh now" className="focusable h-8 w-8 flex items-center justify-center rounded-lg" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}><RefreshCw size={14} style={{ color: spinning ? c.signal : c.textSecondary, transform: spinning ? 'rotate(360deg)' : 'none', transition: spinning ? 'transform 700ms var(--ease-out), color var(--dur-1)' : 'color var(--dur-1)' }} /></button>   {/* Batch 80: the plain round arrow on the top bar, so anyone sees it is Refresh */}
            <NotificationBell c={c} n={notif} onNavigate={navigateTo} team={team} TeamList={TeamBellList} onOpenTeam={(id) => { focusBroadcast(id); navigateTo('broadcasts'); }} />
            <ThemeToggle c={c} mode={mode} onToggle={() => setTheme(mode === 'dark' ? 'light' : 'dark')} />
            <button onClick={() => navigateTo('profile')} className="focusable h-8 w-8 rounded-full flex items-center justify-center text-xs font-semibold ml-1" style={{ backgroundColor: hexToRgba(roleColor, 0.16), color: c.mode === 'light' ? c.signal : roleColor, boxShadow: selectedId === 'profile' ? `0 0 0 2px ${roleColor}` : 'none' }} data-tip={((user && user.username) || '') + ' · profile & settings'} aria-label="Profile and settings">{(user && user.username ? user.username[0] : (userRole && userRole[0]) || '?').toUpperCase()}</button>
            <button onClick={onLogout} className="focusable h-8 w-8 flex items-center justify-center rounded-lg row-hover" style={{ color: c.textTertiary }} data-tip="Sign out" aria-label="Sign out"><LogOut size={15} /></button>
          </div>
        </header>
        <div data-tour="fleet-strip"><FleetStrip c={c} fleet={fleet} onNavigate={navigateTo} /></div>
        <div className="relative" style={{ height: 0 }}><HubLinkCard c={c} /></div>
        <ImportantBanner c={c} team={team} onOpenAll={(id) => { focusBroadcast(id); navigateTo('broadcasts'); }} />   {/* Batch 80 */}
        <Modal open={!!setupFor} onClose={() => setSetupFor(null)} title="Server connected — confirm its details" c={c} width={680}><div className="p-5">{setupFor && <PostConnectForm c={c} serverId={setupFor.id} onDone={async () => { setSetupFor(null); await reload(); }} />}</div></Modal>
        <ExportCtx.Provider value={{ lines: [['Page', path.map((x) => x.label).join(' › ')], ...(selectedServer ? [['Server', selectedServer.hostname], ['Environment', selectedServer.environment || '—']] : [])] }}>
        <div ref={mainScrollRef} data-cm-page="" className="flex-1 overflow-y-auto px-6 pt-3 pb-8"><div key={selectedId} className="page-in">
          {/* Batch 45 (D1c): a page that throws shows a contained error card; sidebar, header and navigation keep working */}
          {selectedId !== 'about' && <WhatsNewBanner c={c} onOpen={() => navigateTo('about')} />}
          <ErrorBoundary c={c} scope="page" label={pageTitle} resetKey={selectedId} onHome={selectedId === 'overview' ? null : () => navigateTo('overview')}>{content}</ErrorBoundary>
        </div></div>
        </ExportCtx.Provider>
      </main>
      {/* Batch 80: Tell the team — the page you are on goes with the message */}
      <TeamButton c={c} onClick={() => setComposeOpen(true)} />
      <Composer c={c} open={composeOpen} onClose={() => { setComposeOpen(false); setComposeFor(null); }} onSent={() => team.reload()} draft={composeFor ? composeFor.draft : ''}
        view={composeFor && composeFor.view ? composeFor.view : { id: selectedId, label: path.map((x) => x.label).join(' › '), path: stateToPath(selectedId, dbTab),
          ...(String(selectedId).startsWith('db-') ? { entity_type: 'DATABASE', entity_id: Number(String(selectedId).slice(3)), environment: (servers.find((s) => (s.databases || []).some((d) => 'db-' + d.id === selectedId)) || {}).environment || null }
            : selectedServer ? { entity_type: 'SERVER', entity_id: selectedServer.id, environment: selectedServer.environment || null } : {}) }} />
      {instFor && <InstanceDialog c={c} open op={instFor.op} db={instFor.db} canMaint={canMaint} isAdmin={isAdminNow} onClose={() => setInstFor(null)} onDone={() => { reload(); setTick((n) => n + 1); }} />}   {/* Batch 83 */}
      <ToastHost c={c} toasts={toasts} dismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
      <CommandPalette c={c} open={paletteOpen} onClose={() => setPaletteOpen(false)} servers={servers} fleet={fleet} perms={(user && user.perms) || []} onNavigate={navigateTo}
        actions={[
          { id: 'theme', label: mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', icon: mode === 'dark' ? Sun : Moon, run: () => setTheme(mode === 'dark' ? 'light' : 'dark'), keywords: 'theme dark light appearance' },
          { id: 'system', label: 'Follow the system theme', icon: Settings, run: () => setTheme('system'), keywords: 'theme auto os' },
          { id: 'side', label: sidebarOpen ? 'Collapse the sidebar' : 'Expand the sidebar', icon: sidebarOpen ? ChevronLeft : ChevronRight, run: () => setSidebarOpen((v) => !v), hint: '[', keywords: 'sidebar panel fold' },
          { id: 'tell', label: 'Tell the team — a message from this page', icon: Share2, run: () => setComposeOpen(true), hint: 'T', keywords: 'broadcast message team announce notify tell share' },   // Batch 80
          { id: 'refresh', label: 'Refresh now', icon: RefreshCw, run: () => { reload(); setTick((n) => n + 1); doRefresh(); }, hint: 'R', keywords: 'reload' },
          { id: 'keys', label: 'Keyboard shortcuts', icon: Settings, run: () => setKeysOpen(true), hint: '?', keywords: 'keys shortcuts help hotkeys' },
          { id: 'logout', label: 'Sign out', icon: LogOut, run: onLogout, keywords: 'logout exit' },
        ]} />
      <ShortcutSheet c={c} open={keysOpen} onClose={() => setKeysOpen(false)} />
      <DrPipWatch c={c} dbId={pipDb} dbLabel={pipLabel} active={pipDb != null} onClose={() => setPip(null)} onOpenTab={() => pipDb != null && navigateTo('db-' + pipDb, 'dataguard')} />
    </div>
    </MenuHost>
    </PipCtx.Provider>
    </ToastCtx.Provider>
  );
}