import { useState, useEffect, useRef, Fragment, useCallback, createContext, useContext, useMemo, cloneElement } from 'react';
import {
  LayoutDashboard, Folder, Server, Database, HardDrive, Users, User, GitBranch, Archive,
  Bell, ShieldCheck, Settings, ChevronRight, ChevronDown, ChevronLeft, Search, RefreshCw,
  Sun, Moon, XCircle, Plus, TrendingUp, TrendingDown, Minus, LogOut, Clock, Trash2,
  X, Copy, Share2, List, Maximize2, CheckCircle2, AlertTriangle, MinusCircle, Loader2, Circle,
 CloudUpload, Cloud, ArrowUp, CornerDownLeft, Sparkles, ArrowDown, Filter, Power, PowerOff, FileText, Download, BellRing, Info, Calendar, KeyRound,} from 'lucide-react';
import { createPortal } from 'react-dom';
import { LogoMark, Wordmark } from './brand.jsx';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, LineChart, Line, ReferenceLine, ReferenceArea, ComposedChart, Area, Legend } from 'recharts';

// Quiet Signal design tokens (references/DBOps-UI-UX-DESIGN.md §3). Every colour in the app comes from here.
// signal = Signal Lime (you / selection / primary action / brand) — never status. ok/warn/crit/info = status only.
const palettes = {
  dark: { void: '#0B0D10', surface: '#121519', raised: '#1A1E24', hairline: '#252A31', textPrimary: '#ECEFF2', textSecondary: '#9BA3AE', textTertiary: '#7C8590',
    ok: '#2DD4BF', warn: '#F5B53D', crit: '#FF5C6C', info: '#6AA8FF', signal: '#B8F24A', onSignal: '#0B0D10', onOk: '#04211C',
    shadow: 'none', shadowPop: '0 24px 48px -12px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.03)', shadowHover: '0 10px 24px -12px rgba(0,0,0,0.6)', mode: 'dark' },
  light: { void: '#F4F5F2', surface: '#FFFFFF', raised: '#EDEFEA', hairline: '#DFE2DB', textPrimary: '#15181B', textSecondary: '#535C66', textTertiary: '#6B737D',
    ok: '#0E9384', warn: '#B7700A', crit: '#D93445', info: '#2F6FDB', signal: '#437A0C', onSignal: '#FFFFFF', onOk: '#FFFFFF',
    shadow: '0 1px 2px rgba(20,24,20,0.06), 0 1px 1px rgba(20,24,20,0.04)', shadowPop: '0 24px 48px -12px rgba(20,24,20,0.22), 0 0 0 1px rgba(20,24,20,0.04)', shadowHover: '0 10px 24px -12px rgba(20,24,20,0.25)', mode: 'light' },
};
// identity hues (environments) — never status, never a filled container (design doc §3.2)
const ENV_HUE = {
  dark: { PROD: '#B794F6', TEST: '#7CC4FA', DEV: '#F28FC6', RND: '#CDB892', OTHER: '#94A3B8' },
  light: { PROD: '#7C3AED', TEST: '#0369A1', DEV: '#BE185D', RND: '#7C6A48', OTHER: '#64748B' },
};
const envHue = (c, e) => { const t = ENV_HUE[c.mode === 'light' ? 'light' : 'dark']; return t[String(e || '').toUpperCase()] || t.OTHER; };
function useSystemDark() {
  const q = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const [dark, setDark] = useState(q ? q.matches : true);
  useEffect(() => { if (!q) return undefined; const on = (e) => setDark(e.matches); q.addEventListener ? q.addEventListener('change', on) : q.addListener(on); return () => { q.removeEventListener ? q.removeEventListener('change', on) : q.removeListener(on); }; }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return dark;
}

const GLOBAL_STYLE = `
  @import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500;600&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap');
  :root { --ease-out: cubic-bezier(.2,.8,.2,1); --dur-1: 120ms; --dur-2: 180ms; --dur-3: 240ms; }
  .app-root { font-family: 'Geist', 'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif; font-feature-settings: 'ss01', 'cv11'; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale;
    transition: background-color 200ms var(--ease-out), color 200ms var(--ease-out); }
  .mono { font-family: 'Geist Mono', 'JetBrains Mono', ui-monospace, 'SF Mono', monospace; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
  .text-\[10px\] { font-size: 11px !important; }   /* design doc §4: minimum 11px */
  .text-\[11px\] { font-size: 12px !important; }
  .eyebrow { font-size: 11px; font-weight: 500; letter-spacing: 0.06em; text-transform: uppercase; }
  ::selection { background: var(--c-signal-a); }
  * { scrollbar-width: thin; scrollbar-color: var(--c-hairline) transparent; }
  *::-webkit-scrollbar { width: 10px; height: 10px; }
  *::-webkit-scrollbar-track { background: transparent; }
  *::-webkit-scrollbar-thumb { background-color: var(--c-hairline); border-radius: 10px; border: 3px solid transparent; background-clip: padding-box; }
  *::-webkit-scrollbar-thumb:hover { background-color: var(--c-text-tertiary); }
  button { transition: background-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out), opacity var(--dur-1) var(--ease-out); }
  button:disabled { cursor: not-allowed; }
  .focusable:focus-visible, button:focus-visible, a:focus-visible, [role=button]:focus-visible { outline: 2px solid var(--c-signal); outline-offset: 2px; }
  select, textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not(.bare) { transition: border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out); }
  select:focus, textarea:focus, input:not([type=checkbox]):not([type=radio]):not([type=range]):not(.bare):focus { outline: none; border-color: var(--c-signal) !important; box-shadow: 0 0 0 3px var(--c-signal-a); }
  input.bare:focus { outline: none; }
  input[type=checkbox], input[type=radio] { accent-color: var(--c-signal); }
  input::placeholder, textarea::placeholder { color: var(--c-text-tertiary); }
  @keyframes pulse-ring { 0% { transform: scale(1); opacity: 0.55; } 100% { transform: scale(2.6); opacity: 0; } }
  @keyframes skel-shimmer { 0% { background-position: -400px 0; } 100% { background-position: 400px 0; } }
  .skel { background: linear-gradient(90deg, var(--c-raised) 25%, var(--c-hairline) 50%, var(--c-raised) 75%); background-size: 800px 100%; animation: skel-shimmer 1.4s ease-in-out infinite; border-radius: 6px; }
  @keyframes spin-loop { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
  @keyframes spin-once { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
  .spin-once { animation: spin-once 0.6s var(--ease-out); }
  .row-hover:hover { background-color: var(--c-raised); }
  @keyframes sidebar-in { from { transform: translateX(-14px); opacity: 0.3; } to { transform: translateX(0); opacity: 1; } }
  @keyframes toast-in { from { transform: translateX(24px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
  @keyframes toast-bar { from { transform: scaleX(1); } to { transform: scaleX(0); } }
  @keyframes fade-up { from { transform: translateY(6px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
  .fade-up { animation: fade-up 220ms var(--ease-out) backwards; }   /* fill 'backwards': no persistent transform, so cards don't trap popovers */
  @keyframes page-in { from { transform: translateY(4px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
  .page-in { animation: page-in var(--dur-3) var(--ease-out) backwards; }
  @keyframes overlay-in { from { opacity: 0; } to { opacity: 1; } }
  @keyframes pop-in { from { transform: translateY(6px) scale(0.98); opacity: 0; } to { transform: translateY(0) scale(1); opacity: 1; } }
  .overlay { animation: overlay-in var(--dur-2) var(--ease-out); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); }
  .pop-in { animation: pop-in var(--dur-3) var(--ease-out); }
  @keyframes breathe { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
  .breathe { animation: breathe 2s ease-in-out infinite; }
  @keyframes crit-glow { 0%,100% { box-shadow: 0 0 0 0 rgba(255,92,108,0.0); } 50% { box-shadow: 0 0 0 4px rgba(255,92,108,0.18); } }
  .fold { display: grid; grid-template-rows: 0fr; transition: grid-template-rows var(--dur-2) var(--ease-out); }
  .fold.open { grid-template-rows: 1fr; }
  .fold > .fold-inner { overflow: hidden; min-height: 0; }
  .chev { transition: transform var(--dur-2) var(--ease-out); }
  .chev.open { transform: rotate(90deg); }
  .lift { transition: transform var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out), border-color var(--dur-1) var(--ease-out); }
  .lift:not(:disabled):hover { transform: translateY(-2px); box-shadow: var(--shadow-hover); }
  .fleet-strip { height: 4px; transition: height var(--dur-2) var(--ease-out); }
  .fleet-strip:hover { height: 10px; }
  .fleet-strip > button { transition: filter var(--dur-1) var(--ease-out), opacity var(--dur-1); }
  .fleet-strip > button:hover { filter: brightness(1.25); }
  kbd.k { font-family: 'Geist Mono', 'JetBrains Mono', monospace; font-size: 11px; line-height: 1; padding: 3px 5px; border-radius: 5px; border: 1px solid var(--c-hairline); background: var(--c-raised); color: var(--c-text-tertiary); }
  .tab:hover { color: var(--c-text-primary) !important; }
  .noscrollbar { scrollbar-width: none; } .noscrollbar::-webkit-scrollbar { display: none; }
  .jump > span { transition: transform var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out); }
  .jump:not(:disabled):hover > span { transform: rotate(45deg) scale(1.35); }
  @keyframes env-flash { 0% { box-shadow: 0 0 0 0 transparent; } 25% { box-shadow: 0 0 0 2px var(--flash); background-color: var(--flash-bg); } 100% { box-shadow: 0 0 0 0 transparent; } }
  .env-flash { animation: env-flash 1100ms var(--ease-out); }
  @keyframes diamond-glow { 0%, 100% { box-shadow: 0 0 0 2px var(--glow-soft), 0 0 8px 1px var(--glow); } 50% { box-shadow: 0 0 0 3px var(--glow-soft), 0 0 14px 3px var(--glow); } }
  .diamond-glow { animation: diamond-glow 2.4s ease-in-out infinite; }
  @keyframes breathe-ring { 0%, 100% { box-shadow: 0 0 0 0 var(--c-signal-a); } 50% { box-shadow: 0 0 0 5px var(--c-signal-a); } }
  .breathe-ring { animation: breathe-ring 2.6s ease-in-out infinite; }
  @keyframes log-in { from { opacity: 0; transform: translateX(-6px); background-color: rgba(184,242,74,0.10); } to { opacity: 1; transform: none; } }
  .log-in { animation: log-in 700ms var(--ease-out); }
  @keyframes dg-flow { to { stroke-dashoffset: -28; } }
  .dg-flow { animation: dg-flow 0.9s linear infinite; } .dg-flow.slow { animation-duration: 2.2s; }
  .reduce-motion *, .reduce-motion *::before, .reduce-motion *::after { animation: none !important; transition: none !important; }
  @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; } }
  .tbl-scroll { max-height: 460px; overflow: auto; }
  .tbl-scroll thead th { position: sticky; top: 0; background: var(--c-surface); z-index: 1; }
  .card-export { opacity: 0; transition: opacity var(--dur-1) var(--ease-out); }
  .has-export:hover .card-export, .card-export:focus-within, .card-export.open { opacity: 1; }
`;

function hexToRgba(hex, alpha) {
  const h = hex.replace('#', '');
  return `rgba(${parseInt(h.substring(0, 2), 16)},${parseInt(h.substring(2, 4), 16)},${parseInt(h.substring(4, 6), 16)},${alpha})`;
}
const statusColor = (c, s) => {
  const k = (s || '').toString().toLowerCase();
  if (k === 'ok' || k === 'open' || k === 'online' || k === 'active') return c.ok;
  if (k === 'warn' || k === 'warning') return c.warn;
  if (k === 'crit' || k === 'critical' || k === 'error' || k === 'offline' || k === 'down' || k === 'unreachable' || k === 'listener_down') return c.crit;
  return c.textTertiary;
};
function matchesSearch(obj, fields, q) {
  if (!q) return true;
  const s = q.toLowerCase();
  return fields.some((f) => String(obj[f] || '').toLowerCase().includes(s));
}

async function api(path, opts) {
  const r = await fetch(path, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...opts });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || d.msg || `HTTP ${r.status}`);
  return d;
}

const ENV_OPTIONS = ['RND', 'DEV', 'TEST', 'PROD'];
const CDB_MODES = ['CDB', 'PDB', 'Non-CDB'];
const DB_ROLES = ['Primary', 'Standby', 'Physical Standby', 'Snapshot'];
const STEP_LABELS = { connect: 'Connect', read_user: 'Read-only account', write_user: 'Write account', register: 'Register', telemetry: 'First telemetry', blocked: 'Blocked', provision: 'Provision', detect: 'Detect', discover: 'Discover' };

function useRegistry() {
  const [servers, setServers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [demo, setDemo] = useState(false);
  async function load() {
    setLoading(true); setErr(null);
    try {
      const d = await api('/api/registry/servers');
      if (d.servers && d.servers.length > 0) { setServers(d.servers); setDemo(false); }
      else { setServers([]); setDemo(false); setErr('Registry is empty — add a server.'); }
    } catch (e) { setServers([]); setDemo(false); setErr(e.message); }
    setLoading(false);
  }
  useEffect(() => { load(); }, []);
  return { servers, loading, err, reload: load, demo };
}

// ================================================================
// DUMMY DATA — field names trace back to your sql_developer_bkp queries
// (see MINDMAP-AND-QUERIES-v5.md). Objects/Users tables reuse one shared
// demo dataset across databases in this pass, to prove the UI pattern
// without ballooning file size — in production each entity gets its own.
// ================================================================
const FRAG_QUERY_NOTES = {
  tablespaceFrag: "DBA_FREE_SPACE grouped by tablespace: chunk count, and the largest contiguous chunk vs total free space. Only a risk where the tablespace cannot autoextend; UNDO free space is managed by Oracle and is not a problem.",
  tableFrag: "DBA_TABLES optimizer statistics: blocks below the high-water mark vs the blocks the rows need, CEIL(num_rows × avg_row_len ÷ ((block_size − 100) × (1 − PCTFREE))), with each tablespace's real block size. Application schemas only (ORACLE_MAINTAINED = N), tables ≥ 128 blocks, ordered by reclaimable MB. An estimate: as good as the statistics (see Stats). Reclaim with ALTER TABLE … SHRINK SPACE or MOVE.",
  indexFrag: "DBA_INDEXES: unusable indexes first, then indexes with BLEVEL ≥ 2 (three or more levels). A deep index is a candidate to check, not proof of bloat; confirm with ANALYZE INDEX … VALIDATE STRUCTURE in a quiet window before rebuilding.",
};

// Demo registry used automatically when no backend is reachable (or the real registry is
// empty), so this file is viewable/testable standalone. Real /api/registry/servers rows
// are used instead the moment they exist — this is purely a fallback.
const kindIcon = { health: ShieldCheck, fragmentation: HardDrive, overview: LayoutDashboard, group: Folder, server: Server, database: Database, pdb: Database, tablespaces: HardDrive, sessions: Users, objects: List, users: User, dataguard: GitBranch, backups: Archive, bucket: Archive, alertlog: Bell, alerts: Bell, audit: ShieldCheck, capacity: TrendingUp, cron: Clock, 'admin-users': ShieldCheck, 'admin-collectors': RefreshCw, 'admin-settings': Settings, 'admin-credentials': KeyRound };

function nodeMatches(node, q) {
  if (!q) return true;
  const query = q.toLowerCase();
  if (node.label.toLowerCase().includes(query)) return true;
  if (node.children) return node.children.some((ch) => nodeMatches(ch, query));
  return false;
}

function getPath(selectedId, dbTab, servers) {
  if (selectedId === 'overview') return [{ id: 'overview', label: 'Overview' }];
  if (selectedId === 'servers-list') return [{ id: 'servers-list', label: 'Servers' }];
  if (selectedId === 'alerts') return [{ id: 'alerts', label: 'Alerts' }];
  if (selectedId === 'capacity') return [{ id: 'capacity', label: 'Capacity planning' }];
  if (selectedId === 'audit') return [{ id: 'audit', label: 'Audit log' }];
  if (selectedId === 'profile') return [{ id: 'profile', label: 'Profile settings' }];
  if (selectedId === 'admin-users') return [{ id: 'admin', label: 'Admin', clickable: false }, { id: 'admin-users', label: 'Users & roles' }];
  if (selectedId === 'admin-registry') return [{ id: 'admin', label: 'Admin', clickable: false }, { id: 'admin-registry', label: 'Registry' }];
  if (selectedId === 'admin-collectors') return [{ id: 'admin', label: 'Admin', clickable: false }, { id: 'admin-collectors', label: 'Collectors' }];
  if (selectedId === 'admin-settings') return [{ id: 'admin', label: 'Admin', clickable: false }, { id: 'admin-settings', label: 'System settings' }];
  if (selectedId === 'admin-credentials') return [{ id: 'admin', label: 'Admin', clickable: false }, { id: 'admin-credentials', label: 'Database accounts' }];
  const tabLabelMap = { health: 'Health', pdbs: 'PDBs', info: null, tablespaces: 'Tablespaces', sessions: 'Sessions', objects: 'Objects', users: 'Users', dataguard: 'Data Guard', archivelog: 'Archivelog', redo: 'Redo', backups: 'Backups', alertlog: 'Alert log', downtime: 'Downtime', resources: 'Resources', analysis: 'Analysis' };
  if (typeof selectedId === 'string' && selectedId.startsWith('bucket-')) {
    const s = (servers || []).find((x) => x.id === Number(selectedId.replace('bucket-', '')));
    return [{ id: 'servers-list', label: 'Servers', clickable: false }, { id: `srv-${s ? s.id : ''}`, label: s ? s.hostname : 'ATP' }, { id: selectedId, label: 'Bucket' }];
  }
  if (typeof selectedId === 'string' && selectedId.startsWith('cron-')) {
    const s = (servers || []).find((x) => x.id === Number(selectedId.replace('cron-', '')));
    return [{ id: 'servers-list', label: 'Servers', clickable: false }, { id: `srv-${s ? s.id : ''}`, label: s ? s.hostname : selectedId }, { id: selectedId, label: 'Cron jobs' }];
  }
  if (typeof selectedId === 'string' && selectedId.startsWith('pdb-')) {
    for (const s of servers || []) {
      for (const d of s.databases || []) {
        for (const p of d.pdbs || []) {
          if (`pdb-${p.id}` === selectedId) {
            const path = [{ id: 'servers-list', label: 'Servers', clickable: false }, { id: `srv-${s.id}`, label: s.hostname }, { id: `db-${d.id}`, label: d.name }, { id: selectedId, label: p.name }];
            if (tabLabelMap[dbTab]) path.push({ id: `${selectedId}-${dbTab}`, label: tabLabelMap[dbTab] });
            return path;
          }
        }
      }
    }
  }
  // Live: build the DB / server breadcrumb from the registry tree (no dummy data).
  if (typeof selectedId === 'string' && selectedId.startsWith('db-')) {
    for (const s of servers || []) {
      for (const d of s.databases || []) {
        if (`db-${d.id}` === selectedId) {
          const p = [{ id: 'servers-list', label: 'Servers', clickable: false }, { id: `srv-${s.id}`, label: s.hostname }, { id: selectedId, label: d.name, tab: 'health' }];
          if (tabLabelMap[dbTab]) p.push({ id: `${selectedId}-${dbTab}`, label: tabLabelMap[dbTab] });
          return p;
        }
      }
    }
  }
  if (typeof selectedId === 'string' && selectedId.startsWith('srv-')) {
    const s = (servers || []).find((x) => `srv-${x.id}` === selectedId);
    if (s) return [{ id: 'servers-list', label: 'Servers', clickable: false }, { id: selectedId, label: s.hostname }];
  }
  return [{ id: 'overview', label: 'Overview' }];
}

function StatusDot({ status, c, size = 8 }) {
  const color = statusColor(c, status);
  const k = (status || '').toString().toLowerCase();
  const healthy = k === 'ok' || k === 'open' || k === 'online' || k === 'active';
  const abnormal = color === c.crit || color === c.warn;
  if (!healthy && !abnormal)      // unknown / no data: a hollow ring, so it can never be mistaken for "all good"
    return <span className="inline-flex rounded-full" style={{ height: size, width: size, border: `1.5px solid ${c.textTertiary}`, opacity: 0.8 }} title="no data" />;
  return (<span className="relative inline-flex" style={{ height: size, width: size }}>{abnormal && <span className="absolute inset-0 rounded-full" style={{ backgroundColor: hexToRgba(color, 0.4), animation: 'pulse-ring 1.6s ease-out infinite' }} />}<span className="relative rounded-full" style={{ backgroundColor: color, height: size, width: size, opacity: healthy ? 0.85 : 1 }} /></span>);
}
function Bar1({ pct, c, color }) {
  const col = color || (pct > 85 ? c.crit : pct > 70 ? c.warn : c.ok);
  return (<div className="h-1.5 rounded-full overflow-hidden transition-colors duration-150" style={{ backgroundColor: c.hairline }}><div className="h-full rounded-full" style={{ width: `${Math.min(100, pct)}%`, backgroundColor: col, transition: 'width 500ms ease, background-color 150ms ease' }} /></div>);
}
function Toggle({ on, onClick, c }) {
  return (<button onClick={onClick} className="focusable relative inline-flex h-5 w-9 rounded-full transition-colors duration-150" style={{ backgroundColor: on ? c.signal : c.hairline }}><span className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all duration-150" style={{ left: on ? 18 : 2 }} /></button>);
}
// ===========================================================================
// Toasts — one tiny notification system for the whole app (replaces alert()/inline flashes)
// ===========================================================================
const ToastCtx = createContext(null);
const NOOP_TOAST = { ok: () => {}, err: () => {}, info: () => {} };
function useToast() { return useContext(ToastCtx) || NOOP_TOAST; }
function ToastItem({ c, t, dismiss }) {
  const col = t.kind === 'err' ? c.crit : t.kind === 'ok' ? c.ok : c.signal;
  const Icon = t.kind === 'err' ? AlertTriangle : t.kind === 'ok' ? CheckCircle2 : Circle;
  const left = useRef(t.dur); const started = useRef(Date.now()); const timer = useRef(null); const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) { left.current -= Date.now() - started.current; clearTimeout(timer.current); return undefined; }
    started.current = Date.now(); timer.current = setTimeout(() => dismiss(t.id), Math.max(200, left.current));
    return () => clearTimeout(timer.current);
  }, [paused]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div role="status" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} className="relative overflow-hidden rounded-xl"
      style={{ width: 360, backgroundColor: c.surface, border: `1px solid ${hexToRgba(col, 0.35)}`, boxShadow: c.shadowPop, animation: 'toast-in 240ms cubic-bezier(.2,.8,.2,1)', wordBreak: 'break-word' }}>
      <div className="flex items-start gap-3 px-3.5 py-3">
        <span className="mt-0.5 shrink-0" style={{ color: col }}><Icon size={16} /></span>
        <div className="flex-1 min-w-0"><p className="text-[11px] font-semibold tracking-wide uppercase" style={{ color: col }}>{t.kind === 'err' ? 'Error' : t.kind === 'ok' ? 'Done' : 'Notice'}</p><p className="text-xs mt-0.5" style={{ color: c.textPrimary, lineHeight: 1.45 }}>{t.msg}</p></div>
        <button onClick={() => dismiss(t.id)} aria-label="Dismiss" className="focusable shrink-0 p-1 rounded-md" style={{ color: c.textTertiary }}><X size={14} /></button>
      </div>
      <div style={{ height: 3, backgroundColor: hexToRgba(col, 0.15) }}><div style={{ height: 3, backgroundColor: col, transformOrigin: 'left', animation: `toast-bar ${t.dur}ms linear forwards`, animationPlayState: paused ? 'paused' : 'running' }} /></div>
    </div>
  );
}
function ToastHost({ c, toasts, dismiss }) {
  return (
    <div className="fixed z-[60] flex flex-col gap-2.5" style={{ right: 20, top: 20 }}>
      {toasts.map((t) => <ToastItem key={t.id} c={c} t={t} dismiss={dismiss} />)}
    </div>
  );
}

// ===========================================================================
// Table export — works on ANY card that contains a <table>, read straight from the DOM,
// so no table needed rewiring: Copy as Markdown / CSV, or Print (Save as PDF from the dialog).
// ===========================================================================
function tableRows(tbl) {
  // Read a cell's export text. Header cells (TH) carry their label inside a <button>
  // (DataTable wraps every sortable header in a button + a filter button), so for TH we
  // keep button text but drop icons; data cells (TD) strip action buttons entirely.
  const cellText = (td) => {
    const isHead = td.tagName === 'TH';
    const cl = td.cloneNode(true);
    // always drop nested tables + form controls + icon svgs
    cl.querySelectorAll('table,svg,input,select').forEach((n) => n.remove());
    if (isHead) {
      // keep the button text (the column label); the filter button contributes no text
      return cl.textContent.replace(/\s+/g, ' ').trim();
    }
    cl.querySelectorAll('button').forEach((n) => n.remove());
    return cl.textContent.replace(/\s+/g, ' ').trim();
  };
  const rows = [];
  for (const tr of tbl.querySelectorAll(':scope > thead > tr, :scope > tbody > tr, :scope > tr')) {
    const cells = [...tr.children].filter((x) => x.tagName === 'TD' || x.tagName === 'TH');
    if (!cells.length) continue;
    if (cells.length === 1 && (cells[0].querySelector('table') || cells[0].colSpan > 1)) continue;   // expander / "no rows" filler
    rows.push(cells.map(cellText));
  }
  if (!rows.length) return rows;
  const keep = rows[0].map((_, i) => rows.some((r) => (r[i] || '') !== ''));      // drop empty icon/action columns
  return rows.map((r) => r.filter((_, i) => keep[i]));
}
function cardTables(card) { return [...card.querySelectorAll('table')].map(tableRows).filter((r) => r.length > 0); }
// Where am I? Provided once by the app shell so every copy / print says WHICH database / server / tab it came from.
const ExportCtx = createContext({ lines: [] });
async function copyText(text) {
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch (_e) { /* fall through */ }
  // plain-http fallback (navigator.clipboard only exists on https/localhost): hidden textarea + execCommand
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
  document.body.appendChild(ta); ta.focus(); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (_e) { ok = false; }
  document.body.removeChild(ta); return ok;
}
const mdEsc = (v) => String(v).replace(/\|/g, '\\|');
const toMarkdown = (title, tables, lines) => tables.map((rows, i) => (i === 0 ? (title ? `**${title}**\n\n` : '') + (lines && lines.length ? lines.map(([k, v]) => `${k}: ${v}`).join(' · ') + '\n\n' : '') : '') + '| ' + rows[0].map(mdEsc).join(' | ') + ' |\n| ' + rows[0].map(() => '---').join(' | ') + ' |\n' + rows.slice(1).map((r) => '| ' + r.map(mdEsc).join(' | ') + ' |').join('\n')).join('\n\n');
const toCsv = (tables) => tables.map((rows) => rows.map((r) => r.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n')).join('\n\n');
const escHtml = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function printTables(title, tables, lines) {
  const w = window.open('', '_blank');
  if (!w) return false;
  const meta = (lines || []).map(([k, v]) => `<tr><td class="mk">${escHtml(k)}</td><td>${escHtml(v)}</td></tr>`).join('');
  const body = tables.map((rows) => '<table><thead><tr>' + rows[0].map((h) => `<th>${escHtml(h)}</th>`).join('') + '</tr></thead><tbody>' + rows.slice(1).map((r) => '<tr>' + r.map((v) => `<td>${escHtml(v)}</td>`).join('') + '</tr>').join('') + '</tbody></table>').join('');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escHtml(title || 'DBOps')}</title><style>body{font:12px/1.4 -apple-system,Segoe UI,Arial,sans-serif;margin:24px;color:#111}h1{font-size:15px;margin:0 0 2px}p{margin:0 0 14px;color:#666}table{border-collapse:collapse;width:100%;margin-bottom:18px}th,td{border:1px solid #bbb;padding:4px 7px;text-align:left;vertical-align:top;word-break:break-word}th{background:#eee}table.meta{width:auto;margin-bottom:14px}table.meta td{border:none;padding:1px 14px 1px 0}td.mk{color:#666}.brand{font-size:10px;letter-spacing:.08em;color:#888;text-transform:uppercase;margin-bottom:6px}@media print{body{margin:8mm}}</style></head><body><div class="brand">DBOps · Database Operations Platform</div><h1>${escHtml(title || 'DBOps')}</h1><table class="meta">${meta}<tr><td class="mk">Exported</td><td>${escHtml(fmtDateTime(new Date()))}</td></tr></table>${body}</body></html>`);
  w.document.close(); w.focus(); setTimeout(() => { try { w.print(); } catch (_e) {} }, 250);
  return true;
}
function ExportMenu({ c, cardRef, title }) {
  const [open, setOpen] = useState(false); const box = useRef(null); const toast = useToast(); const ctx = useContext(ExportCtx);
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', off); return () => document.removeEventListener('mousedown', off);
  }, [open]);
  async function go(kind) {
    setOpen(false);
    const t = cardRef.current ? cardTables(cardRef.current) : [];
    if (!t.length) { toast.info('Nothing to export in this table.'); return; }
    const rowCount = t.reduce((n, r) => n + r.length - 1, 0);
    if (kind === 'print') { if (!printTables(title, t, ctx.lines)) toast.err('Pop-up blocked — allow pop-ups to print.'); return; }
    const ok = await copyText(kind === 'md' ? toMarkdown(title, t, ctx.lines) : toCsv(t));
    if (ok) toast.ok(`Copied ${rowCount} row${rowCount === 1 ? '' : 's'} as ${kind === 'md' ? 'Markdown' : 'CSV'}`);
    else toast.err('Copy was blocked by the browser. Use Print / Save as PDF, or open the dashboard over https.');
  }
  const item = 'focusable block w-full text-left text-xs px-3 py-2 row-hover whitespace-nowrap';
  return (
    <div ref={box} className={'card-export relative ' + (open ? 'open' : '')}>
      <button onClick={() => setOpen(!open)} title="Copy / print this table" className="focusable p-1.5 rounded-md" style={{ color: c.textTertiary }}><Copy size={13} /></button>
      {open && (<div className="absolute right-0 mt-1 rounded-md overflow-hidden z-30 shadow-lg" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, color: c.textPrimary }}>
        <button className={item} onClick={() => go('md')}>Copy as Markdown</button>
        <button className={item} onClick={() => go('csv')}>Copy as CSV</button>
        <button className={item} onClick={() => go('print')} style={{ borderTop: `1px solid ${c.hairline}` }}>Print / Save as PDF</button>
      </div>)}
    </div>
  );
}

// `source`: where the card's numbers come from (view / collector, and the formula). Shown as an (i) next to the title,
// so every figure can be traced. Plain text; hover or keyboard focus shows it.
function SourceInfo({ c, text }) {
  if (!text) return null;
  return (<span tabIndex={0} role="note" aria-label={'Source: ' + text} title={text} className="focusable inline-flex items-center align-middle ml-1.5 rounded cursor-help" style={{ color: c.textTertiary }}><Info size={12} /></span>);
}
function SectionCard({ c, title, action, children, className = '', source }) {
  const ref = useRef(null); const [hasTable, setHasTable] = useState(false);
  useEffect(() => {
    const el = ref.current; if (!el) return undefined;
    const check = () => setHasTable(!!el.querySelector('table'));
    check(); const mo = new MutationObserver(check); mo.observe(el, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  const hasHeader = !!(title || action || source);
  const exp = hasTable ? <ExportMenu c={c} cardRef={ref} title={typeof title === 'string' ? title : ''} /> : null;
  return (
    <div ref={ref} className={`relative has-export rounded-xl ${className}`} style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadow }}>
      {hasHeader && (<div className="flex items-center justify-between gap-3 px-5 py-3" style={{ borderBottom: `1px solid ${c.hairline}` }}><h2 className="text-[13px] font-semibold tracking-tight">{title}<SourceInfo c={c} text={source} /></h2><div className="flex items-center gap-2">{exp}{action}</div></div>)}
      {!hasHeader && exp && <div className="absolute z-10" style={{ right: 8, top: 6 }}>{exp}</div>}
      {children}
    </div>
  );
}
function Field({ c, label, hint, children }) {
  return (<div><label className="text-xs font-medium block mb-1" style={{ color: c.textSecondary }}>{label}</label>{children}{hint && <p className="text-[10px] mt-1 leading-snug" style={{ color: c.textTertiary }}>{hint}</p>}</div>);
}
function Modal({ open, onClose, title, children, width = 560, c }) {
  useEffect(() => { function onKey(e) { if (e.key === 'Escape') onClose(); } if (open) window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey); }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="overlay fixed inset-0 z-50 flex items-center justify-center px-4" style={{ backgroundColor: 'rgba(5,7,9,0.55)' }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} onClick={(e) => e.stopPropagation()} className="pop-in w-full rounded-2xl overflow-hidden max-h-[85vh] overflow-y-auto" style={{ maxWidth: width, backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadowPop }}>
        <div className="flex items-center justify-between px-5 py-4 sticky top-0 z-[1]" style={{ borderBottom: `1px solid ${c.hairline}`, backgroundColor: c.surface }}><h2 className="text-[15px] font-semibold tracking-tight">{title}</h2><button onClick={onClose} className="focusable p-1 rounded-md transition-colors duration-150" style={{ color: c.textTertiary }}><X size={16} /></button></div>
        {children}
      </div>
    </div>
  );
}

// ---- SQL cell: click the truncated text to pop a tiny 2-option menu (Copy / View full)
// right at the cursor — like a context menu, not a permanently-visible affordance. ----
function SqlCell({ sql, c }) {
  const [menuAt, setMenuAt] = useState(null); // {x,y} or null
  const [showFull, setShowFull] = useState(false);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef(null);
  useEffect(() => {
    if (!menuAt) return;
    function onDocClick(e) { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuAt(null); }
    function onEsc(e) { if (e.key === 'Escape') setMenuAt(null); }
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onEsc);
    return () => { document.removeEventListener('mousedown', onDocClick); window.removeEventListener('keydown', onEsc); };
  }, [menuAt]);
  if (!sql) return <span style={{ color: c.textTertiary }}>—</span>;
  const short = sql.length > 44 ? sql.slice(0, 43) + '…' : sql;
  async function copy() { if (await copyText(sql)) { setCopied(true); setTimeout(() => setCopied(false), 1200); } }
  return (
    <>
      <span
        className="mono text-xs cursor-pointer hover:underline"
        style={{ color: c.textSecondary, textDecorationColor: c.hairline }}
        onClick={(e) => { e.stopPropagation(); setMenuAt({ x: e.clientX, y: e.clientY }); }}
        title="Click for options"
      >{short}</span>
      {menuAt && (
        <div
          ref={menuRef}
          className="fixed z-50 flex overflow-hidden rounded-md shadow-lg transition-colors duration-150"
          style={{ left: menuAt.x + 6, top: menuAt.y + 6, backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}
        >
          <button onClick={() => { copy(); setMenuAt(null); }} className="focusable flex items-center gap-1.5 text-xs px-3 py-2 row-hover transition-colors duration-150" style={{ color: c.textPrimary, borderRight: `1px solid ${c.hairline}` }}>
            <Copy size={12} />Copy
          </button>
          <button onClick={() => { setShowFull(true); setMenuAt(null); }} className="focusable flex items-center gap-1.5 text-xs px-3 py-2 row-hover transition-colors duration-150" style={{ color: c.textPrimary }}>
            <Maximize2 size={12} />View full
          </button>
        </div>
      )}
      <Modal open={showFull} onClose={() => setShowFull(false)} title="Full SQL text (SQL_FULLTEXT)" c={c} width={700}>
        <div className="p-5">
          <pre className="text-xs mono whitespace-pre-wrap p-3 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, maxHeight: 400, overflow: 'auto' }}>{sql}</pre>
          {sql.length >= 3000 && <p className="text-[11px] mt-2" style={{ color: c.warn }}>Shown text is cut at 3,000 characters.</p>}
          <div className="flex justify-end mt-3"><button onClick={copy} className="focusable flex items-center gap-1 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Copy size={12} />{copied ? 'Copied' : 'Copy'}</button></div>
        </div>
      </Modal>
    </>
  );
}

// Batch: unambiguous DB identity — a DB name is not unique across servers (IDEN on two
// hosts, DTPSSCDB on two hosts). Always show "NAME (host)" so no DB reference is ever
// ambiguous. The DB id is the true key; this is the human label. Host = the server
// hostname verbatim from the registry.
function dbLabel(db) { if (!db) return ''; const h = db.host || db.hostname; const n = db.name || db.source || ''; if (!h) return n; if (!n) return h; return n + ' (' + h + ')'; }
function Breadcrumb({ path, onNavigate, c }) {
  return (<nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs whitespace-nowrap min-w-0 overflow-hidden">{path.map((seg, i) => (<span key={i} className="flex items-center gap-1.5 shrink-0">{i > 0 && <ChevronRight size={11} style={{ color: c.textTertiary }} />}<button disabled={seg.clickable === false} onClick={() => onNavigate(seg)} className="focusable rounded px-0.5 disabled:cursor-default hover:underline underline-offset-4" style={{ color: i === path.length - 1 ? c.textSecondary : c.textTertiary, backgroundColor: 'transparent' }}>{seg.label}</button></span>))}</nav>);
}

function GlobalSearch({ c, servers, onNavigate, onQueryChange }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  function change(v) { setQ(v); setOpen(true); }
  function clear() { setQ(''); }
  const items = [];
  servers.forEach((s) => { items.push({ id: `srv-${s.id}`, label: s.hostname, sub: 'Server' }); (s.databases || []).forEach((d) => items.push({ id: `db-${d.id}`, label: d.name + ' (' + s.hostname + ')', sub: 'Database' })); });
  items.push({ id: 'admin-users', label: 'Users & roles', sub: 'Admin' }, { id: 'admin-registry', label: 'Registry', sub: 'Admin' }, { id: 'admin-collectors', label: 'Collectors', sub: 'Admin' }, { id: 'admin-credentials', label: 'Database accounts', sub: 'Admin' }, { id: 'admin-settings', label: 'System settings', sub: 'Admin' });
  const matches = q ? items.filter((i) => i.label.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [];
  return (
    <div className="relative flex-1 max-w-md mx-6">
      <div className="flex items-center gap-2 px-3 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
        <Search size={13} style={{ color: c.textTertiary }} />
        <input value={q} onChange={(e) => change(e.target.value)} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} placeholder="Go to a server, database or page…" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} />
        {q && <button onMouseDown={(e) => e.preventDefault()} onClick={clear} className="focusable shrink-0" style={{ color: c.textTertiary }}><X size={13} /></button>}
      </div>
      {open && matches.length > 0 && (
        <div className="absolute left-0 right-0 mt-1 rounded-md overflow-hidden z-40 transition-colors duration-150" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
          {matches.map((m) => (<button key={m.id} onMouseDown={() => { onNavigate(m.id); clear(); setOpen(false); }} className="row-hover focusable flex items-center justify-between w-full text-left px-3 py-2 text-sm transition-colors duration-150"><span>{m.label}</span><span className="text-xs" style={{ color: c.textTertiary }}>{m.sub}</span></button>))}
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// INFRASTRUCTURE SIDEBAR (Batch 32 / F-3a) — layered containers, not a flat tree:
//   Environment (tinted container, health badge) → Server (neutral container) → CDB (indigo/blue container with its PDBs inset)
//   | non-CDB database (directly under its server — never a fake CDB) | Cron jobs / Bucket utility rows.
// Built ONLY from the registry + the fleet health feed (the same sources as before — no new feed, no hardcoded names).
// Expansion is stored as the set of COLLAPSED ids (localStorage), so new servers/DBs appear open; selecting anything opens its parents.
// ===========================================================================
const ENV_ORDER = ['PROD', 'TEST', 'DEV', 'RND'];
const ENV_META = {   // labels; colours come from envHue(c, env) (theme-aware identity hues, design doc §3.2)
  PROD: { label: 'PRODUCTION', color: '#B794F6' }, TEST: { label: 'TESTING', color: '#7CC4FA' },
  DEV: { label: 'DEVELOPMENT', color: '#F28FC6' }, RND: { label: 'R&D', color: '#CDB892' }, OTHER: { label: 'UNASSIGNED', color: '#94A3B8' },
};
const isCdbMode = (m) => /^(cdb|yes|y|true|1)$/i.test(String(m == null ? '' : m).trim());

// ---- infra-tree:start — pure helpers (no React). Unit-tested by slicing this block out of the file. ----
function buildServerNodes(servers, fleet) {
  const fd = (fleet && fleet.databases) || [], fs = (fleet && fleet.servers) || [];
  const dbById = Object.fromEntries(fd.map((d) => [d.id, d])), srvById = Object.fromEntries(fs.map((x) => [x.id, x]));
  const have = !!fleet;
  return (servers || []).map((s) => {
    const dbs = (s.databases || []).map((db) => {
      const h = have ? dbHealth(dbById[db.id]) : 'unknown';
      // PDBs come from the SAME discovery list as the PDBs tab / counts / header (fleet.pdb_list = CUR_PDB_STATUS);
      // the registry list is only the fallback before the first discovery.
      const fl = dbById[db.id] && dbById[db.id].pdb_list;
      const src = fl ? fl.filter((x) => x.registered_id != null).map((x) => ({ id: x.registered_id, name: x.name, open_mode: x.open_mode, restricted: x.restricted })) : (db.pdbs || []).map((x) => ({ id: x.id, name: x.name }));
      const pdbs = src.map((pdb) => {
        const open = pdb.open_mode == null ? true : String(pdb.open_mode).toUpperCase().startsWith('READ');
        const st = h === 'crit' ? 'crit' : h === 'unknown' ? 'unknown' : (!open || pdb.restricted === 'YES') ? 'warn' : 'ok';
        return { id: `pdb-${pdb.id}`, label: pdb.name, kind: 'pdb', status: st, note: !open ? String(pdb.open_mode || '').toLowerCase() : pdb.restricted === 'YES' ? 'restricted' : '' };
      });
      const isCdb = db.dbType !== 'ATP' && (isCdbMode(db.cdbMode) || pdbs.length > 0);
      return { id: `db-${db.id}`, label: db.name, kind: 'database', status: h, isCdb, atp: db.dbType === 'ATP', role: db.role || '', children: pdbs };
    });
    const cloud = s.connectionMethod === 'hub_direct';
    const sh = have ? serverHealth(srvById[s.id]) : 'unknown';
    const utils = cloud ? [{ id: `bucket-${s.id}`, label: 'Bucket', kind: 'bucket' }] : [{ id: `cron-${s.id}`, label: 'Cron jobs', kind: 'cron' }];
    const lbl = s.agentStatus === 'PENDING' ? `${s.hostname} · waiting` : (s.setupDone === false ? `${s.agentHostname || s.hostname} · new` : s.hostname);
    const status = cloud ? worstOf(dbs.map((d) => d.status)) : (sh === 'ok' && dbs.some((d) => d.status === 'crit') ? 'warn' : sh);
    const issues = dbs.reduce((n, d) => n + (d.status === 'crit' || d.status === 'warn' ? 1 : 0) + d.children.filter((p) => p.status === 'crit' || p.status === 'warn').length, 0);
    return { id: `srv-${s.id}`, label: cloud ? s.hostname : lbl, kind: 'server', cloud, env: String(s.environment || '').toUpperCase(), status, issues, dbs, utils };
  });
}
function buildInfra(servers, fleet) {
  const nodes = buildServerNodes(servers, fleet);
  const by = new Map();
  for (const n of nodes) { const e = ENV_ORDER.includes(n.env) ? n.env : 'OTHER'; if (!by.has(e)) by.set(e, []); by.get(e).push(n); }
  const keys = [...ENV_ORDER, ...(by.has('OTHER') ? ['OTHER'] : [])];
  return keys.map((e) => {
    const list = by.get(e) || [];
    const status = list.length ? worstOf(list.map((s) => s.status)) : 'none';
    return { id: `env-${e}`, env: e, label: ENV_META[e].label, color: ENV_META[e].color, status, servers: list, issues: list.filter((s) => s.status === 'crit' || s.status === 'warn').length };
  });
}
// id -> list of ancestor container ids (env, server, CDB) — used to open the path to whatever is selected
function infraAncestors(envs) {
  const m = new Map();
  for (const e of envs) for (const s of e.servers) {
    m.set(s.id, [e.id]);
    for (const u of s.utils) m.set(u.id, [e.id, s.id]);
    for (const d of s.dbs) { m.set(d.id, [e.id, s.id]); for (const p of d.children) m.set(p.id, [e.id, s.id, d.id]); }
  }
  return m;
}
// search keeps the hierarchy: a matching container keeps ALL its contents; otherwise only matching descendants (and their parents) stay
function filterInfra(envs, q) {
  const qq = String(q || '').trim().toLowerCase(); if (!qq) return envs;
  const hit = (x) => String(x || '').toLowerCase().includes(qq);
  const out = [];
  for (const e of envs) {
    if (hit(e.label) || hit(e.env)) { if (e.servers.length) out.push(e); continue; }
    const servers = [];
    for (const s of e.servers) {
      if (hit(s.label)) { servers.push(s); continue; }
      const dbs = s.dbs.map((d) => (hit(d.label) ? d : { ...d, children: d.children.filter((p) => hit(p.label)) })).filter((d) => hit(d.label) || d.children.length);
      const utils = s.utils.filter((u) => hit(u.label));
      if (dbs.length || utils.length) servers.push({ ...s, dbs, utils });
    }
    if (servers.length) out.push({ ...e, servers, base: e });   // base: the badge keeps counting the whole environment
  }
  return out;
}
// ---- infra-tree:end ----

const SIDEBAR_MIN = 232, SIDEBAR_MAX = 480, SIDEBAR_DEFAULT = 288;
const clampSidebarW = (w) => { const n = Number(w); return Number.isFinite(n) ? Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(n))) : SIDEBAR_DEFAULT; };
function loadCollapsed() { try { const v = JSON.parse(localStorage.getItem('dbops_tree_closed') || 'null'); if (Array.isArray(v)) return new Set(v.map(String)); } catch (_e) {} return new Set(['admin']); }

// ---- Sidebar rendering (Batch 34 / Quiet Signal §7.3): structure from rails + type, not tinted boxes.
// Environment = section header with an identity dot + a 2px identity rail; server / CDB / PDB = rows on 1px rails;
// selection = the same lime marker at every level. Expand/collapse animates (grid rows) and is remembered (Batch 32).
function Chev({ open, c, onClick, label }) {
  return (<span role="button" tabIndex={-1} aria-label={label} onClick={(e) => { e.stopPropagation(); onClick(); }} className="inline-flex shrink-0 items-center justify-center rounded" style={{ width: 16, height: 16, color: c.textTertiary, cursor: 'pointer' }}><ChevronRight size={13} className={'chev' + (open ? ' open' : '')} /></span>);
}
const Spacer = () => <span className="shrink-0" style={{ width: 16 }} />;
function Collapse({ open, children }) { return <div className={'fold' + (open ? ' open' : '')} aria-hidden={!open}><div className="fold-inner">{children}</div></div>; }
function SelMark({ c }) { return <span className="absolute left-0 top-1.5 bottom-1.5 rounded-full" style={{ width: 2, backgroundColor: c.signal }} />; }
function treeRow(c, sel, extra) { return { backgroundColor: sel ? c.raised : 'transparent', color: sel ? c.textPrimary : c.textSecondary, ...(extra || {}) }; }
function EnvBadge({ c, env: shown }) {
  const env = shown.base || shown;
  if (!env.servers.length) return <span className="text-[11px] mono" style={{ color: c.textTertiary }}>—</span>;
  const crit = env.servers.filter((s) => s.status === 'crit').length, warn = env.servers.filter((s) => s.status === 'warn').length;
  const tip = `${env.servers.length} server${env.servers.length === 1 ? '' : 's'}` + (crit + warn ? ` · ${crit + warn} need${crit + warn === 1 ? 's' : ''} attention` : env.status === 'ok' ? ' · healthy' : ' · no data yet');
  return (
    <span className="inline-flex items-center gap-2 text-[11px] mono" title={tip}>
      {crit > 0 && <span className="inline-flex items-center gap-1" style={{ color: c.crit }}><span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: c.crit }} />{crit}</span>}
      {warn > 0 && <span className="inline-flex items-center gap-1" style={{ color: c.warn }}><span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: c.warn }} />{warn}</span>}
      {crit + warn === 0 && <span className="inline-flex items-center gap-1" style={{ color: env.status === 'ok' ? hexToRgba(c.ok, 0.9) : c.textTertiary }}>{env.status === 'ok' ? <CheckCircle2 size={11} /> : null}{env.servers.length}</span>}
    </span>
  );
}
function NavRow({ c, icon: Icon, label, active, onClick, badge, badgeTone, right, title, indent = 0 }) {
  return (
    <button onClick={onClick} title={title || label} aria-current={active ? 'page' : undefined} className="focusable relative w-full flex items-center gap-2.5 h-8 rounded-lg text-left row-hover" style={{ paddingLeft: 10 + indent, paddingRight: 8, ...treeRow(c, active) }}>
      {active && <SelMark c={c} />}
      {Icon && <Icon size={15} strokeWidth={1.75} style={{ color: active ? c.textPrimary : c.textTertiary }} />}
      <span className="text-[13px] flex-1 truncate">{label}</span>
      {badge > 0 && <span className="text-[11px] mono px-1.5 rounded-full" style={{ backgroundColor: hexToRgba(badgeTone === 'crit' ? c.crit : c.warn, 0.16), color: badgeTone === 'crit' ? c.crit : c.warn }}>{badge}</span>}
      {right}
    </button>
  );
}
function PdbItem({ c, p, selectedId, onSelect }) {
  const sel = selectedId === p.id;
  return (
    <button onClick={() => onSelect({ id: p.id, kind: 'pdb' })} title={p.label + ' · PDB' + (p.note ? ' · ' + p.note : '')} aria-current={sel ? 'page' : undefined} className="focusable relative w-full flex items-center gap-2 h-7 pl-2.5 pr-2 rounded-md text-left row-hover" style={treeRow(c, sel)}>
      {sel && <SelMark c={c} />}
      <StatusDot status={p.status} c={c} size={6} />
      <span className="text-[13px] flex-1 truncate mono" style={{ letterSpacing: 0 }}>{p.label}</span>
      {p.note && <span className="text-[11px]" style={{ color: c.warn }}>{p.note}</span>}
    </button>
  );
}
function CdbContainer({ c, d, isOpen, toggle, selectedId, onSelect }) {
  const sel = selectedId === d.id; const has = d.children.length > 0; const childSel = d.children.some((p) => p.id === selectedId);
  return (
    <div className="rounded-lg" style={{ backgroundColor: isOpen && has ? hexToRgba(c.raised, c.mode === 'light' ? 0.7 : 0.45) : 'transparent' }}>
      <button onClick={() => { onSelect({ id: d.id, kind: 'database' }); if (!isOpen && has) toggle(d.id); }} title={d.label + ' · CDB' + (d.role ? ' · ' + d.role : '')} aria-current={sel ? 'page' : undefined} aria-expanded={has ? isOpen : undefined}
        className="focusable relative w-full flex items-center gap-1.5 h-8 pl-1 pr-2 rounded-lg text-left row-hover" style={treeRow(c, sel)}>
        {sel && <SelMark c={c} />}
        {has ? <Chev c={c} open={isOpen} onClick={() => toggle(d.id)} label={isOpen ? 'Collapse CDB' : 'Expand CDB'} /> : <Spacer />}
        <Database size={14} strokeWidth={1.75} style={{ color: sel || childSel ? c.textPrimary : c.textTertiary }} />
        <span className="text-[13px] font-medium flex-1 truncate mono" style={{ letterSpacing: 0, color: sel || childSel ? c.textPrimary : undefined }}>{d.label}</span>
        <span className="text-[10px] font-semibold tracking-wider" style={{ color: c.textTertiary }}>CDB</span>
        {has && !isOpen && <span className="text-[11px] mono" style={{ color: c.textTertiary }}>{d.children.length}</span>}
        <StatusDot status={d.status} c={c} size={6} />
      </button>
      {has && (<Collapse open={isOpen}>
        <div className="ml-[13px] pl-1.5 pb-1 pr-0.5 flex flex-col gap-px" style={{ borderLeft: `1px solid ${c.hairline}` }}>
          {d.children.map((p) => <PdbItem key={p.id} c={c} p={p} selectedId={selectedId} onSelect={onSelect} />)}
        </div>
      </Collapse>)}
    </div>
  );
}
function ServerContainer({ c, s, isOpen, toggle, selectedId, onSelect }) {
  const open = isOpen(s.id); const sel = selectedId === s.id; const Icon = s.cloud ? Cloud : Server;
  const has = s.dbs.length > 0 || s.utils.length > 0;
  return (
    <div>
      <button onClick={() => { onSelect({ id: s.id, kind: 'server' }); if (!open) toggle(s.id); }} title={s.label + (s.cloud ? ' · cloud (hub-direct)' : '')} aria-current={sel ? 'page' : undefined} aria-expanded={open}
        className="focusable relative w-full flex items-center gap-1.5 h-8 pl-1 pr-2 rounded-lg text-left row-hover" style={treeRow(c, sel)}>
        {sel && <SelMark c={c} />}
        <Chev c={c} open={open} onClick={() => toggle(s.id)} label={open ? 'Collapse server' : 'Expand server'} />
        <Icon size={14} strokeWidth={1.75} style={{ color: sel ? c.textPrimary : c.textTertiary }} />
        <span className="text-[13px] flex-1 truncate">{s.label}</span>
        {s.issues > 0 && <span className="text-[11px] mono px-1.5 rounded-full" title={`${s.issues} database${s.issues === 1 ? '' : 's'} / PDB${s.issues === 1 ? '' : 's'} need attention`} style={{ backgroundColor: hexToRgba(s.status === 'crit' ? c.crit : c.warn, 0.16), color: s.status === 'crit' ? c.crit : c.warn }}>{s.issues}</span>}
        <StatusDot status={s.status} c={c} size={6} />
      </button>
      {has && (<Collapse open={open}>
        <div className="ml-[13px] pl-1.5 py-0.5 flex flex-col gap-px" style={{ borderLeft: `1px solid ${c.hairline}` }}>
          {s.dbs.map((d) => (d.isCdb
            ? <CdbContainer key={d.id} c={c} d={d} isOpen={isOpen(d.id)} toggle={toggle} selectedId={selectedId} onSelect={onSelect} />
            : (<button key={d.id} onClick={() => onSelect({ id: d.id, kind: 'database' })} title={d.label + (d.atp ? ' · ATP' : ' · non-CDB')} aria-current={selectedId === d.id ? 'page' : undefined} className="focusable relative w-full flex items-center gap-1.5 h-8 pl-1 pr-2 rounded-lg text-left row-hover" style={treeRow(c, selectedId === d.id)}>
                {selectedId === d.id && <SelMark c={c} />}
                <Spacer />
                <Database size={14} strokeWidth={1.75} style={{ color: selectedId === d.id ? c.textPrimary : c.textTertiary }} />
                <span className="text-[13px] flex-1 truncate mono" style={{ letterSpacing: 0 }}>{d.label}</span>
                {d.atp && <span className="text-[10px] font-semibold tracking-wider px-1 rounded" style={{ color: c.textSecondary, border: `1px solid ${c.hairline}` }}>ATP</span>}
                <StatusDot status={d.status} c={c} size={6} />
              </button>)))}
          {s.utils.map((u) => { const UI = kindIcon[u.kind] || Folder; const on = selectedId === u.id; return (
            <button key={u.id} onClick={() => onSelect({ id: u.id, kind: u.kind })} aria-current={on ? 'page' : undefined} className="focusable relative w-full flex items-center gap-1.5 h-7 pl-1 pr-2 rounded-lg text-left row-hover" style={treeRow(c, on, { color: on ? c.textPrimary : c.textTertiary })}>
              {on && <SelMark c={c} />}<Spacer /><UI size={13} strokeWidth={1.75} /><span className="text-xs flex-1 truncate">{u.label}</span>
            </button>); })}
        </div>
      </Collapse>)}
    </div>
  );
}
// diamond per environment, right of the INFRASTRUCTURE label: click = open that environment and scroll it to the top of the panel
function EnvJump({ c, e, onJump, active }) {
  const env = e.base || e; const hue = envHue(c, env.env); const empty = env.servers.length === 0;
  const issue = env.status === 'crit' ? c.crit : env.status === 'warn' ? c.warn : null;
  return (
    <button onClick={onJump} disabled={empty} className="jump focusable relative h-6 w-6 flex items-center justify-center rounded-md" aria-label={`Jump to ${env.label}`} aria-current={active ? 'true' : undefined}
      title={empty ? `${env.label} — no servers` : `Jump to ${env.label} · ${env.servers.length} server${env.servers.length === 1 ? '' : 's'}${issue ? ' · needs attention' : ''}${active ? ' · you are here' : ''}`} style={{ cursor: empty ? 'default' : 'pointer' }}>
      <span className={'block' + (active ? ' diamond-glow' : '')} style={{ width: 9, height: 9, transform: active ? 'rotate(45deg) scale(1.15)' : 'rotate(45deg)', borderRadius: 1.5, backgroundColor: empty ? 'transparent' : hue,
        border: empty ? `1.5px solid ${hexToRgba(hue, 0.5)}` : 'none', '--glow': hexToRgba(hue, 0.85), '--glow-soft': hexToRgba(hue, 0.25), boxShadow: active ? undefined : 'none', opacity: empty ? 1 : active ? 1 : 0.75 }} />
      {issue && <span className="absolute rounded-full" style={{ top: 2, right: 2, width: 5, height: 5, backgroundColor: issue, boxShadow: `0 0 0 1.5px ${c.surface}` }} />}
    </button>
  );
}
function EnvContainer({ c, e, isOpen, toggle, selectedId, onSelect, searching, flash }) {
  const empty = e.servers.length === 0; const open = !empty && isOpen(e.id); const hue = envHue(c, e.env);
  return (
    <section id={'env-sec-' + e.env} aria-label={e.label} style={{ opacity: empty ? 0.55 : 1, scrollMarginTop: 4 }}>
      <button onClick={() => !empty && toggle(e.id)} disabled={empty} aria-expanded={empty ? undefined : open} className={'focusable w-full flex items-center gap-2 h-7 px-2 rounded-md text-left row-hover' + (flash ? ' env-flash' : '')} style={{ cursor: empty ? 'default' : 'pointer', '--flash': hexToRgba(hue, 0.7), '--flash-bg': hexToRgba(hue, 0.12) }} title={empty ? `${e.label} — no servers` : e.label}>
        <span className="inline-block rounded-full shrink-0" style={{ width: 7, height: 7, backgroundColor: hue, boxShadow: `0 0 0 3px ${hexToRgba(hue, 0.16)}` }} />
        <span className="eyebrow flex-1 truncate" style={{ color: c.textSecondary }}>{e.label}</span>
        <EnvBadge c={c} env={e} />
        {!empty && <ChevronRight size={13} className={'chev' + (open ? ' open' : '')} style={{ color: c.textTertiary }} />}
      </button>
      {!empty && (<Collapse open={open}>
        <div className="ml-[10px] pl-1.5 mt-0.5 mb-1 flex flex-col gap-px" style={{ borderLeft: `2px solid ${hexToRgba(hue, 0.4)}` }}>
          {e.servers.map((s) => <ServerContainer key={s.id} c={c} s={s} isOpen={searching ? () => true : isOpen} toggle={toggle} selectedId={selectedId} onSelect={onSelect} />)}
        </div>
      </Collapse>)}
    </section>
  );
}
function DockBtn({ c, icon: Icon, label, active, onClick, badge, badgeTone, open }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} aria-current={active ? 'page' : undefined} aria-expanded={open} className="focusable relative flex flex-col items-center justify-center gap-1 h-12 rounded-lg row-hover min-w-0" style={{ backgroundColor: active || open ? c.raised : 'transparent', color: active || open ? c.textPrimary : c.textTertiary }}>
      {active && <span className="absolute top-0 left-1/2 -translate-x-1/2 rounded-full" style={{ width: 18, height: 2, backgroundColor: c.signal }} />}
      <Icon size={16} strokeWidth={1.75} />
      <span className="text-[11px] leading-none truncate max-w-full px-1">{label}</span>
      {badge > 0 && <span className="absolute top-1 right-2 text-[10px] mono px-1 rounded-full leading-[14px]" style={{ backgroundColor: badgeTone === 'crit' ? c.crit : c.warn, color: badgeTone === 'crit' ? '#fff' : '#1A1200', minWidth: 14, textAlign: 'center' }}>{badge}</span>}
    </button>
  );
}
function InfraNav({ c, envs, query, collapsed, toggle, selectedId, onSelect, alertCrit, alertWarn, showAudit }) {
  const shown = filterInfra(envs, query);
  const searching = !!String(query || '').trim();
  const isOpen = (id) => searching || !collapsed.has(id);
  const [flash, setFlash] = useState(null); const flashT = useRef(null);
  const [adminMenu, setAdminMenu] = useState(false); const dockRef = useRef(null);
  const activeEnv = (infraAncestors(envs).get(selectedId) || [])[0] || null;
  useEffect(() => {
    if (!adminMenu) return undefined;
    const away = (e) => { if (dockRef.current && !dockRef.current.contains(e.target)) setAdminMenu(false); };
    const esc = (e) => { if (e.key === 'Escape') setAdminMenu(false); };
    document.addEventListener('mousedown', away); window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc); };
  }, [adminMenu]);
  function jump(e) {
    if (!e.servers.length) return;
    if (collapsed.has(e.id)) toggle(e.id);
    clearTimeout(flashT.current); setFlash(null);
    // scroll the PANEL (one scroller) so the section header sits just under the sticky INFRASTRUCTURE row — now, and again after the expand animation
    const go = (smooth) => { const el = document.getElementById('env-sec-' + e.env); const sc = el && el.closest('[data-sidebar-scroll]'); if (!el || !sc) return;
      const head = sc.querySelector('[data-infra-head]'); const off = (head ? head.offsetHeight : 0) + 4;
      sc.scrollTo({ top: sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - off, behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto' }); };
    requestAnimationFrame(() => { setFlash(e.id); go(true); setTimeout(() => go(true), 230); flashT.current = setTimeout(() => setFlash(null), 1200); });
  }
  const adminItems = [['admin-users', 'Users & roles', kindIcon['admin-users']], ['admin-registry', 'Registry', Plus], ['admin-collectors', 'Collectors', kindIcon['admin-collectors']], ['admin-credentials', 'Database accounts', kindIcon['admin-credentials']], ['admin-settings', 'System settings', kindIcon['admin-settings']]];
  const inAdmin = String(selectedId || '').startsWith('admin-');
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div data-sidebar-scroll className="flex-1 min-h-0 overflow-y-auto px-1 pb-3">
        <div className="flex flex-col gap-px mb-2">
          <NavRow c={c} icon={LayoutDashboard} label="Overview" active={selectedId === 'overview'} onClick={() => onSelect({ id: 'overview', kind: 'overview' })} />
          <NavRow c={c} icon={Server} label="All servers" active={selectedId === 'servers-list'} onClick={() => onSelect({ id: 'servers-list', kind: 'nav' })} />
        </div>
        <div data-infra-head className="sticky top-0 z-[2] flex items-center justify-between pl-2 pr-0.5 py-1.5" style={{ backgroundColor: c.surface }}>
          <p className="eyebrow" style={{ color: c.textTertiary }}>Infrastructure</p>
          <div className="flex items-center" role="toolbar" aria-label="Jump to an environment">{envs.map((e) => <EnvJump key={e.id} c={c} e={e} active={activeEnv === e.id} onJump={() => jump(e)} />)}</div>
        </div>
        <nav aria-label="Infrastructure" className="flex flex-col gap-1 mt-0.5">
          {shown.map((e) => <EnvContainer key={e.id} c={c} e={e} isOpen={isOpen} toggle={toggle} selectedId={selectedId} onSelect={onSelect} searching={searching} flash={flash === e.id} />)}
          {searching && shown.length === 0 && <p className="text-xs px-3 py-4 text-center" style={{ color: c.textTertiary }}>Nothing matches “{query}”.</p>}
        </nav>
      </div>
      <div ref={dockRef} className="relative pt-1.5 px-0.5 grid gap-0.5" style={{ borderTop: `1px solid ${c.hairline}`, gridTemplateColumns: `repeat(${showAudit ? 4 : 3}, minmax(0, 1fr))` }}>
        {adminMenu && (
          <div role="menu" aria-label="Admin" className="pop-in absolute left-0 right-0 bottom-full mb-2 p-1.5 rounded-xl flex flex-col gap-px z-20" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadowPop }}>
            <p className="eyebrow px-2.5 pt-1 pb-1.5" style={{ color: c.textTertiary }}>Admin</p>
            {adminItems.map(([id, label, I]) => <NavRow key={id} c={c} icon={I} label={label} active={selectedId === id} onClick={() => { setAdminMenu(false); onSelect({ id, kind: id }); }} />)}
          </div>
        )}
        <DockBtn c={c} icon={TrendingUp} label="Capacity" active={selectedId === 'capacity'} onClick={() => onSelect({ id: 'capacity', kind: 'capacity' })} />
        <DockBtn c={c} icon={Bell} label="Alerts" active={selectedId === 'alerts'} onClick={() => onSelect({ id: 'alerts', kind: 'alerts' })} badge={alertCrit + alertWarn} badgeTone={alertCrit ? 'crit' : 'warn'} />
        {showAudit && <DockBtn c={c} icon={FileText} label="Audit" active={selectedId === 'audit'} onClick={() => onSelect({ id: 'audit', kind: 'audit' })} />}
        <DockBtn c={c} icon={Settings} label="Admin" active={inAdmin} open={adminMenu} onClick={() => setAdminMenu((v) => !v)} />
      </div>
    </div>
  );
}

function EmptyState({ c, title, subtitle, action, icon: Icon = Database }) {
  return (<div className="flex flex-col items-center justify-center py-14 px-6 text-center fade-up"><span className="h-12 w-12 rounded-2xl flex items-center justify-center mb-3.5" style={{ backgroundColor: c.raised, color: c.textTertiary, boxShadow: `inset 0 0 0 1px ${c.hairline}` }}><Icon size={22} strokeWidth={1.75} /></span><h3 className="text-[15px] font-semibold tracking-tight" style={{ color: c.textPrimary }}>{title}</h3>{subtitle && <p className="text-[13px] mt-1 max-w-sm leading-relaxed" style={{ color: c.textTertiary }}>{subtitle}</p>}{action}</div>);
}

// ================================================================
// MIND MAP
// ================================================================
function layoutMindMap(root, expanded) {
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
function MindMap({ root, c, defaultExpanded, onNodeClick, onNodeAct, zoomable }) {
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

// ---- forms ----
function StepIcon({ c, status }) {
  const sz = 16;
  if (status === 'running') return <Loader2 size={sz} style={{ color: c.signal, animation: 'spin-loop 0.9s linear infinite' }} />;
  if (status === 'ok') return <CheckCircle2 size={sz} style={{ color: c.ok }} />;
  if (status === 'warn') return <AlertTriangle size={sz} style={{ color: c.warn }} />;
  if (status === 'error') return <XCircle size={sz} style={{ color: c.crit }} />;
  if (status === 'skipped') return <MinusCircle size={sz} style={{ color: c.textTertiary }} />;
  return <Circle size={sz} style={{ color: c.hairline }} />;
}
function StepList({ c, steps }) {
  return (
    <div className="flex flex-col">
      {steps.map((st, i) => (
        <div key={st.key + i} className="flex gap-3 py-2.5" style={{ borderTop: i === 0 ? 'none' : `1px solid ${c.hairline}`, opacity: st.status === 'pending' ? 0.5 : 1 }}>
          <div className="pt-0.5"><StepIcon c={c} status={st.status} /></div>
          <div className="min-w-0 flex-1">
            <p className="text-sm">{st.label || STEP_LABELS[st.key] || st.key}</p>
            {st.detail && <p className="text-[11px] mt-0.5" style={{ color: st.status === 'error' ? c.crit : st.status === 'warn' ? c.warn : c.textTertiary, wordBreak: 'break-word' }}>{st.detail}</p>}
          </div>
        </div>))}
    </div>
  );
}
const fromBackend = (arr) => (arr || []).map((x) => ({ key: x.name, status: x.status, detail: x.detail }));

function AddDatabaseForm({ c, servers, onDone, onErr, onClose }) {
  const toast = useToast();
  const first = servers[0] || null;
  const [serverId, setServerId] = useState(first ? first.id : '');
  const [environment, setEnvironment] = useState(first ? first.environment : 'RND'); const [prodAck, setProdAck] = useState(false);
  const [list, setList] = useState(null); const [listErr, setListErr] = useState(''); const [listing, setListing] = useState(false);
  const [det, setDet] = useState(null); const [detErr, setDetErr] = useState(''); const [detecting, setDetecting] = useState(null);
  const [service, setService] = useState(''); const [monitorOnly, setMonitorOnly] = useState(false);
  const [test, setTest] = useState(null); const [testing, setTesting] = useState(false);
  const [phase, setPhase] = useState('form'); const [steps, setSteps] = useState([]); const [outcome, setOutcome] = useState(null);
  const server = servers.find((x) => x.id === Number(serverId));
  const noAgent = server && !(server.agent && server.agent.status === 'VERIFIED');
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const standby = det && (det.role !== 'Primary' || det.open_mode !== 'READ WRITE');

  function pickServer(id) { const sv = servers.find((x) => x.id === Number(id)); setServerId(Number(id)); if (sv) setEnvironment(sv.environment); setList(null); setListErr(''); setDet(null); setDetErr(''); setTest(null); }
  async function discover() {
    setListing(true); setListErr(''); setList(null); setDet(null); setDetErr('');
    try { setList(await api('/api/registry/servers/' + serverId + '/oratab')); } catch (e) { setListErr(e.message); }
    setListing(false);
  }
  async function pick(entry) {
    setDetecting(entry.sid); setDet(null); setDetErr('');
    try { const d = await api('/api/registry/servers/' + serverId + '/detect-database', { method: 'POST', body: JSON.stringify({ sid: entry.sid }) }); setDet(d); setService(d.sid); }
    catch (e) { setDetErr(e.message); }
    setDetecting(null);
  }
  async function runTest(svc) {
    const s = (svc !== undefined ? svc : (service || (det && det.sid)));
    if (!s) { setTest({ ok: false, kind: 'no_service', error: 'Enter a service name first.' }); return; }
    setTesting(true); setTest(null);
    try { setTest(await api('/api/registry/servers/' + serverId + '/test-connection', { method: 'POST', body: JSON.stringify({ service: s }) })); }
    catch (e) { setTest({ ok: false, kind: 'error', error: e.message }); }
    setTesting(false);
  }
  const connString = det ? (det.connectable ? det.connect_string : det.box_ip + ':1521/' + (service || det.sid)) : '';

  const upd = (key, patch) => setSteps((st) => st.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  async function run() {
    const initial = [{ key: 'connect', status: 'ok', detail: det.cdb_mode + ', ' + det.role + ', ' + det.open_mode + ' — ' + det.version },
      { key: 'read_user', status: 'pending' }, { key: 'write_user', status: 'pending' }, { key: 'register', status: 'pending' }, { key: 'telemetry', status: 'pending' }];
    setSteps(initial); setPhase('run'); setOutcome(null);
    const fail = (key, detail) => { upd(key, { status: 'error', detail }); setOutcome('error'); };
    // 1) accounts on the database (agent, local sysdba) — passwords are generated and kept ON THE SERVER only
    upd('read_user', { status: 'running', detail: 'creating the read-only account…' }); upd('write_user', { status: 'running' });
    let prov;
    try { prov = await api('/api/registry/servers/' + serverId + '/provision-database', { method: 'POST', body: JSON.stringify({ sid: det.sid, with_write: !monitorOnly }) }); }
    catch (e) { fail('read_user', e.message); upd('write_user', { status: 'pending' }); return; }
    const by = {}; (prov.steps || []).forEach((x) => { by[x.name] = x; });
    const merged = (...ks) => ks.map((k) => by[k]).filter(Boolean);
    const fold = (main, extras) => { const m = by[main] || { status: 'skipped', detail: '' }; const ex = merged(...extras).filter((x) => x.status === 'warn' || x.status === 'error'); return { status: ex.length && m.status === 'ok' ? 'warn' : m.status, detail: [m.detail, ...ex.map((x) => x.detail)].filter(Boolean).join(' · ') }; };
    upd('read_user', fold('read_user', ['profile', 'grants', 'pdb_grants'])); upd('write_user', fold('write_user', []));
    if (!prov.ok) { setOutcome('error'); return; }
    // 2) register (+ PDBs)
    upd('register', { status: 'running' });
    let created;
    try {
      created = await api('/api/registry/databases', { method: 'POST', body: JSON.stringify({ serverId: Number(serverId), name: det.db_name, version: det.version, cdbMode: det.cdb_mode, role: det.role, environment, connectionRef: connString, sid: det.sid, credManaged: !!prov.managed, roUser: prov.ro_user || null, wrUser: prov.wr_user || null }) });
    } catch (e) { fail('register', e.message + ' — the accounts exist; run Add again to finish (it is safe to repeat)'); return; }
    let extra = '';
    if (det.cdb_mode === 'CDB') { try { const r = await api('/api/registry/databases/' + created.id + '/sync-pdbs', { method: 'POST' }); extra = r.added && r.added.length ? ' + ' + r.added.length + ' PDB' + (r.added.length > 1 ? 's' : '') + ' (' + r.added.join(', ') + ')' : ''; } catch (_e) { extra = ' (PDBs can be added from the CDB page)'; } }
    upd('register', { status: 'ok', detail: det.db_name + ' registered' + extra });
    // 3) first telemetry
    if (standby) { upd('telemetry', { status: 'skipped', detail: det.role + ' / ' + det.open_mode + ': nothing to read remotely — provision the accounts on the primary' }); setOutcome('warn'); await onDone(); return; }
    upd('telemetry', { status: 'running', detail: 'connecting with the new read-only account…' });
    try { const v = await api('/api/registry/databases/' + created.id + '/verify', { method: 'POST' }); upd('telemetry', { status: 'ok', detail: 'connected as ' + v.user + ' · ' + v.version + ' · instance ' + v.instance_status }); setOutcome((prov.steps || []).some((x) => x.status === 'warn') ? 'warn' : 'ok'); }
    catch (e) { upd('telemetry', { status: 'warn', detail: 'registered, but the first read failed: ' + e.message }); setOutcome('warn'); }
    await onDone();
  }

  if (servers.length === 0) return <div className="p-5"><p className="text-sm" style={{ color: c.textTertiary }}>Add a server first, then add its databases here.</p></div>;
  if (phase === 'run') {
    return (
      <div className="flex flex-col gap-4 p-5">
        <StepList c={c} steps={[...steps, { key: 'done', status: outcome === 'ok' ? 'ok' : outcome === 'warn' ? 'warn' : outcome === 'error' ? 'error' : 'pending', detail: outcome === 'ok' ? 'Database added.' : outcome === 'warn' ? 'Added, with notes above.' : outcome === 'error' ? 'Stopped — nothing further was done.' : '' }]} />
        <div className="flex justify-end gap-2">
          {outcome === 'error' && <button onClick={() => { setPhase('form'); setOutcome(null); }} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}>Back</button>}
          <button onClick={onClose} disabled={!outcome} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: outcome ? 1 : 0.5 }}>{outcome ? 'Close' : 'Working…'}</button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4 p-5">
      <Field c={c} label="Server *" hint="Databases are discovered on the server itself — through its agent."><select value={serverId} onChange={(e) => pickServer(e.target.value)} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{servers.map((x) => <option key={x.id} value={x.id}>{x.hostname}</option>)}</select></Field>
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-medium" style={{ color: c.textSecondary }}>Databases on this server (from oratab)</span>
          <button onClick={discover} disabled={listing || noAgent} className="focusable text-[11px] px-2.5 py-1 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: listing || noAgent ? 0.5 : 1 }}>{listing ? 'Reading…' : list ? 'Refresh list' : 'Discover databases'}</button>
        </div>
        {noAgent && <p className="text-[11px]" style={{ color: c.warn }}>This server has no live agent yet — install one from the Registry first.</p>}
        {listErr && <p className="text-[11px]" style={{ color: c.crit }}>{listErr}</p>}
        {list && (list.entries || []).length === 0 && <p className="text-[11px]" style={{ color: c.textTertiary }}>oratab has no database entries.</p>}
        {list && (list.entries || []).length > 0 && (() => {
          // Batch 17: mark databases already in the registry so the operator can't double-add.
          const reg = new Set(((server && server.databases) || []).map((d) => String(d.sid || '').toLowerCase()).filter(Boolean));
          return (
          <div className="rounded-md overflow-hidden" style={{ border: `1px solid ${c.hairline}` }}>
            {list.entries.map((e) => { const sel = det && det.sid === e.sid; const added = reg.has(String(e.sid).toLowerCase()); return (
              <button key={e.sid} disabled={!!detecting || e.is_asm || added} onClick={() => pick(e)} className="focusable row-hover w-full text-left flex items-center gap-3 px-3 py-2 text-sm" style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: sel ? hexToRgba(c.signal, 0.12) : 'transparent', opacity: (e.is_asm || added) ? 0.45 : 1 }}>
                <span className="mono w-28 shrink-0">{e.sid}</span><span className="mono text-[11px] flex-1 truncate" style={{ color: c.textTertiary }}>{e.oracle_home}</span>
                {e.is_asm ? <span className="text-[10px]" style={{ color: c.textTertiary }}>ASM</span>
                  : added ? <span className="text-[10px] mono px-1.5 rounded" title="Already in the registry" style={{ backgroundColor: hexToRgba(c.signal, 0.16), color: c.signal }}>already added</span>
                  : !e.home_exists ? <span className="text-[10px] mono px-1.5 rounded" style={{ backgroundColor: hexToRgba(c.crit, 0.14), color: c.crit }}>home missing</span>
                  : <span className="text-[10px] mono px-1.5 rounded" style={{ backgroundColor: hexToRgba(e.running ? c.ok : c.warn, 0.14), color: e.running ? c.ok : c.warn }}>{e.running ? 'running' : 'not running'}</span>}
                {detecting === e.sid && <span className="text-[10px]" style={{ color: c.textTertiary }}>reading…</span>}
              </button>); })}
          </div>); })()}
        {list && <p className="text-[10px] mt-1.5" style={{ color: c.textTertiary }}>oratab can be stale — picking a database makes the agent read it directly (as sysdba) before anything is added.</p>}
        {detErr && <p className="text-[11px] mt-2 p-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.1), color: c.crit, wordBreak: 'break-word' }}>{detErr}</p>}
        {det && (
          <div className="mt-3 grid grid-cols-3 gap-x-4 gap-y-2 p-3 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
            {[['Database', det.db_name], ['Version', det.version + (det.version_full ? ' (' + det.version_full + ')' : '')], ['Mode', det.cdb_mode], ['Role', det.role], ['Open mode', det.open_mode], ['Log mode', det.log_mode], ['Connection', connString], ['Environment from', det.env_source], ['PDBs', (det.pdbs || []).length ? det.pdbs.join(', ') : '—']].map(([l, v]) => (<div key={l}><p className="text-[10px]" style={{ color: c.textTertiary }}>{l}</p><p className="text-xs mono mt-0.5" style={{ wordBreak: 'break-word' }}>{v || '—'}</p></div>))}
          </div>)}
        {det && !det.connectable && (
          <div className="mt-2 p-3 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.1), border: `1px solid ${hexToRgba(c.warn, 0.3)}` }}>
            <p className="text-[11px]" style={{ color: c.warn }}>The listener does not serve <span className="mono">{det.tried}</span> — common for a Data Guard standby, whose service is not named after its SID. Enter the service name the listener does serve:</p>
            <input value={service} onChange={(e) => { setService(e.target.value.replace(/[^A-Za-z0-9_.$#-]/g, '')); setTest(null); }} className="text-sm px-3 py-1.5 rounded-md w-full mono mt-2" style={inp} />
          </div>)}
        {det && standby && <p className="text-[11px] mt-2" style={{ color: c.textTertiary }}>This is a {det.role} ({det.open_mode}): it is registered, but no accounts can be created on a read-only database — they exist once created on the primary.</p>}
      </div>
      {det && (
        <div className="mt-2 flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <button onClick={() => runTest()} disabled={testing || noAgent} className="focusable text-xs px-3 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, border: '1px solid ' + c.hairline, color: c.textPrimary, opacity: testing || noAgent ? 0.5 : 1 }}>{testing ? 'Testing…' : 'Test connection'}</button>
            <span className="text-[11px]" style={{ color: c.textTertiary }}>Probes the listener with the current service — required before Add.</span>
          </div>
          {test && test.ok && (
            <div className="rounded-md px-3 py-2.5" style={{ backgroundColor: hexToRgba(c.ok, 0.1), border: '1px solid ' + hexToRgba(c.ok, 0.3) }}>
              <p className="text-xs font-medium" style={{ color: c.ok }}>Connected — this is the real database</p>
              {test.identity && <p className="text-[11px] mono mt-1" style={{ color: c.textSecondary }}>{test.identity.name || test.service} · {test.identity.type || '—'} · {test.identity.version || '—'} · {test.identity.open_mode || '—'}{test.identity.role ? ' · ' + test.identity.role : ''}</p>}
              {!test.identity && <p className="text-[11px] mono mt-1" style={{ color: c.textSecondary }}>listener serves <span className="mono">{test.service}</span> at {test.dsn}</p>}
            </div>
          )}
          {test && !test.ok && (
            <div className="rounded-md px-3 py-2.5" style={{ backgroundColor: hexToRgba(c.crit, 0.1), border: '1px solid ' + hexToRgba(c.crit, 0.3) }}>
              <p className="text-xs font-medium" style={{ color: c.crit }}>{test.kind === 'no_service' ? 'Enter a service name first' : 'Connection test failed'}</p>
              <p className="text-[11px] mt-1" style={{ color: c.textSecondary }}>{test.error || (test.kind === 'not_served' ? 'The listener does not serve this service — check the name (a standby is often served as a different service, e.g. its <span className="mono">…pri</span> name).' : 'Could not reach the listener.')}</p>
              {test.tried && <p className="text-[10px] mono mt-1" style={{ color: c.textTertiary }}>tried {test.tried}</p>}
            </div>
          )}
        </div>
      )}
      {det && !standby && <label className="flex items-center gap-2 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={monitorOnly} onChange={(e) => setMonitorOnly(e.target.checked)} style={{ accentColor: c.signal }} />Monitoring only — don't create the write account (kill session, scripts…)</label>}
      <Field c={c} label="Environment" hint="Defaults to the server's environment."><select value={environment} onChange={(e) => setEnvironment(e.target.value)} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{ENV_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}</select></Field>
      <p className="text-[11px]" style={{ color: c.textTertiary }}>Adding creates a read-only {det && !standby ? '' : ''}account{!monitorOnly ? ' and a write account' : ''} on the database. Their passwords are generated on the server and never leave it.</p>
      {environment === 'PROD' && <ProdAck c={c} checked={prodAck} onChange={setProdAck} what={'creating accounts on this database' + (monitorOnly ? '' : ' (read-only and write)')} />}
      <div className="flex justify-end gap-2 pt-1"><button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>Cancel</button><button onClick={run} disabled={(environment === 'PROD' && !prodAck) || !det || (!det.connectable && !service) || !test || !test.ok} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: (environment === 'PROD' && !prodAck) || !det || (!det.connectable && !service) || !test || !test.ok ? 0.5 : 1 }}>Add database</button></div>
    </div>
  );
}

function RemoveDatabaseModal({ c, target, onClose, onDone }) {
  const [ack, setAck] = useState(false); const [typed, setTyped] = useState(''); const [steps, setSteps] = useState(null); const [outcome, setOutcome] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { setAck(false); setTyped(''); setSteps(null); setOutcome(null); setErr(''); }, [target && target.id]);
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  async function go() {
    setErr(''); setOutcome(null);
    setSteps([{ key: 'connect', status: 'running', detail: 'asking the agent to drop the platform accounts…' }, { key: 'registry', status: 'pending' }]);
    try {
      const r = await api('/api/registry/databases/' + target.id, { method: 'DELETE' });
      setSteps(fromBackend(r.steps)); setOutcome(r.ok ? (r.steps.some((x) => x.status === 'warn') ? 'warn' : 'ok') : 'error');
      if (r.ok) await onDone();
    } catch (e) { setSteps(null); setErr(e.message); }
  }
  return (
    <Modal open={!!target} onClose={steps && !outcome ? () => {} : onClose} title={target ? 'Remove database — ' + target.name : ''} c={c} width={560}>
      <div className="p-5 flex flex-col gap-4">
        {!steps ? (<>
          <p className="text-sm" style={{ color: c.textSecondary }}>This {target && target.credManaged ? 'drops the read-only and write accounts DBOps created on the database, ' : ''}removes it from the registry together with its telemetry history and PDBs. The database itself is not touched.</p>
          {target && !target.credManaged && <p className="text-[11px]" style={{ color: c.textTertiary }}>DBOps did not create accounts on this database, so none will be dropped.</p>}
          {target && target.environment === 'PROD' && <ProdAck c={c} checked={ack} onChange={setAck} what="dropping the platform accounts and removing this database from DBOps" />}
          <Field c={c} label={'Type ' + (target ? target.name : '') + ' to confirm'}><input value={typed} onChange={(e) => setTyped(e.target.value)} className="text-sm px-3 py-1.5 rounded-md w-full mono" style={inp} /></Field>
          {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
          <div className="flex justify-end gap-2"><button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>Cancel</button><button onClick={go} disabled={!target || typed !== target.name || (target.environment === 'PROD' && !ack)} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.crit, color: '#fff', opacity: target && typed === target.name && (target.environment !== 'PROD' || ack) ? 1 : 0.5 }}>Remove</button></div>
        </>) : (<>
          <StepList c={c} steps={[...steps, { key: 'done', status: outcome === 'ok' ? 'ok' : outcome === 'warn' ? 'warn' : outcome === 'error' ? 'error' : 'pending', detail: outcome === 'ok' ? 'Removed.' : outcome === 'warn' ? 'Removed from the registry — see the notes above.' : outcome === 'error' ? 'Not removed.' : '' }]} />
          <div className="flex justify-end"><button onClick={onClose} disabled={!outcome} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: outcome ? 1 : 0.5 }}>{outcome ? 'Close' : 'Working…'}</button></div>
        </>)}
      </div>
    </Modal>
  );
}
// Remove a SERVER from the registry. Rule: only when it has no databases — the operator removes those first.
function RemoveServerModal({ c, target, onClose, onDone }) {
  const [ack, setAck] = useState(false); const [typed, setTyped] = useState(''); const [steps, setSteps] = useState(null); const [outcome, setOutcome] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { setAck(false); setTyped(''); setSteps(null); setOutcome(null); setErr(''); setBusy(false); }, [target && target.id]);
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const dbs = (target && target.databases) || []; const isProd = !!target && target.environment === 'PROD';
  const ready = !!target && typed.trim() === target.hostname && (!isProd || ack) && !busy;
  async function go() {
    setErr(''); setBusy(true);
    try {
      const r = await api('/api/registry/servers/' + target.id, { method: 'DELETE' });
      setSteps(r.steps || []); setOutcome(r.ok ? 'ok' : 'error'); if (r.ok) await onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  return (
    <Modal open={!!target} onClose={busy ? () => {} : onClose} title={target ? 'Remove server — ' + target.hostname : ''} c={c} width={560}>
      <div className="p-5 flex flex-col gap-4">
        {target && dbs.length > 0 && (<>
          <p className="text-sm" style={{ color: c.textSecondary }}>{target.hostname} still has {dbs.length} database{dbs.length === 1 ? '' : 's'} registered. Remove {dbs.length === 1 ? 'it' : 'them'} first, then remove the server.</p>
          <div className="flex flex-wrap gap-1.5">{dbs.map((n) => <span key={n} className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textPrimary }}>{n}</span>)}</div>
          <p className="text-[11px]" style={{ color: c.textTertiary }}>Use the trash icon on each database under “Registered databases” below. Removing a database drops the accounts DBOps created on it and deletes its history; the server can be removed afterwards.</p>
          <div className="flex justify-end"><button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>OK</button></div>
        </>)}
        {target && dbs.length === 0 && !steps && (<>
          <p className="text-sm" style={{ color: c.textSecondary }}>This removes {target.hostname} from the registry together with its agent credential, any install tokens, and its current-state, filesystem, telemetry and cron-inventory rows. The audit log and past notifications are kept. The server itself is not touched.</p>
          <p className="text-[11px]" style={{ color: c.textTertiary }}>The agent installed on the host keeps running until you stop it there (DBOps never connects into a server); the hub will refuse it from now on. The result tells you how to stop it.</p>
          {isProd && <ProdAck c={c} checked={ack} onChange={setAck} what="removing this server from DBOps" />}
          <Field c={c} label={`Type ${target.hostname} to confirm`}><input value={typed} onChange={(e) => setTyped(e.target.value)} className="text-sm px-3 py-1.5 rounded-md w-full mono" style={inp} /></Field>
          {err && <p className="text-xs" style={{ color: c.crit, wordBreak: 'break-word' }}>{err}</p>}
          <div className="flex justify-end gap-2"><button onClick={onClose} disabled={busy} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>Cancel</button><button onClick={go} disabled={!ready} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.crit, color: '#fff', opacity: ready ? 1 : 0.5 }}>{busy ? 'Removing…' : 'Remove server'}</button></div>
        </>)}
        {target && steps && (<>
          <RedoStepList c={c} steps={steps} />
          <div className="flex justify-end"><button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>Close</button></div>
        </>)}
      </div>
    </Modal>
  );
}
function InstallAgentModal({ c, target, onClose }) {
  const toast = useToast();
  const [res, setRes] = useState(null); const [err, setErr] = useState(''); const [copied, setCopied] = useState(false);
  const [updating, setUpdating] = useState(false); const [updResult, setUpdResult] = useState(null);
  useEffect(() => { setRes(null); setErr(''); setCopied(false); setUpdating(false); setUpdResult(null); }, [target && target.id]);
  async function gen() { setErr(''); try { setRes(await api('/api/registry/servers/' + target.id + '/generate-install', { method: 'POST' })); } catch (e) { setErr(e.message); } }
  async function copy() { if (await copyText(res.install_cmd)) { setCopied(true); setTimeout(() => setCopied(false), 1500); } }
  // One-click self-update: the RUNNING agent pulls the new package (auth by its own credential),
  // replaces its code, and restarts itself via its supervisor. No command to copy.
  async function oneClickUpdate() {
    setUpdating(true); setErr(''); setUpdResult(null);
    try {
      const j = await runAction({ server_id: target.id, action_name: 'update_agent', parameters: {} }, 90000);
      setUpdResult(j);
      if (j.status === 'COMPLETED') { toast.ok('Update applied — ' + target.hostname + ' is restarting with the new version.'); await onClose(); }
      else toast.err('Update ' + (j.status || 'failed') + ' — use the manual command below as a fallback.');
    } catch (e) { setErr(e.message); }
    setUpdating(false);
  }
  return (
    <Modal open={!!target} onClose={onClose} title={target ? (target.update ? 'Update agent — ' : 'Install agent — ') + target.hostname : ''} c={c} width={680}>
      <div className="p-5 flex flex-col gap-3">
        {target && target.update ? (<>
          <p className="text-sm" style={{ color: c.textSecondary }}>One click: the agent on this server pulls the current build from the hub (authenticated with its own credential), replaces its code, and restarts itself. Its persistence setup and credentials are kept. The default install path is <span className="mono">{res ? res.install_path : '/backup/dbops_agent'}</span>.</p>
          {updResult && updResult.status === 'COMPLETED' && (
            <div className="rounded-md px-3 py-2 text-xs" style={{ backgroundColor: hexToRgba(c.ok, 0.1), border: `1px solid ${hexToRgba(c.ok, 0.3)}`, color: c.ok }}>Update applied — the agent is restarting with the new version.</div>
          )}
          {updResult && updResult.status !== 'COMPLETED' && (
            <div className="rounded-md px-3 py-2 text-xs" style={{ backgroundColor: hexToRgba(c.crit, 0.1), border: `1px solid ${hexToRgba(c.crit, 0.3)}`, color: c.crit }}>Update {updResult.status} — use the manual command below. <details style={{ color: c.textTertiary }}><summary className="cursor-pointer">detail</summary><pre className="mono mt-1 whitespace-pre-wrap">{updResult.output || updResult.error || ''}</pre></details></div>
          )}
          {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
          <div className="flex items-center gap-2">
            <button onClick={oneClickUpdate} disabled={updating} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: updating ? 0.6 : 1 }}>{updating ? 'Updating…' : 'Update now (one click)'}</button>
            <button onClick={gen} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, border: `1px solid ${c.hairline}` }}>Manual command (fallback)</button>
          </div>
        </>) : (<p className="text-sm" style={{ color: c.textSecondary }}>First install: generates a single-use token (valid 30 minutes) and a one-line command. Run it on the server as the database OS user (oracle) — the server reaches out to the hub; nothing connects in. Default install path is <span className="mono">/backup/dbops_agent</span> (the <span className="mono">/backup</span> directory is created automatically).</p>)}
        {res && (<>
          <p className="text-[11px]" style={{ color: c.warn }}>{res.note}</p>
          <pre className="text-xs mono whitespace-pre-wrap p-3 rounded-md break-all" style={{ backgroundColor: c.raised, color: c.textPrimary }}>{res.install_cmd}</pre>
          <p className="text-[11px]" style={{ color: c.textTertiary }}>Install path: <span className="mono">{res.install_path || '/backup/dbops_agent'}</span> · Token expires {res.token_expires_at}.</p>
          <div className="flex justify-end"><button onClick={copy} className="focusable flex items-center gap-1 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Copy size={12} />{copied ? 'Copied' : 'Copy command'}</button></div>
        </>)}
      </div>
    </Modal>
  );
}
// ===========================================================================
// Batch 14 — minimal Add Server, install card with live status, post-connect form, agent info
// ===========================================================================
const SERVER_STATE = {
  WAITING: ['Waiting for agent', 'warn'], EXPIRED: ['Link expired', 'crit'], ONLINE: ['Online', 'ok'], OFFLINE: ['Offline', 'crit'],
  REVOKED: ['Revoked', 'crit'], CONNECTING: ['Connecting', 'warn'],
};
function StateChip({ c, state }) {
  const [label, tone] = SERVER_STATE[state] || [state || '—', 'unknown'];
  const col = tone === 'ok' ? c.ok : tone === 'warn' ? c.warn : tone === 'crit' ? c.crit : c.textTertiary;
  return <span className="inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded-full" style={{ backgroundColor: hexToRgba(col, 0.13), color: col }}><StatusDot status={tone} c={c} size={6} />{label}</span>;
}
function useCountdown(iso) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  if (!iso) return null;
  const s = Math.max(0, Math.floor((new Date(iso).getTime() - now) / 1000));
  return { secs: s, text: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` };
}
function CopyBlock({ c, title, text, note }) {
  const toast = useToast();
  return (
    <div>
      <div className="flex items-center justify-between mb-1"><p className="text-xs font-medium" style={{ color: c.textSecondary }}>{title}</p>
        <button onClick={async () => { if (await copyText(text)) toast.ok('Copied'); else toast.err('Copy was blocked by the browser — select the text and copy it manually.'); }} className="focusable flex items-center gap-1 text-[11px] px-2 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Copy size={11} />Copy</button></div>
      <pre className="text-xs mono whitespace-pre-wrap break-all p-3 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>{text}</pre>
      {note && <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{note}</p>}
    </div>
  );
}

// The post-connect decision point: label (pre-filled from what the agent reported), environment, owner, tags.
function PostConnectForm({ c, serverId, onDone }) {
  const toast = useToast(); const [st, setSt] = useState(null); const [f, setF] = useState({ label: '', environment: 'RND', owner: '', tags: '' }); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  useEffect(() => {
    api(`/api/registry/servers/${serverId}/setup-state`).then((s) => {
      setSt(s);
      const placeholder = /^new-server-/.test(s.label || '');
      setF({ label: placeholder ? (s.agent.hostname || s.label) : s.label, environment: s.environment || 'RND', owner: s.owner || '', tags: s.tags || '' });
    }).catch((e) => setErr(e.message));
  }, [serverId]);
  async function save() {
    setBusy(true); setErr('');
    try { await api(`/api/registry/servers/${serverId}/setup`, { method: 'POST', body: JSON.stringify(f) }); toast.ok(`Server “${f.label}” is set up`); if (onDone) await onDone(); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  }
  if (!st && !err) return <LiveSpinner c={c} />;
  return (
    <div className="flex flex-col gap-4">
      {st && (<div className="flex flex-wrap gap-2 text-xs">{[['Hostname', st.agent.hostname], ['IP', st.agent.ip], ['OS', st.agent.os], ['Agent', st.agent.version], ['Install path', st.agent.install_dir]].map(([k, v]) => (<span key={k} className="px-2.5 py-1 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}><span style={{ color: c.textTertiary }}>{k} </span><span className="mono">{v || '—'}</span></span>))}</div>)}
      <div className="grid grid-cols-2 gap-3">
        <Field c={c} label="Label *" hint="How this server is named everywhere. Pre-filled with the hostname the agent reported."><input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
        <Field c={c} label="Environment *" hint="Decides who can see and act on it."><select value={f.environment} onChange={(e) => setF({ ...f, environment: e.target.value })} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{ENV_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}</select></Field>
        <Field c={c} label="Owner / contact" hint="Who to page if something is wrong here."><input value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
        <Field c={c} label="Tags" hint="Comma-separated."><input value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
      </div>
      {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
      <div className="flex justify-end"><button onClick={save} disabled={busy || !f.label.trim()} className="focusable text-xs px-4 py-2 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy || !f.label.trim() ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Confirm server'}</button></div>
    </div>
  );
}

// existing = { id, hostname } for a server that already exists (regenerate / re-key); null = create a new one.
function AddServerFlow({ c, open, existing, rekey, onClose, onChanged }) {
  const toast = useToast();
  const [stage, setStage] = useState('form'); const [f, setF] = useState({ label: '', environment: 'RND' });
  const [created, setCreated] = useState(null); const [cmds, setCmds] = useState(null); const [st, setSt] = useState(null);
  const [path, setPath] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const serverId = existing ? existing.id : created && created.id;
  const cd = useCountdown(cmds && cmds.token_expires_at);

  useEffect(() => {          // reset whenever it is (re)opened
    if (!open) return;
    setErr(''); setCmds(null); setSt(null); setPath(''); setCreated(null); setF({ label: '', environment: 'RND' });
    setStage(existing ? 'install' : 'form');
  }, [open, existing && existing.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {          // live status: poll the setup-state every 3 s while the card is open
    if (!open || !serverId || stage === 'form') return undefined;
    let dead = false;
    const tick = () => api(`/api/registry/servers/${serverId}/setup-state`).then((s) => { if (!dead) setSt(s); }).catch(() => {});
    tick(); const t = setInterval(tick, 3000);
    return () => { dead = true; clearInterval(t); };
  }, [open, serverId, stage]);
  useEffect(() => { if (st && st.setup_needed && stage === 'install') { setStage('setup'); if (onChanged) onChanged(); } }, [st && st.setup_needed]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function create() {
    setBusy(true); setErr('');
    try { const r = await api('/api/registry/servers/quick', { method: 'POST', body: JSON.stringify(f) }); setCreated(r.server); setCmds(r); setStage('install'); if (onChanged) await onChanged(); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  }
  async function regenerate() {
    setBusy(true); setErr('');
    try {
      if (rekey) await api(`/api/registry/servers/${serverId}/revoke`, { method: 'POST' });
      setCmds(await api(`/api/registry/servers/${serverId}/regenerate`, { method: 'POST' })); toast.ok('New package generated — the previous link no longer works');
      if (onChanged) await onChanged();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  const okPath = !path || /^\/[A-Za-z0-9_./+-]+$/.test(path);
  const overrideCmd = cmds ? cmds.override_cmd.replace('/your/path', path && okPath ? path : '/your/path') : '';
  const expired = st && (st.state === 'EXPIRED' || st.state === 'REVOKED') || (cmds && cd && cd.secs === 0 && st && st.state === 'WAITING');
  const title = stage === 'form' ? 'Add a server' : stage === 'setup' ? 'Server connected — confirm its details' : (existing ? (rekey ? 'Re-key — ' : 'Install agent — ') + existing.hostname : 'Install the agent');

  return (
    <Modal open={open} onClose={onClose} title={title} c={c} width={720}>
      <div className="p-5 flex flex-col gap-4">
        {stage === 'form' && (<>
          <p className="text-sm" style={{ color: c.textSecondary }}>Nothing is required. DBOps creates the server, gives you a one-line install command, and learns everything else (hostname, IP, OS, install path) from the agent itself once it connects.</p>
          <div className="grid grid-cols-2 gap-3">
            <Field c={c} label="Label (optional)" hint="A name for you. Leave empty — it is pre-filled from the agent’s hostname later."><input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
            <Field c={c} label="Environment" hint="Defaults to RND. You can change it in the next step."><select value={f.environment} onChange={(e) => setF({ ...f, environment: e.target.value })} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{ENV_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}</select></Field>
          </div>
          {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
          <div className="flex justify-end gap-2"><button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>Cancel</button><button onClick={create} disabled={busy} className="focusable text-xs px-4 py-2 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy ? 0.6 : 1 }}>{busy ? 'Creating…' : 'Create & get install command'}</button></div>
        </>)}

        {stage === 'install' && (<>
          <div className="flex items-center justify-between gap-3 rounded-lg px-4 py-3" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
            <div className="flex items-center gap-3"><StateChip c={c} state={st ? st.state : 'WAITING'} />
              <span className="text-xs" style={{ color: c.textSecondary }}>{st && st.state === 'ONLINE' ? 'The agent is connected.' : expired ? 'This link can no longer be used.' : 'Run the command on the server — this updates by itself.'}</span></div>
            {cmds && st && st.state === 'WAITING' && cd && <span className="text-xs mono" style={{ color: cd.secs < 120 ? c.warn : c.textSecondary }}>expires in {cd.text}</span>}
          </div>
          {!cmds ? (<>
            <p className="text-sm" style={{ color: c.textSecondary }}>{existing && existing.hostname} has no active install link. Generate a fresh one-time package (valid 30 minutes; any older unused link stops working).</p>
            {rekey && <p className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.12), color: c.warn }}>Re-key revokes the current agent credential first: the running agent stops being accepted until the new package is run.</p>}
            {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
            <div className="flex justify-end"><button onClick={regenerate} disabled={busy} className="focusable text-xs px-4 py-2 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy ? 0.6 : 1 }}>{busy ? 'Working…' : rekey ? 'Revoke & generate package' : 'Generate install command'}</button></div>
          </>) : (<>
            <CopyBlock c={c} title={`Install (default path ${cmds.default_dir})`} text={cmds.default_cmd} note="Run as the OS user that owns the databases (usually oracle). The server reaches out to the hub; nothing connects in." />
            <div>
              <div className="flex items-center gap-2 mb-2"><p className="text-xs font-medium" style={{ color: c.textSecondary }}>Different install path?</p>
                <input value={path} onChange={(e) => setPath(e.target.value.trim())} placeholder="/your/path" className="text-xs mono px-2.5 py-1 rounded-md" style={{ ...inp, width: 240, borderColor: okPath ? c.hairline : c.crit }} /></div>
              <CopyBlock c={c} title="Install into a custom directory" text={overrideCmd} note="Note the “bash -s --”: that is how arguments are passed to a script that is piped into bash." />
            </div>
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs" style={{ color: c.textTertiary }}>Server can’t curl the hub? Download the script, copy it over, and run <span className="mono">bash dbops-install-{serverId}.sh</span>.</p>
              <a href={cmds.download_url} download className="focusable text-xs px-3 py-1.5 rounded-md shrink-0" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>Download package</a>
            </div>
            {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
            {expired && (<div className="flex items-center justify-between gap-3 rounded-lg px-4 py-3" style={{ backgroundColor: hexToRgba(c.crit, 0.08), border: `1px solid ${hexToRgba(c.crit, 0.35)}` }}><p className="text-xs" style={{ color: c.textSecondary }}>The one-time link expired before the agent connected. The server is kept — generate a new package.</p><button onClick={() => { regenerate(); }} disabled={busy} className="focusable text-xs px-3 py-1.5 rounded-md shrink-0" style={{ backgroundColor: c.signal, color: c.onSignal }}>Regenerate package</button></div>)}
            <p className="text-[11px]" style={{ color: c.textTertiary }}>You can close this window: the server keeps waiting in the registry and appears as soon as its agent connects. If it is never finished, the abandoned entry (server row + token) is removed automatically after the link window.</p>
          </>)}
          {st && st.state === 'ONLINE' && st.setup_done && <div className="flex justify-end"><button onClick={onClose} className="focusable text-xs px-4 py-2 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>Done</button></div>}
        </>)}

        {stage === 'setup' && <PostConnectForm c={c} serverId={serverId} onDone={async () => { if (onChanged) await onChanged(); onClose(); }} />}
      </div>
    </Modal>
  );
}
function SetupBanner({ c, servers, onOpen }) {
  const need = servers.filter((s) => s.setupDone === false && s.agentStatus === 'VERIFIED');
  if (!need.length) return null;
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl fade-up" style={{ backgroundColor: hexToRgba(c.signal, 0.1), border: `1px solid ${hexToRgba(c.signal, 0.35)}` }}>
      <div className="flex items-center gap-3"><span style={{ color: c.signal }}><CheckCircle2 size={18} /></span><p className="text-sm">{need.length === 1 ? <>An agent just connected: <span className="mono">{need[0].agentHostname || need[0].hostname}</span>. Confirm its label and environment.</> : <>{need.length} newly connected servers need their label and environment confirmed.</>}</p></div>
      <button onClick={() => onOpen(need[0])} className="focusable text-xs px-3 py-1.5 rounded-md shrink-0" style={{ backgroundColor: c.signal, color: c.onSignal }}>Set up</button>
    </div>
  );
}

// ===========================================================================
// Batch 15 — Oracle ATP (wallet): upload, pick service, credentials, test, add. The hub connects; no agent, no OS.
// ===========================================================================
const ATP_HINT = {
  unreachable: 'The hub cannot reach the ATP endpoint — usually a network / VPC route, firewall or DNS issue. You can still add it: DBOps shows it as Unreachable until the route works.',
  auth: 'The database user cannot log in. Check the user and password (and that the account is unlocked).',
  wallet: 'The wallet could not be opened. Thin mode needs the wallet password for mTLS wallets (ewallet.pem) — enter the password you chose when downloading the wallet.',
  alias: 'That service was not found — pick another from the list.',
  other: 'The connection test failed.',
};
// Batch 17 — modern drag-and-drop wallet upload (replaces the bare file input).
function WalletDropZone({ c, onFile, busy }) {
  const [drag, setDrag] = useState(false);
  const [name, setName] = useState('');
  const inputRef = useRef(null);
  function handleFiles(files) {
    const f = files && (files[0] || files.item && files.item(0));
    if (f && f.name) { setName(f.name); onFile(f); }
  }
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={(e) => { e.preventDefault(); setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); handleFiles(e.dataTransfer.files); }}
      onClick={() => { if (!busy && inputRef.current) inputRef.current.click(); }}
      className="flex flex-col items-center justify-center gap-1.5 py-6 px-4 rounded-lg cursor-pointer transition-colors duration-150"
      style={{
        border: `2px dashed ${drag ? c.signal : c.hairline}`,
        backgroundColor: drag ? hexToRgba(c.signal, 0.08) : c.raised,
      }}
    >
      <input ref={inputRef} type="file" accept=".zip" className="hidden" onChange={(e) => { handleFiles(e.target.files); e.target.value = ''; }} />
      <CloudUpload size={22} style={{ color: drag ? c.signal : c.textTertiary }} />
      <p className="text-sm" style={{ color: c.textSecondary }}>{drag ? 'Drop the wallet here' : (name ? <span className="mono">{name}</span> : 'Drop the wallet zip here, or click to browse')}</p>
      <p className="text-[11px]" style={{ color: c.textTertiary }}>Wallet_&lt;name&gt;.zip from the OCI console · .zip only</p>
    </div>
  );
}
function AddAtpForm({ c, onDone, onClose }) {
  const toast = useToast();
  const [stage, setStage] = useState(null); const [upBusy, setUpBusy] = useState(false);
  const [f, setF] = useState({ alias: '', user: 'ADMIN', password: '', wallet_password: '', name: '', environment: 'RND' });
  const [test, setTest] = useState(null); const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const stageRef = useRef(null); const doneRef = useRef(false);
  useEffect(() => { stageRef.current = stage && stage.stage_id; }, [stage]);
  useEffect(() => () => {      // leaving without adding: the uploaded wallet is deleted at once (the hub also sweeps after an hour)
    if (stageRef.current && !doneRef.current) fetch('/api/atp/stage/' + stageRef.current, { method: 'DELETE', credentials: 'include' }).catch(() => {});
  }, []);

  async function upload(file) {
    if (!file) return;
    setUpBusy(true); setErr(''); setTest(null);
    try {
      const r = await fetch('/api/atp/wallet', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': file.name }, body: file });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setStage(d);
      const pick = d.services.find((s) => /_high$/i.test(s.alias)) || d.services[0];
      setF((p) => ({ ...p, alias: pick ? pick.alias : '' }));
    } catch (e) { setErr(e.message); setStage(null); }
    setUpBusy(false);
  }
  const body = () => ({ stage_id: stage.stage_id, alias: f.alias, user: f.user, password: f.password, wallet_password: f.wallet_password });
  async function runTest() {
    setBusy('test'); setErr(''); setTest(null);
    try { setTest(await api('/api/atp/test', { method: 'POST', body: JSON.stringify(body()) })); } catch (e) { setErr(e.message); }
    setBusy('');
  }
  async function add() {
    setBusy('add'); setErr('');
    try {
      const r = await api('/api/atp/databases', { method: 'POST', body: JSON.stringify({ ...body(), name: f.name.trim() || undefined, environment: f.environment }) });
      doneRef.current = true;
      toast.ok(r.verified ? `ATP database “${r.database.name}” added — first telemetry is on its way` : `ATP database “${r.database.name}” added, but it is not reachable yet (${(r.test && r.test.kind) || 'unverified'}).`);
      setF((p) => ({ ...p, password: '', wallet_password: '' }));
      await onDone(); onClose();
    } catch (e) { setErr(e.message); }
    setBusy('');
  }
  const ready = stage && f.alias && f.user && f.password;
  return (
    <div className="flex flex-col gap-4 p-5">
      <p className="text-sm" style={{ color: c.textSecondary }}>An Autonomous Database has no server and no agent: the DBOps hub connects to it directly with the wallet. Everything else (tabs, alerts, size, tablespaces) behaves like any other database.</p>
      <Field c={c} label="1 · Wallet (Wallet_&lt;name&gt;.zip)" hint="Download it from the OCI console (Database connection). It is stored on the hub only, never shown again.">
        <WalletDropZone c={c} onFile={upload} busy={upBusy} />
      </Field>
      {upBusy && <p className="text-xs" style={{ color: c.textTertiary }}>Reading the wallet…</p>}
      {stage && (<>
        <div className="flex flex-wrap gap-2 text-xs">{[['File', stage.filename], ['Services found', String(stage.services.length)], ['ewallet.pem', stage.wallet.ewallet_pem ? 'yes' : 'no'], ['cwallet.sso', stage.wallet.cwallet_sso ? 'yes' : 'no']].map(([k, v]) => (<span key={k} className="px-2.5 py-1 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}><span style={{ color: c.textTertiary }}>{k} </span><span className="mono">{v}</span></span>))}</div>
        <div className="grid grid-cols-2 gap-3">
          <Field c={c} label="2 · Service *" hint="_high = most resources, _low = least. Listed from the wallet itself."><select value={f.alias} onChange={(e) => { setF({ ...f, alias: e.target.value }); setTest(null); }} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{stage.services.map((s) => <option key={s.alias} value={s.alias}>{s.alias} — {s.host}:{s.port}</option>)}</select></Field>
          <Field c={c} label="Environment" hint="Decides who can see and act on it."><select value={f.environment} onChange={(e) => setF({ ...f, environment: e.target.value })} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{ENV_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}</select></Field>
          <Field c={c} label="3 · Database user *" hint="A read-only monitoring user is best; ADMIN works."><input value={f.user} onChange={(e) => { setF({ ...f, user: e.target.value }); setTest(null); }} autoComplete="off" className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
          <Field c={c} label="Password *" hint="Stored on the hub only; never returned to the browser."><input type="password" value={f.password} onChange={(e) => { setF({ ...f, password: e.target.value }); setTest(null); }} autoComplete="new-password" className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
          <Field c={c} label="Display name" hint="Optional — taken from the database when the test succeeds."><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
        </div>
        {test && (test.ok ? (
          <div className="rounded-lg px-4 py-3 text-xs" style={{ backgroundColor: hexToRgba(c.ok, 0.1), border: `1px solid ${hexToRgba(c.ok, 0.35)}` }}>
            <p className="font-semibold" style={{ color: c.ok }}>Connected — this is the real database</p>
            <p className="mt-1 mono" style={{ color: c.textSecondary }}>{test.identity.name} · {test.identity.type} · {test.identity.version} · {test.identity.open_mode} · {test.identity.role}</p></div>
        ) : (
          <div className="rounded-lg px-4 py-3 text-xs" style={{ backgroundColor: hexToRgba(test.kind === 'unreachable' ? c.warn : c.crit, 0.1), border: `1px solid ${hexToRgba(test.kind === 'unreachable' ? c.warn : c.crit, 0.35)}` }}>
            <p className="font-semibold" style={{ color: test.kind === 'unreachable' ? c.warn : c.crit }}>{test.kind === 'unreachable' ? 'Not reachable from the hub' : 'Test failed'}</p>
            <p className="mt-1" style={{ color: c.textSecondary }}>{ATP_HINT[test.kind] || ATP_HINT.other}</p>
            <details className="mt-1.5" style={{ color: c.textTertiary }}><summary className="cursor-pointer">technical detail</summary><p className="mono mt-1" style={{ wordBreak: 'break-word' }}>{test.message}</p></details></div>))}
      </>)}
      {err && <p className="text-xs" style={{ color: c.crit, wordBreak: 'break-word' }}>{err}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>Cancel</button>
        <button onClick={runTest} disabled={!ready || !!busy} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}`, opacity: !ready || busy ? 0.55 : 1 }}>{busy === 'test' ? 'Testing…' : 'Test connection'}</button>
        <button onClick={add} disabled={!ready || !!busy || !(test && test.ok)} className="focusable text-xs px-4 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: !ready || busy || !(test && test.ok) ? 0.55 : 1 }}>{busy === 'add' ? 'Adding…' : 'Add database'}</button>
      </div>
      {stage && !(test && test.ok) && <p className="text-[11px] text-right" style={{ color: c.textTertiary }}>Test the connection successfully to enable Add.</p>}
    </div>
  );
}
function AddDatabaseChooser({ c, servers, onDone, onErr, onClose }) {
  const [kind, setKind] = useState('local');
  return (
    <div>
      <div className="flex gap-1 mx-5 mt-4 p-1 rounded-lg w-fit" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
        {[['local', 'On a server (agent)'], ['atp', 'Oracle ATP (wallet)']].map(([k, l]) => (<button key={k} onClick={() => setKind(k)} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: kind === k ? c.surface : 'transparent', color: kind === k ? c.textPrimary : c.textSecondary }}>{l}</button>))}
      </div>
      {kind === 'local' ? <AddDatabaseForm c={c} servers={servers} onDone={onDone} onErr={onErr} onClose={onClose} /> : <AddAtpForm c={c} onDone={onDone} onClose={onClose} />}
    </div>
  );
}

function RegistryPage({ c, servers, reload, canAdmin = false, onOpenSetup }) {
  const realServers = servers.filter((s) => s.connectionMethod !== 'hub_direct');   // ATP (hub-direct) is a database, not a server
  const [err, setErr] = useState(''); const [modal, setModal] = useState(null); const [install, setInstall] = useState(null); const [rmDb, setRmDb] = useState(null); const [rmSrv, setRmSrv] = useState(null); const [flow, setFlow] = useState(null); const [pstates, setPstates] = useState({});
  const pendingIds = servers.filter((x) => x.agentStatus === 'PENDING').map((x) => x.id).join(',');
  useEffect(() => {     // WAITING vs EXPIRED for servers whose agent has not connected yet (derived on the hub from tokens + credentials)
    (pendingIds ? pendingIds.split(',') : []).forEach((id) => api(`/api/registry/servers/${id}/setup-state`).then((r) => setPstates((m) => ({ ...m, [id]: r.state }))).catch(() => {}));
  }, [pendingIds, flow]);
  return (
    <div className="flex flex-col gap-5">
      {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
      <SetupBanner c={c} servers={servers} onOpen={(x) => onOpenSetup && onOpenSetup(x)} />
      <InstallAgentModal c={c} target={install} onClose={() => { setInstall(null); reload(); }} />
      <SectionCard c={c} title={`Registered servers (${realServers.length})`} action={<div className="flex gap-2"><button onClick={() => setFlow({ existing: null })} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Plus size={13} />Add server</button><button onClick={() => setModal('database')} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Plus size={13} />Add database</button></div>}>
        {realServers.length === 0 ? <EmptyState c={c} title="No servers registered yet" subtitle="Use 'Add server' to register the first one." /> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Server', 'State', 'IP', 'OS', 'Env', 'Databases', 'Install path', 'Agent', ''].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{realServers.map((s) => { const st = s.agentStatus === 'PENDING' ? (pstates[s.id] || 'WAITING') : s.agentStatus === 'OFFLINE' ? 'OFFLINE' : s.agentStatus === 'VERIFIED' ? 'ONLINE' : null; return (
              <tr key={s.id} className="row-hover transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }}>
                <td className="px-5 py-3 mono">{s.hostname}{s.setupDone === false && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: hexToRgba(c.signal, 0.15), color: c.signal }}>needs setup</span>}{s.setupDone === false && s.agentHostname && <span className="block text-[11px]" style={{ color: c.textTertiary }}>agent says: {s.agentHostname}</span>}</td>
                <td className="px-5 py-3">{s.connectionMethod === 'hub_direct' ? <span className="text-[11px] px-2 py-0.5 rounded-full" style={{ backgroundColor: hexToRgba(c.signal, 0.13), color: c.signal }}>Cloud · hub-direct</span> : st ? <StateChip c={c} state={st} /> : <span style={{ color: c.textTertiary }}>—</span>}</td>
                <td className="px-5 py-3 mono" style={{ color: c.textSecondary }}>{s.ip || '—'}</td><td className="px-5 py-3" style={{ color: c.textSecondary }}>{s.os || '—'}</td>
                <td className="px-5 py-3"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{s.environment}</span></td>
                <td className="px-5 py-3 mono" style={{ color: c.textSecondary }}>{(s.databases || []).map((d) => d.name).join(', ') || '—'}</td>
                <td className="px-5 py-3 mono text-xs" style={{ color: c.textSecondary }} title={s.persistenceTier || ''}>{s.installPath || <span style={{ color: c.textTertiary }}>—</span>}{s.persistenceTier && <span className="block text-[10px]" style={{ color: c.textTertiary }}>{s.persistenceTier.replace('_', ' ')}</span>}</td>
                <td className="px-5 py-3"><AgentBadge c={c} agent={s.agent} /></td>
                <td className="px-5 py-3 text-right"><div className="flex gap-1.5 justify-end">
                  {s.connectionMethod === 'hub_direct' ? <span className="text-[11px]" style={{ color: c.textTertiary }}>no agent needed</span> : s.agentStatus === 'PENDING' ? (canAdmin && <button onClick={() => setFlow({ existing: { id: s.id, hostname: s.hostname }, rekey: false })} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ backgroundColor: hexToRgba(c.signal, 0.16), color: c.signal }}>Install command</button>)
                    : (<><button onClick={() => setInstall({ id: s.id, hostname: s.hostname, update: !!(s.agent && s.agent.version) })} title={s.agent && s.agent.update_available ? `Agent is ${s.agent.version} — the hub has ${s.agent.latest}` : `Agent is at the hub's latest version${s.agent.version ? ' (' + s.agent.version + ')' : ''}`} className="focusable text-[11px] px-2 py-1 rounded-md transition-colors duration-150" style={{ backgroundColor: s.agent && s.agent.update_available ? hexToRgba(c.warn, 0.16) : c.raised, color: s.agent && s.agent.update_available ? c.warn : c.textSecondary }}>{!s.agent || !s.agent.version ? 'Install agent' : (s.agent.update_available ? 'Update agent' : 'Reinstall agent')}</button>
                      {canAdmin && <button onClick={() => setFlow({ existing: { id: s.id, hostname: s.hostname }, rekey: true })} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary }} title="Revoke the agent credential and issue a new install package">Re-key</button>}</>)}
                  {canAdmin && s.connectionMethod !== 'hub_direct' && <button onClick={() => setRmSrv({ id: s.id, hostname: s.hostname, environment: s.environment, databases: (s.databases || []).map((d) => d.name) })} title="Remove server" aria-label="Remove server" className="focusable flex items-center p-1.5 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}><Trash2 size={13} /></button>}
                </div></td>
              </tr>); })}</tbody>
          </table>
        )}
      </SectionCard>
      <SectionCard c={c} title={`Registered databases (${servers.reduce((n, x) => n + (x.databases || []).length, 0)})`}>
        {servers.every((x) => !(x.databases || []).length) ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>No databases registered yet — use "Add database".</p> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Database', 'Server', 'Version', 'Mode', 'Role', 'Connection', 'Accounts', ''].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{servers.flatMap((x) => (x.databases || []).map((d) => (
              <tr key={d.id} className="row-hover" style={{ borderTop: `1px solid ${c.hairline}` }}>
                <td className="px-5 py-3 mono">{d.name}{d.dbType === 'ATP' && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: hexToRgba(c.signal, 0.15), color: c.signal }}>ATP</span>}</td><td className="px-5 py-3 mono" style={{ color: c.textSecondary }}>{x.hostname}</td>
                <td className="px-5 py-3" style={{ color: c.textSecondary }}>{d.version || '—'}</td><td className="px-5 py-3" style={{ color: c.textSecondary }}>{d.cdbMode || '—'}</td><td className="px-5 py-3" style={{ color: c.textSecondary }}>{d.role || '—'}</td>
                <td className="px-5 py-3 mono text-xs" style={{ color: c.textTertiary }}>{d.dbType === 'ATP' ? `${d.atpAlias || ''} · ${d.atpUser || ''}` : (d.connectionRef || '—')}</td>
                <td className="px-5 py-3 text-xs" style={{ color: d.credManaged || d.dbType === 'ATP' ? c.ok : c.textTertiary }}>{d.dbType === 'ATP' ? 'wallet on the hub' : d.credManaged ? 'managed by DBOps' : 'external'}</td>
                <td className="px-5 py-3 text-right"><button onClick={() => setRmDb({ id: d.id, name: d.name, credManaged: d.credManaged })} title="Remove database" aria-label="Remove database" className="focusable flex items-center p-1.5 rounded-md ml-auto" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}><Trash2 size={13} /></button></td>
              </tr>)))}</tbody></table>)}
      </SectionCard>
      <RemoveDatabaseModal c={c} target={rmDb} onClose={() => setRmDb(null)} onDone={reload} />
      <RemoveServerModal c={c} target={rmSrv} onClose={() => setRmSrv(null)} onDone={reload} />
      <AddServerFlow c={c} open={!!flow} existing={flow && flow.existing} rekey={flow && flow.rekey} onClose={() => { setFlow(null); reload(); }} onChanged={reload} />
      <Modal open={modal === 'database'} onClose={() => setModal(null)} title="Add a database" c={c} width={720}><AddDatabaseChooser c={c} servers={servers.filter((x) => x.connectionMethod !== 'hub_direct')} onDone={reload} onErr={setErr} onClose={() => setModal(null)} /></Modal>
    </div>
  );
}
const USER_TEMPLATES = [{ label: 'Viewer — all environments', role: 'readonly', env: 'ALL' }, { label: 'RnD Operator', role: 'user', env: 'RND' }, { label: 'Production Admin', role: 'admin', env: 'PROD' }, { label: 'Custom', role: '', env: '' }];
function AddUserForm({ c, onDone, onErr, onClose }) {
  const toast = useToast();
  const [template, setTemplate] = useState(USER_TEMPLATES[0]);
  const [form, setForm] = useState({ name: '', email: '', role: USER_TEMPLATES[0].role, env: USER_TEMPLATES[0].env });
  const [busy, setBusy] = useState(false); const [invite, setInvite] = useState(null);
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  function pickTemplate(t) { setTemplate(t); if (t.role) setForm((f) => ({ ...f, role: t.role, env: t.env })); }
  async function submit() { if (!form.name || !form.email) { onErr('Name and email are required'); return; } setBusy(true); onErr(''); try { const d = await api('/api/admin/users', { method: 'POST', body: JSON.stringify({ name: form.name, email: form.email, roles: [form.role], envs: [form.env] }) }); if (d.emailed) { toast.ok('Invitation emailed to ' + form.email); await onDone(); onClose(); } else if (d.inviteLink) { await onDone(); setInvite({ link: d.inviteLink, reason: d.reason }); } else { await onDone(); onClose(); } } catch (e) { onErr(e.message); } setBusy(false); }
  if (invite) return (<div className="flex flex-col gap-3 p-5"><p className="text-sm" style={{ color: c.textSecondary }}>User created, but the invitation email could not be sent{invite.reason ? ' (' + invite.reason + ')' : ''}. Share this one-time link with them yourself — it works once and expires in 72 hours.</p><div className="flex items-center gap-2 px-3 py-2 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}><span className="text-xs mono flex-1 truncate" style={{ color: c.textSecondary }}>{invite.link}</span><button onClick={() => copyText(invite.link)} className="focusable p-1 rounded-md" style={{ color: c.signal }}><Copy size={14} /></button></div><div className="flex justify-end"><button onClick={async () => { await onDone(); onClose(); }} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>Done</button></div></div>);
  return (
    <div className="flex flex-col gap-4 p-5">
      <div><p className="text-[11px] font-medium tracking-wide mb-1" style={{ color: c.textTertiary }}>START FROM A TEMPLATE</p><div className="flex flex-wrap gap-2">{USER_TEMPLATES.map((t) => (<button key={t.label} onClick={() => pickTemplate(t)} className="focusable text-xs px-2.5 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: template.label === t.label ? hexToRgba(c.signal, 0.16) : c.raised, color: template.label === t.label ? c.textPrimary : c.textSecondary, border: `1px solid ${c.hairline}` }}>{t.label}</button>))}</div></div>
      <div className="grid grid-cols-2 gap-3">
        <Field c={c} label="Name"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
        <Field c={c} label="Email"><input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="text-sm px-3 py-1.5 rounded-md w-full" style={inp} /></Field>
        <Field c={c} label="Role" hint="What actions they can trigger."><select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{roleCols.map((r) => <option key={r} value={r}>{r}</option>)}</select></Field>
        <Field c={c} label="Scope" hint="Which servers/databases those actions apply to."><select value={form.env} onChange={(e) => setForm({ ...form, env: e.target.value })} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{ENV_CHIPS.map((r) => <option key={r} value={r}>{r}</option>)}</select></Field>
      </div>
      <p className="text-[11px]" style={{ color: c.textTertiary }}>No password is set here. The user gets an email with a one-time link to choose their own, so nobody else ever sees it.</p>
      <div className="flex justify-end gap-2 pt-1"><button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>Cancel</button><button onClick={submit} disabled={busy} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy ? 0.6 : 1 }}>{busy ? 'Sending…' : 'Create & send invite'}</button></div>
    </div>
  );
}
const roleCols = ['admin', 'user', 'readonly']; const ENV_CHIPS = ['RND', 'DEV', 'TEST', 'PROD', 'ALL'];
function AdminUsersPage({ c }) {
  const toast = useToast();
  const [users, setUsers] = useState([]); const [loading, setLoading] = useState(true); const [err, setErr] = useState(''); const [modalOpen, setModalOpen] = useState(false);
  async function load() { setLoading(true); setErr(''); try { const d = await api('/api/admin/users'); setUsers(d.users || []); } catch (e) { setErr(e.message); } setLoading(false); }
  useEffect(() => { load(); }, []);
  async function setRole(u, role) { setErr(''); try { await api(`/api/admin/users/${u.id}`, { method: 'PUT', body: JSON.stringify({ roles: [role] }) }); await load(); } catch (e) { setErr(e.message); } }
  async function toggleEnv(u, env) { setErr(''); const next = (u.envs || []).includes(env) ? (u.envs || []).filter((e) => e !== env) : [...(u.envs || []), env]; try { await api(`/api/admin/users/${u.id}`, { method: 'PUT', body: JSON.stringify({ envs: next }) }); await load(); } catch (e) { setErr(e.message); } }
  async function setStatus(u, status) { setErr(''); try { await api(`/api/admin/users/${u.id}`, { method: 'PUT', body: JSON.stringify({ status }) }); await load(); } catch (e) { setErr(e.message); } }
  async function removeUser(u) { if (!confirm(`Delete user ${u.name}?`)) return; setErr(''); try { await api(`/api/admin/users/${u.id}`, { method: 'DELETE' }); await load(); } catch (e) { setErr(e.message); } }
  async function sendResetLink(u) {
    setErr('');
    try {
      const d = await api(`/api/admin/users/${u.id}/reset-link`, { method: 'POST' });
      const what = d.purpose === 'INVITE' ? 'Invitation' : 'Password reset link';
      if (d.emailed) toast.ok(`${what} emailed to ${u.email}`);
      else if (d.inviteLink) { try { if (!(await copyText(d.inviteLink))) throw new Error('copy blocked'); toast.info(`Email not sent (${d.reason || 'unknown reason'}). The one-time link was copied to your clipboard.`); } catch (_e) { setErr(`Email not sent (${d.reason}). Link: ${d.inviteLink}`); } }
      else toast.err('Nothing was sent.');
    } catch (e) { setErr(e.message); }
  }
  return (
    <div className="flex flex-col gap-5">
      {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
      <SectionCard c={c} title="Users" action={<button onClick={() => setModalOpen(true)} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Plus size={13} />Add user</button>}>
        {loading ? <div className="px-5 py-4 text-xs" style={{ color: c.textTertiary }}>Loading…</div> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Name', 'Email', 'Role', 'Scope', 'Status', ''].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{users.map((u) => (<tr key={u.id} className="transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-5 py-3">{u.name}</td><td className="px-5 py-3 mono" style={{ color: c.textSecondary }}>{u.email || '—'}</td><td className="px-5 py-3"><select value={(u.roles || [])[0] || ''} onChange={(e) => setRole(u, e.target.value)} className="focusable text-xs px-2 py-1 rounded transition-colors duration-150" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }}>{roleCols.map((r) => <option key={r} value={r}>{r}</option>)}</select></td><td className="px-5 py-3"><div className="flex flex-wrap gap-1">{ENV_CHIPS.map((env) => (<button key={env} onClick={() => toggleEnv(u, env)} className="focusable text-[10px] mono px-1.5 py-0.5 rounded transition-colors duration-150" style={{ backgroundColor: (u.envs || []).includes(env) ? hexToRgba(c.signal, 0.18) : c.raised, border: `1px solid ${c.hairline}`, color: (u.envs || []).includes(env) ? c.textPrimary : c.textTertiary }}>{env}</button>))}</div></td><td className="px-5 py-3">{u.status === 'INVITED' ? <span className="text-xs mono px-2 py-0.5 rounded" title="Has not set a password yet" style={{ backgroundColor: hexToRgba(c.warn, 0.14), color: c.warn }}>invited</span> : <button onClick={() => setStatus(u, u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE')} className="focusable text-xs mono px-2 py-0.5 rounded transition-colors duration-150" style={{ backgroundColor: hexToRgba(u.status === 'ACTIVE' ? c.ok : c.textTertiary, 0.12), color: u.status === 'ACTIVE' ? c.ok : c.textTertiary }}>{u.status}</button>}</td><td className="px-5 py-3 text-right"><button onClick={() => sendResetLink(u)} className="focusable text-[10px] px-1.5 py-0.5 rounded mr-1 transition-colors duration-150" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textSecondary }}>{u.status === 'INVITED' ? 'resend invite' : 'reset link'}</button><button onClick={() => removeUser(u)} title="Delete user" aria-label="Delete user" className="focusable inline-flex items-center align-middle p-1 rounded transition-colors duration-150" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}><Trash2 size={12} /></button></td></tr>))}
              {users.length === 0 && <tr><td colSpan={6} className="px-5 py-4 text-xs" style={{ color: c.textTertiary }}>No users.</td></tr>}
            </tbody>
          </table>
        )}
      </SectionCard>
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Add a user" c={c} width={560}><AddUserForm c={c} onDone={load} onErr={setErr} onClose={() => setModalOpen(false)} /></Modal>
    </div>
  );
}

// ===========================================================================
// Batch 12 — fleet health (one cheap call, drives tree dots / overview / alerts), DOWN panel, PDBs tab, Overview, Alerts
// ===========================================================================
const DOWN_STATES = ['DOWN', 'UNREACHABLE', 'LISTENER_DOWN'];
const isDownState = (i) => DOWN_STATES.includes(String(i || '').toUpperCase());
function dbHealth(d) {
  if (!d) return 'unknown';
  const i = String(d.instance_status || '').toUpperCase();
  if (isDownState(i)) return 'crit';
  if (i === 'STARTING') return 'warn';
  const st = String(d.status || '').toLowerCase();
  return ['ok', 'warn', 'crit'].includes(st) ? st : 'unknown';
}
function serverHealth(x) {
  if (!x) return 'unknown';
  if (x.agent === 'OFFLINE') return 'crit';
  if (x.agent && x.agent !== 'VERIFIED') return 'unknown';
  const st = String(x.status || '').toLowerCase();
  return ['ok', 'warn', 'crit'].includes(st) ? st : 'unknown';
}
const worstOf = (list) => (list.includes('crit') ? 'crit' : list.includes('warn') ? 'warn' : list.length && list.every((x) => x === 'unknown') ? 'unknown' : list.length ? 'ok' : 'unknown');
function useFleet(tick) {
  const [f, setF] = useState({ loading: true, error: null, data: null });
  const load = useCallback(() => {
    api('/api/overview').then((d) => setF({ loading: false, error: null, data: d })).catch((e) => setF((p) => ({ loading: false, error: e.message, data: p.data })));
  }, []);
  useEffect(() => { load(); }, [tick, load]);
  useEffect(() => { const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);   // health dots never go stale, even with auto-refresh off
  return f;
}
const fmtSince = (iso) => (iso ? fmtDateTime(iso) : '—');   // date+time: DD-MM-YYYY HH:MI:SS AM
const timeOnly = (iso) => (iso ? fmtTime(iso) : '—');   // time-only: HH:MI:SS AM

// Friendly text for the raw agent/Oracle error that used to be dumped on every tab of a down database
function friendlyDbError(msg) {
  const m = String(msg || '');
  if (/ORA-01034|ORA-27101|shared memory realm|ORACLE not available/i.test(m)) return { title: 'The database instance is not running', hint: 'ORA-01034 / ORA-27101 — start the instance (Health tab → Start database), then this view loads by itself.' };
  if (/DPY-6005|timed out|ORA-12170|Errno 110|Errno 113/i.test(m)) return { title: 'The database cannot be reached from here', hint: 'Network timeout — for an ATP database check the VPC route / firewall / DNS between the hub and the ATP endpoint.' };
  if (/ORA-12541|ORA-12514|ORA-12505|ORA-12528|Connection refused/i.test(m)) return { title: 'Cannot reach the database listener', hint: 'The listener is down or the service is not registered. Check lsnrctl status on the server.' };
  if (/ORA-01017|ORA-28000|ORA-28001/i.test(m)) return { title: 'The monitoring account cannot log in', hint: 'Password wrong, locked or expired — re-provision the account from Admin → Registry.' };
  if (/ORA-00942/i.test(m)) return { title: 'The monitoring account is missing a privilege', hint: 'Run 021_ro_grants_repair.sql as SYS on this database (or re-provision it from Admin → Registry).' };
  return null;
}

function DbDownPanel({ c, db, info, canRun, isPdbCtx, isAtp = false, onDone }) {
  const toast = useToast();
  const st = String((info && info.instance_status) || '').toUpperCase();
  const [confirm, setConfirm] = useState(false); const [busy, setBusy] = useState(false); const [mode, setMode] = useState('open');
  const title = isAtp ? 'The ATP database cannot be reached' : st === 'DOWN' ? 'Instance is not running' : st === 'LISTENER_DOWN' ? 'Listener is not answering' : 'Database cannot be reached';
  const canStart = !isAtp && st === 'DOWN' && canRun && db.sid && db.serverId;
  const env = String(db.environment || '').toUpperCase();
  async function start() {
    setBusy(true);
    try {
      const j = await runAction({ server_id: db.serverId, action_name: 'startup_database', parameters: { dbsid: db.sid, mode } }, 240000);
      if (j.status === 'COMPLETED') toast.ok(`Startup finished for ${db.name}. Refreshing status…`);
      else if (!j.finished) toast.info('Startup is still running on the server — this page updates by itself when the instance is up.');
      else toast.err('Startup: ' + actionSummary(j));
    } catch (e) { toast.err(e.message); }
    setBusy(false); setConfirm(false); if (onDone) onDone();
  }
  return (
    <div className="rounded-xl fade-up" style={{ backgroundColor: hexToRgba(c.crit, 0.07), border: `1px solid ${hexToRgba(c.crit, 0.45)}`, animation: 'crit-glow 2.4s ease-in-out infinite' }}>
      <div className="p-6 flex items-start gap-5">
        <div className="shrink-0 h-12 w-12 rounded-xl flex items-center justify-center" style={{ backgroundColor: hexToRgba(c.crit, 0.16), color: c.crit }}><AlertTriangle size={24} /></div>
        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-semibold tracking-widest uppercase" style={{ color: c.crit }}>{isPdbCtx ? 'Parent CDB is down' : 'Critical'}</p>
          <h2 className="text-xl font-semibold mt-0.5">{isPdbCtx ? `${db.parentDb || 'The CDB'} — ` : ''}{title}</h2>
          <p className="text-sm mt-2" style={{ color: c.textSecondary, wordBreak: 'break-word' }}>{(info && info.status_detail) || 'No further detail was reported by the agent.'}</p>
          <div className="flex flex-wrap gap-2 mt-4 text-xs">
            {[['State', st || 'UNKNOWN'], ['Down since', info && info.down_since ? fmtSince(info.down_since) + ' (hub time)' : '—'], ['Last status update', info ? timeOnly(info.collected_at) : '—'], ['Version', (info && info.db_version) || db.version || '—'], ['Role', (info && info.db_role) || db.role || '—']].map(([k, v]) => (
              <span key={k} className="px-2.5 py-1 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}><span style={{ color: c.textTertiary }}>{k} </span><span className="mono">{v}</span></span>))}
          </div>
          {!isPdbCtx && (
            <div className="flex flex-wrap items-center gap-3 mt-5">
              {!isAtp && st === 'DOWN' && (<>
                <select value={mode} onChange={(e) => setMode(e.target.value)} className="focusable text-xs px-2.5 py-2 rounded-md" style={selStyle(c)} disabled={!canStart}>
                  <option value="open">Startup (open)</option><option value="mount">Startup mount</option><option value="nomount">Startup nomount</option></select>
                <button disabled={!canStart || busy} onClick={() => setConfirm(true)} className="focusable text-sm px-4 py-2 rounded-md font-medium" style={{ backgroundColor: canStart ? c.crit : c.raised, color: canStart ? '#fff' : c.textTertiary, opacity: busy ? 0.6 : 1 }}>{busy ? 'Starting…' : 'Start database'}</button>
                {!canStart && <span className="text-xs" style={{ color: c.textTertiary }}>{!canRun ? 'Your role cannot run actions.' : !db.sid ? 'This database has no SID in the registry.' : 'Not available.'}</span>}
              </>)}
              {isAtp && <span className="text-xs" style={{ color: c.textSecondary }}>An Autonomous Database is started and stopped in the OCI console, not from DBOps. Check the network route from the hub, the wallet and the credentials.</span>}
              {!isAtp && st !== 'DOWN' && <span className="text-xs" style={{ color: c.textSecondary }}>The instance process may still be running — check the listener (<span className="mono">lsnrctl status</span>) before starting anything.</span>}
              <button onClick={onDone} className="focusable text-xs px-3 py-2 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textSecondary }}>Check again</button>
            </div>)}
        </div>
      </div>
      <ConfirmDialog c={c} open={confirm} busy={busy} danger prod={env === 'PROD' ? db.name : null} title={`Start ${db.name}?`} confirmLabel="Start database" onCancel={() => setConfirm(false)} onConfirm={start}
        message={`This runs "STARTUP${mode === 'open' ? '' : ' ' + mode.toUpperCase()}" on ${db.hostname || 'the server'} as the oracle OS user (sqlplus / as sysdba), through the agent. It is recorded in the audit log.${env === 'PROD' ? '\n\nThis is a PRODUCTION database.' : ''}`} />
    </div>
  );
}

function SidGapBanner({ c, db, dbId, text, canAdmin, onSaved }) {
  const toast = useToast(); const [sid, setSid] = useState(db.sid || ''); const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { await api(`/api/registry/databases/${dbId}/sid`, { method: 'POST', body: JSON.stringify({ sid: sid.trim() }) }); toast.ok('SID saved — PDB discovery runs on the next database poll.'); if (onSaved) await onSaved(); }
    catch (e) { toast.err(e.message); }
    setBusy(false);
  }
  return (
    <div className="rounded-xl px-4 py-3 flex flex-wrap items-center gap-3 fade-up" style={{ backgroundColor: hexToRgba(c.warn, 0.09), border: `1px solid ${hexToRgba(c.warn, 0.4)}` }}>
      <span style={{ color: c.warn }}><AlertTriangle size={16} /></span>
      <div className="flex-1 min-w-[260px]"><p className="text-xs font-semibold" style={{ color: c.warn }}>Configuration gap — PDBs cannot be discovered</p><p className="text-xs mt-0.5" style={{ color: c.textSecondary }}>{text}</p></div>
      {canAdmin && (<div className="flex items-center gap-2"><input value={sid} onChange={(e) => setSid(e.target.value)} placeholder="ORACLE_SID (as in oratab)" className="text-xs mono px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary, width: 200 }} />
        <button disabled={busy || !sid.trim()} onClick={save} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy || !sid.trim() ? 0.6 : 1 }}>{busy ? 'Saving…' : 'Save SID'}</button></div>)}
    </div>
  );
}

// ===========================================================================
// Batch 37 — per-tab designs, part 2 (design doc §13): Data Guard flow, backup RPO + run timeline, PDB cards,
// instance memory composition, availability. Same rules as Batch 36: status keeps its meaning, magnitude = lime scale,
// categories = CAT_HUES, motion only on live data (here: the Data Guard redo flow).
// ===========================================================================
const fmtLagS = (s) => (s == null ? '—' : s < 60 ? Math.round(s) + 's' : s < 3600 ? Math.round(s / 60) + 'm' : fmtNum(s / 3600, 1) + 'h');
const lagToneS = (s) => (s == null ? 'unknown' : s >= 900 ? 'crit' : s >= 300 ? 'warn' : 'ok');   // = the Data Guard thresholds (warn 5 m · crit 15 m)
const worstTone = (...ts) => (ts.includes('crit') ? 'crit' : ts.includes('warn') ? 'warn' : ts.includes('ok') ? 'ok' : 'unknown');
const toneCol = (c, t) => (t === 'crit' ? c.crit : t === 'warn' ? c.warn : t === 'ok' ? c.ok : c.textTertiary);

// ---- Data Guard: primary → standby redo flow (live). The link animates only while transport is ACTIVE; its speed and colour follow the lag. ----
function DgTopology({ c, p, stbys }) {
  const wrap = useRef(null); const [w, setW] = useState(300);
  useEffect(() => { const el = wrap.current; if (!el) return undefined; const ro = new ResizeObserver(() => setW(el.clientWidth || 300)); ro.observe(el); setW(el.clientWidth || 300); return () => ro.disconnect(); }, []);
  const rowH = 92; const n = Math.max(1, stbys.length); const h = n * rowH; const mid = h / 2;
  const links = stbys.map((sb, i) => {
    const y = rowH * i + rowH / 2; const tt = lagToneS(sb.transport_lag_s), at = lagToneS(sb.apply_lag_s);
    const flowing = sb.transport_state === 'ACTIVE'; const tone = flowing ? worstTone(tt, at, sb.tone === 'crit' ? 'crit' : 'ok') : (/MOUNTED/i.test(String(sb.open_mode || '')) ? 'warn' : 'crit');
    return { sb, y, tone, flowing, tt, at };
  });
  const node = (title, sub, lines, tone, primary) => (
    <div className="rounded-xl px-4 py-3 min-w-0" style={{ backgroundColor: primary ? hexToRgba(c.signal, c.mode === 'light' ? 0.1 : 0.07) : c.raised, border: `1px solid ${primary ? hexToRgba(c.signal, 0.45) : tone === 'crit' ? hexToRgba(c.crit, 0.5) : tone === 'warn' ? hexToRgba(c.warn, 0.45) : c.hairline}` }}>
      <div className="flex items-center gap-2 min-w-0"><StatusDot status={primary ? 'ok' : tone} c={c} size={7} /><span className="mono text-[13px] font-semibold truncate">{title}</span></div>
      <div className="text-[10px] font-semibold tracking-wider mt-1" style={{ color: primary ? c.signal : c.textTertiary }}>{sub}</div>
      <div className="text-[11px] mono mt-1" style={{ color: c.textSecondary }}>{lines}</div>
    </div>);
  return (
    <div className="rounded-xl px-5 py-4 fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadow }}>
      <div className="flex items-center justify-between mb-3"><span className="eyebrow" style={{ color: c.textTertiary }}>Redo flow</span><span className="text-[11px]" style={{ color: c.textTertiary }}>primary → standby · moving line = redo shipping now · warn 5 m · crit 15 m</span></div>
      <div className="grid items-center gap-0" style={{ gridTemplateColumns: 'minmax(170px, 220px) minmax(120px, 1fr) minmax(190px, 260px)', minHeight: h }}>
        <div style={{ alignSelf: 'center' }}>{node(p.name || 'primary', 'PRIMARY', <>seq <span style={{ color: c.textPrimary }}>#{p.seq ?? '—'}</span>{p.protection ? ' · ' + String(p.protection).replace('MAXIMUM ', 'MAX ') : ''}</>, 'ok', true)}</div>
        <div ref={wrap} className="relative" style={{ height: h }}>
          <svg width={w} height={h} className="absolute inset-0" aria-hidden="true">
            {links.map((l, i) => { const d = `M 0 ${mid} C ${w * 0.5} ${mid}, ${w * 0.5} ${l.y}, ${w} ${l.y}`; const col = toneCol(c, l.tone); return (
              <g key={i}>
                <path d={d} fill="none" stroke={c.hairline} strokeWidth="2" />
                {l.flowing ? <path d={d} fill="none" stroke={col} strokeWidth="2.5" strokeLinecap="round" strokeDasharray="3 11" className={'dg-flow' + (l.tone === 'warn' ? ' slow' : '')} />
                  : <path d={d} fill="none" stroke={col} strokeWidth="2" strokeDasharray="2 6" opacity="0.8" />}
              </g>); })}
          </svg>
          {links.map((l, i) => (
            <span key={i} className="absolute -translate-x-1/2 -translate-y-1/2 inline-flex items-center gap-1.5 text-[10px] mono px-2 py-0.5 rounded-full whitespace-nowrap" style={{ left: '50%', top: (mid + l.y) / 2, backgroundColor: c.surface, border: `1px solid ${hexToRgba(toneCol(c, l.tone), 0.5)}`, color: toneCol(c, l.tone) }}
              title={`transport ${l.sb.transport_state || '—'} · transport lag ${fmtLagS(l.sb.transport_lag_s)} · apply lag ${fmtLagS(l.sb.apply_lag_s)}`}>
              {l.flowing ? <>⇢ {fmtLagS(l.sb.transport_lag_s)} · apply {fmtLagS(l.sb.apply_lag_s)}</> : <>{l.sb.transport_state || 'NO TRANSPORT'}</>}
            </span>))}
        </div>
        <div className="flex flex-col" style={{ height: h }}>{links.map((l, i) => (
          <div key={i} className="flex items-center" style={{ height: rowH }}>{node(l.sb.db_unique_name || l.sb.name || 'standby', [String(l.sb.role || 'STANDBY').replace('PHYSICAL ', ''), l.sb.open_mode].filter(Boolean).join(' · '),
            <>recv <span style={{ color: c.textPrimary }}>#{l.sb.received_seq ?? '—'}</span> · applied <span style={{ color: l.sb.applied_seq != null && p.seq != null && p.seq - l.sb.applied_seq > 3 ? c.warn : c.textPrimary }}>#{l.sb.applied_seq ?? '—'}</span></>, l.tone, false)}</div>))}
        </div>
      </div>
    </div>
  );
}

// ---- Backups: recovery point meter (age of the last good DB backup vs the 36 h / 72 h alert thresholds) + 14-day run timeline ----
function BackupRpo({ c, sm, jobs }) {
  const age = sm.db_ok_h; const scale = 96; const pos = age == null ? null : Math.min(100, (age / scale) * 100);
  const tone = age == null ? 'crit' : age >= 72 ? 'crit' : age >= 36 ? 'warn' : 'ok';
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (13 - i)); const k = d.getFullYear() + '-' + _pad2(d.getMonth() + 1) + '-' + _pad2(d.getDate()); return { k, d, runs: [] }; });
  const byK = Object.fromEntries(days.map((x) => [x.k, x]));
  for (const j of jobs || []) { const k = String(j.start || '').slice(0, 10); if (byK[k]) byK[k].runs.push(j); }
  const maxRuns = Math.max(1, ...days.map((x) => x.runs.length));
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      <div className="rounded-xl px-5 py-4" style={{ backgroundColor: c.surface, border: `1px solid ${tone === 'ok' ? c.hairline : hexToRgba(toneCol(c, tone), 0.45)}`, boxShadow: c.shadow }}>
        <div className="flex items-baseline justify-between"><span className="eyebrow" style={{ color: c.textTertiary }}>Recovery point</span><span className="text-[11px]" style={{ color: c.textTertiary }}>warn 36 h · crit 72 h</span></div>
        <p className="text-[26px] mono font-medium mt-1" style={{ color: toneCol(c, tone) }}>{age == null ? 'no backup' : fmtAgeH(age)}</p>
        <p className="text-xs" style={{ color: c.textTertiary }}>{age == null ? 'No successful database backup in 90 days.' : 'since the last good database backup'}</p>
        <div className="relative mt-4 h-2 rounded-full" style={{ background: `linear-gradient(90deg, ${hexToRgba(c.ok, 0.35)} 0 37.5%, ${hexToRgba(c.warn, 0.35)} 37.5% 75%, ${hexToRgba(c.crit, 0.35)} 75% 100%)` }}>
          {pos != null && <span className="absolute -top-1 h-4 w-1 rounded-full" style={{ left: `calc(${pos}% - 2px)`, backgroundColor: toneCol(c, tone), boxShadow: `0 0 0 2px ${c.surface}`, transition: 'left 700ms cubic-bezier(.2,.8,.2,1)' }} />}
        </div>
        <div className="relative h-3 text-[10px] mono mt-1.5" style={{ color: c.textTertiary }}><span className="absolute left-0">0 h</span><span className="absolute -translate-x-1/2" style={{ left: '37.5%' }}>36 h</span><span className="absolute -translate-x-1/2" style={{ left: '75%' }}>72 h</span><span className="absolute right-0">96 h+</span></div>
      </div>
      <div className="rounded-xl px-5 py-4" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadow }}>
        <div className="flex items-baseline justify-between"><span className="eyebrow" style={{ color: c.textTertiary }}>RMAN runs · last 14 days</span><span className="text-[11px]" style={{ color: c.textTertiary }}>one block per job, coloured by result</span></div>
        <div className="flex items-end gap-[3px] mt-3" style={{ height: 64 }}>{days.map((x) => (
          <div key={x.k} className="flex-1 min-w-0 flex flex-col-reverse gap-[2px] h-full" title={`${fmtDate(x.d)} · ${x.runs.length} job${x.runs.length === 1 ? '' : 's'}`}>
            {x.runs.length === 0 ? <span className="rounded-sm" style={{ height: 3, backgroundColor: c.raised }} /> : x.runs.slice(0, 8).map((r, i) => <span key={i} className="rounded-sm" title={`${r.type || ''} ${r.status || ''} · ${r.start || ''}`} style={{ height: Math.max(5, 56 / Math.min(8, maxRuns) - 2), backgroundColor: bkTone(c, r.status) }} />)}
          </div>))}</div>
        <div className="flex justify-between text-[10px] mono mt-1.5" style={{ color: c.textTertiary }}><span>{fmtDate(days[0].d).slice(0, 5)}</span><span>today</span></div>
      </div>
    </div>
  );
}

// ---- PDBs: a card per pluggable database — open state, restricted flag, size and its share of the CDB ----
function PdbCard({ c, p, totalGb, onOpenPdb, onMap }) {
  const okm = String(p.open_mode || '').startsWith('READ'); const tone = !okm ? 'warn' : p.restricted === 'YES' ? 'warn' : 'ok';
  const share = totalGb > 0 && p.size_gb != null ? Number(p.size_gb) / totalGb : null;
  return (
    <div role="button" tabIndex={0} onClick={() => p.registered_id && onOpenPdb(p.registered_id)} onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && p.registered_id) { e.preventDefault(); onOpenPdb(p.registered_id); } }}
      className={'focusable rounded-xl p-4 text-left fade-up' + (p.registered_id ? ' lift cursor-pointer' : '')} style={{ backgroundColor: c.surface, border: `1px solid ${tone === 'warn' ? hexToRgba(c.warn, 0.4) : c.hairline}`, boxShadow: c.shadow }}>
      <div className="flex items-center gap-2 min-w-0"><StatusDot status={tone} c={c} size={7} /><span className="mono text-[15px] font-semibold truncate">{p.name}</span>{onMap && <MapButton c={c} title="Show this PDB's relations" onClick={() => onMap(p)} disabled={!p.registered_id} />}<span className="ml-auto text-[11px] mono" style={{ color: c.textTertiary }}>con {p.con_id}</span></div>
      <div className="flex items-center gap-1.5 flex-wrap mt-2.5"><ToneChip c={c} tone={okm ? 'ok' : 'warn'}>{p.open_mode || '—'}</ToneChip>{p.restricted === 'YES' && <ToneChip c={c} tone="warn">RESTRICTED</ToneChip>}{!p.registered_id && <span className="text-[11px]" style={{ color: c.textTertiary }}>adding to tree…</span>}</div>
      <div className="flex items-baseline justify-between mt-4"><span className="text-[22px] mono font-medium">{p.size_gb != null ? fmtNum(p.size_gb, 1) : '—'}<span className="text-xs ml-1" style={{ color: c.textTertiary }}>GB</span></span><span className="text-[11px] mono" style={{ color: c.textTertiary }}>{share != null ? fmtNum(share * 100, 1) + '% of PDB data' : ''}</span></div>
      <div className="h-1.5 rounded-full mt-1.5 overflow-hidden" style={{ backgroundColor: c.raised }}><span className="block h-full rounded-full" style={{ width: (share != null ? Math.max(2, share * 100) : 0) + '%', backgroundColor: seqFill(c, 0.35 + 0.5 * (share || 0)), transition: 'width 700ms cubic-bezier(.2,.8,.2,1)' }} /></div>
      <div className="text-[11px] mt-3 flex items-center justify-between gap-2" style={{ color: c.textTertiary }}><span className="truncate">{p.open_since ? 'open since ' + fmtSince(p.open_since) : 'not open'}</span>{p.recovery_status && <span className="mono">{p.recovery_status}</span>}</div>
    </div>
  );
}

// ---- Instance: what the planned memory takes out of the server's RAM, against the resize procedure's limits ----
function MemPlanBar({ c, sga, pga, rc }) {
  const ram = Number(rc.ram_bytes) || 0; if (!ram) return null;
  const s = Number(sga.max || sga.target) || 0, g = Number(pga.target) || 0; const hues = CAT_HUES(c);
  const pct = (b) => Math.min(100, (b / ram) * 100); const tone = rc.level === 'crit' ? c.crit : rc.level === 'warn' ? c.warn : null;
  return (
    <div className="rounded-xl px-5 py-4" style={{ backgroundColor: c.surface, border: `1px solid ${tone ? hexToRgba(tone, 0.45) : c.hairline}`, boxShadow: c.shadow }}>
      <div className="flex items-baseline justify-between"><span className="eyebrow" style={{ color: c.textTertiary }}>Server RAM plan</span><span className="text-[11px] mono" style={{ color: tone || c.textSecondary }}>{rc.pct != null ? rc.pct + '% planned' : ''} · {fmtB(ram)} RAM</span></div>
      <div className="relative flex h-3 rounded-full overflow-hidden mt-3" style={{ backgroundColor: c.raised }}>
        <span title={`SGA ${fmtB(s)}`} style={{ width: pct(s) + '%', backgroundColor: hues[1] }} /><span title={`PGA target ${fmtB(g)}`} style={{ width: pct(g) + '%', backgroundColor: hues[0] }} />
        {[rc.warn_pct, rc.crit_pct].filter((x) => x != null).map((x, i) => <span key={i} className="absolute inset-y-0" style={{ left: x + '%', width: 1.5, backgroundColor: i ? c.crit : c.warn }} />)}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2.5 text-[11px]" style={{ color: c.textSecondary }}>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block rounded-sm" style={{ width: 8, height: 8, backgroundColor: hues[1] }} />SGA <span className="mono">{fmtB(s)}</span></span>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block rounded-sm" style={{ width: 8, height: 8, backgroundColor: hues[0] }} />PGA target <span className="mono">{fmtB(g)}</span></span>
        <span className="inline-flex items-center gap-1.5"><span className="inline-block rounded-sm" style={{ width: 8, height: 8, backgroundColor: c.raised, boxShadow: `inset 0 0 0 1px ${c.hairline}` }} />left for the OS</span>
        {rc.warn_pct != null && <span className="ml-auto" style={{ color: c.textTertiary }}>ticks: warn {rc.warn_pct}% · crit {rc.crit_pct}%</span>}
      </div>
    </div>
  );
}
function SgaComposition({ c, breakdown }) {
  const list = (breakdown || []).filter((b) => Number(b.bytes) > 0).sort((a, b) => b.bytes - a.bytes); const tot = list.reduce((a, b) => a + Number(b.bytes), 0); const hues = CAT_HUES(c);
  if (!list.length) return <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No breakdown returned.</p>;
  return (
    <div className="p-5 flex flex-col gap-4">
      <div className="flex h-4 rounded-lg overflow-hidden gap-[2px]">{list.map((b, i) => <span key={b.label} title={`${b.label} · ${fmtB(b.bytes)}`} style={{ flexGrow: Number(b.bytes), flexBasis: 0, minWidth: 3, backgroundColor: i < hues.length ? hues[i] : c.hairline }} />)}</div>
      <div className="flex flex-col gap-1.5">{list.map((b, i) => (
        <div key={b.label} className="flex items-center gap-2 text-xs"><span className="inline-block rounded-sm shrink-0" style={{ width: 9, height: 9, backgroundColor: i < hues.length ? hues[i] : c.hairline }} /><span style={{ color: c.textSecondary }}>{b.label}</span><span className="ml-auto mono">{fmtB(b.bytes)}</span><span className="mono w-12 text-right" style={{ color: c.textTertiary }}>{fmtNum((b.bytes / tot) * 100, 1)}%</span></div>))}</div>
    </div>
  );
}
// ---- Downtime: availability as the headline number ----
function AvailabilityTiles({ c, sm }) {
  const a30 = sm.downtime_min_30d != null ? Math.max(0, 1 - Number(sm.downtime_min_30d) / (30 * 1440)) * 100 : null;
  const a365 = sm.downtime_min_365d != null ? Math.max(0, 1 - Number(sm.downtime_min_365d) / (365 * 1440)) * 100 : null;
  const tile = (label, v, down) => { const tone = v == null ? null : v < 99 ? c.crit : v < 99.9 ? c.warn : null; return (
    <div className="rounded-xl px-5 py-4" style={{ backgroundColor: c.surface, border: `1px solid ${tone ? hexToRgba(tone, 0.4) : c.hairline}`, boxShadow: c.shadow }}>
      <span className="eyebrow" style={{ color: c.textTertiary }}>{label}</span>
      <p className="text-[32px] leading-tight mono font-medium mt-1" style={{ color: tone || c.textPrimary }}>{v == null ? '—' : (v >= 99.995 ? '100' : v.toFixed(v >= 99 ? 3 : 2)) + '%'}</p>
      <p className="text-xs" style={{ color: c.textTertiary }} title="Computed only from the downtime events DBOps has logged (restarts, outages it saw). Downtime before monitoring started, or while the agent was down, is not counted.">{fmtMin(down)} of logged downtime · from logged events</p>
    </div>); };
  return <div className="grid grid-cols-1 md:grid-cols-2 gap-4">{tile('Availability · 30 days', a30, sm.downtime_min_30d)}{tile('Availability · 12 months', a365, sm.downtime_min_365d)}</div>;
}

function PdbsTab({ c, pdbs, loading, onOpenPdb, cdbSizeGb, onMap }) {
  const list = (pdbs || []).filter((p) => !p.is_seed);
  const seed = (pdbs || []).find((p) => p.is_seed);
  if (loading && !pdbs) return <LiveSpinner c={c} />;
  if (!list.length) return <SectionCard c={c}><EmptyState c={c} title="No pluggable databases" subtitle="This container database has no PDBs yet. A PDB created later appears here on the next database poll (about 20 s)." /></SectionCard>;
  const totalGb = list.reduce((a, p) => a + (Number(p.size_gb) || 0), 0);
  const open = list.filter((p) => String(p.open_mode || '').startsWith('READ')).length;
  const chart = list.filter((p) => p.size_gb != null).map((p) => ({ name: p.name, gb: Number(p.size_gb) }));
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiTile c={c} label="PDBs" value={list.length} sub={seed ? 'plus PDB$SEED (template)' : ''} />
        <KpiTile c={c} label="Open" value={`${open} / ${list.length}`} sub={open < list.length ? `${list.length - open} not open` : 'all open'} tone={open < list.length ? 'warn' : undefined} />
        <KpiTile c={c} label="PDB data" value={fmtNum(totalGb, 1) + ' GB'} sub="sum of the PDBs" />
        <KpiTile c={c} label="Whole CDB" value={cdbSizeGb != null ? fmtNum(cdbSizeGb, 1) + ' GB' : '—'} sub="root + PDBs + seed" />
      </div>
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
        {[...list].sort((x, y) => (Number(y.size_gb) || 0) - (Number(x.size_gb) || 0)).map((p) => <PdbCard key={p.name} c={c} p={p} totalGb={totalGb} onOpenPdb={onOpenPdb} onMap={onMap} />)}
      </div>
      {seed && <p className="text-[11px]" style={{ color: c.textTertiary }}>PDB$SEED ({seed.size_gb != null ? fmtNum(seed.size_gb, 2) + ' GB' : '—'}) is Oracle's template and is not listed. Cards are sorted by size; click one to open that PDB.</p>}
    </div>
  );
}

function KpiTile({ c, label, value, sub, tone, onClick }) {
  const col = tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : tone === 'ok' ? c.ok : c.textPrimary;
  return (
    <button onClick={onClick} disabled={!onClick} className={'focusable text-left rounded-xl p-4 fade-up' + (onClick ? ' lift' : '')} style={{ backgroundColor: c.surface, border: `1px solid ${tone === 'crit' ? hexToRgba(c.crit, 0.45) : c.hairline}`, boxShadow: c.shadow, cursor: onClick ? 'pointer' : 'default' }}>
      <p className="eyebrow" style={{ color: c.textTertiary }}>{label}</p>
      <p className="text-[28px] leading-tight mono font-medium mt-1.5" style={{ color: col }}>{value}</p>
      <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{sub}</p>
    </button>
  );
}
function AlertRow({ c, a, onNavigate, last }) {
  const col = a.sev === 'crit' ? c.crit : a.sev === 'warn' ? c.warn : c.textTertiary;
  const go = () => onNavigate(a.db_id ? `db-${a.db_id}` : a.server_id ? `srv-${a.server_id}` : 'alerts');
  return (
    <button onClick={go} className="focusable w-full flex items-start gap-3 px-5 py-3 text-left row-hover" style={{ borderTop: last === 0 ? 'none' : `1px solid ${c.hairline}` }}>
      <span className="mt-1.5"><StatusDot status={a.sev === 'info' ? 'unknown' : a.sev} c={c} size={8} /></span>
      <div className="flex-1 min-w-0"><p className="text-sm"><span className="mono" style={{ color: c.textPrimary }}>{dbLabel({ name: a.source, host: a.host })}</span>{a.env && <span className="text-[10px] mono ml-2 px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textTertiary }}>{a.env}</span>}</p>
        <p className="text-xs mt-0.5" style={{ color: col === c.textTertiary ? c.textSecondary : col, wordBreak: 'break-word' }}>{a.msg}</p></div>
      {a.since && <span className="text-[11px] mono shrink-0" style={{ color: c.textTertiary }}>since {fmtSince(a.since)}</span>}
    </button>
  );
}
// ===========================================================================
// OVERVIEW (Batch 34 / Quiet Signal). Same /api/overview data and navigation as before.
// Hero status line (the app's voice) → 4 KPI cards whose mini-visuals are computed from real numbers (never decorative trends)
// → Needs attention → Database inventory (search + environment filter) → Servers + size chart.
// ===========================================================================
const envLabel = (e) => { const k = String(e || '').toUpperCase(); return (ENV_META[k] && ENV_META[k].label) || k || '—'; };
function EnvChip({ c, env }) {
  const hue = envHue(c, env);
  return <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-md whitespace-nowrap" title={String(env || '').toUpperCase()} style={{ color: c.textSecondary, backgroundColor: c.raised }}><span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: hue }} />{envLabel(env)}</span>;
}
function ToneChip({ c, tone, children }) {
  const col = tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : tone === 'ok' ? c.ok : tone === 'info' ? c.info : c.textTertiary;
  return <span className="inline-flex items-center text-[11px] font-semibold tracking-wide px-2 py-0.5 rounded-md whitespace-nowrap mono" style={{ color: col, backgroundColor: hexToRgba(col, 0.1), border: `1px solid ${hexToRgba(col, 0.32)}` }}>{children}</span>;
}
function SevChip({ c, sev }) { return <ToneChip c={c} tone={sev === 'crit' ? 'crit' : sev === 'warn' ? 'warn' : 'info'}>{sev === 'crit' ? 'CRITICAL' : sev === 'warn' ? 'WARNING' : 'INFO'}</ToneChip>; }
// segmented bar: one segment per item, coloured by health — the same language as the fleet strip
function SegBar({ c, items }) {
  if (!items.length) return <div className="h-1.5 rounded-full" style={{ backgroundColor: c.hairline }} />;
  return <div className="flex gap-[2px] h-1.5">{items.map((h, i) => <span key={i} className="flex-1 rounded-full" style={{ backgroundColor: healthTint(c, h) }} />)}</div>;
}
function SplitBar({ c, parts }) {   // [{ v, color, label }]
  const tot = parts.reduce((a, p) => a + p.v, 0);
  if (!tot) return <div className="h-1.5 rounded-full" style={{ backgroundColor: hexToRgba(c.ok, 0.35) }} />;
  return <div className="flex gap-[2px] h-1.5">{parts.filter((p) => p.v > 0).map((p, i) => <span key={i} title={p.label} className="rounded-full" style={{ flexGrow: p.v, flexBasis: 0, minWidth: 4, backgroundColor: p.color }} />)}</div>;
}
function KpiCard({ c, label, icon: Icon, value, unit, foot, viz, onClick, tone }) {
  const edge = tone === 'crit' ? hexToRgba(c.crit, 0.45) : tone === 'warn' ? hexToRgba(c.warn, 0.4) : c.hairline;
  return (
    <button onClick={onClick} disabled={!onClick} className={'focusable text-left rounded-xl p-4 flex flex-col gap-3 fade-up' + (onClick ? ' lift' : '')} style={{ backgroundColor: c.surface, border: `1px solid ${edge}`, boxShadow: c.shadow, cursor: onClick ? 'pointer' : 'default', minHeight: 136 }}>
      <div className="flex items-center justify-between"><span className="eyebrow" style={{ color: c.textTertiary }}>{label}</span>{Icon && <Icon size={15} style={{ color: tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : c.textTertiary }} />}</div>
      <div className="flex items-baseline gap-1.5"><span className="text-[30px] leading-none mono font-medium tracking-tight" style={{ color: c.textPrimary }}>{value}</span>{unit && <span className="text-sm mono" style={{ color: c.textTertiary }}>{unit}</span>}</div>
      <div className="mt-auto flex flex-col gap-2">{viz}<div className="text-xs" style={{ color: c.textTertiary }}>{foot}</div></div>
    </button>
  );
}
const invType = (d) => (d.db_type === 'ATP' ? 'ATP' : d.cdb == null ? '' : d.cdb ? 'CDB' : 'Non-CDB');
const invState = (d) => (isDownState(d.instance_status) ? d.instance_status : (d.open_mode || d.instance_status || 'no data'));
function Overview({ c, fleet, onNavigate }) {
  const [envF, setEnvF] = useState(''); const [invQ, setInvQ] = useState('');
  if (fleet.loading && !fleet.data) return <LiveSpinner c={c} />;
  if (!fleet.data) return <LiveErr c={c} msg={fleet.error} />;
  const o = fleet.data; const cn = o.counts || {};
  const dbs = o.databases || [], srvs = o.servers || [];
  const down = (cn.databases || {}).down || 0, dbOk = dbs.length - down;
  const online = srvs.filter((x) => serverHealth(x) !== 'crit' && x.agent === 'VERIFIED').length, offline = srvs.length - online;
  const crit = (cn.alerts || {}).crit || 0, warn = (cn.alerts || {}).warn || 0;
  const needs = (o.alerts || []).filter((a) => a.sev !== 'info').slice(0, 8);
  if (!srvs.length) return <EmptyState c={c} title="No servers registered yet" subtitle="Start by registering your servers and databases from Admin → Registry." action={<button onClick={() => onNavigate('admin-registry')} className="focusable text-xs px-3 py-1.5 rounded-md mt-3" style={{ backgroundColor: c.signal, color: c.onSignal }}>Add your first server</button>} />;
  const pdbTotal = dbs.reduce((a, d) => a + (Number(d.pdbs) || 0), 0);
  const gb = Number(cn.total_db_gb) || dbs.reduce((a, d) => a + (Number(d.size_gb) || 0), 0);
  const big = gb >= 1024; const dataVal = big ? gb / 1024 : gb;
  const bySize = dbs.filter((d) => Number(d.size_gb) > 0).sort((a, b) => Number(b.size_gb) - Number(a.size_gb));
  const top = bySize.slice(0, 4); const rest = bySize.slice(4).reduce((a, d) => a + Number(d.size_gb), 0);
  const shades = [c.signal, hexToRgba(c.signal, 0.65), hexToRgba(c.signal, 0.42), hexToRgba(c.signal, 0.26)];
  const sizeChart = dbs.filter((d) => d.size_gb != null).map((d) => ({ name: d.name, gb: Number(d.size_gb) }));
  const envKeys = [...new Set(dbs.map((d) => String(d.env || '').toUpperCase()).filter(Boolean))].sort((a, b) => { const ia = ENV_ORDER.indexOf(a), ib = ENV_ORDER.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b); });
  const q = invQ.trim().toLowerCase();
  const inv = dbs.filter((d) => (!envF || String(d.env || '').toUpperCase() === envF) && (!q || [d.name, d.host, d.version, d.role].some((x) => String(x || '').toLowerCase().includes(q))));
  const heroTone = crit ? 'crit' : warn ? 'warn' : 'ok';
  const heroCol = heroTone === 'crit' ? c.crit : heroTone === 'warn' ? c.warn : c.ok;
  const HeroIcon = heroTone === 'ok' ? CheckCircle2 : AlertTriangle;
  const heroText = crit ? `${crit} critical${warn ? ` · ${warn} warning${warn === 1 ? '' : 's'}` : ''} need attention` : warn ? `${warn} warning${warn === 1 ? '' : 's'} to look at` : 'All systems normal';
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-4 rounded-xl px-5 py-4 fade-up" style={{ backgroundColor: heroTone === 'ok' ? c.surface : hexToRgba(heroCol, 0.06), border: `1px solid ${heroTone === 'ok' ? c.hairline : hexToRgba(heroCol, 0.35)}`, boxShadow: c.shadow }}>
        <span className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: hexToRgba(heroCol, 0.14), color: heroCol }}><HeroIcon size={20} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[20px] font-semibold tracking-tight" style={{ color: heroTone === 'ok' ? c.textPrimary : heroCol }}>{heroText}</p>
          <p className="text-[13px] mt-0.5" style={{ color: c.textSecondary }}><span className="mono">{dbs.length}</span> databases · <span className="mono">{pdbTotal}</span> PDBs · <span className="mono">{srvs.length}</span> servers · <span className="mono">{gb ? fmtNum(dataVal, 1) + (big ? ' TB' : ' GB') : '—'}</span> under management</p>
        </div>
        {heroTone !== 'ok' && <button onClick={() => onNavigate('alerts')} className="focusable shrink-0 text-xs font-medium px-3 h-8 rounded-lg" style={{ backgroundColor: heroCol, color: heroTone === 'crit' ? '#fff' : '#1A1200' }}>Review alerts →</button>}
      </div>

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard c={c} label="Databases online" icon={Database} tone={down ? 'crit' : null} onClick={() => onNavigate('servers-list')}
          value={<><CountUp value={dbOk} /><span style={{ color: c.textTertiary }}>/{dbs.length}</span></>}
          viz={<SegBar c={c} items={dbs.map((d) => dbHealth(d))} />} foot={down ? <span style={{ color: c.crit }}>{down} down — needs action</span> : 'all reachable'} />
        <KpiCard c={c} label="Servers online" icon={Server} tone={offline ? 'crit' : null} onClick={() => onNavigate('servers-list')}
          value={<><CountUp value={online} /><span style={{ color: c.textTertiary }}>/{srvs.length}</span></>}
          viz={<SegBar c={c} items={srvs.map((x) => serverHealth(x))} />} foot={offline ? <span style={{ color: c.crit }}>{offline} without a heartbeat</span> : 'all agents reporting'} />
        <KpiCard c={c} label="Active alerts" icon={Bell} tone={crit ? 'crit' : warn ? 'warn' : null} onClick={() => onNavigate('alerts')}
          value={<CountUp value={crit + warn} />}
          viz={<SplitBar c={c} parts={[{ v: crit, color: c.crit, label: `${crit} critical` }, { v: warn, color: c.warn, label: `${warn} warning` }]} />}
          foot={<span className="inline-flex items-center gap-3"><span className="inline-flex items-center gap-1.5"><span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: c.crit }} /><span className="mono">{crit}</span> critical</span><span className="inline-flex items-center gap-1.5"><span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: c.warn }} /><span className="mono">{warn}</span> warning</span></span>} />
        <KpiCard c={c} label="Data under management" icon={HardDrive}
          value={gb ? <CountUp value={dataVal} decimals={1} /> : '—'} unit={gb ? (big ? 'TB' : 'GB') : null}
          viz={<SplitBar c={c} parts={[...top.map((d, i) => ({ v: Number(d.size_gb), color: shades[i], label: `${d.name} · ${fmtNum(d.size_gb, 1)} GB` })), { v: rest, color: c.hairline, label: `others · ${fmtNum(rest, 1)} GB` }]} />}
          foot={top.length ? <>largest <span className="mono" style={{ color: c.textSecondary }}>{top[0].name}</span> · <span className="mono">{fmtNum(top[0].size_gb, 1)} GB</span></> : 'sizes appear after the first poll'} />
      </div>

      <SectionCard c={c} title="Needs attention" action={<button onClick={() => onNavigate('alerts')} className="focusable text-xs font-medium px-2.5 h-7 rounded-md row-hover" style={{ color: c.signal }}>All alerts →</button>}>
        {needs.length === 0 ? (<div className="p-6 flex items-center gap-4"><span className="h-9 w-9 rounded-xl flex items-center justify-center" style={{ backgroundColor: hexToRgba(c.ok, 0.12), color: c.ok }}><CheckCircle2 size={18} /></span><div><p className="text-sm font-medium">Nothing needs you right now</p><p className="text-xs mt-0.5" style={{ color: c.textTertiary }}>Every database is reachable and no tablespace, disk or heartbeat threshold is crossed.</p></div></div>) : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Resource', 'Host', 'Environment', 'Severity', 'Problem', 'Since'].map((h) => <th key={h} className="text-left font-medium px-5 py-2.5 whitespace-nowrap">{h}</th>)}</tr></thead>
            <tbody>{needs.map((a, i) => (
              <tr key={i} className="row-hover cursor-pointer" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => onNavigate(a.db_id ? `db-${a.db_id}` : a.server_id ? `srv-${a.server_id}` : 'alerts')}>
                <td className="px-5 py-2.5"><span className="inline-flex items-center gap-2.5"><StatusDot status={a.sev} c={c} size={7} /><span className="mono" style={{ color: c.textPrimary }}>{a.db_id ? dbLabel({ name: a.source, host: a.host }) : a.source}</span></span></td>
                <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{a.host || '—'}</td>
                <td className="px-5 py-2.5">{a.env ? <EnvChip c={c} env={a.env} /> : <span style={{ color: c.textTertiary }}>—</span>}</td>
                <td className="px-5 py-2.5"><SevChip c={c} sev={a.sev} /></td>
                <td className="px-5 py-2.5 text-[13px]" style={{ color: c.textPrimary, wordBreak: 'break-word' }}>{a.msg}</td>
                <td className="px-5 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textTertiary }}>{a.since ? fmtSince(a.since) : '—'}</td>
              </tr>))}</tbody>
          </table></div>)}
      </SectionCard>

      <SectionCard c={c} title={`Database inventory (${inv.length === dbs.length ? dbs.length : `${inv.length} of ${dbs.length}`})`}
        action={<div className="flex items-center gap-2">
          <span className="relative"><Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: c.textTertiary }} /><input value={invQ} onChange={(e) => setInvQ(e.target.value)} placeholder="Search…" aria-label="Search databases" className="text-xs pl-7 pr-2.5 h-8 rounded-lg" style={{ ...selStyle(c), width: 170 }} /></span>
          <select value={envF} onChange={(e) => setEnvF(e.target.value)} aria-label="Environment" className="text-xs px-2.5 h-8 rounded-lg" style={selStyle(c)}><option value="">All environments</option>{envKeys.map((k) => <option key={k} value={k}>{envLabel(k)}</option>)}</select>
        </div>}>
        <DataTable c={c} rows={inv} rowKey={(d) => d.id} empty="No databases match." thClass="px-4 py-2.5" cols={[
          { key: '_h', label: '', plain: true }, { key: 'name', label: 'Database' }, { key: 'type', label: 'Type', get: invType }, { key: 'role', label: 'Role' }, { key: 'version', label: 'Version' },
          { key: 'state', label: 'State', get: invState }, { key: 'size_gb', label: 'Size', type: 'num' }, { key: 'uptime', label: 'Uptime' }, { key: 'host', label: 'Host' }, { key: 'env', label: 'Environment', get: (d) => envLabel(d.env) }]}
          renderRow={(d) => { const h = dbHealth(d); return (
            <tr className="row-hover cursor-pointer" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => onNavigate(`db-${d.id}`)}>
              <td className="px-4 py-2.5"><StatusDot status={h} c={c} size={7} /></td>
              <td className="px-4 py-2.5 mono">{dbLabel({ name: d.name, host: d.host })}</td>
              <td className="px-4 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textSecondary }}>{d.db_type === 'ATP' ? 'ATP' : d.cdb == null ? '—' : d.cdb ? `CDB · ${d.pdbs == null ? '?' : d.pdbs} PDB` : 'Non-CDB'}</td>
              <td className="px-4 py-2.5 text-xs" style={{ color: c.textSecondary }}>{d.role || '—'}</td>
              <td className="px-4 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{d.version || '—'}</td>
              <td className="px-4 py-2.5"><ToneChip c={c} tone={h}>{invState(d)}</ToneChip></td>
              <td className="px-4 py-2.5 mono text-right whitespace-nowrap">{d.size_gb != null ? fmtNum(d.size_gb, 1) + ' GB' : '—'}</td>
              <td className="px-4 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textSecondary }}>{d.uptime || '—'}</td>
              <td className="px-4 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{d.host}</td>
              <td className="px-4 py-2.5">{d.env ? <EnvChip c={c} env={d.env} /> : <span style={{ color: c.textTertiary }}>—</span>}</td>
            </tr>); }} />
      </SectionCard>

      <div className="grid grid-cols-1 2xl:grid-cols-2 gap-5">
        <SectionCard c={c} title={`Servers (${srvs.length})`}>
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['', 'Host', 'OS', 'CPU', 'Memory', 'Disk'].map((h) => <th key={h} className="text-left font-medium px-5 py-2.5">{h}</th>)}</tr></thead>
            <tbody>{srvs.map((x) => { const dk = Math.max(Number(x.disk_root) || 0, Number(x.disk_u01) || 0); const live = x.agent === 'VERIFIED' && x.cpu != null; return (
              <tr key={x.id} className="row-hover cursor-pointer" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => onNavigate(`srv-${x.id}`)}>
                <td className="px-5 py-2.5"><StatusDot status={serverHealth(x)} c={c} size={7} /></td><td className="px-5 py-2.5 mono">{x.hostname}</td><td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary }}>{x.os || '—'}</td>
                {[x.cpu, x.mem, dk || null].map((v, i) => <td key={i} className="px-5 py-2.5" style={{ width: 110 }}>{live && v != null ? (<div className="flex items-center gap-2"><span className="mono text-xs w-9">{Math.round(v)}%</span><Bar1 pct={Number(v)} c={c} /></div>) : <span style={{ color: c.textTertiary }}>—</span>}</td>)}
              </tr>); })}</tbody></table>
        </SectionCard>
        <SectionCard c={c} title="Database size (GB)">
          {sizeChart.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Sizes appear after the first database poll.</p> : (
            <div className="p-4" style={{ height: Math.max(150, sizeChart.length * 34 + 40) }}><ResponsiveContainer width="100%" height="100%"><BarChart data={sizeChart} layout="vertical" margin={{ left: 10, right: 20 }}>
              <XAxis type="number" stroke={c.textTertiary} fontSize={11} tickLine={false} axisLine={{ stroke: c.hairline }} /><YAxis type="category" dataKey="name" stroke={c.textTertiary} fontSize={11} width={96} tickLine={false} axisLine={false} />
              <Tooltip cursor={{ fill: hexToRgba(c.signal, 0.08) }} contentStyle={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, borderRadius: 10, fontSize: 12, boxShadow: c.shadowPop }} formatter={(v) => [v + ' GB', 'size']} />
              <Bar dataKey="gb" radius={[0, 5, 5, 0]} maxBarSize={18}>{sizeChart.map((e, i) => <Cell key={i} fill={hexToRgba(c.signal, 0.8)} />)}</Bar></BarChart></ResponsiveContainer></div>)}
        </SectionCard>
      </div>
    </div>
  );
}
function AlertsPage({ c, onNavigate }) {
  const [st, setSt] = useState({ loading: true, error: null, alerts: [], history: [] }); const [f, setF] = useState('all');
  const load = useCallback(() => { api('/api/alerts').then((d) => setSt({ loading: false, error: null, alerts: d.alerts || [], history: d.history || [] })).catch((e) => setSt((p) => ({ ...p, loading: false, error: e.message }))); }, []);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  if (st.loading) return <LiveSpinner c={c} />;
  if (st.error && !st.alerts.length) return <LiveErr c={c} msg={st.error} />;
  const list = st.alerts.filter((a) => f === 'all' || a.sev === f);
  const n = (s) => st.alerts.filter((a) => a.sev === s).length;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex gap-2">{[['all', `All (${st.alerts.length})`], ['crit', `Critical (${n('crit')})`], ['warn', `Warning (${n('warn')})`]].map(([k, l]) => <Chip key={k} c={c} active={f === k} onClick={() => setF(k)}>{l}</Chip>)}</div>
      <SectionCard c={c} title="Active alerts">
        {list.length === 0 ? (<div className="p-10 text-center"><span style={{ color: c.ok }}><CheckCircle2 size={34} /></span><p className="text-sm font-medium mt-3">Nothing to report</p><p className="text-xs mt-1" style={{ color: c.textTertiary }}>Alerts are evaluated live from the latest telemetry: database down/unreachable, tablespace ≥ 85 %, disk ≥ 85 %, lost heartbeat, stale collectors.</p></div>)
          : list.map((a, i) => <AlertRow key={i} c={c} a={a} onNavigate={onNavigate} last={i} />)}
      </SectionCard>
      <SectionCard c={c} title="Status history">
        {st.history.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No changes recorded yet (needs migration 020; a row is written only when a state actually changes).</p> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['When', 'What', 'From', 'To', 'Detail'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{st.history.map((t, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{fmtSince(t.at)}</td><td className="px-5 py-2.5 mono">{t.name}</td><td className="px-5 py-2.5 mono" style={{ color: c.textTertiary }}>{t.from || '—'}</td><td className="px-5 py-2.5 mono" style={{ color: ['DOWN', 'UNREACHABLE', 'LISTENER_DOWN', 'CRIT'].includes(t.to) ? c.crit : t.to === 'OK' ? c.ok : c.warn }}>{t.to}</td><td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary, wordBreak: 'break-word' }}>{t.detail || ''}</td></tr>))}</tbody></table>)}
      </SectionCard>
    </div>
  );
}

function ServersListPage({ c, servers, fleet, onNavigate }) {
  const live = {}; ((fleet && fleet.data && fleet.data.servers) || []).forEach((x) => { live[x.id] = x; });
  const diskOf = (x) => (x ? (x.disk_max != null ? x.disk_max : Math.max(x.disk_root == null ? -1 : x.disk_root, x.disk_u01 == null ? -1 : x.disk_u01)) : null);
  const rows = servers.map((s) => { const x = live[s.id]; const d = diskOf(x); return { ...s, _st: x ? (x.agent === 'OFFLINE' ? 'offline' : x.status) : 'unknown', _cpu: x ? x.cpu : null, _mem: x ? x.mem : null, _disk: d != null && d >= 0 ? d : null, _dbs: (s.databases || []).map((d2) => d2.name).join(', ') }; });
  const meter = (v) => (v == null ? <span style={{ color: c.textTertiary }}>—</span> : <div className="flex items-center gap-2"><span className="mono text-xs w-9">{v}%</span><Bar1 pct={v} c={c} /></div>);
  return (
    <SectionCard c={c} title={`All servers (${servers.length})`}>
      <DataTable c={c} rows={rows} rowKey={(s) => s.id} cols={[
        { key: '_st', label: 'State' }, { key: 'hostname', label: 'Hostname' }, { key: 'ip', label: 'IP' }, { key: 'os', label: 'OS' }, { key: 'environment', label: 'Env' },
        { key: '_oci', label: 'OCI', get: (s) => (s.isOci ? 'yes' : 'no') }, { key: '_cpu', label: 'CPU', type: 'num' }, { key: '_mem', label: 'Mem', type: 'num' },
        { key: '_dbs', label: 'Databases' }]}
        renderRow={(s) => (
          <tr className="row-hover cursor-pointer transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => onNavigate(`srv-${s.id}`)}>
            <td className="px-5 py-3"><StatusDot status={s._st} c={c} /></td>
            <td className="px-5 py-3 mono">{s.hostname}</td>
            <td className="px-5 py-3 mono" style={{ color: c.textSecondary }}>{s.ip || '—'}</td>
            <td className="px-5 py-3" style={{ color: c.textSecondary }}>{s.os || '—'}</td>
            <td className="px-5 py-3"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{s.environment}</span></td>
            <td className="px-5 py-3" style={{ color: c.textTertiary }}>{s.isOci ? 'yes' : 'no'}</td>
            <td className="px-5 py-3" style={{ width: 120 }}>{meter(s._cpu)}</td>
            <td className="px-5 py-3" style={{ width: 120 }}>{meter(s._mem)}</td>
            
            <td className="px-5 py-3 mono" style={{ color: c.textSecondary }}>{s._dbs || '—'}</td>
          </tr>)} />
    </SectionCard>
  );
}
function AgentBadge({ c, agent }) {
  if (!agent) return <span className="text-[10px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textTertiary }}>no agent</span>;
  const col = agent.status === 'VERIFIED' ? c.ok : agent.status === 'OFFLINE' ? c.crit : c.warn;
  return (<span className="inline-flex items-center gap-1.5 flex-wrap">
    <span className="text-[10px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: hexToRgba(col, 0.14), color: col }}>{agent.status || '—'}</span>
    {agent.version && <span className="text-[10px] mono" style={{ color: c.textTertiary }}>v{agent.version}</span>}
    {agent.update_available && <span className="text-[10px] mono px-1.5 py-0.5 rounded" title={'latest: ' + agent.latest} style={{ backgroundColor: hexToRgba(c.warn, 0.16), color: c.warn }}>update available</span>}
  </span>);
}
function RunScriptCard({ c, server }) {
  const [name, setName] = useState(''); const [args, setArgs] = useState(''); const [busy, setBusy] = useState(false); const [res, setRes] = useState(null);
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  async function run() {
    if (!name.trim()) return;
    setBusy(true); setRes(null);
    try {
      const params = { script_name: name.trim() }; if (args.trim()) params.args = args.trim();
      const j = await runAction({ server_id: server.id, action_name: 'execute_script', parameters: params });
      setRes({ ok: j.status === 'COMPLETED', head: actionSummary(j), out: j.output });
    } catch (e) { setRes({ ok: false, head: e.message }); }
    setBusy(false);
  }
  return (
    <SectionCard c={c} title="Run an approved script">
      <div className="p-5 flex flex-col gap-3">
        <p className="text-[11px]" style={{ color: c.textTertiary }}>Runs one script from the agent's local allow-list — anything else is rejected on the server. Every run is recorded in the audit log.</p>
        <div className="flex gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="script name, e.g. health_check.py" className="text-sm px-3 py-1.5 rounded-md flex-1 mono" style={inp} />
          <input value={args} onChange={(e) => setArgs(e.target.value)} placeholder="args (optional)" className="text-sm px-3 py-1.5 rounded-md flex-1 mono" style={inp} />
          <button onClick={run} disabled={busy || !name.trim()} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy || !name.trim() ? 0.6 : 1 }}>{busy ? 'Running…' : 'Run'}</button>
        </div>
        {res && (<div><p className="text-xs" style={{ color: res.ok ? c.ok : c.crit }}>{res.head}</p>{res.out && <pre className="text-xs mono whitespace-pre-wrap p-3 rounded-md mt-2" style={{ backgroundColor: c.raised, color: c.textSecondary, maxHeight: 260, overflow: 'auto' }}>{res.out}</pre>}</div>)}
      </div>
    </SectionCard>
  );
}
function ServerDetail({ server, c, canRun = false, canAdmin = false, onRegistryChanged, onNavigate }) {
  const [flow, setFlow] = useState(null);
  const [cur, setCur] = useState(null);
  const isCloud = server.connectionMethod === 'hub_direct';
  useEffect(() => { if (!server.id) return; api('/api/cur/server?id=' + server.id).then((r) => setCur(r.server)).catch(() => setCur(null)); }, [server.id, server.hostname]);
  const live = cur || null;
  const dbs = server.databases || [];

  // ---- Cloud / ATP (hub-direct) server: no agent, no OS metrics, no script run ----
  if (isCloud) {
    return (
      <div className="flex flex-col gap-5">
        <div className="rounded-lg p-5 transition-colors duration-150" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}><div className="flex items-center gap-3"><StatusDot status={live ? live.status : 'unknown'} c={c} size={10} /><h1 className="text-xl font-medium mono">{server.hostname}</h1><span className="text-xs px-2 py-0.5 rounded mono" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{server.environment}</span><span className="text-[11px] px-2 py-0.5 rounded-full" style={{ backgroundColor: hexToRgba(c.signal, 0.13), color: c.signal }}>Cloud · hub-direct</span></div><p className="text-sm mt-1" style={{ color: c.textSecondary }}>OS: <span className="mono">{server.os || '—'}</span> · Access: <span className="mono">hub → wallet (mTLS)</span> · No agent, no OS access</p></div>
        <SectionCard c={c} title="Connection">
          <div className="p-5 grid grid-cols-4 gap-6">{[['Access', 'hub → ATP via wallet (no agent)'], ['OS', server.os], ['State', live ? live.status : '—'], ['Last collected', live && live.collected_at ? live.collected_at : '—']].map(([k, v]) => (<div key={k}><p className="text-xs" style={{ color: c.textTertiary }}>{k}</p><p className="text-sm mono mt-1" style={{ wordBreak: 'break-all' }}>{v || '—'}</p></div>))}</div>
        </SectionCard>
        {live && (live.cpu_pct != null || live.mem_used_pct != null) ? (
          <SectionCard c={c} title={"Resources (collected " + (live.collected_at || '') + ")"}><div className="p-5 grid grid-cols-3 gap-6">{[{ l: 'CPU', v: live.cpu_pct }, { l: 'Memory', v: live.mem_used_pct }].filter((m) => m.v != null).map((m) => (<div key={m.l}><div className="flex items-baseline justify-between"><p className="text-xs" style={{ color: c.textTertiary }}>{m.l}</p><p className="text-sm mono">{m.v}%</p></div><div className="mt-2"><Bar1 pct={m.v} c={c} /></div></div>))}</div></SectionCard>
        ) : null}
        <SectionCard c={c} title="Databases on this server">{dbs.length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>No databases registered.</p> : (<table className="w-full text-sm"><tbody>{dbs.map((db) => (<tr key={db.id} className="row-hover cursor-pointer transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => onNavigate && onNavigate('db-' + db.id)} title={'Open ' + db.name + ' (host)'}><td className="px-5 py-2.5 mono">{db.name}{db.dbType === 'ATP' && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: hexToRgba(c.signal, 0.15), color: c.signal }}>ATP</span>}</td><td className="px-5 py-2.5" style={{ color: c.textSecondary }}>{db.atpAlias || db.version || '—'} · {db.atpUser ? 'user ' + db.atpUser : (db.cdbMode || '—')}</td><td className="px-5 py-2.5" style={{ color: c.textSecondary }}>{db.role || '—'}</td></tr>))}</tbody></table>)}</SectionCard>
        <div className="rounded-lg p-4 text-sm transition-colors duration-150" style={{ backgroundColor: hexToRgba(c.signal, 0.07), border: `1px solid ${hexToRgba(c.signal, 0.25)}` }}><p className="text-xs font-medium" style={{ color: c.signal }}>No host telemetry for cloud databases</p><p className="mt-1" style={{ color: c.textTertiary }}>ATP databases are connected through the wallet. DBOps collects database metrics — CPU, memory and storage are reported by the database itself, not by an agent.</p></div>
      </div>
    );
  }

  // ---- Normal (agent) server ----
  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-lg p-5 transition-colors duration-150" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}><div className="flex items-center gap-3"><StatusDot status={live ? live.status : 'unknown'} c={c} size={10} /><h1 className="text-xl font-medium mono">{server.hostname}</h1><span className="text-xs px-2 py-0.5 rounded mono" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{server.environment}</span><AgentBadge c={c} agent={server.agent} /></div><p className="text-sm mt-1" style={{ color: c.textSecondary }}>IP: <span className="mono">{server.ip || '—'}</span> · OS: <span className="mono">{server.os || '—'}</span> · OCI: <span className="mono">{server.isOci ? 'yes' : 'no'}</span></p></div>
      <SectionCard c={c} title="Agent" action={canAdmin && <div className="flex gap-2"><button onClick={() => setFlow({ existing: { id: server.id, hostname: server.hostname }, rekey: false })} className="focusable text-[11px] px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary }}>Install command</button><button onClick={() => setFlow({ existing: { id: server.id, hostname: server.hostname }, rekey: true })} className="focusable text-[11px] px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary }}>Re-key</button></div>}>
        <div className="p-5 grid grid-cols-4 gap-6">{[['State', server.agentStatus === 'VERIFIED' ? 'Online' : server.agentStatus === 'OFFLINE' ? 'Offline' : 'Waiting for agent'], ['Version', server.agent && server.agent.version], ['Install path (AGENT_HOME)', server.installPath], ['Persistence', server.persistenceTier && server.persistenceTier.replace('_', ' ')], ['Reported hostname', server.agentHostname], ['IP', server.ip], ['OS', server.os]].map(([k, v]) => (<div key={k}><p className="text-xs" style={{ color: c.textTertiary }}>{k}</p><p className="text-sm mono mt-1" style={{ wordBreak: 'break-all' }}>{v || '—'}</p></div>))}</div>
      </SectionCard>
      <AddServerFlow c={c} open={!!flow} existing={flow && flow.existing} rekey={flow && flow.rekey} onClose={() => { setFlow(null); if (onRegistryChanged) onRegistryChanged(); }} onChanged={onRegistryChanged} />
      {live ? (<>
        <SectionCard c={c} title={"Resources (collected " + (live.collected_at || '') + ")"}><div className="p-5 grid grid-cols-3 gap-6">{[{ l: 'CPU', v: live.cpu_pct }, { l: 'Memory', v: live.mem_used_pct }].map((m) => (<div key={m.l}><div className="flex items-baseline justify-between"><p className="text-xs" style={{ color: c.textTertiary }}>{m.l}</p><p className="text-sm mono">{m.v}%</p></div><div className="mt-2"><Bar1 pct={m.v} c={c} /></div></div>))}</div><div className="px-5 pb-5 flex gap-8 text-sm" style={{ color: c.textSecondary }}><span>Uptime: <span className="mono" style={{ color: c.textPrimary }}>{live.uptime || '—'}</span></span></div></SectionCard>
        <SectionCard c={c} title={'Filesystems' + (live.filesystems && live.filesystems.length ? ' (' + live.filesystems.length + ' mounted partitions)' : '')}>
          {live.filesystems && live.filesystems.length ? (
            <DataTable c={c} rows={live.filesystems} rowKey={(f) => f.mount} empty="No partitions match." cols={[
              { key: 'mount', label: 'Mount point' }, { key: 'device', label: 'Device' }, { key: 'fstype', label: 'Type' },
              { key: 'size_gb', label: 'Size GB', type: 'num' }, { key: 'used_gb', label: 'Used GB', type: 'num' }, { key: 'pct', label: 'Used %', type: 'num' }]}
              renderRow={(f) => (<tr className="row-hover" style={{ borderTop: `1px solid ${c.hairline}` }}>
                <td className="px-5 py-2.5 mono">{f.mount}</td><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{f.device || '—'}</td>
                <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{f.fstype || '—'}</td>
                <td className="px-5 py-2.5 text-right mono">{fmtNum(f.size_gb, 1)}</td><td className="px-5 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.used_gb, 1)}</td>
                <td className="px-5 py-2.5" style={{ width: 190 }}><div className="flex items-center gap-2"><span className="mono text-xs w-10 text-right">{f.pct}%</span><Bar1 pct={f.pct} c={c} /></div></td></tr>)} />
          ) : (
            <div className="p-5 flex flex-col gap-3">{[{ m: '/', pct: live.disk_root_pct }, { m: '/u01', pct: live.disk_u01_pct }].filter((d) => d.pct != null).map((d) => (<div key={d.m}><div className="flex items-baseline justify-between"><p className="text-xs mono" style={{ color: c.textSecondary }}>{d.m}</p><p className="text-xs mono">{d.pct}%</p></div><div className="mt-1.5"><Bar1 pct={d.pct} c={c} /></div></div>))}
              <p className="text-[11px]" style={{ color: c.textTertiary }}>This agent reports only / and /u01. Update the agent (1.7.0+) to list every partition.</p></div>
          )}
        </SectionCard>
      </>) : <EmptyState c={c} title="Telemetry not yet collected" subtitle="Run the collector to populate this server's live metrics." />}
      <SectionCard c={c} title="Databases on this server">{dbs.length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>No databases registered.</p> : (<table className="w-full text-sm"><tbody>{dbs.map((db) => (<tr key={db.id} className="row-hover cursor-pointer transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => onNavigate && onNavigate('db-' + db.id)} title={'Open ' + db.name + ' (host)'}><td className="px-5 py-2.5 mono">{db.name}</td><td className="px-5 py-2.5" style={{ color: c.textSecondary }}>{db.version || '—'} · {db.cdbMode || '—'}</td><td className="px-5 py-2.5" style={{ color: c.textSecondary }}>{db.role || '—'}</td></tr>))}</tbody></table>)}</SectionCard>
      {canRun && <RunScriptCard c={c} server={server} />}
    </div>
  );
}
// ---- Objects / Users tabs (shared demo dataset; see file header note) ----
const LIVE_BY_TAB = { health: ['health'], tablespaces: ['tablespaces'], sessions: ['sessions'], objects: ['objects'], users: ['users', 'profiles'], fragmentation: ['fragmentation'], dataguard: ['dataguard'], archivelog: ['archivelog'], redo: ['redo'], backups: ['backups'], instance: ['instance'], parameters: ['parameters'] };
const LIVE_INIT = { loading: true, refreshing: false, error: null, data: null };
// 28C — last successful read per database + container + kind, kept for this browser session only (memory, cleared on sign-out). Opening a tab again shows
// it at once and refreshes behind it; entries older than the TTL are ignored so an old picture is never presented as current.
const LIVE_CACHE = new Map(); const LIVE_CACHE_TTL = 15 * 60 * 1000;
const liveKey = (dbId, pdbId, kind) => dbId + '|' + (pdbId || 0) + '|' + kind;
function liveCacheGet(dbId, pdbId, kind) { const e = LIVE_CACHE.get(liveKey(dbId, pdbId, kind)); return e && Date.now() - e.at < LIVE_CACHE_TTL ? e : null; }
// what to show the instant a database page opens: the cached reading of the tab you are on (before even the base status has arrived)
function seedLive(dbId, pdbId, tab) {
  const m = {};
  (LIVE_BY_TAB[tab] || []).forEach((k) => { if (pdbId && LIVE_ROOT_ONLY.has(k)) return; const hit = liveCacheGet(dbId, pdbId, k); if (hit) m[k] = { loading: false, refreshing: true, stale: true, at: hit.at, error: null, data: hit.data }; });
  return m;
}
function liveCachePut(dbId, pdbId, kind, data) { LIVE_CACHE.set(liveKey(dbId, pdbId, kind), { data, at: Date.now() }); if (LIVE_CACHE.size > 120) LIVE_CACHE.delete(LIVE_CACHE.keys().next().value); }
const LIVE_ROOT_ONLY = new Set(['archivelog', 'redo', 'backups', 'instance', 'parameters']);
function useDbDetail(dbId, tab, tick, pdbId, pausedRef) {
  const [state, setState] = useState({ loading: true, error: null, data: {} });
  const [ts, setTs] = useState({ loading: true, error: null, rows: [] });
  const [live, setLive] = useState(() => seedLive(dbId, pdbId, tab));           // kind -> {loading, refreshing, stale, at, error, data}
  const [pc, setPc] = useState({ loading: true, list: null });   // PDB inventory from telemetry (CUR_PDB_STATUS)
  const tabRef = useRef(tab); tabRef.current = tab;

  // Live reads are agent-routed jobs scoped to THIS database_id, so they are fetched only
  // for the tab you are looking at (not six at once) and keep showing old data while refreshing.
  const loadKind = useCallback((kind, fresh) => {
    if (dbId == null || (pausedRef && pausedRef.current)) return;      // a DOWN database answers nothing — don't queue doomed jobs
    if (pdbId && LIVE_ROOT_ONLY.has(kind)) return;                     // instance-level reads do not exist for a PDB
    setLive((m) => {
      const hit = !(m[kind] && m[kind].data) ? liveCacheGet(dbId, pdbId, kind) : null;                    // nothing on screen yet -> seed from the cache
      const prev = hit ? { data: hit.data, at: hit.at, stale: true } : (m[kind] || LIVE_INIT);
      return { ...m, [kind]: { ...prev, loading: !prev.data, refreshing: !!prev.data, error: null, unavailable: prev.data ? prev.unavailable : null } };
    });
    api('/api/cur/live/' + kind + '?database_id=' + dbId + (pdbId && kind !== 'pdbs' ? '&pdb_id=' + pdbId : '') + (fresh ? '&fresh=1' : ''))
      .then((d) => { const x = d[kind]; const un = x && x.available === false && (x.state === 'not_open' || x.state === 'no_credential') ? { state: x.state, message: x.message } : null;   // 26c: calm state, never a red error
        if (!un && x) liveCachePut(dbId, pdbId, kind, x);
        setLive((m) => ({ ...m, [kind]: { loading: false, refreshing: false, stale: false, at: Date.now(), error: null, data: un ? null : x, unavailable: un } })); })
      .catch((e) => setLive((m) => ({ ...m, [kind]: { ...(m[kind] || LIVE_INIT), loading: false, refreshing: false, error: e.message, data: (m[kind] && m[kind].data) || null } })));
  }, [dbId, pdbId]);

  const loadBase = useCallback(() => {
    api('/api/cur/db?id=' + dbId).then((d) => setState({ loading: false, error: null, data: d.db || {} })).catch((e) => setState({ loading: false, error: e.message, data: {} }));
    api('/api/cur/pdbs?database_id=' + dbId).then((d) => setPc({ loading: false, list: d.pdbs || [] })).catch(() => setPc({ loading: false, list: [] }));
    api('/api/cur/tablespaces?database_id=' + dbId).then((d) => setTs({ loading: false, error: null, rows: d.tablespaces || [] })).catch((e) => setTs({ loading: false, error: e.message, rows: [] }));
  }, [dbId]);

  // switching database: drop the previous database's data, then load the base + current tab
  useEffect(() => { setLive(seedLive(dbId, pdbId, tabRef.current)); setState({ loading: true, error: null, data: {} }); setTs({ loading: true, error: null, rows: [] }); setPc({ loading: true, list: null }); loadBase(); }, [dbId, pdbId, loadBase]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (state.loading) return; (LIVE_BY_TAB[tab] || []).forEach((k) => loadKind(k)); }, [dbId, tab, loadKind, state.loading]);   // eslint-disable-line react-hooks/exhaustive-deps

  // manual refresh, after-write refresh and the auto-refresh tick all bypass the short read cache
  const reload = useCallback(() => { loadBase(); (LIVE_BY_TAB[tabRef.current] || []).forEach((k) => loadKind(k, true)); }, [loadBase, loadKind]);
  useEffect(() => { if (tick > 0) reload(); }, [tick]);   // eslint-disable-line react-hooks/exhaustive-deps
  const g = (k) => live[k] || LIVE_INIT;
  const meta = (t) => { const ks = (LIVE_BY_TAB[t] || []).map((k) => live[k]).filter(Boolean); if (!ks.length) return null; const withData = ks.filter((x) => x.data); return { refreshing: ks.some((x) => x.refreshing), stale: ks.some((x) => x.refreshing && x.stale), error: (ks.find((x) => x.error && x.data) || {}).error || null, at: withData.length ? Math.min(...withData.map((x) => x.at || Date.now())) : null }; };   // 28C
  const unav = (t) => { for (const k of (LIVE_BY_TAB[t] || [])) { const x = live[k]; if (x && x.unavailable) return x.unavailable; } return null; };   // 26c
  return { meta, unav, state, ts, sess: g('sessions'), objs: g('objects'), users: g('users'), frag: g('fragmentation'), dg: g('dataguard'), df: g('datafiles'), tsl: g('tablespaces'), health: g('health'), pdbs: g('pdbs'), arch: g('archivelog'), redo: g('redo'), backups: g('backups'), lbk: g('logicalbackups'), inst: g('instance'), prm: g('parameters'), profs: g('profiles'), pdbCur: pc, loadKind, reload };
}

// ---- action runner: trigger a named action, then poll the job until it finishes ----
// Every action is a named, catalogued job (RBAC + env-scope + audit enforced by the hub;
// the agent re-validates). Returns the final job {status, finished, output}.
async function runAction(body, timeoutMs = 90000) {
  const r = await api('/api/actions/trigger', { method: 'POST', body: JSON.stringify(body) });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((res) => setTimeout(res, 1000));
    const j = await api('/api/actions/job?id=' + r.job_id);
    if (j.finished) return j;
  }
  return { status: 'PENDING', finished: false, output: null };
}
function actionSummary(j) {
  if (!j) return '';
  if (j.status === 'COMPLETED') return 'Done.';
  if (!j.finished) return 'Still running on the agent — check the audit log for the result.';
  const first = String(j.output || '').trim().split('\n').filter(Boolean).pop() || '';
  return j.status + (first ? ': ' + first : '');
}

// small shared state helpers
// 28C — instant view: a tab that is still reading shows the SHAPE of the page (tiles, table header, rows) as shimmering placeholders instead of a blank
// canvas or a lone "Loading…". Presentational only; announced once to assistive tech.
function SkelBar({ w = '100%', h = 12, style }) { return <div className="skel" style={{ width: w, height: h, ...style }} aria-hidden="true" />; }
function SkelTiles({ c, n = 4 }) {
  return (<div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>{Array.from({ length: n }).map((_, i) => (
    <div key={i} className="rounded-lg p-4" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}><SkelBar w="45%" h={10} /><SkelBar w="60%" h={24} style={{ marginTop: 12 }} /></div>))}</div>);
}
function SkelTable({ c, rows = 6, cols = 5, title = true }) {
  const widths = ['18%', '30%', '12%', '22%', '14%', '16%'];
  return (
    <div className="rounded-lg" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
      {title && <div className="px-5 py-3" style={{ borderBottom: `1px solid ${c.hairline}` }}><SkelBar w={150} h={12} /></div>}
      <div className="px-5 py-3 flex gap-6" style={{ borderBottom: `1px solid ${c.hairline}` }}>{Array.from({ length: cols }).map((_, j) => <SkelBar key={j} w={widths[j % widths.length]} h={9} />)}</div>
      {Array.from({ length: rows }).map((_, i) => (<div key={i} className="px-5 py-3 flex gap-6" style={{ borderTop: i ? `1px solid ${c.hairline}` : 'none' }}>{Array.from({ length: cols }).map((_, j) => <SkelBar key={j} w={widths[(j + i) % widths.length]} h={11} />)}</div>))}
    </div>
  );
}
function LiveSpinner({ c, variant = 'mixed', compact }) {
  if (compact) return (<div role="status" aria-busy="true" aria-label="Loading" className="flex flex-col gap-2 py-1"><SkelBar w="80%" h={10} /><SkelBar w="60%" h={10} /><SkelBar w="70%" h={10} /></div>);
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className="flex flex-col gap-5">
      {(variant === 'mixed' || variant === 'tiles') && <SkelTiles c={c} />}
      {variant !== 'tiles' && <SkelTable c={c} rows={variant === 'table' ? 8 : 5} />}
    </div>
  );
}
// the small status line shown next to the tab bar: cached data is on screen while the fresh read runs / failed
function RefreshBadge({ c, meta }) {
  if (!meta || (!meta.refreshing && !meta.error)) return null;
  const ago = meta.at ? fmtDur(Math.max(0, Math.round((Date.now() - meta.at) / 1000))) + ' ago' : null;
  const txt = meta.error ? `Couldn't refresh — showing data from ${ago || 'earlier'}` : meta.stale ? `Showing data from ${ago || 'earlier'} · refreshing…` : 'Refreshing…';
  return (<div role="status" className="flex items-center gap-2 text-[11px]" style={{ color: meta.error ? c.warn : c.textTertiary }}><StatusDot status={meta.error ? 'warn' : 'unknown'} c={c} size={6} />{txt}</div>);
}
function LiveErr({ c, msg }) {
  const f = friendlyDbError(msg);
  if (f) return (<div className="p-12 text-center"><p className="text-sm font-medium" style={{ color: c.crit }}>{f.title}</p><p className="text-xs mt-1.5 max-w-xl mx-auto" style={{ color: c.textSecondary }}>{f.hint}</p><details className="mt-3 text-[11px]" style={{ color: c.textTertiary }}><summary className="cursor-pointer">technical detail</summary><p className="mono mt-1" style={{ wordBreak: 'break-word' }}>{msg}</p></details></div>);
  return <EmptyState c={c} icon={AlertTriangle} title="Couldn't load this view" subtitle={<span style={{ color: c.crit, wordBreak: 'break-word' }}>{msg || 'Failed to load.'}</span>} />;
}
function LiveEmpty({ c, title, subtitle }) { return <EmptyState c={c} title={title} subtitle={subtitle} />; }

// ---- Objects tab (live DBA_OBJECTS) ----
const STATUS_STYLE = (c, v) => { const bad = v && v !== 'VALID' && v !== 'OPEN'; return { backgroundColor: hexToRgba(bad ? c.crit : c.ok, 0.12), color: bad ? c.crit : c.ok }; };
function Chip({ c, active, onClick, children }) {
  return <button onClick={onClick} className="focusable text-[11px] px-2 py-1 rounded transition-colors duration-150" style={{ backgroundColor: active ? c.surface : 'transparent', color: active ? c.textPrimary : c.textTertiary }}>{children}</button>;
}
const selStyle = (c) => ({ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary });

// ===========================================================================
// DataTable — Oracle SQL Developer-style column headers on ANY table: click the header to sort
// (asc → desc → off), click the funnel to filter by text and/or pick values. Hooks live here (not in the
// callers), so tabs with early returns can use it safely. Rows are rendered by the caller (renderRow).
// ===========================================================================
const sfVal = (col, row) => (col.get ? col.get(row) : row[col.key]);
const sfText = (v) => (v == null || v === '' ? '—' : String(v));
function FilterPopover({ c, col, rows, filt, sort, anchor, onSort, onChange, onClose }) {
  const ref = useRef(null);
  const [vq, setVq] = useState('');
  useEffect(() => {
    function away(e) { if (ref.current && !ref.current.contains(e.target)) onClose(); }
    function esc(e) { if (e.key === 'Escape') onClose(); }
    document.addEventListener('mousedown', away); window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc); };
  }, [onClose]);
  const all = useMemo(() => { const m = new Map(); rows.forEach((r) => { const t = sfText(sfVal(col, r)); m.set(t, (m.get(t) || 0) + 1); }); return [...m.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true, sensitivity: 'base' })); }, [rows, col]);
  const shownVals = all.filter(([v]) => !vq || v.toLowerCase().includes(vq.toLowerCase())).slice(0, 150);
  const set = filt && filt.set ? new Set(filt.set) : null;
  const isOn = (v) => !set || set.has(v);
  function toggle(v) { const cur = set ? new Set(set) : new Set(all.map((x) => x[0])); cur.has(v) ? cur.delete(v) : cur.add(v); onChange({ text: (filt && filt.text) || '', set: cur.size === all.length ? null : [...cur] }); }
  const left = Math.min(anchor.x, window.innerWidth - 270); const top = Math.min(anchor.y + 6, window.innerHeight - 380);
  const btn = { backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` };
  return createPortal(
    <div ref={ref} className="fixed z-[70] rounded-lg shadow-xl p-3 flex flex-col gap-2 text-xs" style={{ left, top, width: 256, backgroundColor: c.surface, border: `1px solid ${c.hairline}`, color: c.textPrimary }}>
      <div className="flex gap-1.5">
        <button onClick={() => onSort('asc')} className="focusable flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-md" style={{ ...btn, backgroundColor: sort && sort.dir === 'asc' ? hexToRgba(c.signal, 0.2) : c.raised }}><ArrowUp size={12} />Sort A→Z</button>
        <button onClick={() => onSort('desc')} className="focusable flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-md" style={{ ...btn, backgroundColor: sort && sort.dir === 'desc' ? hexToRgba(c.signal, 0.2) : c.raised }}><ArrowDown size={12} />Z→A</button>
      </div>
      <input autoFocus value={(filt && filt.text) || ''} onChange={(e) => onChange({ text: e.target.value, set: filt ? filt.set : null })} placeholder={'Contains… (' + col.label + ')'} className="focusable px-2.5 py-1.5 rounded-md" style={{ ...btn }} />
      <div className="flex items-center justify-between" style={{ color: c.textTertiary }}>
        <span>Values ({all.length})</span>
        <span className="flex gap-2"><button className="focusable underline" onClick={() => onChange({ text: (filt && filt.text) || '', set: null })}>all</button><button className="focusable underline" onClick={() => onChange({ text: (filt && filt.text) || '', set: [] })}>none</button></span>
      </div>
      {all.length > 8 && <input value={vq} onChange={(e) => setVq(e.target.value)} placeholder="Find a value…" className="focusable px-2.5 py-1 rounded-md" style={{ ...btn }} />}
      <div style={{ maxHeight: 190, overflowY: 'auto' }} className="flex flex-col">
        {shownVals.map(([v, n]) => (<label key={v} className="flex items-center gap-2 px-1 py-0.5 rounded row-hover cursor-pointer"><input type="checkbox" checked={isOn(v)} onChange={() => toggle(v)} style={{ accentColor: c.signal }} /><span className="truncate flex-1 mono">{v}</span><span style={{ color: c.textTertiary }}>{n}</span></label>))}
        {all.length > shownVals.length && !vq && <span className="px-1 py-1" style={{ color: c.textTertiary }}>…and {all.length - shownVals.length} more — type above to narrow</span>}
      </div>
      <div className="flex justify-between pt-1" style={{ borderTop: `1px solid ${c.hairline}` }}>
        <button onClick={() => { onChange(null); }} className="focusable px-2 py-1 rounded-md" style={{ color: c.textSecondary }}>Clear filter</button>
        <button onClick={onClose} className="focusable px-3 py-1 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>Done</button>
      </div>
    </div>, document.body);
}
function DataTable({ c, rows, cols, renderRow, rowKey, empty = 'No rows match.', thClass = 'px-5 py-2', compact = false, sr = true }) {
  const [sort, setSort] = useState(null);          // { key, dir }
  const [filters, setFilters] = useState({});      // key -> { text, set }
  const [pop, setPop] = useState(null);            // { key, x, y }
  const colOf = (k) => cols.find((x) => x.key === k);
  const activeKeys = Object.keys(filters).filter((k) => filters[k] && (filters[k].text || filters[k].set));
  const shown = useMemo(() => {
    let r = rows || [];
    for (const k of activeKeys) {
      const col = colOf(k); if (!col) continue;
      const f = filters[k]; const t = f.text ? f.text.toLowerCase() : ''; const set = f.set ? new Set(f.set) : null;
      r = r.filter((row) => { const s = sfText(sfVal(col, row)); return (!t || s.toLowerCase().includes(t)) && (!set || set.has(s)); });
    }
    if (sort) {
      const col = colOf(sort.key);
      if (col) {
        const dir = sort.dir === 'desc' ? -1 : 1;
        r = [...r].sort((a, b) => {
          const va = sfVal(col, a), vb = sfVal(col, b); const na = va == null || va === '', nb = vb == null || vb === '';
          if (na && nb) return 0; if (na) return 1; if (nb) return -1;          // empty values always last
          if (col.type === 'num') { const d = Number(va) - Number(vb); if (!Number.isNaN(d)) return dir * d; }
          return dir * String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
        });
      }
    }
    return r;
  }, [rows, sort, filters]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cycle = (k) => setSort((s) => (!s || s.key !== k ? { key: k, dir: 'asc' } : s.dir === 'asc' ? { key: k, dir: 'desc' } : null));
  const setFilter = (k, v) => setFilters((f) => { const n = { ...f }; if (!v || (!v.text && !v.set)) delete n[k]; else n[k] = v; return n; });
  const clearAll = () => { setFilters({}); setSort(null); };
  const pc = pop ? colOf(pop.key) : null;
  return (
    <div>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{sr && <th className="font-normal text-xs text-right" style={{ width: 22, minWidth: 22, paddingLeft: 2, paddingRight: 4 }} title="Row number">#</th>}{cols.map((col) => {
          const sorted = sort && sort.key === col.key ? sort.dir : null; const filtered = !!(filters[col.key] && (filters[col.key].text || filters[col.key].set));
          if (col.plain) return <th key={col.key} className={'text-left font-normal text-xs ' + thClass}>{col.label}</th>;
          return (<th key={col.key} className={'font-normal text-xs ' + thClass + (col.type === 'num' ? ' text-right' : ' text-left')} style={{ whiteSpace: 'nowrap' }}>
            <span className="inline-flex items-center gap-1">
              <button onClick={() => cycle(col.key)} className="focusable inline-flex items-center gap-1" title="Click to sort" style={{ color: sorted ? c.textPrimary : c.textTertiary }}>{col.label}{sorted === 'asc' && <ArrowUp size={11} />}{sorted === 'desc' && <ArrowDown size={11} />}</button>
              <button onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPop(pop && pop.key === col.key ? null : { key: col.key, x: r.left, y: r.bottom }); }} className="focusable rounded p-0.5" title="Filter" style={{ color: filtered ? c.signal : c.textTertiary, backgroundColor: filtered ? hexToRgba(c.signal, 0.15) : 'transparent' }}><Filter size={11} /></button>
            </span></th>);
        })}</tr></thead>
        <tbody>
          {shown.map((r, i) => {
            const inner = renderRow(r, i);
            const kids = inner && inner.props && Array.isArray(inner.props.children) ? inner.props.children : (inner ? [inner.props.children] : []);
            if (sr && inner) {
              const cell = <td key="sr" className="mono text-[11px] text-right" style={{ color: c.textTertiary, width: 22, minWidth: 22, paddingLeft: 2, paddingRight: 4 }}>{i + 1}</td>;
              return <Fragment key={rowKey ? rowKey(r, i) : i}>{cloneElement(inner, {}, [cell, ...kids])}</Fragment>;
            }
            return <Fragment key={rowKey ? rowKey(r, i) : i}>{inner}</Fragment>;
          })}
          {shown.length === 0 && <tr><td colSpan={cols.length + (sr ? 1 : 0)} className="px-5 py-6 text-center text-xs" style={{ color: c.textTertiary }}>{empty}</td></tr>}
        </tbody>
      </table></div>
      {(activeKeys.length > 0 || sort) && (
        <div className="flex items-center justify-between px-5 py-2 text-[11px]" style={{ borderTop: `1px solid ${c.hairline}`, color: c.textTertiary }}>
          <span>{shown.length} of {(rows || []).length} rows{activeKeys.length ? ' · filtered by ' + activeKeys.map((k) => (colOf(k) || {}).label).join(', ') : ''}{sort ? ' · sorted by ' + ((colOf(sort.key) || {}).label) + ' ' + (sort.dir === 'asc' ? '↑' : '↓') : ''}</span>
          <button onClick={clearAll} className="focusable underline" style={{ color: c.signal }}>Reset</button>
        </div>
      )}
      {pop && pc && <FilterPopover c={c} col={pc} rows={rows || []} filt={filters[pop.key]} sort={sort && sort.key === pop.key ? sort : null} anchor={pop}
        onSort={(dir) => setSort({ key: pop.key, dir })} onChange={(v) => setFilter(pop.key, v)} onClose={() => setPop(null)} />}
    </div>
  );
}

function ObjectsTabLive({ c, data, loading, error, onRefresh, onMap }) {
  const [owner, setOwner] = useState('ALL'); const [type, setType] = useState('ALL'); const [top, setTop] = useState('50'); const [shown, setShown] = useState(50); const [bad, setBad] = useState(false); const [q, setQ] = useState('');
  if (loading && !data) return <LiveSpinner c={c} />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No object data" subtitle="Nothing returned by the agent yet." />;
  const base = bad ? (data.invalid || []) : (data.objects || []);
  const owners = ['ALL', ...new Set([...(data.byOwner || []).map((o) => o.owner), ...base.map((o) => o.owner)])];
  const types = ['ALL', ...new Set([...base.map((o) => o.object_type), ...(bad ? [] : (data.byType || []).map((o) => o.object_type))])].sort((a, b) => (a === 'ALL' ? -1 : b === 'ALL' ? 1 : a.localeCompare(b)));
  const ql = q.toLowerCase();
  let rows = base.filter((o) => (owner === 'ALL' || o.owner === owner) && (type === 'ALL' || o.object_type === type) && (!ql || [o.owner, o.object_name, o.object_type, o.tablespace_name].some((v) => String(v || '').toLowerCase().includes(ql))));
  const matched = rows.length;
  // "Top N" means largest-by-size, so it only makes sense for types that own storage (tables, indexes, LOBs…).
  // Views, packages, triggers, sequences… have no size — Top N must never hide them.
  // Incremental "Load more": the default Top-50 view starts at 50 and reveals more in batches from the
  // already-loaded set (no re-fetch). An explicit chip (Top 10/20) is a hard cap; "All" shows every loaded row.
  let cap = Infinity;
  if (!bad) {
    if (top !== 'ALL') {
      const sized = rows.some((o) => o.size_gb != null);
      if (sized) cap = top === '50' ? Number(shown) : Number(top);
    }
  }
  const beforeCap = rows.length;
  if (cap !== Infinity) rows = rows.slice(0, cap);
  const moreLeft = beforeCap - rows.length;
  const totalInvalid = (data.byOwner || []).reduce((a, o) => a + (o.invalid || 0), 0);
  const th = 'text-left font-normal px-5 py-2 text-xs';
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data.warnings} />
      {(() => { const owners_ = data.byOwner || []; const maxO = Math.max(0.0001, ...owners_.map((o) => Number(o.size_gb) || 0)); const types_ = data.byType || []; const hues = CAT_HUES(c); return (<>
      <SectionCard c={c} title="Object types" action={<span className="text-[11px]" style={{ color: c.textTertiary }}>click a type to filter</span>}>
        <div className="p-4 flex flex-wrap gap-2">{types_.map((o, k) => { const on = type === o.object_type; return (
          <button key={o.object_type} onClick={() => { setType(on ? 'ALL' : o.object_type); setBad(false); setShown(50); }} aria-pressed={on} className="focusable inline-flex items-center gap-2 h-8 pl-2.5 pr-2 rounded-lg text-xs row-hover" style={{ backgroundColor: on ? c.raised : 'transparent', border: `1px solid ${on ? c.signal : c.hairline}`, color: c.textPrimary }}>
            <span className="inline-block rounded-sm" style={{ width: 8, height: 8, backgroundColor: hues[k % hues.length] }} /><span className="mono">{o.object_type}</span><span className="mono" style={{ color: c.textTertiary }}>{fmtNum(o.count, 0)}</span>
            {o.invalid > 0 && <span className="mono px-1.5 rounded" style={{ backgroundColor: hexToRgba(c.crit, 0.14), color: c.crit }}>{o.invalid} invalid</span>}
          </button>); })}{types_.length === 0 && <span className="text-xs" style={{ color: c.textTertiary }}>No type summary returned.</span>}</div>
      </SectionCard>
      <SectionCard c={c} title="By owner" action={<span className="text-[11px]" style={{ color: c.textTertiary }}>bar = share of the largest owner's size · click to filter</span>}>
        <div style={{ maxHeight: 220, overflowY: 'auto' }}><table className="w-full text-xs"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Owner', 'Objects', 'Invalid', 'Size'].map((h) => <th key={h} className="text-left font-normal px-4 py-2">{h}</th>)}</tr></thead>
          <tbody>{owners_.map((o) => (<tr key={o.owner} className="row-hover cursor-pointer" onClick={() => { setOwner(owner === o.owner ? 'ALL' : o.owner); setBad(false); setShown(50); }} style={{ borderTop: `1px solid ${c.hairline}`, boxShadow: owner === o.owner ? `inset 2px 0 0 ${c.signal}` : 'none' }}>
            <td className="px-4 py-1.5 mono">{o.owner}</td><td className="px-4 py-1.5 mono">{fmtNum(o.objects, 0)}</td><td className="px-4 py-1.5 mono" style={{ color: o.invalid > 0 ? c.crit : c.textTertiary }}>{o.invalid}</td>
            <td className="px-4 py-1.5" style={{ width: '38%' }}><div className="flex items-center gap-2"><div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: c.raised }}><span className="block h-full rounded-full" style={{ width: Math.max(1, ((Number(o.size_gb) || 0) / maxO) * 100) + '%', backgroundColor: seqFill(c, 0.3 + 0.55 * ((Number(o.size_gb) || 0) / maxO)) }} /></div><span className="mono w-16 text-right" style={{ color: c.textSecondary }}>{fmtNum(o.size_gb, 2)} GB</span></div></td></tr>))}</tbody></table></div>
      </SectionCard></>); })()}
      <div className="flex flex-wrap gap-2 items-center">
        <select value={owner} onChange={(e) => setOwner(e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={selStyle(c)}>{owners.map((o) => <option key={o} value={o}>{o === 'ALL' ? 'All owners' : o}</option>)}</select>
        <select value={type} onChange={(e) => setType(e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={selStyle(c)}>{types.map((t) => <option key={t} value={t}>{t === 'ALL' ? 'All types' : t}</option>)}</select>
        <div className="flex gap-1 rounded-md p-0.5" style={{ backgroundColor: c.raised }}>{[['10', 'Top 10'], ['20', 'Top 20'], ['50', 'Top 50'], ['ALL', 'All']].map(([v, l]) => <Chip key={v} c={c} active={!bad && top === v} onClick={() => { setBad(false); setTop(v); setShown(v === '50' ? 50 : Number(v)); }}>{l}</Chip>)}</div>
        <button onClick={() => setBad(!bad)} className="focusable text-[11px] px-2.5 py-1.5 rounded-md" style={{ backgroundColor: bad ? hexToRgba(c.crit, 0.16) : c.raised, color: bad ? c.crit : c.textSecondary, border: `1px solid ${c.hairline}` }}>Invalid only ({totalInvalid})</button>
        <TabSearch c={c} value={q} onChange={setQ} placeholder="Filter objects…" right={<button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button>} />
        <span className="text-xs ml-auto" style={{ color: c.textTertiary }}>{rows.length} of {matched} shown{bad ? ' (invalid)' : ''}{!bad && data.truncated ? ' · segment list = 500 largest' : ''}{!bad && data.truncatedOther ? ' · other objects capped at 1500' : ''}</span>
      </div>
      <SectionCard c={c}>
        <DataTable c={c} rows={rows} empty="No objects match." cols={[
          { key: 'owner', label: 'Owner' }, { key: 'object_type', label: 'Type' }, { key: 'object_name', label: 'Name' }, { key: 'tablespace_name', label: 'Tablespace' },
          { key: 'size_gb', label: 'Size GB', type: 'num' }, { key: 'created', label: 'Created' }, { key: 'last_ddl', label: 'Last DDL' }, { key: 'status', label: 'Status' }]}
          renderRow={(o, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}>
            <td className="px-5 py-2.5">{o.owner}</td><td className="px-5 py-2.5 mono" style={{ color: c.textSecondary }}>{o.object_type}</td><td className="px-5 py-2.5 mono">{o.object_name}{onMap && <MapButton c={c} onClick={() => onMap(o)} disabled={!(REL_IDENT.test(o.owner || '') && REL_IDENT.test(o.object_name || ''))} />}</td>
            <td className="px-5 py-2.5 mono" style={{ color: c.textSecondary }}>{o.tablespace_name || '—'}</td><td className="px-5 py-2.5 text-right mono">{o.size_gb == null ? '—' : <span className="inline-flex items-center gap-2 justify-end"><span className="inline-block h-1.5 rounded-full" style={{ width: 44, backgroundColor: c.raised, overflow: 'hidden' }}><span className="block h-full" style={{ width: Math.max(2, Math.min(100, ((Number(o.size_gb) || 0) / Math.max(0.0001, ...base.map((x) => Number(x.size_gb) || 0))) * 100)) + '%', backgroundColor: seqFill(c, 0.75) }} /></span>{fmtNum(o.size_gb, 3)}</span>}</td>
            <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{o.created || '—'}</td><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{o.last_ddl || '—'}</td>
            <td className="px-5 py-2.5">{o.status ? <span className="text-xs mono px-2 py-0.5 rounded" style={STATUS_STYLE(c, o.status)}>{o.status}</span> : <span style={{ color: c.textTertiary }}>—</span>}</td></tr>)} />
      </SectionCard>
      {moreLeft > 0 && (
        <div className="flex justify-center items-center gap-2 pt-1">
          <button onClick={() => setShown((s) => s + 50)} className="focusable text-xs px-4 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, border: '1px solid ' + c.hairline, color: c.textPrimary }}>
            Load more ({Math.min(50, moreLeft)} more of {matched})
          </button>
          <button onClick={() => setShown(matched)} className="focusable text-xs px-4 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, border: '1px solid ' + c.hairline, color: c.textSecondary }}>
            Load all ({matched - rows.length} remaining)
          </button>
        </div>
      )}
      {!bad && (data.truncated || data.truncatedOther) && shown >= matched && (
        <p className="text-center text-[11px]" style={{ color: c.textTertiary }}>Showing the largest {matched} objects the agent returned — the full list is larger (the agent caps the scan at 500 segments + 1500 other objects). Narrow by owner/type/search to see a specific set.</p>
      )}
    </div>
  );
}

function DbUsersTabLive({ c, data, profiles, loading, error, onRefresh, onMap }) {
  const [profOpen, setProfOpen] = useState(null);   // R8: which profile is expanded (null = all collapsed)
  const [st, setSt] = useState('ALL'); const [hideSys, setHideSys] = useState(true); const [q, setQ] = useState('');
  if (loading && !data) return <LiveSpinner c={c} />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No user data" subtitle="Nothing returned by the agent yet." />;
  const all = data.users || []; const ql = q.toLowerCase(); const now = Date.now();
  const kind = (u) => (u.account_status || '').includes('LOCKED') ? 'LOCKED' : (u.account_status || '').includes('EXPIRED') ? 'EXPIRED' : 'OPEN';
  const rows = all.filter((u) => (!hideSys || u.oracle_maintained !== 'Y') && (st === 'ALL' || kind(u) === st) && (!ql || [u.username, u.profile, u.default_tablespace].some((v) => String(v || '').toLowerCase().includes(ql))));
  const counts = { OPEN: 0, LOCKED: 0, EXPIRED: 0 }; all.filter((u) => !hideSys || u.oracle_maintained !== 'Y').forEach((u) => { counts[kind(u)] += 1; });
  const soon = (d) => d && (new Date(d).getTime() - now) / 86400000 <= 14 && (new Date(d).getTime() - now) > 0;
  const daysTo = (d) => (d ? Math.ceil((new Date(d).getTime() - now) / 86400000) : null);
  const scoped = all.filter((u) => !hideSys || u.oracle_maintained !== 'Y'); const expiring = scoped.filter((u) => kind(u) === 'OPEN' && soon(u.expiry_date)).length;
  const stTone = (u) => { const a = String(u.account_status || ''); return /EXPIRED\(GRACE\)/.test(a) ? 'warn' : a.includes('EXPIRED') ? 'crit' : a.includes('LOCKED') ? 'warn' : 'ok'; };
  const rank = (u) => { const k = kind(u); return k === 'EXPIRED' ? 0 : k === 'LOCKED' ? 1 : soon(u.expiry_date) ? 2 : 3; };
  const sortedRows = [...rows].sort((x, y) => rank(x) - rank(y) || String(x.username).localeCompare(String(y.username)));   // problems first
  const th = 'text-left font-normal px-4 py-2 text-xs';
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data.warnings} />
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiTile c={c} label="Open accounts" value={counts.OPEN} sub={st === 'OPEN' ? 'filtered — click to clear' : 'click to filter'} onClick={() => setSt(st === 'OPEN' ? 'ALL' : 'OPEN')} />
        <KpiTile c={c} label="Locked" value={counts.LOCKED} sub={st === 'LOCKED' ? 'filtered — click to clear' : 'click to filter'} tone={counts.LOCKED ? 'warn' : undefined} onClick={() => setSt(st === 'LOCKED' ? 'ALL' : 'LOCKED')} />
        <KpiTile c={c} label="Expired" value={counts.EXPIRED} sub={st === 'EXPIRED' ? 'filtered — click to clear' : 'click to filter'} tone={counts.EXPIRED ? 'crit' : undefined} onClick={() => setSt(st === 'EXPIRED' ? 'ALL' : 'EXPIRED')} />
        <KpiTile c={c} label="Password expires ≤ 14 days" value={expiring} sub="open accounts, soonest first in the list" tone={expiring ? 'warn' : undefined} />
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <div className="flex gap-1 rounded-md p-0.5" style={{ backgroundColor: c.raised }}>{[['ALL', 'All'], ['OPEN', 'Open (' + counts.OPEN + ')'], ['LOCKED', 'Locked (' + counts.LOCKED + ')'], ['EXPIRED', 'Expired (' + counts.EXPIRED + ')']].map(([v, l]) => <Chip key={v} c={c} active={st === v} onClick={() => setSt(v)}>{l}</Chip>)}</div>
        <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={hideSys} onChange={(e) => setHideSys(e.target.checked)} style={{ accentColor: c.signal }} />Hide Oracle-maintained</label>
        <TabSearch c={c} value={q} onChange={setQ} placeholder="Filter users…" right={<button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button>} />
        <span className="text-xs ml-auto" style={{ color: c.textTertiary }}>{rows.length} of {all.length}</span>
      </div>
      <SectionCard c={c} title="Database users">
        <div className="tbl-scroll"><DataTable c={c} rows={sortedRows} rowKey={(u) => u.username} empty="No users match." thClass="px-4 py-2" cols={[
          { key: 'username', label: 'Username' }, { key: 'account_status', label: 'Status' }, { key: 'profile', label: 'Profile' }, { key: 'default_tablespace', label: 'Default TS' }, { key: 'temporary_tablespace', label: 'Temp TS' },
          { key: 'authentication_type', label: 'Auth' }, { key: 'created', label: 'Created' }, { key: 'last_login', label: 'Last login', get: (u) => u.last_login || 'never' }, { key: 'password_changed', label: 'Password changed' },
          { key: 'expiry_date', label: 'Expires' }, { key: 'lock_date', label: 'Locked on' }, { key: 'sessions', label: 'Sessions', type: 'num', get: (u) => u.sessions || 0 }]}
          renderRow={(u) => { const k = kind(u); const bad = k !== 'OPEN'; return (<tr key={u.username} style={{ borderTop: `1px solid ${c.hairline}` }}>
            <td className="px-4 py-2.5 mono">{u.username}{onMap && <MapButton c={c} title="Show this user's relations" onClick={() => onMap(u)} disabled={!REL_IDENT.test(u.username || '')} />}{u.is_dba && <span className="ml-2 text-[10px] mono px-1 rounded" style={{ backgroundColor: hexToRgba(c.warn, 0.16), color: c.warn }}>DBA</span>}</td>
            <td className="px-4 py-2.5"><ToneChip c={c} tone={stTone(u)}>{u.account_status}</ToneChip></td>
            <td className="px-4 py-2.5" style={{ color: c.textSecondary }}>{u.profile}</td><td className="px-4 py-2.5 mono" style={{ color: c.textSecondary }}>{u.default_tablespace}</td><td className="px-4 py-2.5 mono" style={{ color: c.textSecondary }}>{u.temporary_tablespace}</td>
            <td className="px-4 py-2.5 text-xs" style={{ color: c.textSecondary }}>{u.authentication_type}</td><td className="px-4 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{u.created || '—'}</td>
            <td className="px-4 py-2.5 mono text-xs" style={{ color: u.last_login ? c.textSecondary : c.textTertiary }}>{u.last_login || 'never'}</td>
            <td className="px-4 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{u.password_changed || '—'}</td>
            <td className="px-4 py-2.5 mono text-xs whitespace-nowrap" style={{ color: soon(u.expiry_date) ? c.warn : c.textTertiary }}>{u.expiry_date ? (soon(u.expiry_date) ? <span title={u.expiry_date}>in {daysTo(u.expiry_date)} d</span> : u.expiry_date) : '—'}</td>
            <td className="px-4 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{u.lock_date || '—'}</td>
            <td className="px-4 py-2.5 mono text-right">{u.sessions || 0}</td></tr>); }} /></div>
      </SectionCard>
      {profiles && profiles.profiles && profiles.profiles.length > 0 && (
        <SectionCard c={c} title={'Profiles & resource limits (' + profiles.profiles.length + ' in use)' + (profiles.warnings && profiles.warnings.length ? '' : '')} action={<button onClick={onRefresh} className="focusable text-xs px-2 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button>}>
          <div className="p-4"><p className="text-[11px] mb-3" style={{ color: c.textTertiary }}>Each profile is a set of resource + password limits. Expand one to see its limits and the users that use it. Resource = per-session limits (sessions, idle, CPU); Password = password policy (life time, failed logins, complexity).</p>
          <div className="flex flex-col gap-2">
            {profiles.profiles.map((p) => { const open = profOpen === p.profile; const lim = (p.limits || []); const res = lim.filter((l) => l.type === 'RESOURCE' || l.type === 'KERNEL'); const pwd = lim.filter((l) => l.type === 'PASSWORD');
              const quick = ['SESSIONS_PER_USER', 'IDLE_TIME', 'CPU_PER_SESSION', 'PASSWORD_LIFE_TIME', 'FAILED_LOGIN_ATTEMPTS'].map((k) => { const it = lim.find((l) => l.resource === k); return it ? (k.replace(/_/g, ' ').toLowerCase() + ': ' + it.limit) : null; }).filter(Boolean);
              return (
                <div key={p.profile} className="rounded-md" style={{ border: `1px solid ${c.hairline}`, backgroundColor: c.surface }}>
                  <button onClick={() => setProfOpen(open ? null : p.profile)} className="w-full flex items-center gap-2 px-3 py-2.5 text-left" style={{ color: c.textPrimary }}>
                    <ChevronRight size={14} style={{ color: c.textTertiary, transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 120ms' }} />
                    <span className="mono text-sm">{p.profile}</span>
                    <span className="text-[11px]" style={{ color: c.textSecondary }}>{p.user_count} user{p.user_count === 1 ? '' : 's'}</span>
                    <span className="text-[11px] ml-auto" style={{ color: c.textTertiary }}>{quick.slice(0, 4).join(' · ')}</span>
                  </button>
                  {open && (
                    <div className="px-3 pb-3 flex flex-col gap-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Resource & session limits</p>
                          {res.length ? <table className="w-full text-xs"><tbody>{res.map((l, k) => <tr key={k} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="py-1 mono" style={{ color: c.textSecondary }}>{l.resource}</td><td className="py-1 mono text-right" style={{ color: l.limit === 'UNLIMITED' ? c.textTertiary : c.warn }}>{l.limit}</td><td className="py-1 text-right" style={{ color: c.textTertiary }}>{l.oracle_maintained ? 'oracle' : ''}</td></tr>)}</tbody></table> : <p className="text-[11px]" style={{ color: c.textTertiary }}>none</p>}</div>
                        <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Password policy</p>
                          {pwd.length ? <table className="w-full text-xs"><tbody>{pwd.map((l, k) => <tr key={k} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="py-1 mono" style={{ color: c.textSecondary }}>{l.resource}</td><td className="py-1 mono text-right" style={{ color: l.limit === 'UNLIMITED' || l.limit === 'NULL' ? c.textTertiary : c.warn }}>{l.limit}</td><td className="py-1 text-right" style={{ color: c.textTertiary }}>{l.oracle_maintained ? 'oracle' : ''}</td></tr>)}</tbody></table> : <p className="text-[11px]" style={{ color: c.textTertiary }}>none</p>}</div>
                      </div>
                      <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Users ({p.user_count})</p>
                        <div className="flex flex-wrap gap-1">{(p.users || []).map((u) => <span key={u} className="text-[11px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{u}</span>)}</div></div>
                    </div>
                  )}
                </div>
              ); })}
          </div>
          </div>
        </SectionCard>
      )}
    </div>
  );
}

// HEALTH — the always-on checks from the precheck (invalid objects, disabled triggers,
// unusable indexes, failed scheduler jobs). Click a card to see the offending objects.
const HEALTH_DEFS = [
  { key: 'invalid_objects', label: 'Invalid objects', cols: ['owner', 'object_type', 'object_name'] },
  { key: 'disabled_triggers', label: 'Disabled triggers', cols: ['owner', 'trigger_name', 'table_name'] },
  { key: 'unusable_indexes', label: 'Unusable indexes', cols: ['owner', 'index_name', 'table_name'] },
  { key: 'failed_jobs', label: 'Failed / broken jobs', cols: ['owner', 'job_name', 'state', 'last_start'] },
];
function HealthTab({ c, data, loading, error, onRefresh, onMap }) {
  const [sel, setSel] = useState(null);
  if (loading && !data) return <LiveSpinner c={c} />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No health data" subtitle="Nothing returned by the agent yet." />;
  const chk = data.checks || {}; const cur = HEALTH_DEFS.find((d) => d.key === sel); const det = cur ? ((chk[cur.key] || {}).details || []) : [];
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data.warnings} />
      {(() => { const vals = HEALTH_DEFS.map((d) => (chk[d.key] || {}).count); const known = vals.filter((n) => n != null); const bad = known.filter((n) => n > 0).length; const tone = bad ? 'warn' : known.length ? 'ok' : 'unknown'; const col = tone === 'warn' ? c.warn : tone === 'ok' ? c.ok : c.textTertiary;
        return (<div className="flex items-center gap-3">
          <span className="h-8 w-8 rounded-xl flex items-center justify-center shrink-0" style={{ backgroundColor: hexToRgba(col, 0.14), color: col }}>{bad ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}</span>
          <div className="flex-1 min-w-0"><p className="text-[15px] font-semibold tracking-tight">{bad ? `${bad} of ${known.length} checks need attention` : known.length ? `All ${known.length} checks clear` : 'Checks unavailable'}</p><p className="text-xs" style={{ color: c.textTertiary }}>User schemas only — Oracle-maintained schemas are excluded.</p></div>
          <button onClick={onRefresh} className="focusable flex items-center gap-1.5 text-xs px-3 h-8 rounded-lg" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button>
        </div>); })()}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">{HEALTH_DEFS.map((d) => { const n = (chk[d.key] || {}).count; const on = sel === d.key;
        return (<button key={d.key} disabled={!n} onClick={() => setSel(on ? null : d.key)} className={'focusable text-left rounded-xl p-4 fade-up' + (n ? ' lift' : '')} style={{ backgroundColor: c.surface, border: `1px solid ${on ? c.signal : n > 0 ? hexToRgba(c.warn, 0.35) : c.hairline}`, boxShadow: c.shadow, cursor: n ? 'pointer' : 'default' }}>
          <div className="flex items-center justify-between gap-2"><span className="eyebrow" style={{ color: c.textTertiary }}>{d.label}</span>{n == null ? <Circle size={14} style={{ color: c.textTertiary }} /> : n > 0 ? <AlertTriangle size={14} style={{ color: c.warn }} /> : <CheckCircle2 size={14} style={{ color: c.ok }} />}</div>
          <p className="text-[28px] leading-tight mono font-medium mt-2" style={{ color: n == null ? c.textTertiary : n > 0 ? c.textPrimary : c.ok }}>{n == null ? '—' : n}</p>
          <p className="text-xs mt-1" style={{ color: on ? c.signal : c.textTertiary }}>{n == null ? 'check unavailable' : n > 0 ? (on ? 'hide details' : 'view details →') : 'all clear'}</p></button>); })}</div>
      {cur && (<SectionCard c={c} title={cur.label + (det.length < (chk[cur.key].count || 0) ? ` (first ${det.length} of ${chk[cur.key].count})` : '')}>
        <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{cur.cols.map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h.replace(/_/g, ' ')}</th>)}{onMap && <th className="px-3 py-2" aria-label="Map" />}</tr></thead>
          <tbody>{det.map((r, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}>{cur.cols.map((h) => <td key={h} className="px-5 py-2 mono text-xs" style={{ color: h === 'owner' ? c.textPrimary : c.textSecondary }}>{r[h] == null ? '—' : r[h]}</td>)}{onMap && (() => { const nm = r.object_name || r.index_name || r.trigger_name || r.job_name; return (<td className="px-3 py-2"><MapButton c={c} onClick={() => onMap(r.owner, nm)} disabled={!(REL_IDENT.test(r.owner || '') && REL_IDENT.test(nm || ''))} /></td>); })()}</tr>))}</tbody></table></SectionCard>)}
    </div>
  );
}

function FragTabLive({ c, data, loading, error, onMap }) {
  const [sec, setSec] = useState('ts');
  if (loading) return <LiveSpinner c={c} />;
  if (error) return <LiveErr c={c} msg={error} />;
  const ts = (data && data.tablespaceFrag) || [];
  const tbl = (data && data.tableFrag) || [];
  const idx = (data && data.indexFrag) || [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2 flex-wrap sticky top-14 z-[5] py-1">
        {[['ts', 'Tablespaces', ts.length], ['tbl', 'Tables', tbl.length], ['idx', 'Indexes', idx.length]].map(([k, l, n]) => (
          <button key={k} onClick={() => setSec(k)} className="focusable text-xs px-3 py-1.5 rounded-full transition-colors duration-150" style={{ backgroundColor: sec === k ? c.signal : c.surface, color: sec === k ? c.onSignal : c.textSecondary, border: `1px solid ${sec === k ? c.signal : c.hairline}` }}>{l} <span className="mono opacity-80">({n})</span></button>))}
        <span className="text-[11px] ml-1" style={{ color: c.textTertiary }}>Pick a section — each list scrolls on its own.</span>
      </div>
      {sec === 'ts' && (<SectionCard c={c} title="Tablespace free-space fragmentation">
        <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>{FRAG_QUERY_NOTES.tablespaceFrag}</p>
        {ts.length === 0 ? <LiveEmpty c={c} title="No free-space data" subtitle="DBA_FREE_SPACE returned no rows." /> : (
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Tablespace', 'Can grow', 'Free chunks', 'Total free (MB)', 'Largest chunk (MB)', 'Frag %'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{ts.map((t) => (<tr key={t.ts_name} style={{ borderTop: `1px solid ${c.hairline}`, opacity: t.at_risk === false ? 0.72 : 1 }}><td className="px-5 py-2.5 mono">{t.ts_name}{t.contents && t.contents !== 'PERMANENT' && <span className="ml-2 text-[10px]" style={{ color: c.textTertiary }}>{t.contents}</span>}</td><td className="px-5 py-2.5 text-xs" style={{ color: t.can_autoextend == null ? c.textTertiary : t.can_autoextend ? c.textSecondary : c.warn }} title={t.can_autoextend ? 'At least one datafile can autoextend, so a large object can still get space.' : 'No datafile can autoextend: scattered free space can make a large allocation fail.'}>{t.can_autoextend == null ? '—' : t.can_autoextend ? 'autoextend' : 'fixed size'}</td><td className="px-5 py-2.5 mono text-right">{t.free_chunks}</td><td className="px-5 py-2.5 mono text-right" style={{ color: c.textSecondary }}>{(t.total_free_mb||0).toLocaleString()}</td><td className="px-5 py-2.5 mono text-right" style={{ color: c.textSecondary }}>{(t.largest_mb||0).toLocaleString()}</td><td className="px-5 py-2.5"><div className="flex items-center gap-2"><span className="mono text-xs w-8" style={{ color: t.at_risk && (t.frag_pct || 0) > 50 ? c.warn : undefined }}>{t.frag_pct||0}%</span><div className="flex-1" style={{ minWidth: 90 }}><Bar1 pct={t.frag_pct||0} c={c} color={t.at_risk === false ? hexToRgba(c.textTertiary, 0.6) : undefined} /></div></div></td></tr>))}</tbody></table></div>
        )}
      </SectionCard>)}
      {sec === 'tbl' && (<SectionCard c={c} title="Table fragmentation candidates">
        <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>{FRAG_QUERY_NOTES.tableFrag}</p>
        {tbl.length === 0 ? <LiveEmpty c={c} title="No table data" subtitle="No sized tables found." /> : (
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Owner', 'Table', 'Below HWM (MB)', 'Rows need (MB)', 'Reclaimable', 'Stats'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{tbl.map((t) => (<tr key={t.owner + t.table_name} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-5 py-2.5">{t.owner}</td><td className="px-5 py-2.5 mono">{t.table_name}{onMap && <MapButton c={c} onClick={() => onMap(t.owner, t.table_name)} disabled={!(REL_IDENT.test(t.owner || '') && REL_IDENT.test(t.table_name || ''))} />}</td><td className="px-5 py-2.5 mono text-right">{fmtNum(t.blocks_alloc_mb, 1)}</td><td className="px-5 py-2.5 mono text-right" style={{ color: c.textSecondary }}>{fmtNum(t.est_used_mb, 1)}</td><td className="px-5 py-2.5 mono" style={{ color: (t.reclaim_pct||0) > 30 ? c.warn : c.textSecondary }}>{t.reclaim_mb != null ? fmtNum(t.reclaim_mb, 1) + ' MB · ' : ''}{t.reclaim_pct||0}%</td><td className="px-5 py-2.5 text-xs whitespace-nowrap" style={{ color: c.textTertiary }}>{t.stale_stats ? <span className="mono px-1.5 py-0.5 rounded" title="Statistics are stale: the estimate may be wrong. Gather stats before acting." style={{ backgroundColor: hexToRgba(c.warn, 0.12), color: c.warn }}>stale</span> : null}{t.last_analyzed ? <span className="mono ml-1.5">{t.last_analyzed}</span> : (t.stale_stats == null ? '—' : <span className="ml-1.5">never analysed</span>)}</td></tr>))}</tbody></table></div>
        )}
      </SectionCard>)}
      {sec === 'idx' && (<SectionCard c={c} title="Index fragmentation">
        <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>{FRAG_QUERY_NOTES.indexFrag}</p>
        {idx.length === 0 ? <LiveEmpty c={c} title="No index data" subtitle="No unusable or deep (BLEVEL ≥ 2) application indexes." /> : (
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Owner', 'Index', 'BLEVEL', 'Leaf blocks', 'Leaf MB', 'Rows', 'Analysed', 'Status'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{idx.map((ix) => (<tr key={ix.owner + ix.index_name} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-5 py-2.5">{ix.owner}</td><td className="px-5 py-2.5 mono">{ix.index_name}{onMap && <MapButton c={c} onClick={() => onMap(ix.owner, ix.index_name)} disabled={!(REL_IDENT.test(ix.owner || '') && REL_IDENT.test(ix.index_name || ''))} />}</td><td className="px-5 py-2.5 mono text-right">{ix.blevel}</td><td className="px-5 py-2.5 mono text-right">{ix.leaf_blocks}</td><td className="px-5 py-2.5 mono text-right" style={{ color: c.textSecondary }}>{ix.leaf_mb == null ? '—' : fmtNum(ix.leaf_mb, 1)}</td><td className="px-5 py-2.5 mono text-right" style={{ color: c.textSecondary }}>{ix.num_rows}</td><td className="px-5 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textTertiary }}>{ix.last_analyzed || '—'}</td><td className="px-5 py-2.5"><span className="text-xs mono px-2 py-0.5 rounded" title={ix.status === 'N/A' ? 'Partitioned index: status is per partition' : ''} style={{ backgroundColor: hexToRgba(ix.status === 'UNUSABLE' ? c.crit : ix.status === 'N/A' ? c.textTertiary : c.ok, 0.12), color: ix.status === 'UNUSABLE' ? c.crit : ix.status === 'N/A' ? c.textSecondary : c.ok }}>{ix.status}</span></td></tr>))}</tbody></table></div>
        )}
      </SectionCard>)}
    </div>
  );
}

// ---- Sessions tab (live V$SESSION + V$SESSION_LONGOPS) ----
// ===========================================================================
// Batch 26b — Data Guard (rebuilt). Live facts = the same V$ queries as the DR monitor TUI (v5) with its thresholds; they work in every
// instance state, a MOUNTED standby included. History = DR_ALERT_HISTORY lag EPISODES (the dgmgrl script writes a row only when a lag > 15 s).
// No Data Guard commands here (transport / switchover / failover are a later tier).
// ===========================================================================
const dgTone = (c, t) => (t === 'crit' ? c.crit : t === 'warn' ? c.warn : t === 'ok' ? c.ok : c.textTertiary);
const dgCol = (c, t) => (t === 'ok' || t === 'warn' || t === 'crit' ? dgTone(c, t) : c.textPrimary);
const dgLagText = (s) => (s == null ? 'n/a' : s === 0 ? '0 s' : s < 60 ? s + ' s' : s < 3600 ? Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's' : Math.floor(s / 3600) + 'h ' + String(Math.floor((s % 3600) / 60)).padStart(2, '0') + 'm');
function DgStat({ c, label, value, sub, tone }) {
  return (<div><p className="text-xs" style={{ color: c.textTertiary }}>{label}</p><p className="text-2xl mono mt-1" style={{ color: dgCol(c, tone) }}>{value}</p>{sub && <p className="text-[11px] mt-0.5" style={{ color: c.textTertiary }}>{sub}</p>}</div>);
}
function DgHistory({ c, dbId, h0 }) {
  const [days, setDays] = useState(h0 && h0.days ? h0.days : 30);
  const [over, setOver] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const pick = async (d) => { setDays(d); setBusy(true); setErr(''); try { const r = await api('/api/cur/live/dataguard?database_id=' + dbId + '&days=' + d); setOver(r.dataguard && r.dataguard.history); } catch (e) { setErr(e.message); } setBusy(false); };
  const h = over || h0;
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const axis = { fontSize: 10, fill: c.textTertiary };
  if (!h || h.available === false) return (<SectionCard c={c} title="Lag history"><div className="p-5 text-sm" style={{ color: c.textTertiary }}>{(h && h.message) || 'No history available.'}</div></SectionCard>);
  const daily = (h.daily || []).map((d) => ({ day: fmtDate(d.day), apply: d.max_apply_lag_s == null ? 0 : Math.round(d.max_apply_lag_s / 6) / 10, episodes: d.episodes }));
  const eps = h.episodes || [];
  return (
    <SectionCard c={c} title={`Lag episodes (${eps.length}${h.total_rows > eps.length ? ' shown' : ''})`} action={<select value={days} onChange={(e) => pick(Number(e.target.value))} disabled={busy} className="focusable text-xs px-2 py-1 rounded-md" style={sel} aria-label="History range">{[7, 30, 90, 180, 365].map((d) => <option key={d} value={d}>{d === 365 ? '12 months' : d === 180 ? '180 days (6 months)' : d + ' days'}</option>)}</select>}>
      <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>{h.owner}.{h.table} · {h.note}</p>
      {err && <p className="px-5 pt-2 text-xs" style={{ color: c.crit }}>{err}</p>}
      {daily.length > 0 && (<div className="px-5 pt-3" style={{ height: 150 }}><ResponsiveContainer width="100%" height="100%"><BarChart data={daily} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
        <XAxis dataKey="day" tick={axis} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} tickFormatter={(v) => fmtAxis(v)} /><YAxis tick={axis} axisLine={false} tickLine={false} />
        <Tooltip contentStyle={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 11, color: c.textPrimary }} cursor={{ fill: hexToRgba(c.signal, 0.08) }} formatter={(v, n, p) => [v + ' min', 'Worst apply lag · ' + p.payload.episodes + ' episode(s)']} />
        <Bar dataKey="apply" radius={[3, 3, 0, 0]} isAnimationActive={false}>{daily.map((d, i) => <Cell key={i} fill={d.apply >= 15 ? c.crit : d.apply >= 5 ? c.warn : c.signal} />)}</Bar></BarChart></ResponsiveContainer></div>)}
      <DataTable c={c} rows={eps} rowKey={(r, i) => (r.srno != null ? r.srno : 'e') + '-' + i} empty="No lag episodes in this window." thClass="px-4 py-2" cols={[
        { key: 'at', label: 'When' }, { key: 'db_name', label: 'Database' }, { key: 'dr_status', label: 'Status' }, { key: 'gap', label: 'Gap', type: 'num' },
        { key: 'transport_lag_sec', label: 'Transport lag', type: 'num' }, { key: 'apply_lag_sec', label: 'Apply lag', type: 'num' }, { key: 'apply_rate_mb', label: 'Apply rate (MB/s)', type: 'num' }]}
        renderRow={(r) => (
          <tr className="row-hover transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }}>
            <td className="px-4 py-2 mono text-xs" style={{ whiteSpace: 'nowrap' }}>{r.at || '—'}</td><td className="px-4 py-2 mono text-xs">{r.db_name || '—'}</td>
            <td className="px-4 py-2 text-xs" style={{ color: c.textSecondary }}>{r.dr_status || '—'}</td><td className="px-4 py-2 text-right mono">{r.gap == null ? '—' : r.gap}</td>
            <td className="px-4 py-2 text-right mono" style={{ color: dgTone(c, r.transport_lag_sec == null ? 'unknown' : r.transport_lag_sec >= 900 ? 'crit' : r.transport_lag_sec >= 300 ? 'warn' : 'ok') }}>{dgLagText(r.transport_lag_sec)}</td>
            <td className="px-4 py-2 text-right mono" style={{ color: dgTone(c, r.apply_lag_sec == null ? 'unknown' : r.apply_lag_sec >= 900 ? 'crit' : r.apply_lag_sec >= 300 ? 'warn' : 'ok') }}>{dgLagText(r.apply_lag_sec)}</td>
            <td className="px-4 py-2 text-right mono" style={{ color: c.textSecondary }}>{r.apply_rate_mb == null ? '—' : r.apply_rate_mb}</td>
          </tr>)} />
    </SectionCard>
  );
}
function DgGapBar({ c, gap, warn, crit }) {
  // tiny gauge: 0..crit+2 logs; colored by tone. Only used where a gap exists.
  if (gap == null) return null;
  const max = (crit || 5) + 2;
  const pct = Math.max(4, Math.min(100, (gap / max) * 100));
  const col = gap <= 1 ? c.ok : gap > (crit || 5) ? c.crit : c.warn;
  return (<div className="h-1 rounded-full overflow-hidden" style={{ background: c.hairline }}><div className="h-full rounded-full" style={{ width: pct + '%', background: col, transition: 'width .4s ease' }} /></div>);
}
function DgPropagation({ status, c }) {
  // APPLIED / RECVD / MISSING / unknown chip for the recent-archives columns
  const map = { applied: ['Applied', c.ok], recvd: ['Recvd', c.warn], missing: ['Missing', c.crit], unknown: ['—', c.textTertiary] };
  const [label, col] = map[status] || map.unknown;
  return (<span className="inline-block px-2 py-0.5 rounded text-[10px] mono uppercase tracking-wide" style={{ color: col, background: hexToRgba(col === c.textTertiary ? c.signal : col, 0.12), border: `1px solid ${hexToRgba(col === c.textTertiary ? c.hairline : col, 0.35)}` }}>{label}</span>);
}
function DgStandbyCard({ c, p, sb }) {
  p = p || {};
  const tone = sb.tone || 'unknown';
  const mounted = sb.open_mode && /MOUNTED/i.test(String(sb.open_mode));
  const stale = sb.age_h != null && sb.age_h > 1;
  const border = tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : c.hairline;
  const pulse = tone === 'crit';
  const stbyName = sb.db_unique_name || sb.name || 'standby';
  // transport state color: ACTIVE=ok; on a MOUNTED standby DEFERRED/idle is expected (warn), otherwise crit
  const tStateColor = sb.transport_state === 'ACTIVE' ? c.ok : (mounted ? c.warn : c.crit);
  const aStateColor = sb.mrp_state === 'stopped' ? (mounted ? c.warn : c.crit) : (sb.mrp_state === 'waiting' ? c.warn : c.ok);
  const chipColor = (s) => s === 'OK' ? c.ok : (s === 'CONNECTING...' || s.startsWith('STALE') || (mounted && (s === 'APPLY STOPPED' || s === 'TRANSPORT DEFERRED'))) ? c.warn : c.crit;
  const seqItem = (label, val, color) => (
    <div className="flex flex-col items-center">
      <span className="text-base" style={{ color }}>{val ?? '—'}</span>
      <span className="text-[9px] uppercase tracking-wide mt-0.5" style={{ color: c.textTertiary }}>{label}</span>
    </div>
  );
  return (
    <div className="rounded-lg overflow-hidden" style={{ border: `1px solid ${border}`, background: c.surface, boxShadow: pulse ? `0 0 0 1px ${hexToRgba(c.crit, 0.25)}` : 'none' }}>
      {/* header */}
      <div className="px-4 py-2.5 flex items-center justify-between" style={{ background: c.raised, borderBottom: `1px solid ${c.hairline}` }}>
        <div className="flex items-center gap-2 min-w-0">
          <StatusDot status={pulse ? 'crit' : tone === 'warn' ? 'warn' : tone === 'ok' ? 'ok' : 'unknown'} c={c} size={8} pulse={pulse} />
          <span className="mono text-sm" style={{ color: c.textPrimary }}>{stbyName}</span>
          {sb.role && <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded" style={{ color: c.textTertiary, background: c.void }}>{sb.role.replace('PHYSICAL ', '')}</span>}
          {sb.open_mode && <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded" style={{ color: mounted ? c.warn : c.ok, background: hexToRgba(mounted ? c.warn : c.ok, 0.12) }}>{sb.open_mode}</span>}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          {(sb.status || ['OK']).map((s, i) => (
            <span key={i} className="text-[10px] mono uppercase tracking-wide px-2 py-0.5 rounded" style={{
              color: chipColor(s),
              background: hexToRgba(chipColor(s), 0.12) }}>{s}</span>))}
        </div>
      </div>
      {/* body */}
      <div className="p-4">
        {sb.resolved === false ? (
          <p className="text-xs" style={{ color: c.crit }}>{sb.error || 'Could not resolve this destination to a registered database.'}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {/* seq row: labeled */}
            <div className="flex items-end justify-around py-2 mono" style={{ background: c.void, borderRadius: 6, border: `1px solid ${c.hairline}` }}>
              {seqItem('Primary', p.seq, c.textPrimary)}
              <div style={{ width: 1, alignSelf: 'stretch', margin: '4px 0', background: c.hairline }} />
              {seqItem('Received', sb.received_seq, c.textSecondary)}
              <div style={{ width: 1, alignSelf: 'stretch', margin: '4px 0', background: c.hairline }} />
              {seqItem('Applied', sb.applied_seq, c.textSecondary)}
            </div>
            <div className="grid grid-cols-2 gap-4">
              {/* transport */}
              <div>
                <p className="text-[11px] uppercase tracking-wide mb-1.5" style={{ color: c.textTertiary }}>Transport</p>
                <div className="flex items-center justify-between text-xs mono mb-1"><span style={{ color: c.textTertiary }}>State</span><span style={{ color: tStateColor }}>{sb.transport_state || '—'}</span></div>
                <div className="flex items-center justify-between text-xs mono mb-1"><span style={{ color: c.textTertiary }}>Gap</span><span style={{ color: dgTone(c, cfg_gap_tone(sb.transport_gap)) }}>{sb.transport_gap ?? '—'}</span></div>
                <div className="flex items-center justify-between text-xs mono mb-1.5"><span style={{ color: c.textTertiary }}>Lag</span><span style={{ color: dgTone(c, (sb.transport_lag_s == null ? 'unknown' : sb.transport_lag_s >= 900 ? 'crit' : sb.transport_lag_s >= 300 ? 'warn' : 'ok')) }}>{dgLagText(sb.transport_lag_s)}</span></div>
                <DgGapBar c={c} gap={sb.transport_gap} warn={3} crit={5} />
              </div>
              {/* apply */}
              <div>
                <p className="text-[11px] uppercase tracking-wide mb-1.5" style={{ color: c.textTertiary }}>Apply</p>
                <div className="flex items-center justify-between text-xs mono mb-1"><span style={{ color: c.textTertiary }}>State</span><span style={{ color: aStateColor }}>{sb.mrp_state === 'stopped' ? 'STOPPED' : sb.mrp_state === 'waiting' ? 'WAITING' : 'APPLYING'}</span></div>
                <div className="flex items-center justify-between text-xs mono mb-1"><span style={{ color: c.textTertiary }}>Gap</span><span style={{ color: dgTone(c, cfg_gap_tone(sb.apply_gap)) }}>{sb.apply_gap ?? '—'}</span></div>
                <div className="flex items-center justify-between text-xs mono mb-1.5"><span style={{ color: c.textTertiary }}>Lag</span><span style={{ color: dgTone(c, (sb.apply_lag_s == null ? 'unknown' : sb.apply_lag_s >= 900 ? 'crit' : sb.apply_lag_s >= 300 ? 'warn' : 'ok')) }}>{dgLagText(sb.apply_lag_s)}</span></div>
                <DgGapBar c={c} gap={sb.apply_gap} warn={3} crit={5} />
                <DgLagAge c={c} sb={sb} />
                {(sb.mrp && sb.mrp.sequence > 0 || sb.rfs_count != null) && (
                  <div className="flex gap-3 mt-1.5 mono">
                    {sb.mrp && sb.mrp.sequence > 0 && <span className="text-[10px]" style={{ color: c.textTertiary }}>MRP seq {sb.mrp.sequence} · blk {sb.mrp.block}</span>}
                    {sb.rfs_count != null && <span className="text-[10px]" style={{ color: c.textTertiary }}>RFS · {sb.rfs_count}</span>}
                  </div>
                )}
              </div>
            </div>
            {/* footer notes */}
            <div className="flex flex-col gap-1 pt-1" style={{ borderTop: `1px solid ${c.hairline}` }}>
              {mounted && <p className="text-[11px]" style={{ color: c.warn }}>MOUNTED — recovery is paused by design, so apply/transport being idle is expected.</p>}
              {stale && <p className="text-[11px]" style={{ color: c.crit }}>Telemetry is {Math.round(sb.age_h)}h old — the standby agent may be down, so the facts above may be stale.</p>}
              {sb.read_error && <p className="text-[11px]" style={{ color: c.crit }}>{sb.read_error}</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function cfg_gap_tone(g) { return g == null ? 'unknown' : g <= 1 ? 'ok' : g > 5 ? 'crit' : 'warn'; }

// Human "age" for a YYYY-MM-DD HH24:MI:SS timestamp (server-local, no TZ).
function DgBrokerModal({ c, open, onClose, p, stbys, initial, onDone }) {
  // Broker console (DR monitor v5 parity): pick target standby + a view OR a write (state toggle).
  // Runs `dg_broker` on the PRIMARY (the broker owner) — one click runs it (no dry-run).
  const toast = useToast();
  const [stby, setStby] = useState('');
  const [mode, setMode] = useState('view');       // view | state
  const [view, setView] = useState('config');
  const [state, setState] = useState('transport-on');
  const [phase, setPhase] = useState('pick');    // pick | running | done
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const pName = (p && p.name) || 'primary';
  const stbyOptions = stbys || [];
  useEffect(() => { if (open) { setStby(stbyOptions.length === 1 ? (stbyOptions[0].db_unique_name || stbyOptions[0].name) : ''); setMode(initial === 'validate' ? 'view' : 'view'); setView(initial === 'validate' ? 'validate' : 'config'); setPhase('pick'); setRes(null); setErr(''); } }, [open, initial]);   // eslint-disable-line react-hooks/exhaustive-deps
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const btn = (active, color) => ({ backgroundColor: active ? c.signal : c.void, color: active ? c.onSignal : (color || c.textPrimary), border: `1px solid ${active ? c.signal : c.hairline}` });
  const needsStby = mode === 'view' ? ['standby','verbose_standby','validate'].includes(view) : ['apply-on','apply-off'].includes(state);
  async function run() {
    setErr(''); setPhase('running');
    try {
      const params = { dry_run: false };
      if (mode === 'view') params.command = view; else params.state = state;
      if (needsStby && stby) params.stby = stby;
      const j = await runAction({ database_id: p.db_id, action_name: 'dg_broker', parameters: params }, 60000);
      let out = null; try { const raw = String(j.output || ''); const cut = raw.indexOf('\n[error] '); out = JSON.parse((cut >= 0 ? raw.slice(0, cut) : raw).trim().split('\n').pop() || 'null'); } catch (_) {}
      const r = out || { ok: j.status === 'COMPLETED', steps: [{ name: j.status, status: j.status === 'COMPLETED' ? 'ok' : 'error', detail: actionSummary(j) }], plan: [], dgmgrl: null };
      setRes(r); setPhase('done');
      if (r.ok) { toast.ok('Broker: ' + (mode === 'view' ? view : state) + ' done.'); if (onDone) onDone(); }
      else toast.err('Broker action reported an issue — see output.');
    } catch (e) { setErr(e.message); setPhase('pick'); }
  }
  if (!open) return null;
  return (
    <Modal open={open} onClose={onClose} title="Data Guard Broker Console" c={c} width={680}>
      <div className="p-5 flex flex-col gap-4">
        <p className="text-[11px] leading-relaxed" style={{ color: c.textTertiary }}>Drives <span className="mono">dgmgrl</span> on the primary <span className="mono" style={{ color: c.textPrimary }}>{pName}</span> (the broker owner). Views are read-only; <b style={{color:c.warn}}>state changes are writes</b> (red button). Clicking the button runs it immediately. Only allowlisted commands run — never free text.</p>
        {/* mode */}
        <div className="flex items-center gap-2">
          {['view','state'].map((m) => (
            <button key={m} onClick={() => { setMode(m); setPhase('pick'); setRes(null); }} className="focusable text-xs px-3 py-1.5 rounded-md" style={btn(mode === m)}>{m === 'view' ? 'View' : 'Change state (write)'}</button>))}
        </div>
        {/* pick */}
        {mode === 'view' ? (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
            {[['config','Configuration'],['primary','Primary'],['standby','Standby'],['verbose_primary','Verbose Primary'],['verbose_standby','Verbose Standby'],['validate','Validate standby']].map(([v, lbl]) => (
              <button key={v} onClick={() => { setView(v); setPhase('pick'); setRes(null); }} className="focusable text-xs px-3 py-2 rounded-md text-left" style={btn(view === v)}>{lbl}</button>))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {[['transport-on','Transport ON (primary)'],['transport-off','Transport OFF (primary)'],['apply-on','Apply ON (standby)'],['apply-off','Apply OFF (standby)']].map(([v, lbl]) => (
              <button key={v} onClick={() => { setState(v); setPhase('pick'); setRes(null); }} className="focusable text-xs px-3 py-2 rounded-md text-left" style={btn(state === v, v.endsWith('off') ? c.crit : c.textPrimary)}>{lbl}</button>))}
          </div>
        )}
        {needsStby && (
          <div>
            <p className="text-xs mb-1" style={{ color: c.textSecondary }}>Target standby</p>
            {stbyOptions.length <= 1 ? <p className="text-xs mono" style={{ color: c.textPrimary }}>{stbyOptions.length ? (stbyOptions[0].db_unique_name || stbyOptions[0].name) : '—'}</p> : (
              <select value={stby} onChange={(e) => setStby(e.target.value)} className="focusable text-xs px-2 py-1.5 rounded-md" style={inp}><option value="">Select…</option>{stbyOptions.map((s, i) => <option key={i} value={s.db_unique_name || s.name}>{s.db_unique_name || s.name}</option>)}</select>)}
          </div>
        )}
        {/* result */}
        {res && (
          <div className="rounded-md p-3" style={{ background: c.void, border: `1px solid ${c.hairline}` }}>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded" style={{ color: res.ok ? c.ok : c.crit, background: hexToRgba(res.ok ? c.ok : c.crit, 0.12) }}>{res.ok ? 'DONE' : 'ISSUE'}</span>
              {res.command && <span className="text-[10px] mono truncate" style={{ color: c.textTertiary }}>{res.command}</span>}
            </div>
            <pre className="text-[11px] mono whitespace-pre-wrap" style={{ color: c.textPrimary, maxHeight: 220, overflow: 'auto', margin: 0 }}>{(res.dgmgrl || res.plan && res.plan.join('\n') || (res.steps || []).map((s) => s.name + ': ' + s.detail).join('\n')) || '—'}</pre>
          </div>
        )}
        {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
        {/* actions: one click runs it (no dry-run). Hover = it runs. Writes are red to signal a state change. */}
        <div className="flex items-center justify-between gap-3 pt-1">
          <p className="text-[10px] mono" style={{ color: c.textTertiary }}>{phase === 'running' ? 'Running on the primary…' : (needsStby && stby ? '→ ' + stby : '→ ' + (pName || 'primary'))}</p>
          {phase !== 'running' && (
            <button onClick={run} className="focusable text-sm font-medium px-4 py-2 rounded-md transition-all duration-150"
              style={{ backgroundColor: (mode === 'state') ? c.crit : c.ok, color: c.onOk, border: `1px solid ${(mode === 'state') ? c.crit : c.ok}`, boxShadow: `0 0 0 0 ${hexToRgba((mode === 'state') ? c.crit : c.ok, 0)}` }}
              onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = `0 3px 10px ${hexToRgba((mode === 'state') ? c.crit : c.ok, 0.4)}`; }}
              onMouseLeave={(e) => { e.currentTarget.style.transform = 'none'; e.currentTarget.style.boxShadow = 'none'; }}>
              {mode === 'state' ? 'Apply state change' : 'Run ' + view}
            </button>)}
          {phase === 'running' && <span className="text-xs mono" style={{ color: c.textSecondary }}>● running…</span>}
        </div>
      </div>
    </Modal>
  );
}

// Picture-in-Picture live DR watch: a small always-on floating widget that keeps polling the DR group
// for one database and shows its live status at a glance (status + primary seq + standby lag), from any view.
// Clicking it jumps to that DB's Data Guard tab. Draggable; position + watched db persisted per-browser.
function DrPipWatch({ c, dbId, dbLabel, active, onClose, onOpenTab }) {
  const [grp, setGrp] = useState(null);
  const [err, setErr] = useState('');
  const [last, setLast] = useState(null);
  const [drag, setDrag] = useState(null);
  const [pos, setPos] = useState(() => {
    try { const s = localStorage.getItem('dbops_pip_pos'); if (s) return JSON.parse(s); } catch (_) {}
    return null;
  });
  const [interval, setIntSec] = useDrRefresh(5);   // shared with the Data Guard tab (stays in sync)
  useEffect(() => {
    if (!active) return undefined;
    let stop = false, t = null;
    const load = async () => {
      try { const r = await api('/api/cur/live/dggroup?database_id=' + dbId + '&fresh=1&logs=1'); if (!stop) { setGrp(r.dggroup); setErr(''); setLast(new Date()); } }
      catch (e) { if (!stop) setErr(e.message); }
    };
    load();
    const tick = () => { t = setTimeout(tick, interval * 1000); };
    t = setTimeout(tick, interval * 1000);
    return () => { stop = true; clearTimeout(t); };
  }, [dbId, active, interval]);
  if (!active) return null;
  const g = grp;
  const overall = g && g.overall;
  const col = overall === 'crit' ? c.crit : overall === 'warn' ? c.warn : overall === 'ok' ? c.ok : c.textTertiary;
  const label = overall === 'ok' ? 'IN SYNC' : overall === 'warn' ? 'NEEDS ATTENTION' : overall === 'crit' ? 'PROBLEM' : '…';
  const p = (g && g.primary) || {};
  const stbys = (g && g.standbys) || [];
  const worstLag = stbys.reduce((w, s) => { const a = (s.apply_lag_s != null ? s.apply_lag_s : 0); return Math.max(w, a); }, 0);
  const baseStyle = {
    position: 'fixed', right: pos ? null : 16, top: pos ? null : 16,
    left: pos ? pos.left : undefined, bottom: pos ? pos.bottom : undefined,
    width: 232, zIndex: 60, borderRadius: 10, overflow: 'hidden',
    background: c.surface, border: `1px solid ${col}`, boxShadow: `0 8px 24px rgba(0,0,0,0.4), 0 0 0 1px ${hexToRgba(col, 0.25)}`,
    cursor: drag ? 'grabbing' : 'grab', userSelect: 'none',
  };
  function startDrag(e) {
    if (e.target.closest('button') || e.target.closest('select')) return;
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    const offX = e.clientX - r.left; const offY = e.clientY - r.top;
    setDrag(true);
    let x2 = r.left, y2 = r.top;
    function move2(ev) { x2 = Math.max(0, Math.min(window.innerWidth - r.width, ev.clientX - offX)); y2 = Math.max(0, Math.min(window.innerHeight - r.height, ev.clientY - offY)); setPos({ left: x2, bottom: window.innerHeight - r.height - y2, interval }); }
    function up2() { setDrag(false); window.removeEventListener('mousemove', move2); window.removeEventListener('mouseup', up2); try { localStorage.setItem('dbops_pip_pos', JSON.stringify({ left: x2, bottom: y2, interval: intervalSec })); } catch (_) {} }
    window.addEventListener('mousemove', move2); window.addEventListener('mouseup', up2);
  }
  return (
    <div style={baseStyle} onMouseDown={startDrag} title="Live DR watch — drag to move, click to open the Data Guard tab">
      <div className="flex items-center justify-between px-3 py-2" style={{ background: c.raised, borderBottom: `1px solid ${c.hairline}` }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 min-w-0" onClick={onOpenTab} style={{ cursor: 'pointer' }}>
          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: col, boxShadow: overall === 'crit' ? `0 0 8px ${col}` : 'none', animation: overall === 'crit' ? 'dgpulse 1.6s infinite' : 'none' }} />
          <span className="text-[10px] uppercase tracking-wider truncate" style={{ color: c.textTertiary }}>DR · {dbLabel || (p.name || dbId)}</span>
        </div>
        <div className="flex items-center gap-1">
          <input type="number" min="1" max="60" value={interval} onChange={(e) => setIntSec(Number(e.target.value) || 5)} className="focusable text-[10px] mono w-11 px-1 py-0.5 rounded text-right" style={{ background: c.void, color: c.textSecondary, border: `1px solid ${c.hairline}` }} aria-label="PiP refresh (s)" />
          <button onClick={onClose} className="focusable text-[10px] px-1.5 py-0.5 rounded" style={{ color: c.textTertiary }} title="Stop PiP watch">✕</button>
        </div>
      </div>
      <div className="px-3 py-2 flex items-center justify-between gap-2" onClick={onOpenTab} style={{ cursor: 'pointer' }}>
        <div className="min-w-0">
          <p className="text-base mono font-semibold truncate" style={{ color: col }}>{err ? 'ERR' : label}</p>
          <p className="text-[10px] mono truncate" style={{ color: c.textTertiary }}>{p.name ? (p.name + ' · seq ' + (p.seq ?? '—')) : 'loading…'}</p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-[11px] mono" style={{ color: worstLag > 900 ? c.crit : worstLag > 300 ? c.warn : c.textSecondary }}>{stbys.length} stby{stbys.length === 1 ? '' : 's'}</p>
          <p className="text-[10px] mono truncate" style={{ color: c.textTertiary }}>{stbys.length ? 'apply ' + fmtLag(worstLag) : ''}</p>
        </div>
      </div>
      {last && <div className="px-3 py-1 text-[9px] mono" style={{ background: c.raised, borderTop: `1px solid ${c.hairline}`, color: c.textTertiary }}>{fmtTime(last)} · {err ? 'refresh failed' : 'live'}</div>}
      <p style={{ display: 'none' }}><style>{'@keyframes dgpulse{0%,100%{opacity:1}50%{opacity:.35}}'}</style></p>
    </div>
  );
}
// compact lag format for the PiP: 45s / 3m / 1.2h
function fmtLag(s) {
  if (s == null) return '—';
  if (s < 90) return Math.round(s) + 's';
  if (s < 5400) return Math.round(s / 60) + 'm';
  return (s / 3600).toFixed(1) + 'h';
}

// Shared live-DR refresh interval: the Data Guard tab and the PiP watch keep ONE interval that stays in
// sync — change it in either and the other follows (persisted per-browser, via a window event).
const DR_REFRESH_KEY = 'dbops_dr_refresh';
function useDrRefresh(defaultSec) {
  const [sec, setSecState] = useState(() => { try { const s = localStorage.getItem(DR_REFRESH_KEY); if (s) { const n = Number(s); if (n >= 1 && n <= 60) return n; } } catch (_) {} return defaultSec; });
  const setSec = (n) => { const v = Math.max(1, Math.min(60, Number(n) || 1)); setSecState(v); try { localStorage.setItem(DR_REFRESH_KEY, String(v)); } catch (_) {} window.dispatchEvent(new CustomEvent('dbops:dr-interval', { detail: v })); };
  useEffect(() => { const h = (e) => setSecState(e.detail); window.addEventListener('dbops:dr-interval', h); return () => window.removeEventListener('dbops:dr-interval', h); }, []);
  return [sec, setSec];
}
function agoLabel(ts) {
  if (!ts) return '';
  const t = new Date(ts.replace(' ', 'T')).getTime();
  if (isNaN(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 90) return Math.round(s) + 's';
  if (s < 5400) return Math.round(s / 60) + 'm';
  if (s < 172800) return Math.round(s / 3600) + 'h';
  return Math.round(s / 86400) + 'd';
}
function DataGuardTabLive({ c, data, loading, error, dbId, env, onRefresh }) {
  const pip = usePip();
  const [drSec, setDrSec] = useDrRefresh(5);   // shared with the PiP watch
  const [grp, setGrp] = useState(data && data.configured && data.primary ? data : null);
  const [pollErr, setPollErr] = useState('');
  const [lastUpd, setLastUpd] = useState(null);
  // per-user config (localStorage)
  const [cfg, setCfg] = useState(() => {
    try { const s = localStorage.getItem('dbops_dgcfg_' + dbId); if (s) return Object.assign({ interval: 5, auto: true, logs: 10, showDiagnostics: true, cols: { received: true, applied: true, gap: true, lag: true } }, JSON.parse(s)); } catch (_) {}
    return { interval: 5, auto: true, logs: 10, showDiagnostics: true, cols: { received: true, applied: true, gap: true, lag: true } };
  });
  const [showCfg, setShowCfg] = useState(false);
  const [brokerOpen, setBrokerOpen] = useState(false);
  const [switchLogOpen, setSwitchLogOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [diagRes, setDiagRes] = useState(null);   // {ok, output, stby} from a direct Diagnose run
  const saveCfg = (next) => { setCfg(next); try { localStorage.setItem('dbops_dgcfg_' + dbId, JSON.stringify(next)); } catch (_) {} };
  const bump = (d) => saveCfg({ ...cfg, interval: Math.max(1, Math.min(60, cfg.interval + d)) });

  // live poller for the DR group.
  // First load is NON-fresh: if the hub has a cached group for this DB it returns instantly (fast open,
  // no empty flash), and the group's last data shows immediately. The live timer then refreshes FRESH.
  useEffect(() => {
    let stop = false, t = null;
    const load = async (fresh) => {
      try {
        const r = await api('/api/cur/live/dggroup?database_id=' + dbId + '&logs=' + cfg.logs + (fresh ? '&fresh=1' : ''));
        if (!stop && r.dggroup) { setGrp(r.dggroup); setPollErr(''); setLastUpd(new Date()); }
      } catch (e) { if (!stop) setPollErr(e.message); }
    };
    load(false);   // instant if cached; recomposes in the background if not
    const tick = () => { if (cfg.auto && !stop) load(true); t = setTimeout(tick, drSec * 1000); };
    if (cfg.auto) t = setTimeout(tick, drSec * 1000);
    return () => { stop = true; if (t) clearTimeout(t); };
  }, [dbId, cfg.auto, drSec]);

  const g = grp;   // only the real dggroup doc (has .primary); the parent's `data` is the dataguard shape, not used here
  const cfgBtn = (active) => (<button onClick={() => setShowCfg(!showCfg)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: showCfg ? c.signal : c.raised, color: showCfg ? c.onSignal : c.textPrimary, border: `1px solid ${showCfg ? c.signal : c.hairline}` }}>⚙ Config</button>);
  const overall = g && g.overall;
  const ovColor = overall === 'crit' ? c.crit : overall === 'warn' ? c.warn : overall === 'ok' ? c.ok : c.textTertiary;
  const ovLabel = overall === 'ok' ? 'IN SYNC' : overall === 'warn' ? 'NEEDS ATTENTION' : overall === 'crit' ? 'PROBLEM' : 'UNKNOWN';

  // g is null until the first (non-fresh) group doc arrives — show a spinner, never a false "not configured".
  if (!g) return (error ? <LiveErr c={c} msg={error} /> : <LiveSpinner c={c} />);
  if (!g.configured) return <SectionCard c={c}><EmptyState c={c} title="Data Guard is not configured here" subtitle="No standby destinations, not a standby, and V$DATAGUARD_STATS returned no rows." /></SectionCard>;
  const p = (g && g.primary) || null;
  if (!p) return <LiveSpinner c={c} />;   // configured but primary not yet composed — first poll in flight
  const viewed = g.viewed_db || null;   // set when you opened a STANDBY; the group is re-anchored on the primary
  const primaryDbId = (p && p.db_id) || dbId;   // the real primary's id (history + actions target this)
  const stbys = g.standbys || [];
  const logs = g.recent_logs || [];
  const stbyCols = stbys.map((s) => s.db_unique_name || s.name || 'standby');

  return (
    <div className="flex flex-col gap-4">
      {/* command bar (dedicated hero — not a SectionCard, so no empty-title header row) */}
      <div className="rounded-lg overflow-hidden" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
        {/* top strip: status left, controls right */}
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 flex-wrap" style={{ background: c.raised, borderBottom: `1px solid ${c.hairline}` }}>
          <div className="flex items-center gap-2.5">
            <div className="w-3 h-3 rounded-full shrink-0" style={{ background: ovColor, boxShadow: overall === 'crit' ? `0 0 10px ${ovColor}` : 'none', animation: overall === 'crit' ? 'dgpulse 1.6s infinite' : 'none' }} />
            <div className="leading-tight">
              <p className="text-[10px] uppercase tracking-wider" style={{ color: c.textTertiary }}>DR group</p>
              <p className="text-base mono font-semibold" style={{ color: ovColor }}>{ovLabel}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap justify-end">
            {lastUpd && <span className="text-[10px] mono" style={{ color: c.textTertiary }}>{fmtTime(lastUpd)} · {cfg.auto ? 'live' : 'paused'}</span>}
            <button onClick={onRefresh} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.void, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>Refresh</button>
            <button onClick={() => saveCfg({ ...cfg, auto: !cfg.auto })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.void, color: cfg.auto ? c.ok : c.textSecondary, border: `1px solid ${cfg.auto ? hexToRgba(c.ok, 0.4) : c.hairline}` }}>{cfg.auto ? '❚❚ Pause' : '▶ Resume'}</button>
            <div className="flex items-center" style={{ border: `1px solid ${c.hairline}`, borderRadius: 6, background: c.void }} title="Live-DR refresh interval (shared with the PiP watch)">
              <button onClick={() => setDrSec(drSec - 1)} className="focusable text-xs px-2 py-1.5 rounded-l-md" style={{ color: c.textSecondary }}>−</button>
              <span className="text-xs mono" style={{ color: c.textPrimary, minWidth: 38, textAlign: 'center' }}>{drSec}s</span>
              <button onClick={() => setDrSec(drSec + 1)} className="focusable text-xs px-2 py-1.5 rounded-r-md" style={{ color: c.textSecondary }}>+</button>
            </div>
            <div className="w-px h-6" style={{ background: c.hairline }} />
            <button onClick={() => setBrokerOpen(true)} className="focusable text-xs px-2.5 py-1.5 rounded-md" title="DR Broker Console (dgmgrl views + state changes)" style={{ backgroundColor: c.signal, color: c.onSignal, border: `1px solid ${c.signal}` }}>DG Broker</button>
            <button onClick={async () => {
              try {
                const j = await runAction({ database_id: p.db_id, action_name: 'switch_logfile', parameters: {} }, 30000);
                if (j.status === 'COMPLETED') { toast.ok('Logfile switched (pushed redo to standby).'); if (onRefresh) onRefresh(); }
                else toast.err('Switch log: ' + actionSummary(j));
              } catch (e) { toast.err('Switch log failed: ' + e.message); }
            }} className="focusable text-xs px-2.5 py-1.5 rounded-md transition-all duration-150" title="Switch the primary's current redo log (pushes redo to the standby) — runs immediately" style={{ backgroundColor: c.void, color: c.textPrimary, border: `1px solid ${c.hairline}` }} onMouseEnter={(e) => { e.currentTarget.style.borderColor = c.signal; e.currentTarget.style.color = c.signal; }} onMouseLeave={(e) => { e.currentTarget.style.borderColor = c.hairline; e.currentTarget.style.color = c.textPrimary; }}>Switch log</button>
            <button onClick={async () => {
              const target = (stbys && stbys[0]) ? (stbys[0].db_unique_name || stbys[0].name) : null;
              if (!target) { toast.err('Diagnose needs a standby to validate — no standby in this group.'); return; }
              try {
                setDiagRes({ stby: target, running: true, output: '' });
                const j = await runAction({ database_id: p.db_id, action_name: 'dg_broker', parameters: { dry_run: false, command: 'validate', stby: target } }, 60000);
                let out = null; try { const raw = String(j.output || ''); const cut = raw.indexOf('\n[error] '); out = JSON.parse((cut >= 0 ? raw.slice(0, cut) : raw).trim().split('\n').pop() || 'null'); } catch (_) {}
                const r = out || { ok: j.status === 'COMPLETED', dgmgrl: j.output || '', steps: [] };
                setDiagRes({ stby: target, ok: r.ok, output: (r.dgmgrl || (r.steps || []).map((s) => s.name + ': ' + s.detail).join('\n') || '—') });
                if (onRefresh) onRefresh();
              } catch (e) { setDiagRes({ stby: target, ok: false, output: 'Error: ' + e.message }); }
            }} className="focusable text-xs px-2.5 py-1.5 rounded-md transition-all duration-150" title="Broker VALIDATE: is the standby ready for switchover/failover? — runs immediately" style={{ backgroundColor: c.void, color: c.textPrimary, border: `1px solid ${c.hairline}` }} onMouseEnter={(e) => { e.currentTarget.style.borderColor = c.signal; e.currentTarget.style.color = c.signal; }} onMouseLeave={(e) => { e.currentTarget.style.borderColor = c.hairline; e.currentTarget.style.color = c.textPrimary; }}>Diagnose</button>
            <button onClick={() => (pip.activeFor === dbId ? pip.stop() : pip.start(dbId))} className="focusable text-xs px-2.5 py-1.5 rounded-md" title={pip.activeFor === dbId ? 'Stop the floating live-DR watch' : 'Open a floating live-DR watch (picture-in-picture) for this DB'} style={{ backgroundColor: pip.activeFor === dbId ? c.ok : c.void, color: pip.activeFor === dbId ? c.onOk : c.textPrimary, border: `1px solid ${pip.activeFor === dbId ? c.ok : c.hairline}` }}>{pip.activeFor === dbId ? '📌 PiP on' : '📌 PiP'}</button>
            {cfgBtn()}
          </div>
        </div>
        {/* facts row: compact 5-up grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
          {[
            ['Primary', p.name || '—', p.role, 'text'],
            ['Current seq', p.seq ?? '—', '', 'ok'],
            ['Protection', (p.protection || '—').replace('MAXIMUM ', 'MAX '), '', 'text'],
            ['Switchover', p.switchover || '—', '', 'text'],
            ['Broker', p.broker || '—', '', 'text'],
          ].map(([label, value, sub, tone], idx) => (
            <div key={label} className="px-4 py-3">
              <p className="text-[10px] uppercase tracking-wider" style={{ color: c.textTertiary }}>{label}</p>
              <p className="text-sm mono mt-1 truncate" title={String(value)} style={{ color: tone === 'ok' ? c.ok : c.textPrimary }}>{value}</p>
              {sub && <p className="text-[10px] mt-0.5 truncate" style={{ color: c.textTertiary }}>{sub}</p>}
            </div>))}
        </div>
        <p style={{ display: 'none' }}><style>{'@keyframes dgpulse{0%,100%{opacity:1}50%{opacity:.35}}'}</style></p>
      </div>{/* config popover */}
      {showCfg && (
        <Modal open c={c} title="View preferences" onClose={() => setShowCfg(false)}>
          <p className="text-[11px] leading-relaxed mb-4" style={{ color: c.textTertiary }}>Saved to this browser. The refresh interval is shared with the PiP watch.</p>
          <div className="grid grid-cols-2 gap-5 text-xs">
            <label className="flex flex-col gap-1"><span style={{ color: c.textTertiary }}>Auto refresh</span><select value={cfg.auto ? 'on' : 'off'} onChange={(e) => saveCfg({ ...cfg, auto: e.target.value === 'on' })} className="focusable px-2 py-1.5 rounded" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}><option value="on">On</option><option value="off">Off</option></select></label>
            <label className="flex flex-col gap-1"><span style={{ color: c.textTertiary }}>Interval (s)</span><input type="number" min="1" max="60" value={drSec} onChange={(e) => setDrSec(Number(e.target.value) || 5)} className="focusable px-2 py-1.5 rounded mono" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }} /></label>
            <label className="flex flex-col gap-1"><span style={{ color: c.textTertiary }}>Recent logs</span><input type="number" min="5" max="100" value={cfg.logs} onChange={(e) => saveCfg({ ...cfg, logs: Math.max(5, Math.min(100, Number(e.target.value) || 10)) })} className="focusable px-2 py-1.5 rounded mono" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }} /></label>
            <label className="flex flex-col gap-1"><span style={{ color: c.textTertiary }}>Show</span>
              <div className="flex flex-col gap-1 pt-1">
                <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.showDiagnostics} onChange={(e) => saveCfg({ ...cfg, showDiagnostics: e.target.checked })} /> Diagnostics note</label>
              </div></label>
          </div>
          <div className="flex justify-end pt-4">
            <button onClick={() => setShowCfg(false)} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.void, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>Done</button>
          </div>
        </Modal>
      )}

      {/* switchover / role-drift banner */}
      {g.role_drift && g.role_drift.length > 0 && (
        <div className="rounded-lg px-4 py-3 flex items-center gap-3" style={{ background: hexToRgba(c.crit, 0.1), border: `1px solid ${hexToRgba(c.crit, 0.4)}` }}>
          <span className="w-2.5 h-2.5 rounded-full" style={{ background: c.crit, animation: 'dgpulse 1.4s infinite' }} />
          <div className="text-sm" style={{ color: c.textPrimary }}>
            <b>Role change detected</b>{' '}
            {g.role_drift.map((d, i) => (<span key={i}>{i > 0 && ' · '}<span className="mono" style={{ color: c.crit }}>{d.name}</span> is now <span className="mono" style={{ color: c.crit }}>{d.to}</span> (was {d.from})</span>))}
            {' '}— the view has been recomposed from live roles.
          </div>
        </div>
      )}
      {pollErr && <div className="rounded-lg px-4 py-2 text-xs" style={{ background: hexToRgba(c.warn, 0.1), border: `1px solid ${hexToRgba(c.warn, 0.4)}`, color: c.warn }}>last refresh failed: {pollErr}</div>}

      {/* you opened a STANDBY — the group is shown anchored on its PRIMARY (archives/seq/history live there) */}
      {viewed && (
        <div className="rounded-lg px-4 py-3 flex items-center gap-3" style={{ background: hexToRgba(c.signal, 0.08), border: `1px solid ${hexToRgba(c.signal, 0.35)}` }}>
          <span className="text-base">⇄</span>
          <div className="text-sm" style={{ color: c.textSecondary }}>
            You opened <span className="mono" style={{ color: c.textPrimary }}>{viewed.db_unique_name}</span> <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded" style={{ color: c.textTertiary, background: c.void }}>{(viewed.role || 'STANDBY').replace('PHYSICAL ', '')} · {viewed.open_mode || ''}</span> — a standby of this group. Showing the group anchored on its primary <span className="mono" style={{ color: c.ok }}>{p.name}</span> (archives, current seq, and lag history live on the primary, not the standby).
          </div>
        </div>
      )}

      {stbys.length > 0 && <DgTopology c={c} p={p} stbys={stbys} />}

      {/* standby grid: one standby gets the full width; two or more split the row */}
      <div className={stbys.length <= 1 ? 'grid grid-cols-1 gap-4' : 'grid grid-cols-1 md:grid-cols-2 gap-4'}>
        {stbys.map((sb, i) => <DgStandbyCard key={i} c={c} p={p} sb={sb} />)}
      </div>

      {/* recent archives propagation */}
      <SectionCard c={c} title={`Recent archives · propagation${cfg.logs !== 10 ? ' (last ' + cfg.logs + ')' : ''}`} action={<span className="text-[11px]" style={{ color: c.textTertiary }}>source: primary</span>}>
        {logs.length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>No recent completed archives on the primary.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr style={{ borderBottom: `1px solid ${c.hairline}` }}>
                <th className="px-5 py-2 text-left mono" style={{ color: c.textTertiary }}>Seq #</th>
                <th className="px-5 py-2 text-left mono" style={{ color: c.textTertiary }}>Completed</th>
                <th className="px-5 py-2 text-left mono" style={{ color: c.textTertiary }}>Age</th>
                {stbyCols.map((s) => <th key={s} className="px-5 py-2 text-left mono" style={{ color: c.textTertiary }}>{s}</th>)}
                <th className="px-5 py-2 text-left mono" style={{ color: c.textTertiary }}>Status</th>
                <th className="px-5 py-2 text-left mono" style={{ color: c.textTertiary }}>Archive</th>
              </tr></thead>
              <tbody>
                {logs.map((lg) => {
                  const st = lg.per || {};
                  const vals = stbyCols.map((s) => (st[s] || 'unknown'));
                  const worst = vals.includes('missing') ? 'crit' : vals.includes('recvd') ? 'warn' : vals.includes('unknown') ? 'unknown' : 'ok';
                  const wLabel = worst === 'ok' ? 'All applied' : worst === 'warn' ? 'Applying' : worst === 'crit' ? 'Missing' : '—';
                  const wColor = worst === 'ok' ? c.ok : worst === 'warn' ? c.warn : worst === 'crit' ? c.crit : c.textTertiary;
                  const age = lg.at ? agoLabel(lg.at) : '';
                  return (
                  <tr key={lg.seq} className="row-hover" style={{ borderTop: `1px solid ${c.hairline}` }}>
                    <td className="px-5 py-2 mono" style={{ color: c.textPrimary }}>{lg.seq}</td>
                    <td className="px-5 py-2 mono" style={{ color: c.textSecondary }}>{lg.at || '—'}</td>
                    <td className="px-5 py-2 mono" style={{ color: c.textTertiary }}>{age}</td>
                    {stbyCols.map((s) => <td key={s} className="px-5 py-2"><DgPropagation status={(lg.per && lg.per[s]) || 'unknown'} c={c} /></td>)}
                    <td className="px-5 py-2"><span className="text-[10px] mono uppercase tracking-wide px-2 py-0.5 rounded" style={{ color: wColor, background: hexToRgba(wColor === c.textTertiary ? c.signal : wColor, 0.12) }}>{wLabel}</span></td>
                    <td className="px-5 py-2 mono max-w-[220px]" title={lg.name || ''}><span className="block truncate" style={{ color: c.textTertiary }}>{lg.name ? lg.name.split('/').pop() : '—'}</span></td>
                  </tr>);
                })}
              </tbody>
            </table>
          </div>)}
      </SectionCard>

      {/* diagnostics note */}
      {cfg.showDiagnostics && (
        <SectionCard c={c} title="Diagnostics">
          <div className="p-5 text-xs flex flex-col gap-1.5">
            <p style={{ color: c.textSecondary }}>Primary <span className="mono" style={{ color: c.textPrimary }}>{p.name}</span> · role <span className="mono" style={{ color: c.ok }}>{p.role}</span> · open <span className="mono" style={{ color: c.textPrimary }}>{p.open_mode}</span> · seq <span className="mono" style={{ color: c.textPrimary }}>{p.seq ?? '—'}</span></p>
            {stbys.map((sb, i) => (
              <p key={i} style={{ color: c.textSecondary }}>Standby <span className="mono" style={{ color: c.textPrimary }}>{sb.db_unique_name || sb.name}</span> · role <span className="mono" style={{ color: /STANDBY/.test(sb.role || '') ? c.ok : c.warn }}>{sb.role || 'unknown'}</span> · open <span className="mono" style={{ color: c.textPrimary }}>{sb.open_mode || '—'}</span> · telemetry {sb.age_h != null ? sb.age_h + 'h ago' : 'n/a'}{sb.resolved === false ? ' · <span style={{color:c.crit}}>unresolved</span>' : ''}</p>))}
            <p style={{ color: c.textTertiary }}>Thresholds (v5): lag warn 5m · crit 15m · gap warn 3 · crit 5 logs (0–1 normal). Roles come from the live probe, not the registry.</p>
          </div>
        </SectionCard>
      )}

      <DgHistory c={c} dbId={primaryDbId} h0={(g && g.history) || (data && data.history)} />

      {/* broker console + switch log (modals) */}
      <DgBrokerModal c={c} open={brokerOpen || diagOpen} onClose={() => { setBrokerOpen(false); setDiagOpen(false); }} p={p} stbys={stbys} initial={diagOpen ? 'validate' : null} onDone={onRefresh} />
      <RedoActionModal c={c} open={switchLogOpen} onClose={() => setSwitchLogOpen(false)} spec={REDO_ACTION_SPECS.switch} dbId={p.db_id} dbName={p.name} env={env} onDone={onRefresh} />
    </div>
  );
}
// Picture-in-Picture DR watch control: provided by the app shell so any Data Guard tab can start/stop
// the floating live-DR widget without prop-drilling through the detail tree.
const PipCtx = createContext({ activeFor: null, start: () => {}, stop: () => {} });
function usePip() { return useContext(PipCtx); }

// ---- Backups tab (no live RMAN source -> real empty state) ----
// ===========================================================================
// BATCH 22 — Backups tab (RMAN). Facts come from V$RMAN_BACKUP_JOB_DETAILS through the SAME code the collector uses
// (_backupstat); thresholds and the resulting alerts live in ONE place (the hub alert engine) and are shown here from it.
// ===========================================================================
const fmtAgeH = (h) => (h == null ? 'never' : h < 1 ? Math.max(1, Math.round(h * 60)) + ' min ago' : h < 48 ? Math.round(h) + ' h ago' : Math.round(h / 24) + ' days ago');
const fmtSecs = (s) => (s == null ? '—' : s < 90 ? s + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h');
const BK_KINDS = ['backup_failed', 'no_backup', 'backup_stale', 'archbackup_stale'];
const bkTone = (c, st) => (/^FAILED/.test(st || '') || st === 'COMPLETED WITH ERRORS' ? c.crit : /WARNINGS|^RUNNING/.test(st || '') ? c.warn : st === 'COMPLETED' ? c.ok : c.textSecondary);

function BackupTrend({ c, dbId, refreshKey }) {
  const [days, setDays] = useState(30); const [res, setRes] = useState(null); const [err, setErr] = useState('');
  useEffect(() => {
    let live = true; setErr('');
    api('/api/cur/backup-history?database_id=' + dbId + '&days=' + days).then((r) => { if (live) setRes(r); }).catch((e) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [dbId, days, refreshKey]);
  const jobs = ((res && res.jobs) || []).filter((j) => j.start).map((j) => ({ label: fmtDateTime(j.start), full: j.start, min: Math.round((j.elapsed_s || 0) / 6) / 10, gb: j.output_gb || 0, status: j.status, type: j.type }));
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const axis = { fontSize: 10, fill: c.textTertiary };
  const tip = { backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 11, color: c.textPrimary };
  const bars = (key, name, unit) => (
    <div style={{ height: 160 }}><ResponsiveContainer width="100%" height="100%"><BarChart data={jobs} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
      <XAxis dataKey="label" tick={axis} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={40} tickFormatter={(v) => fmtAxis(v, days <= 7)} /><YAxis tick={axis} axisLine={false} tickLine={false} />
      <Tooltip contentStyle={tip} cursor={{ fill: hexToRgba(c.signal, 0.08) }} formatter={(v, n, p) => [v + ' ' + unit, name + ' · ' + (p.payload.type || '') + ' · ' + (p.payload.status || '')]} />
      <Bar dataKey={key} radius={[3, 3, 0, 0]} isAnimationActive={false}>{jobs.map((j, k) => <Cell key={k} fill={bkTone(c, j.status)} />)}</Bar></BarChart></ResponsiveContainer></div>);
  return (
    <SectionCard c={c} title="Job history (every job the collector has seen)" action={<select value={days} onChange={(e) => setDays(Number(e.target.value))} className="focusable text-xs px-2 py-1 rounded-md" style={sel} aria-label="History range"><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={180}>Last 180 days (6 months)</option><option value={365}>Last 365 days</option></select>}>
      {err ? <p className="p-5 text-xs" style={{ color: c.crit }}>{err}</p>
        : !res ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Loading…</p>
        : res.missing ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>History is not available yet — it needs migration 030 on the hub database and agent 1.10.0 on this server.</p>
        : jobs.length < 2 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Collecting… jobs are stored as the collector sees them (it looks at the last 3 days each cycle), so the history builds up from now on.</p>
        : (<div className="grid grid-cols-2 gap-4 p-4">
            <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Duration per job, minutes · red = failed, amber = warnings/running</p>{bars('min', 'duration', 'min')}</div>
            <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Backup output per job, GB</p>{bars('gb', 'output', 'GB')}</div>
          </div>)}
    </SectionCard>
  );
}

// ================= batch 24: Backups = LOGICAL | PHYSICAL · Instance (SGA/PGA) · Parameters =================
const fmtB = (b) => { if (b == null || b === '') return '—'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let v = Number(b); let i = 0; while (v >= 1024 && i < 4) { v /= 1024; i++; } return (i === 0 ? String(Math.round(v)) : v.toFixed(v >= 100 ? 0 : 1)) + ' ' + u[i]; };
const LB_OVERDUE_H = 24;     // the logical backup runs daily: nothing successful for a day is "overdue" (display rule; collector alert comes later)
const lbTone = (c, st) => (st === 'Successful' ? c.ok : st === 'Failed/Warning' ? c.warn : st === 'Failed' ? c.crit : c.textSecondary);
const mbBytes = (mb) => (mb == null ? null : Number(mb) * 1048576);

function LogTableNote({ c, lt, tables, dbId, pdbId, canRun, onDone }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  async function redetect() {
    setBusy(true); setErr('');
    try { await api('/api/registry/databases/' + dbId + '/logtables/resolve', { method: 'POST', body: JSON.stringify(pdbId ? { pdb_id: Number(pdbId) } : {}) }); await onDone(); } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  return (
    <div className="flex items-center gap-2 flex-wrap text-xs" style={{ color: c.textTertiary }}>
      {lt ? <span>Reading <span className="mono" style={{ color: c.textSecondary }}>{lt.owner}.{lt.table}</span> — the owner was discovered for this database, not assumed.</span> : <span>Log table not located on this database yet.</span>}
      {tables && tables.length > 0 && <span title={tables.map((t) => t.kind + ': ' + (t.resolved ? t.owner : 'not found')).join('\n')} className="underline decoration-dotted">all log tables</span>}
      {canRun && <button onClick={redetect} disabled={busy} className="focusable flex items-center gap-1 px-2 py-1 rounded-md ml-auto" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}><RefreshCw size={11} />{busy ? 'Detecting…' : 'Re-detect'}</button>}
      {err && <span style={{ color: c.crit }}>{err}</span>}
    </div>
  );
}

// Smart SI unit for byte-ish chart axes: values are in MB; pick MB/GB/TB so ticks stay readable (1000-based, like fmtB's spirit but for axes).
function autoUnit(mbs) {
  const v = (mbs || []).filter((x) => x != null).map(Number);
  const mx = v.length ? Math.max(...v) : 0;
  if (mx <= 0) return { unit: 'MB', f: (x) => (x == null ? '—' : String(Math.round(x))) };
  if (mx < 1000) return { unit: 'MB', f: (x) => (x == null ? '—' : String(Math.round(x))) };
  if (mx < 1000 * 1000) return { unit: 'GB', f: (x) => (x == null ? '—' : (x / 1000).toFixed(x / 1000 >= 100 ? 0 : 1)) };
  return { unit: 'TB', f: (x) => (x == null ? '—' : (x / 1000 / 1000).toFixed(1)) };
}
function LogicalBackups({ c, data, loading, error, onRefresh, dbId, pdbId, canRun }) {
  const [dbf, setDbf] = useState(''); const [open, setOpen] = useState(null);
  // Windowed data: one dataset per selected timeline, fetched from the API with a since= window.
  const [winRows, setWinRows] = useState(null); const [winTotal, setWinTotal] = useState(null); const [winLoading, setWinLoading] = useState(false); const [winErr, setWinErr] = useState('');
  const [extra, setExtra] = useState([]); const [loadingMore, setLoadingMore] = useState(false); const [errorsOnly, setErrorsOnly] = useState(false);
  const [cls, setCls] = useState('Full'); const [days, setDays] = useState(30); const [sinceMode, setSinceMode] = useState(false); const [sinceP, setSinceP] = useState({ y: '', m: '', d: '' }); const [rangeMode, setRangeMode] = useState('recent'); const [sinceDraft, setSinceDraft] = useState(false); const [loadingAll, setLoadingAll] = useState(false); const [calY, setCalY] = useState(new Date().getFullYear()); const [calM, setCalM] = useState(new Date().getMonth()); const [calOpen, setCalOpen] = useState(false);
  const [dbfKey, setDbfKey] = useState(dbId + ':' + (pdbId || ''));
  // ISO start-date for the selected timeline (null = no bound = all history)
  const isoDay = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const windowSince = (() => { if (rangeMode === 'all') return null; if (sinceMode && sinceP.y && sinceP.m && sinceP.d) return sinceP.y + '-' + sinceP.m + '-' + sinceP.d; const t = new Date(Date.now() - days * 86400000); return isoDay(t); })();
  const winKey = dbId + ':' + (pdbId || '') + ':' + (windowSince || 'all') + ':' + (sinceMode ? 's' : 'p');
  const fetchPage = useCallback(async (since, limit, offset) => {
    const q = '/api/cur/live/logicalbackups?database_id=' + dbId + (pdbId ? '&pdb_id=' + pdbId : '') + (since ? '&since=' + since : '') + '&fresh=0&limit=' + limit + '&offset=' + offset;
    const d = await api(q); return ((d && d.logicalbackups) || {});
  }, [dbId, pdbId]);
  const loadWindow = useCallback(async (since) => {
    setWinLoading(true); setWinErr('');
    try {
      const first = await fetchPage(since, 500, 0);
      const total = (first && first.total_rows) || 0;
      const acc = (first.history) || [];
      let off = acc.length;
      while (off < total) {
        const r = await fetchPage(since, 500, off);
        const more = (r.history) || [];
        if (!more.length) break;
        acc.push(...more); off += more.length;
      }
      if (winKeyRef.current !== winKey) return;   // a newer window request superseded this one
      setWinRows(acc); setWinTotal(total); setExtra([]);
    } catch (e) { if (winKeyRef.current === winKey) setWinErr(e.message); }
    finally { if (winKeyRef.current === winKey) setWinLoading(false); }
  }, [dbId, pdbId, fetchPage, winKey]);
  const winKeyRef = useRef(winKey); winKeyRef.current = winKey;
  useEffect(() => { loadWindow(windowSince); }, [winKey]);   // one fetch per timeline — the chart and table always match the dropdown
  useEffect(() => { setWinRows(null); setWinTotal(null); setWinErr(''); setRangeMode('recent'); setSinceMode(false); }, [dbfKey]);   // reset on db change
  useEffect(() => { if (dbfKey !== dbId + ':' + (pdbId || '')) { setExtra([]); setErrorsOnly(false); setDbfKey(dbId + ':' + (pdbId || '')); } }, [dbId, pdbId]);
  // Source of truth: the windowed dataset once loaded; until then fall back to the parent's first page so the tab never blanks.
  const allRuns = winRows != null ? winRows : ((data && data.history) || []);
  const totalRuns = winRows != null ? (winTotal != null ? winTotal : winRows.length) : (data && data.total_rows != null ? data.total_rows : allRuns.length);
  const hasMore = allRuns.length + extra.length < totalRuns;
  const loadMore = async () => {
    if (loadingMore || !hasMore || winLoading) return;
    setLoadingMore(true);
    try {
      const offset = allRuns.length + extra.length;
      const r = await fetchPage(windowSince, 60, offset);
      const page = (r.history) || [];
      if (page.length) setExtra((cur) => { const seen = new Set([...allRuns, ...cur].map((x) => x.srno)); return cur.concat(page.filter((x) => !seen.has(x.srno))); });
    } catch (e) { /* keep current rows */ }
    setLoadingMore(false);
  };
  const loadAll = async () => {
    if (loadingMore || !hasMore || winLoading) return;
    setLoadingMore(true);
    try {
      const seen = new Set(allRuns.map((x) => x.srno)); const acc = [...allRuns]; let off = acc.length;
      while (off < totalRuns) {
        const r = await fetchPage(windowSince, 500, off);
        const more = (r.history) || [];
        if (!more.length) break;
        const add = more.filter((x) => !seen.has(x.srno)); if (!add.length) break;
        add.forEach((x) => seen.add(x.srno)); acc.push(...add); off += more.length;
      }
      setWinRows(acc);
    } catch (e) { /* keep current rows */ }
    setLoadingMore(false);
  };
  
  if (loading && !data) return <LiveSpinner c={c} />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No logical backup data" subtitle="Nothing returned by the agent yet." />;
  const note = <LogTableNote c={c} lt={data.logtable} tables={data.logtables} dbId={dbId} pdbId={pdbId} canRun={canRun} onDone={onRefresh} />;
  if (data.resolved === false) return (<div className="flex flex-col gap-3">{note}<SectionCard c={c}><LiveEmpty c={c} title="No logical backup log table found" subtitle="BACKUP_DETAILS was not found under any application schema on this database. If the daily logical backup script logs here, use Re-detect after its first run; otherwise this database simply has no logical backup history." /></SectionCard></div>);
  if (data.found === false || data.usable === false) return (<div className="flex flex-col gap-3">{note}<SectionCard c={c}><LiveEmpty c={c} title="Log table is not usable" subtitle={data.message || 'The table could not be read.'} /></SectionCard></div>);
  const all = allRuns;   // the fetch already applied the selected timeline's window
  let hist = dbf ? all.filter((h) => h.db_name === dbf) : all;
  if (errorsOnly) hist = hist.filter((h) => h.backup_status && h.backup_status !== 'Successful');   // R6b: non-successful only
  const latestBy = {}; hist.forEach((h) => { if (!latestBy[h.backup_class]) latestBy[h.backup_class] = h; });   // history is newest-first
  const classes = (data.classes && data.classes.length ? data.classes : Object.keys(latestBy)).slice(0, 3);
  const okAges = Object.values(data.last_ok || {}).map((x) => x.age_h).filter((x) => x != null);
  const lastOkH = okAges.length ? Math.min(...okAges) : null;
  const overdue = lastOkH == null || lastOkH > LB_OVERDUE_H;
  const newest = hist[0];
  const findings = [];
  if (newest && newest.backup_status === 'Failed') findings.push({ level: 'crit', msg: `The latest ${newest.backup_class} logical backup FAILED ${fmtAgeH(newest.age_h)}${newest.errors && newest.errors[0] ? ' — ' + newest.errors[0] : ''}.` });
  else if (newest && newest.backup_status === 'Failed/Warning') findings.push({ level: 'warn', msg: `The latest ${newest.backup_class} logical backup finished with warnings ${fmtAgeH(newest.age_h)}${newest.errors && newest.errors[0] ? ' — ' + newest.errors[0] : ''}.` });
  if (overdue) findings.push({ level: lastOkH == null || lastOkH > 2 * LB_OVERDUE_H ? 'crit' : 'warn', msg: lastOkH == null ? 'No successful logical backup is recorded in this table.' : `No successful logical backup for ${fmtAgeH(lastOkH).replace(' ago', '')} (expected at least every ${LB_OVERDUE_H} h).` });

  // ---- redesigned cards + charts (ported from the test_Backups view) ----
  const ok = (r) => r.backup_status === 'Successful';
  const tone = (st) => (st === 'Successful' ? c.ok : st === 'Failed/Warning' ? c.warn : st === 'Failed' ? c.crit : c.textSecondary);
  const axis = { fill: c.textTertiary, fontSize: 10 };
  const tip = { backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 11, color: c.textPrimary };
  const selStyle = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const hmsToS = (v) => { if (v == null || v === '') return null; const m = String(v).match(/^\s*(\d+):(\d{1,2}):(\d{1,2})\s*$/); return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null; };
  const MONTHS = { JAN:1, FEB:2, MAR:3, APR:4, MAY:5, JUN:6, JUL:7, AUG:8, SEP:9, OCT:10, NOV:11, DEC:12 };
  const isoOf = (v) => { const s = (v instanceof Date) ? (v.getFullYear() + '-' + String(v.getMonth()+1).padStart(2,'0') + '-' + String(v.getDate()).padStart(2,'0')) : String(v || '');
    let m = s.match(/^\d{4}-\d{2}-\d{2}/); if (m) return m[0];
    m = s.match(/^\s*(\d{1,2})-([A-Za-z]{3})-(\d{2,4})/);
    if (m) { const dd = m[1].padStart(2,'0'); const mon = MONTHS[m[2].toUpperCase()]; const yy = Number(m[3].length === 2 ? '20' + m[3] : m[3]);
      if (!mon) return ''; return yy + '-' + String(mon).padStart(2,'0') + '-' + dd; }
    return ''; };
  const dLabel = (s) => (s == null || s === '' ? '—' : fmtDateTime(s));   // full: DD-MM-YYYY HH:MI:SS AM
  const tOf = (s) => { const v = String(s || '').trim(); if (!v) return null; // new agent format: YYYY-MM-DD HH24:MI:SS (fixed format, NLS-proof)
    let m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?$/); if (m) { return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), m[4] != null ? Number(m[4]) : 0, m[5] != null ? Number(m[5]) : 0, m[6] != null ? Number(m[6]) : 0).getTime(); } // legacy DD-MON-RR / DD-MON-YYYY (pre-fix rows): fall back to month-name parse
    m = v.match(/^\s*(\d{1,2})-([A-Za-z]{3})-(\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/); if (m) { const MON = { JAN:0, FEB:1, MAR:2, APR:3, MAY:4, JUN:5, JUL:6, AUG:7, SEP:8, OCT:9, NOV:10, DEC:11 }; const mon = MON[m[2].toUpperCase()]; if (mon == null) return null; const yy = Number(m[3].length === 2 ? '20' + m[3] : m[3]); return new Date(yy, mon, Number(m[1]), m[4] != null ? Number(m[4]) : 0, m[5] != null ? Number(m[5]) : 0, m[6] != null ? Number(m[6]) : 0).getTime(); } const d = new Date(v.replace(' ', 'T')); return isNaN(d.getTime()) ? null : d.getTime(); };
  const tFmt = (ms) => fmtDateTime(ms);   // full: DD-MM-YYYY HH:MI:SS AM (ticks + tooltip)
  const todayISO = isoOf(new Date());
  
  const allHist = hist;
  const spanDates = allRuns.map((h) => isoOf(h.bkp_date)).filter(Boolean).sort();
  const dataOldest = isoOf((data && data.oldest) || '') || spanDates[0] || '';
  const histC = cls === 'all' ? allHist : allHist.filter((h) => h.backup_class === cls);
  const asc = [...histC].reverse();
  const lastFullFor = (clsKey) => {
    const rows = allRuns.filter((h) => h.backup_class === clsKey);
    const lf = rows.find(ok) || rows[0];
    const okRows = rows.filter(ok);
    const avgS = okRows.length ? okRows.reduce((a, r) => a + (r.bkp_took_s || 0), 0) / okRows.length : null;
    const deltaS = lf && lf.bkp_took_s != null && avgS != null ? lf.bkp_took_s - avgS : null;
    const lo = (data.last_ok || {})[clsKey];
    return { lf, deltaS, avgS, ageH: lo ? lo.age_h : (lf ? lf.age_h : null) };
  };
  const tot = allHist.length, okN = allHist.filter(ok).length, rate = tot ? Math.round((okN / tot) * 100) : null;
  const lastOkRow = allHist.find(ok);
  const rpoH = lastOkRow ? lastOkRow.age_h : null;
  const RPO_TARGET_H = 24;
  const sla = rpoH == null ? 'unknown' : rpoH <= RPO_TARGET_H ? 'On Track' : 'At Risk';
  const slaTone = sla === 'On Track' ? 'ok' : sla === 'At Risk' ? 'warn' : undefined;
  const sizeChart = asc.map((h) => ({ t: tOf(h.bkp_date), label: fmtAxis(h.bkp_date, days <= 7), db: h.total_db_size_mb != null ? h.total_db_size_mb : 0, raw: h.size_mb != null ? h.size_mb : 0, comp: h.size_gzip_mb != null ? h.size_gzip_mb : 0 })).filter((d) => d.t != null);   // zero/null sizes plot as 0 -> visible drops
  const sizeMax = sizeChart.length ? Math.max(...sizeChart.flatMap((d) => [d.db, d.raw, d.comp])) : 0;
  const sizeDom = sizeMax > 0 ? [0, sizeMax * 1.08] : [0, 1];   // single honest scale: 0 baseline, headroom above the max
  const gb = (v) => (v == null ? '—' : (v / 1024).toFixed(1) + ' GB');
  const durChart = asc.map((h) => { const e = h.bkp_took_s || 0, z = hmsToS(h.zip_time_taken) || 0, cp = hmsToS(h.scp_time_taken) || 0; return { t: tOf(h.bkp_date), label: fmtAxis(h.bkp_date, days <= 7), export: e, zip: z, copy: cp, total: e + z + cp, status: h.backup_status }; }).filter((d) => d.t != null);
  const hasDur = durChart.some((d) => d.export || d.zip || d.copy);
  const mkTicks = (rows, n) => { if (!rows.length) return []; const ts = rows.map((r) => r.t); const lo = Math.min(...ts), hi = Math.max(...ts);
    if (lo === hi) return [fmtAxis(lo)]; const step = (hi - lo) / (n - 1); return Array.from({ length: n }, (_, i) => fmtAxis(lo + step * i)); };
  const sizeTicks = mkTicks(sizeChart, 7); const durTicks = mkTicks(durChart, 7);
  const sizeDomain = sizeChart.length ? (() => { const lo = Math.min(...sizeChart.map((d) => d.t)), hi = Math.max(...sizeChart.map((d) => d.t)); const pad = (hi - lo) * 0.02 || 86400000; return [lo - pad, hi + pad]; })() : undefined;
  const durGap = durChart.length > 1 ? Math.min(...durChart.slice(1).map((d, i) => d.t - durChart[i].t)) : 0;
  const durHalf = (durGap > 0 ? durGap : 86400000) * 0.4;
  const statusBands = durChart.filter((d) => d.status && d.status !== 'Successful').map((d) => ({ t: d.t, st: d.status }));
  const durDomain = durChart.length ? (() => { const lo = Math.min(...durChart.map((d) => d.t)), hi = Math.max(...durChart.map((d) => d.t)); const pad = (hi - lo) * 0.03 || 86400000; return [lo - pad, hi + pad]; })() : undefined;
  const lastBackupCard = (clsKey) => {
    const { lf, deltaS, avgS, ageH } = lastFullFor(clsKey);
    return (
      <div className="rounded-xl p-4 fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-1.5"><p className="text-xs" style={{ color: c.textTertiary }}>Last {clsKey} Backup</p></div>
          {deltaS != null && Math.abs(deltaS) > 60 && <span className="text-[10px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: deltaS > 0 ? hexToRgba(c.warn, 0.14) : hexToRgba(c.ok, 0.14), color: deltaS > 0 ? c.warn : c.ok }}>{deltaS > 0 ? '+' : ''}{fmtDur(deltaS)} vs. avg</span>}
        </div>
        <p className="text-3xl mono mt-1.5" style={{ color: lf ? tone(lf.backup_status) : c.textTertiary }}>{lf ? lf.backup_status : '—'}</p>
        <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{lf ? `${fmtAgeH(ageH)} · ${fmtB(mbBytes(lf.size_gzip_mb != null ? lf.size_gzip_mb : lf.size_mb))} compressed · ${fmtDur(lf.bkp_took_s)}${avgS != null ? ' · avg ' + fmtDur(avgS) : ''}` : `no ${clsKey} runs recorded in this log table`}</p>
      </div>
    );
  };
  const pill = (key, label) => (<button onClick={() => setCls(key)} className="focusable text-[11px] px-2.5 py-1 rounded-md" style={{ backgroundColor: cls === key ? c.signal : c.raised, color: cls === key ? c.onSignal : c.textSecondary, border: `1px solid ${cls === key ? c.signal : c.hairline}` }}>{label}</button>);

  const chip = (st) => <span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(lbTone(c, st), 0.14), color: lbTone(c, st) }}>{st || '—'}</span>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
      {note}
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs" style={{ color: c.textTertiary }}>Data Pump (expdp) backups logged by the daily logical backup script · status is the script's own: Successful / Failed/Warning / Failed</span>
        {(data.db_names || []).length > 1 && <select value={dbf} onChange={(e) => setDbf(e.target.value)} aria-label="Database name" className="focusable text-xs px-2 py-1 rounded-md ml-auto" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}><option value="">All names</option>{data.db_names.map((n) => <option key={n} value={n}>{n}</option>)}</select>}
        <button onClick={onRefresh} className={'focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md' + ((data.db_names || []).length > 1 ? '' : ' ml-auto')} style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button>
        <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} style={{ accentColor: c.crit }} />Errors only</label>
      </div>
      </div>
      <FindingList c={c} list={findings} />
      <div className="grid grid-cols-3 gap-4">
        {(['Full', 'Structure'].filter((k) => classes.includes(k))).map((k) => <div key={k}>{lastBackupCard(k)}</div>)}
        <div className="rounded-xl p-4 fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
          <div className="flex items-start justify-between"><p className="text-xs" style={{ color: c.textTertiary }}>30-Day SLA &amp; RPO</p><span className="text-[10px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: slaTone ? hexToRgba(c[slaTone], 0.14) : c.raised, color: slaTone ? c[slaTone] : c.textTertiary }}>SLA {sla}</span></div>
          <p className="text-3xl mono mt-1.5" style={{ color: rate != null && rate < 100 ? (rate < 90 ? c.crit : c.warn) : c.ok }}>{rate != null ? rate + '% Success' : '—'}</p>
          <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{okN} ok, {tot - okN} failed/warnings · RPO {rpoH != null ? fmtAgeH(rpoH) : '—'} (target {RPO_TARGET_H}h)</p>
        </div>
      </div>
      <div className="rounded-xl p-4 fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <p className="text-sm font-medium" style={{ color: c.textPrimary }}>Backup history</p>
          <div className="flex items-center gap-2 flex-wrap">
              <select value={rangeMode === 'all' ? 'all' : ((sinceMode || sinceDraft) ? 'since' : String(days))} onChange={(e) => { const v = e.target.value; if (v === 'all') { setRangeMode('all'); setSinceMode(false); setSinceDraft(false); } else if (v === 'since') { setSinceDraft(true);
                const t = new Date(); setSinceP({ y: String(t.getFullYear()), m: String(t.getMonth()+1).padStart(2,'0'), d: String(t.getDate()).padStart(2,'0') }); setCalY(t.getFullYear()); setCalM(t.getMonth()); setCalOpen(true); } else { setRangeMode('recent'); setDays(Number(v)); setSinceMode(false); setSinceDraft(false); } }} className="focusable text-xs px-2 py-1 rounded-md" style={selStyle} aria-label="History range">
                <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="180">Last 180 days (6 months)</option><option value="365">Last 365 days</option><option value="all">{loadingAll ? 'Loading all…' : 'All recorded history'}</option><option value="since">Since…</option>
              </select>
              {(sinceMode || sinceDraft) && <div className="relative flex items-center gap-2">
                {/* trigger button shows the selected since-date */}
                <button onClick={() => setCalOpen((o) => !o)} className="focusable text-xs px-2.5 py-1.5 rounded-md flex items-center gap-1.5" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }}>
                  <Calendar size={13} style={{ color: c.signal }} />
                  <span className="mono">{sinceP.y && sinceP.m && sinceP.d ? sinceP.d + '-' + sinceP.m + '-' + sinceP.y : 'Pick date'}</span>
                  <ChevronDown size={12} style={{ color: c.textTertiary }} />
                </button>
                {/* popover */}
                {calOpen && <div className="absolute left-0 top-full mt-1 z-50 rounded-lg overflow-hidden select-none w-[268px]" style={{ border: `1px solid ${c.hairline}`, backgroundColor: c.surface, boxShadow: '0 8px 28px rgba(0,0,0,0.22)' }}>
                  {/* header: month + year jump selects + nav */}
                  <div className="flex items-center gap-1.5 px-2.5 py-2" style={{ borderBottom: `1px solid ${c.hairline}`, backgroundColor: c.raised }}>
                    <button onClick={() => { setCalM((m) => { if (m === 0) { setCalY((y) => y-1); return 11; } return m-1; }); }} className="focusable w-6 h-6 rounded flex items-center justify-center" style={{ color: c.textSecondary, backgroundColor: 'transparent', border: 'none' }} aria-label="Previous month"><ChevronLeft size={14} /></button>
                    <select value={calM} onChange={(e) => setCalM(Number(e.target.value))} className="focusable text-xs px-1 py-1 rounded outline-none cursor-pointer" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}`, flex: 1 }} aria-label="Month">
                      {['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((mn, idx) => <option key={mn} value={idx}>{mn}</option>)}
                    </select>
                    <select value={calY} onChange={(e) => setCalY(Number(e.target.value))} className="focusable text-xs px-1 py-1 rounded outline-none cursor-pointer mono" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}`, width: 70 }} aria-label="Year">
                      {(() => { const lo = Number((dataOldest || '2000').slice(0,4)); const hi = Number(isoOf(new Date()).slice(0,4)); return Array.from({length: hi-lo+1}, (_,x)=> lo+x).map((yy) => <option key={yy} value={yy}>{yy}</option>); })()}
                    </select>
                    <button onClick={() => { setCalM((m) => { if (m === 11) { setCalY((y) => y+1); return 0; } return m+1; }); }} className="focusable w-6 h-6 rounded flex items-center justify-center" style={{ color: c.textSecondary, backgroundColor: 'transparent', border: 'none' }} aria-label="Next month"><ChevronRight size={14} /></button>
                  </div>
                  {/* weekday headers */}
                  <div className="grid grid-cols-7 px-2 pt-2">
                    {['Su','Mo','Tu','We','Th','Fr','Sa'].map((d) => (<div key={d} className="text-[10px] text-center py-1" style={{ color: c.textTertiary }}>{d}</div>))}
                  </div>
                  {/* day grid */}
                  <div className="grid grid-cols-7 px-2 pb-2 pt-0.5">
                    {(() => {
                      const firstDow = new Date(calY, calM, 1).getDay();
                      const daysInMonth = new Date(calY, calM+1, 0).getDate();
                      const todayISO = isoOf(new Date());
                      const minISO = dataOldest || '';
                      const cells = [];
                      for (let b = 0; b < firstDow; b++) cells.push(<div key={'b'+b} />);
                      for (let d = 1; d <= daysInMonth; d++) {
                        const iso = calY + '-' + String(calM+1).padStart(2,'0') + '-' + String(d).padStart(2,'0');
                        const disabled = (minISO && iso < minISO) || iso > todayISO;
                        const selected = sinceP.y === String(calY) && sinceP.m === String(calM+1).padStart(2,'0') && sinceP.d === String(d).padStart(2,'0');
                        const isToday = iso === todayISO;
                        cells.push(
                          <button key={d} disabled={disabled} onClick={() => { setSinceP({ y: String(calY), m: String(calM+1).padStart(2,'0'), d: String(d).padStart(2,'0') }); setSinceMode(true); setSinceDraft(false); setCalOpen(false); }}
                            className="focusable text-[11px] h-7 rounded-md flex items-center justify-center"
                            style={{
                              backgroundColor: selected ? c.signal : (isToday ? hexToRgba(c.signal, 0.12) : 'transparent'),
                              color: disabled ? c.textTertiary : (selected ? c.onSignal : (isToday ? c.signal : c.textPrimary)),
                              border: isToday && !selected ? `1px solid ${c.signal}` : '1px solid transparent',
                              fontWeight: selected ? 600 : 400,
                              cursor: disabled ? 'not-allowed' : 'pointer'
                            }}
                            aria-label={iso}
                          >{d}</button>
                        );
                      }
                      return cells;
                    })()}
                  </div>
                  {/* footer: Today + Done */}
                  <div className="flex items-center justify-between px-2.5 py-2" style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: c.raised }}>
                    <button onClick={() => { const t = new Date(); setCalY(t.getFullYear()); setCalM(t.getMonth()); setSinceP({ y: String(t.getFullYear()), m: String(t.getMonth()+1).padStart(2,'0'), d: String(t.getDate()).padStart(2,'0') }); setSinceMode(true); setSinceDraft(false); setCalOpen(false); }} className="focusable text-[11px] px-2 py-1 rounded" style={{ color: c.textSecondary, backgroundColor: 'transparent', border: `1px solid ${c.hairline}` }}>Today</button>
                    <button onClick={() => { setSinceMode(true); setSinceDraft(false); setCalOpen(false); }} className="focusable text-[11px] px-2.5 py-1 rounded" style={{ color: c.onSignal, backgroundColor: c.signal, border: 'none' }}>Done</button>
                  </div>
                </div>}
                <button onClick={() => { setSinceMode(false); setSinceDraft(false); setCalOpen(false); setDays(365); }} className="focusable text-[11px] px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, border: `1px solid ${c.hairline}` }}>Clear</button>
              </div>}
              <div className="flex gap-1 ml-auto">{pill('all', 'All Run Types')}{classes.map((k) => pill(k, k.toLowerCase() === 'full' ? 'Full Only' : k + ' Only'))}</div>
            </div>
        </div>
        {winErr && <p className="text-xs mb-2" style={{ color: c.warn }}>History load failed ({winErr}) — showing what loaded so far.</p>}{histC.length < 2 ? <p className="text-xs" style={{ color: c.textTertiary }}>Not enough runs in this filter to chart.</p> : (
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Database size vs. backup size (GB) · area = total DB, lines = raw &amp; compressed dump · a drop to the floor = a failed/empty backup</p>
              <div style={{ height: 220 }}><ResponsiveContainer width="100%" height="100%"><ComposedChart data={sizeChart} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <XAxis type="number" dataKey="t" domain={sizeDomain} ticks={sizeTicks} tickFormatter={(v) => fmtAxis(v)} tick={axis} axisLine={false} tickLine={false} />
                <YAxis tick={axis} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => (v / 1024).toFixed(0) + ' GB'} domain={sizeDom} />
                <Tooltip contentStyle={tip} cursor={{ fill: hexToRgba(c.signal, 0.06) }} formatter={(v, n) => [v != null ? gb(v) : '—', n]} labelFormatter={(l) => (l != null ? fmtDateTime(l) : '')} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Area type="monotone" dataKey="db" name="Total DB Size" fill={hexToRgba(c.signal, 0.25)} stroke={c.signal} strokeWidth={2} isAnimationActive={false} connectNulls />
                <Line type="monotone" dataKey="raw" name="Raw Dump" stroke={c.warn} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
                <Line type="monotone" dataKey="comp" name="Compressed" stroke={c.ok} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
              </ComposedChart></ResponsiveContainer></div>
            </div>
            <div>
              <p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Stacked duration (minutes) · <span style={{ color: c.signal }}>■</span> export (DB I/O), <span style={{ color: c.warn }}>■</span> zip (CPU/disk), <span style={{ color: c.ok }}>■</span> copy (network) · <span style={{ color: c.warn }}>▨</span> warning / <span style={{ color: c.crit }}>▨</span> failed</p>
              <div style={{ height: 220 }}><ResponsiveContainer width="100%" height="100%"><BarChart data={durChart} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <XAxis type="number" dataKey="t" domain={durDomain} ticks={durTicks} tickFormatter={(v) => fmtAxis(v)} tick={axis} axisLine={false} tickLine={false} /><YAxis tick={axis} axisLine={false} tickLine={false} width={62} tickFormatter={(v) => fmtDur(v)} />
                {statusBands.map((b, i) => (
                <ReferenceArea key={'band'+i} x1={b.t - durHalf} x2={b.t + durHalf} yAxisId={0} 
                  fill={b.st === 'Failed' ? c.crit : c.warn} fillOpacity={0.13} stroke={b.st === 'Failed' ? c.crit : c.warn} strokeOpacity={0.35} strokeDasharray="2 3" strokeWidth={1} />
              ))}
                <Tooltip contentStyle={tip} cursor={{ fill: hexToRgba(c.signal, 0.06) }} formatter={(v, n) => [fmtDur(v), n]} labelFormatter={(l) => (l != null ? fmtDateTime(l) : '')} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="export" name="Export" stackId="a" isAnimationActive={false} fill={c.signal} />
                <Bar dataKey="zip" name="Zip" stackId="a" fill={c.warn} isAnimationActive={false} />
                <Bar dataKey="copy" name="Copy" stackId="a" fill={c.ok} isAnimationActive={false} radius={[3, 3, 0, 0]} />
              </BarChart></ResponsiveContainer></div>
              {!hasDur && <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>No duration data in this window (export time not recorded).</p>}
            </div>
          </div>)}
      </div>
      <SectionCard c={c} title="Runs (click one for its errors and notes)">
        <div className="tbl-scroll"><DataTable c={c} rows={hist} rowKey={(r) => r.srno} empty="No logical backups recorded." thClass="px-4 py-2" sr={false} cols={[
          { key: 'bkp_date', label: 'When' }, { key: 'backup_class', label: 'Class' }, { key: 'backup_status', label: 'Status' }, { key: 'size_mb', label: 'Size', type: 'num' }, { key: 'size_gzip_mb', label: 'Compressed', type: 'num' },
          { key: 'bkp_took_s', label: 'Export took', type: 'num' }, { key: 'zip_status', label: 'Zip' }, { key: 'scp_status', label: 'Copy' }, { key: 'db_name', label: 'Database' }]}
          renderRow={(r) => {
            const isOpen = open === r.srno;
            return (<Fragment>
              <tr className="row-hover cursor-pointer" onClick={() => setOpen(isOpen ? null : r.srno)} style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: isOpen ? c.raised : 'transparent' }}>
                <td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary, whiteSpace: 'nowrap' }}>{dLabel(r.bkp_date)}</td><td className="px-4 py-2">{r.backup_class}</td><td className="px-4 py-2">{chip(r.backup_status)}</td>
                <td className="px-4 py-2 mono text-right text-xs">{fmtB(mbBytes(r.size_mb))}</td><td className="px-4 py-2 mono text-right text-xs">{fmtB(mbBytes(r.size_gzip_mb))}</td><td className="px-4 py-2 mono text-right text-xs">{r.bkp_took_s != null ? fmtDur(r.bkp_took_s) : (r.bkp_time_taken || '—')}</td>
                <td className="px-4 py-2 text-xs" style={{ color: c.textSecondary }}>{r.zip_status || '—'}</td><td className="px-4 py-2 text-xs" style={{ color: c.textSecondary }}>{r.scp_status || '—'}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textTertiary }}>{r.db_name || '—'}</td>
              </tr>
              {isOpen && (
                <tr style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: hexToRgba(c.signal, 0.04) }}>
                  <td colSpan={9} className="px-5 py-3">
                    <div className="flex flex-col gap-3 text-xs">
                      <div className="grid grid-cols-4 gap-4">{[['Started', r.bkp_start_time], ['Ended', r.bkp_end_time], ['Export took', r.bkp_time_taken], ['Whole script took', r.script_total_time], ['Zip took', r.zip_time_taken], ['Copy took', r.scp_time_taken], ['Database size', r.total_db_size_mb != null ? fmtB(mbBytes(r.total_db_size_mb)) : null], ['Host', r.ip_address]].map(([l, v]) => (<div key={l}><p style={{ color: c.textTertiary }}>{l}</p><p className="mono mt-0.5">{v || '—'}</p></div>))}</div>
                      {r.errors && r.errors.length > 0 ? (<div><p style={{ color: c.textTertiary }}>Errors recorded by the script</p><pre className="mono p-2.5 rounded-md mt-1" style={{ backgroundColor: c.void, color: c.crit, border: `1px solid ${c.hairline}`, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{r.errors.join('\n')}</pre></div>) : <p style={{ color: c.textTertiary }}>No errors recorded for this run.</p>}
                      {r.actions_taken && <div><p style={{ color: c.textTertiary }}>Notes from the DBA (ACTIONS_TAKEN)</p><p className="mt-1">{r.actions_taken}</p></div>}
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>);
          }} /></div>
        <div className="flex items-center justify-between px-4 py-2.5" style={{ borderTop: `1px solid ${c.hairline}`, color: c.textTertiary }}>
          <span className="text-[11px]">Showing {hist.length} of {totalRuns} runs{errorsOnly ? ' · non-successful only' : ''}</span>
          {hasMore && !errorsOnly && <div className="flex items-center gap-2">{loadingMore ? <span className="text-[11px]">Loading…</span> : (<>
            <button onClick={loadMore} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}>Load more</button>
            <button onClick={loadAll} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary }}>Load all ({totalRuns - allRuns.length} remaining)</button>
          </>)}</div>}
        </div>
      </SectionCard>
      <p className="text-[11px]" style={{ color: c.textTertiary }}>Ages are computed on the database server. The "overdue" marker is a display rule (no success within {LB_OVERDUE_H} h); a stored alert for it comes with the collector step.</p>
    </div>
  );
}

// ================= batch 25.5: Privileges — who has what (users, roles, system / object / role grants, effective access) =================
const privChip = (c, text, tone) => { const col = tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : tone === 'ok' ? c.ok : tone === 'signal' ? c.signal : c.textTertiary; return <span className="text-[10px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: hexToRgba(col, 0.14), color: col, whiteSpace: 'nowrap' }}>{text}</span>; };
function privFlatSys(g) {
  const out = []; let k = 0;
  ((g.direct && g.direct.sys) || []).forEach((s) => out.push({ _k: k++, privilege: s.privilege, admin: s.admin, source: 'Direct', via: '—', enabled: true }));
  (g.via_roles || []).forEach((v) => (v.sys || []).forEach((s) => out.push({ _k: k++, privilege: s.privilege, admin: s.admin, source: v.via_public ? 'PUBLIC role' : 'Role', via: v.path.slice(1).join(' → '), enabled: v.enabled })));
  ((g.public && g.public.sys) || []).forEach((s) => out.push({ _k: k++, privilege: s.privilege, admin: s.admin, source: 'PUBLIC', via: 'PUBLIC', enabled: true }));
  return out;
}
function privFlatObj(g) {
  const out = []; let k = 0;
  ((g.direct && g.direct.objects) || []).forEach((o) => out.push({ _k: k++, owner: o.owner, object: o.object, type: o.type, privilege: o.privilege, grantable: o.grantable, grantor: o.grantor, source: 'Direct', via: '—', enabled: true }));
  (g.via_roles || []).forEach((v) => (v.objects || []).forEach((o) => out.push({ _k: k++, owner: o.owner, object: o.object, type: o.type, privilege: o.privilege, grantable: o.grantable, grantor: o.grantor, source: v.via_public ? 'PUBLIC role' : 'Role', via: v.path.slice(1).join(' → '), enabled: v.enabled })));
  ((g.public && g.public.objects) || []).forEach((o) => out.push({ _k: k++, owner: o.owner, object: o.object, type: o.type, privilege: o.privilege, grantable: false, grantor: o.grantor, source: 'PUBLIC', via: 'PUBLIC', enabled: true }));
  return out;
}
// R7: show what a role / PUBLIC node actually carries (its system privileges + objects), not just counts.
const PRIVEE_MAX = 40;   // cap per-node children so a hugely-granted role doesn't flood the map
function carryChildren(items, base) {
  const arr = (items || []).slice(0, PRIVEE_MAX);
  const out = arr.map((s, i) => {
    const name = s.privilege || (s.object ? `${s.owner}.${s.object}` : '');
    return { id: `${base}-${i}`, label: name + (s.admin ? ' (ADMIN)' : '') + (s.privilege && s.privilege !== (s.object ? `${s.owner}.${s.object}` : '') && !s.object ? '' : (s.type ? ' · ' + s.type : '')), sublabel: s.object ? s.privilege + (s.grantable ? ' (grantable)' : '') : (s.admin ? 'admin option' : '') };
  });
  const extra = (items || []).length - arr.length;
  if (extra > 0) out.push({ id: `${base}-more`, label: `+ ${extra} more`, sublabel: 'see the Grants list' });
  return out;
}
function buildPrivTree(g) {
  const byRole = {};
  (g.via_roles || []).forEach((v) => {
    // what this role carries: its own system privileges + object grants
    const sysKids = carryChildren(v.sys, 'r-' + v.role + '-s');
    const objKids = carryChildren(v.objects, 'r-' + v.role + '-o');
    const carry = [];
    if (v.sys && v.sys.length) carry.push({ id: 'r-' + v.role + '-sys', label: `System (${v.sys.length})`, children: sysKids });
    if (objKids.length) carry.push({ id: 'r-' + v.role + '-obj', label: `Objects (${v.object_count})`, sublabel: v.objects_listed === false ? 'counts only' : undefined, children: objKids });
    byRole[v.role] = { id: 'r-' + v.role, label: v.role, sublabel: `${(v.sys || []).length} system · ${v.object_count} object${v.admin ? ' · admin option' : ''}${v.enabled ? '' : ' · not default'}`, status: v.role === 'DBA' ? 'crit' : v.admin ? 'warn' : undefined, children: carry.length ? carry : [] };
  });
  const top = [];
  (g.via_roles || []).forEach((v) => { const parent = v.path.length > 2 ? byRole[v.path[v.path.length - 2]] : null; (parent ? parent.children : top).push(byRole[v.role]); });
  const kids = [...top];
  if (g.public && (g.public.object_count || (g.public.sys || []).length)) {
    const pubCarry = [];
    if (g.public.sys && g.public.sys.length) pubCarry.push({ id: 'pub-sys', label: `System (${g.public.sys.length})`, children: carryChildren(g.public.sys, 'pub-s') });
    if (g.public.object_count || (g.public.objects || []).length) pubCarry.push({ id: 'pub-obj', label: `Objects (${g.public.object_count})`, children: carryChildren(g.public.objects, 'pub-o') });
    kids.push({ id: 'pub', label: 'PUBLIC', sublabel: `${g.public.object_count} object · ${(g.public.sys || []).length} system`, children: pubCarry });
  }
  return { id: 'root', label: g.principal, sublabel: `${String(g.kind || '').toLowerCase()} · ${g.totals.direct_sys} direct system · ${g.totals.direct_objects} direct object`, children: kids };
}
function buildMembersTree(m) {
  const kids = [];
  if ((m.roles_holding || []).length) kids.push({ id: 'rh', label: 'Roles that contain it', sublabel: String(m.roles_holding.length), children: m.roles_holding.map((r) => ({ id: 'rh-' + r, label: r })) });
  kids.push({ id: 'us', label: 'Users', sublabel: `${m.users_total} in total`, children: (m.users || []).slice(0, 150).map((u) => ({ id: 'u-' + u.user, label: u.user, sublabel: u.path.length > 2 ? 'via ' + u.path.slice(1, -1).join(' → ') : 'direct', status: u.status && u.status !== 'OPEN' ? 'warn' : undefined })) });
  return { id: 'root', label: m.role, sublabel: 'role · members', children: kids };
}


// 28A — small building blocks for the Privileges tab (and reusable): a click-to-open popover and a collapsible section with a one-line summary.
function Popover({ c, label, ariaLabel, align = 'left', width = 360, badge, children }) {
  const [open, setOpen] = useState(false); const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const down = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', down); window.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div ref={ref} className="relative inline-block">
      <button onClick={() => setOpen(!open)} aria-haspopup="true" aria-expanded={open} aria-label={ariaLabel} className="focusable flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: open ? c.raised : c.surface, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>
        {label}{badge ? <span className="mono text-[10px] px-1.5 rounded-full" style={{ backgroundColor: hexToRgba(c.signal, 0.2), color: c.textPrimary }}>{badge}</span> : null}<ChevronDown size={12} style={{ color: c.textTertiary }} /></button>
      {open && (<div role="dialog" className="absolute z-30 mt-1 rounded-lg shadow-lg" style={{ [align === 'right' ? 'right' : 'left']: 0, width, backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>{typeof children === 'function' ? children(() => setOpen(false)) : children}</div>)}
    </div>
  );
}
function PrivSection({ c, title, summary, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-lg" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="focusable w-full flex items-center gap-3 px-5 py-3 text-left rounded-lg">
        {open ? <ChevronDown size={14} style={{ color: c.textTertiary }} /> : <ChevronRight size={14} style={{ color: c.textTertiary }} />}
        <span className="text-sm font-medium shrink-0">{title}</span><span className="text-xs truncate" style={{ color: c.textTertiary }}>{summary}</span></button>
      {open && <div style={{ borderTop: `1px solid ${c.hairline}` }}>{children}</div>}
    </div>
  );
}
function PrivPicker({ c, list, sel, onPick, q, setQ, filter, onRefresh, wide }) {
  const ft = (k, l) => (<button key={k} onClick={() => filter.setKinds({ ...filter.kinds, [k]: !filter.kinds[k] })} aria-pressed={!!filter.kinds[k]} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ backgroundColor: filter.kinds[k] ? hexToRgba(c.signal, 0.18) : c.raised, color: filter.kinds[k] ? c.textPrimary : c.textTertiary, border: `1px solid ${c.hairline}` }}>{l}</button>);
  const active = (Object.values(filter.kinds).some((v) => !v) ? 1 : 0) + (filter.showOra ? 1 : 0) + (filter.sortBy !== 'name' ? 1 : 0);
  return (
    <div>
      <div className="p-3 flex items-center gap-2">
        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md flex-1 min-w-0" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}><Search size={13} style={{ color: c.textTertiary }} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a user or role…" aria-label="Find a user or role" autoFocus className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} />
          {q && <button onClick={() => setQ('')} aria-label="Clear search" className="focusable" style={{ color: c.textTertiary }}><X size={12} /></button>}</div>
        <Popover c={c} label="Filter" ariaLabel="Filter" align="right" width={280} badge={active || null}>
          <div className="p-3 flex flex-col gap-3">
            <div><p className="text-[11px] mb-1.5" style={{ color: c.textTertiary }}>Show</p><div className="flex gap-1 flex-wrap">{ft('USER', 'Users')}{ft('ROLE', 'Roles')}{ft('PUBLIC', 'PUBLIC')}
              <button onClick={() => filter.setShowOra(!filter.showOra)} aria-pressed={filter.showOra} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ backgroundColor: filter.showOra ? hexToRgba(c.signal, 0.18) : c.raised, color: filter.showOra ? c.textPrimary : c.textTertiary, border: `1px solid ${c.hairline}` }}>Oracle-maintained</button></div></div>
            <label className="flex flex-col gap-1.5 text-[11px]" style={{ color: c.textTertiary }}>Sort by
              <select value={filter.sortBy} onChange={(e) => filter.setSortBy(e.target.value)} aria-label="Sort" className="focusable text-xs px-2 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }}><option value="name">Name</option><option value="objects">Most object privileges</option><option value="system">Most system privileges</option></select></label>
          </div>
        </Popover>
        {onRefresh && <button onClick={onRefresh} aria-label="Refresh list" className="focusable p-1.5 rounded-md" style={{ color: c.textTertiary }}><RefreshCw size={13} /></button>}
      </div>
      <div style={{ maxHeight: wide ? 520 : 360, overflowY: 'auto', borderTop: `1px solid ${c.hairline}`, display: 'grid', gridTemplateColumns: wide ? 'repeat(2, minmax(0, 1fr))' : '1fr' }}>
        {list.length === 0 ? <p className="p-4 text-xs" style={{ color: c.textTertiary, gridColumn: '1 / -1' }}>Nothing matches.</p> : list.map((p) => (
          <button key={p.kind + p.name} onClick={() => onPick(p)} className="focusable row-hover w-full text-left px-4 py-2.5 flex flex-col gap-0.5" style={{ borderBottom: `1px solid ${c.hairline}`, backgroundColor: sel && sel.name === p.name ? c.raised : 'transparent' }}>
            <span className="flex items-center gap-1.5"><span className="text-sm mono truncate">{p.name}</span>{p.kind === 'ROLE' && privChip(c, 'role', 'signal')}{p.kind === 'PUBLIC' && privChip(c, 'everyone', 'warn')}{p.status && p.status !== 'OPEN' && privChip(c, p.status.toLowerCase(), 'warn')}</span>
            <span className="text-[10px]" style={{ color: c.textTertiary }}>{p.roles} roles · {p.sys_privs} system · {p.object_privs} object{p.members != null ? ` · ${p.members} grantees` : ''}</span>
          </button>))}
      </div>
    </div>
  );
}
function PrivilegesTab({ c, dbId, pdbId }) {
  const read = useCallback(async (params, fresh) => {
    const p = new URLSearchParams({ database_id: String(dbId), ...params }); if (pdbId) p.set('pdb_id', String(pdbId)); if (fresh) p.set('fresh', '1');
    return (await api('/api/cur/live/privileges?' + p.toString())).privileges;
  }, [dbId, pdbId]);
  const [pr, setPr] = useState({ loading: true, data: null, error: null });
  const [sel, setSel] = useState(null); const [view, setView] = useState('grants'); const [mapOpen, setMapOpen] = useState(false);
  const [g, setG] = useState({ loading: false, data: null, error: null }); const [mem, setMem] = useState(null);
  const [q, setQ] = useState(''); const [kinds, setKinds] = useState({ USER: true, ROLE: true, PUBLIC: true }); const [showOra, setShowOra] = useState(false); const [sortBy, setSortBy] = useState('name');
  const loadP = useCallback(async (fresh) => { setPr((s) => ({ ...s, loading: true, error: null })); try { setPr({ loading: false, data: await read({ mode: 'principals' }, fresh), error: null }); } catch (e) { setPr({ loading: false, data: null, error: e.message }); } }, [read]);
  useEffect(() => { setSel(null); setG({ loading: false, data: null, error: null }); loadP(false); }, [loadP]);
  const loadG = useCallback(async (name, expand, fresh) => {
    setG((s) => ({ ...s, loading: true, error: null }));
    try { setG({ loading: false, data: await read(expand ? { mode: 'grants', principal: name, expand } : { mode: 'grants', principal: name }, fresh), error: null }); } catch (e) { setG({ loading: false, data: null, error: e.message }); }
  }, [read]);
  useEffect(() => { if (sel) { setMem(null); loadG(sel.name, null, false); } }, [sel, loadG]);
  useEffect(() => { if (view === 'map' && sel && sel.kind === 'ROLE' && !mem) read({ mode: 'members', principal: sel.name }).then(setMem).catch(() => setMem({ found: false })); }, [view, sel, mem, read]);
  if (pr.loading && !pr.data) return <LiveSpinner c={c} />;
  if (pr.error && !pr.data) return <LiveErr c={c} msg={pr.error} />;
  const all = (pr.data && pr.data.principals) || []; const s = q.trim().toLowerCase();
  const list = all.filter((p) => kinds[p.kind] && (showOra || !p.oracle_maintained || p.kind === 'PUBLIC' || p.name === (sel && sel.name)) && (!s || p.name.toLowerCase().includes(s)))
    .sort((a, b) => (sortBy === 'objects' ? b.object_privs - a.object_privs : sortBy === 'system' ? b.sys_privs - a.sys_privs : a.name.localeCompare(b.name)));
  const seg = (id, label) => (<button key={id} onClick={() => setView(id)} aria-pressed={view === id} className="focusable text-xs px-3 py-1 rounded-md" style={{ backgroundColor: view === id ? c.raised : 'transparent', color: view === id ? c.textPrimary : c.textSecondary }}>{label}</button>);
  const segs = (<div className="flex gap-0.5 rounded-lg p-0.5 w-fit" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>{seg('grants', 'Grants')}{seg('check', 'Access check')}{seg('map', 'Grant map')}</div>);
  const filter = { kinds, setKinds, showOra, setShowOra, sortBy, setSortBy };
  const pick = (p) => setSel(p);
  const t = g.data && g.data.totals;
  const relOk = !!sel && sel.kind !== 'PUBLIC' && REL_IDENT.test(sel.name || '');
  const hint = `Read from the database's own grant views, live. ${pdbId ? 'This is the selected PDB (local grants).' : "This is the root / non-CDB container; common grants (C##) show here, PDB-local grants in each PDB's own Privileges tab."} Only object privileges record who granted them, so "granted by" appears there only.`;
  return (
    <div className="flex flex-col gap-4 min-w-0">
      {mapOpen && sel && <RelationMapModal c={c} dbId={dbId} start={{ mode: 'principal', principal: sel.name, pdbId: pdbId || null, label: sel.name }} pdbs={[]} onClose={() => setMapOpen(false)} />}
      <div className="flex items-center gap-3 flex-wrap">
        {sel ? (
          <Popover c={c} ariaLabel="Change user or role" width={380} label={<><span className="mono text-sm">{sel.name}</span>{sel.kind === 'ROLE' && privChip(c, 'role', 'signal')}{sel.kind === 'PUBLIC' && privChip(c, 'everyone', 'warn')}</>}>
            {(close) => <PrivPicker c={c} list={list} sel={sel} onPick={(p) => { pick(p); close(); }} q={q} setQ={setQ} filter={filter} onRefresh={() => loadP(true)} />}
          </Popover>
        ) : <span className="text-sm" style={{ color: c.textSecondary }}>Users & roles ({list.length})</span>}
        {sel && t && <span className="text-xs" style={{ color: c.textTertiary }}>{t.roles_total} roles · {t.effective_sys} system · {t.direct_objects} direct object privileges</span>}
        <span className="ml-auto flex items-center gap-2">
          {sel && <button onClick={() => setMapOpen(true)} disabled={!relOk} title={relOk ? "Show this " + (sel.kind === 'ROLE' ? 'role' : 'user') + "'s relations" : 'Not available for this principal'} className="focusable flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, opacity: relOk ? 1 : 0.5 }}><Share2 size={12} />Relations</button>}
          {segs}
        </span>
      </div>
      {sel && t && view === 'grants' && (
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
          <KpiTile c={c} label={sel.kind === 'ROLE' ? 'Role' : sel.kind === 'PUBLIC' ? 'Everyone' : 'User'} value={<span className="mono text-[22px]">{sel.name}</span>} sub={sel.oracle_maintained ? 'Oracle-maintained' : 'local principal'} />
          <KpiTile c={c} label="Roles (incl. nested)" value={fmtNum(t.roles_total, 0)} sub="granted directly or through other roles" />
          <KpiTile c={c} label="System privileges" value={fmtNum(t.effective_sys, 0)} sub="effective, from all paths" />
          <KpiTile c={c} label="Direct object privileges" value={fmtNum(t.direct_objects, 0)} sub="granted on named objects" />
        </div>)}
      {view === 'check' ? <PrivCheck c={c} read={read} sel={sel} />
        : !sel ? (<SectionCard c={c} title="Choose a user or role" action={<span className="text-[11px]" style={{ color: c.textTertiary }}>then see everything it can do — directly and through roles and PUBLIC</span>}>
            <PrivPicker c={c} list={list} sel={sel} onPick={pick} q={q} setQ={setQ} filter={filter} onRefresh={() => loadP(true)} wide />
          </SectionCard>)
        : view === 'map' ? <PrivMap c={c} g={g} sel={sel} mem={mem} />
        : <PrivGrants c={c} g={g} onExpand={(role) => loadG(sel.name, role, false)} onRefresh={() => loadG(sel.name, g.data && g.data.expanded, true)} />}
      <p className="text-[11px]" style={{ color: c.textTertiary }}>{hint}</p>
    </div>
  );
}

function PrivGrants({ c, g, onExpand, onRefresh }) {
  const [sysF, setSysF] = useState({ q: '', source: '', admin: false }); const [objF, setObjF] = useState({ q: '', source: '', owner: '', priv: '', grantable: false });
  if (g.loading && !g.data) return <LiveSpinner c={c} />;
  if (g.error && !g.data) return <LiveErr c={c} msg={g.error} />;
  const d = g.data; if (!d) return null;
  if (d.kind === 'NOT_FOUND') return <SectionCard c={c}><LiveEmpty c={c} title="Not found" subtitle={`${d.principal} is not a user or role in this container.`} /></SectionCard>;
  const t = d.totals || {}; const adminRoles = (d.via_roles || []).filter((v) => v.admin).length;
  const sys = privFlatSys(d).filter((x) => (!sysF.source || x.source === sysF.source) && (!sysF.admin || x.admin) && (!sysF.q || x.privilege.toLowerCase().includes(sysF.q.toLowerCase()) || x.via.toLowerCase().includes(sysF.q.toLowerCase())));
  const objAll = privFlatObj(d); const owners = [...new Set(objAll.map((o) => o.owner))].sort(); const privs = [...new Set(objAll.map((o) => o.privilege))].sort();
  const ol = objF.q.toLowerCase();
  const obj = objAll.filter((x) => (!objF.source || x.source === objF.source) && (!objF.owner || x.owner === objF.owner) && (!objF.priv || x.privilege === objF.priv) && (!objF.grantable || x.grantable) && (!ol || (x.owner + '.' + x.object).toLowerCase().includes(ol) || x.via.toLowerCase().includes(ol)));
  const selS = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const findings = [];
  if ((d.via_roles || []).some((v) => v.role === 'DBA')) findings.push({ level: 'crit', msg: `${d.principal} holds the DBA role${(d.via_roles || []).find((v) => v.role === 'DBA').path.length > 2 ? ' indirectly (' + (d.via_roles || []).find((v) => v.role === 'DBA').path.join(' → ') + ')' : ''} — full administrative access.` });
  if (adminRoles > 0 || (d.direct.sys || []).some((s) => s.admin) || (d.direct.roles || []).some((r) => r.admin)) findings.push({ level: 'warn', msg: 'Holds privileges or roles WITH ADMIN OPTION — it can pass them on to others.' });
  if ((d.direct.objects || []).some((o) => o.grantable)) findings.push({ level: 'warn', msg: 'Holds object privileges WITH GRANT OPTION.' });
  const notDefault = (d.via_roles || []).filter((v) => !v.enabled && !v.via_public);
  if (notDefault.length) findings.push({ level: 'info', msg: `${notDefault.map((v) => v.role).join(', ')} ${notDefault.length === 1 ? 'is' : 'are'} not a default role, so ${notDefault.length === 1 ? 'it is' : 'they are'} not active at login (only after SET ROLE).` });
  if (d.truncated && d.truncated.objects) findings.push({ level: 'warn', msg: 'The object-privilege list was cut at 3000 rows — narrow it with the filters or look at a specific object under Access check.' });
  const sysAll = privFlatSys(d); const sysAdmin = sysAll.filter((x) => x.admin).length;
  const grantableObj = objAll.filter((x) => x.grantable).length;
  const rolesSummary = [`${t.direct_roles ?? 0} direct`, `${Math.max(0, (t.roles_total ?? 0) - (t.direct_roles ?? 0))} inherited`, adminRoles ? `${adminRoles} with ADMIN OPTION` : null, notDefault.length ? `${notDefault.length} not active at login` : null].filter(Boolean).join(' · ');
  const sysSummary = [`${t.effective_sys ?? sysAll.length} effective`, `${(d.direct.sys || []).length} direct`, sysAdmin ? `${sysAdmin} with ADMIN OPTION` : null].filter(Boolean).join(' · ');
  const objSummary = [`${objAll.length}${d.truncated && d.truncated.objects ? '+' : ''} across ${owners.length} owner${owners.length === 1 ? '' : 's'}`, grantableObj ? `${grantableObj} with GRANT OPTION` : null, t.public_objects ? `${t.public_objects} via PUBLIC` : null].filter(Boolean).join(' · ');
  const kv = (l, v, tone) => (<div className="rounded-lg p-4" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}><p className="text-xs" style={{ color: c.textTertiary }}>{l}</p><p className="text-2xl mono mt-1" style={{ color: tone || c.textPrimary }}>{v}</p></div>);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2 flex-wrap"><h2 className="text-lg mono">{d.principal}</h2>{privChip(c, d.kind.toLowerCase(), 'signal')}{d.oracle_maintained && privChip(c, 'Oracle-maintained', 'muted')}{d.account_status && d.account_status !== 'OPEN' && privChip(c, d.account_status.toLowerCase(), 'warn')}
        <button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md ml-auto" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button></div>
      <WarnNote c={c} list={d.warnings} /><FindingList c={c} list={findings} />
      <div className="grid grid-cols-4 gap-4">{kv('Roles (direct / all)', `${t.direct_roles} / ${t.roles_total}`)}{kv('System privileges (effective)', t.effective_sys)}{kv('Direct object privileges', t.direct_objects)}{kv('Object privileges via PUBLIC', t.public_objects, t.public_objects ? c.warn : undefined)}</div>
      <PrivSection c={c} title={`Roles (${(d.via_roles || []).length})`} summary={rolesSummary}>
        <div className="tbl-scroll"><DataTable c={c} rows={d.via_roles || []} rowKey={(r) => r.role} empty="No roles." thClass="px-4 py-2" cols={[{ key: 'role', label: 'Role' }, { key: '_p', label: 'Reached through', get: (r) => r.path.slice(0, -1).join(' → ') }, { key: 'enabled', label: 'Active at login' }, { key: 'admin', label: 'Admin option' }, { key: '_s', label: 'System', type: 'num', get: (r) => (r.sys || []).length }, { key: 'object_count', label: 'Object', type: 'num' }]}
          renderRow={(r) => (
            <tr style={{ borderTop: `1px solid ${c.hairline}`, opacity: r.enabled ? 1 : 0.65 }}>
              <td className="px-4 py-2 mono text-xs">{r.role} {r.oracle_maintained && privChip(c, 'Oracle', 'muted')} {r.via_public && privChip(c, 'via PUBLIC', 'warn')}</td>
              <td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.path.slice(0, -1).join(' → ')}</td>
              <td className="px-4 py-2 text-xs">{r.enabled ? 'yes' : <span style={{ color: c.warn }}>no (SET ROLE)</span>}</td>
              <td className="px-4 py-2 text-xs">{r.admin ? privChip(c, 'admin option', 'warn') : '—'}</td>
              <td className="px-4 py-2 mono text-xs text-right">{(r.sys || []).length}</td>
              <td className="px-4 py-2 mono text-xs text-right">{r.object_count}{!r.objects_listed && r.object_count > 0 && <button onClick={() => onExpand(r.role)} className="focusable ml-2 underline" style={{ color: c.signal }}>list</button>}</td>
            </tr>)} /></div>
      </PrivSection>
      <PrivSection c={c} title={`System privileges (${sysAll.length})`} summary={sysSummary}>
        <div className="p-3 flex items-center gap-2 flex-wrap" style={{ borderBottom: `1px solid ${c.hairline}` }}>
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 220 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={sysF.q} onChange={(e) => setSysF({ ...sysF, q: e.target.value })} placeholder="Search privilege or role…" aria-label="Search system privileges" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
          <select value={sysF.source} onChange={(e) => setSysF({ ...sysF, source: e.target.value })} aria-label="System privilege source" className="focusable text-xs px-2 py-1.5 rounded-md" style={selS}><option value="">Any source</option><option>Direct</option><option>Role</option><option>PUBLIC</option></select>
          <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={sysF.admin} onChange={(e) => setSysF({ ...sysF, admin: e.target.checked })} style={{ accentColor: c.signal }} />Admin option only</label></div>
        <div className="tbl-scroll"><DataTable c={c} rows={sys} rowKey={(r) => r._k} empty="No system privileges match." thClass="px-4 py-2" cols={[{ key: 'privilege', label: 'Privilege' }, { key: 'admin', label: 'Admin option' }, { key: 'source', label: 'Source' }, { key: 'via', label: 'Through' }]}
          renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}`, opacity: r.enabled ? 1 : 0.65 }}><td className="px-4 py-2 mono text-xs">{r.privilege}</td><td className="px-4 py-2">{r.admin ? privChip(c, 'admin option', 'warn') : '—'}</td><td className="px-4 py-2 text-xs">{r.source === 'PUBLIC' ? privChip(c, 'PUBLIC', 'warn') : r.source}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.via}</td></tr>)} /></div>
      </PrivSection>
      <PrivSection c={c} title={`Object privileges (${objAll.length}${d.truncated && d.truncated.objects ? '+' : ''})`} summary={objSummary}>
        <div className="p-3 flex items-center gap-2 flex-wrap" style={{ borderBottom: `1px solid ${c.hairline}` }}>
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 220 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={objF.q} onChange={(e) => setObjF({ ...objF, q: e.target.value })} placeholder="Search owner.object or role…" aria-label="Search object privileges" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
          <select value={objF.owner} onChange={(e) => setObjF({ ...objF, owner: e.target.value })} aria-label="Object owner" className="focusable text-xs px-2 py-1.5 rounded-md" style={selS}><option value="">Any owner</option>{owners.map((o) => <option key={o}>{o}</option>)}</select>
          <select value={objF.priv} onChange={(e) => setObjF({ ...objF, priv: e.target.value })} aria-label="Privilege" className="focusable text-xs px-2 py-1.5 rounded-md" style={selS}><option value="">Any privilege</option>{privs.map((o) => <option key={o}>{o}</option>)}</select>
          <select value={objF.source} onChange={(e) => setObjF({ ...objF, source: e.target.value })} aria-label="Object privilege source" className="focusable text-xs px-2 py-1.5 rounded-md" style={selS}><option value="">Any source</option><option>Direct</option><option>Role</option><option>PUBLIC</option></select>
          <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={objF.grantable} onChange={(e) => setObjF({ ...objF, grantable: e.target.checked })} style={{ accentColor: c.signal }} />Grant option only</label></div>
        <div className="tbl-scroll"><DataTable c={c} rows={obj} rowKey={(r) => r._k} empty="No object privileges match." thClass="px-4 py-2" cols={[{ key: 'owner', label: 'Owner' }, { key: 'object', label: 'Object' }, { key: 'type', label: 'Type' }, { key: 'privilege', label: 'Privilege' }, { key: 'grantable', label: 'Grant option' }, { key: 'grantor', label: 'Granted by' }, { key: 'source', label: 'Source' }, { key: 'via', label: 'Through' }]}
          renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}`, opacity: r.enabled ? 1 : 0.65 }}><td className="px-4 py-2 mono text-xs">{r.owner}</td><td className="px-4 py-2 mono text-xs">{r.object}</td><td className="px-4 py-2 text-xs" style={{ color: c.textTertiary }}>{r.type || '—'}</td><td className="px-4 py-2 mono text-xs">{r.privilege}</td><td className="px-4 py-2">{r.grantable ? privChip(c, 'grant option', 'warn') : '—'}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.grantor || '—'}</td><td className="px-4 py-2 text-xs">{r.source === 'PUBLIC' ? privChip(c, 'PUBLIC', 'warn') : r.source}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.via}</td></tr>)} /></div>
        {(d.via_roles || []).some((v) => !v.objects_listed && v.object_count > 0) && <p className="px-4 py-3 text-[11px]" style={{ color: c.textTertiary }}>Object privileges held through Oracle-maintained roles are counted, not listed (there can be thousands) — use "list" next to a role above. PUBLIC shows only objects in application schemas ({d.public.object_count} PUBLIC object privileges in total).</p>}
      </PrivSection>
    </div>
  );
}

function PrivCheck({ c, read, sel }) {
  const [f, setF] = useState({ owner: '', object: '', principal: '' }); const [st, setSt] = useState({ loading: false, data: null, error: null }); const [showOra, setShowOra] = useState(false); const [q, setQ] = useState('');
  const who = (f.principal || (sel ? sel.name : '')).trim();
  async function run() {
    setSt({ loading: true, data: null, error: null });
    try { const p = { mode: 'object', owner: f.owner, object: f.object }; if (who) p.principal = who; setSt({ loading: false, data: await read(p, true), error: null }); } catch (e) { setSt({ loading: false, data: null, error: e.message }); }
  }
  const d = st.data; const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const eff = d && d.found ? d.effective.filter((e) => (showOra || !e.oracle_maintained) && (!q || e.user.toLowerCase().includes(q.toLowerCase()) || e.access.some((a) => a.via.toLowerCase().includes(q.toLowerCase())))) : [];
  return (
    <div className="flex flex-col gap-4">
      <SectionCard c={c} title="Does this user / role have access to an object?">
        <div className="p-4 flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1 text-xs" style={{ color: c.textTertiary }}>Owner<input value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} aria-label="Owner" placeholder="APP_USER" className="text-sm px-3 py-1.5 rounded-md mono" style={inp} /></label>
          <label className="flex flex-col gap-1 text-xs" style={{ color: c.textTertiary }}>Object (table, view, package…)<input value={f.object} onChange={(e) => setF({ ...f, object: e.target.value })} aria-label="Object" placeholder="ORDERS" className="text-sm px-3 py-1.5 rounded-md mono" style={inp} /></label>
          <label className="flex flex-col gap-1 text-xs" style={{ color: c.textTertiary }}>User or role (optional)<input value={f.principal} onChange={(e) => setF({ ...f, principal: e.target.value })} aria-label="User or role" placeholder={sel ? sel.name + ' (selected)' : 'any'} className="text-sm px-3 py-1.5 rounded-md mono" style={inp} /></label>
          <button onClick={run} disabled={!f.owner || !f.object || st.loading} className="focusable text-xs px-4 py-2 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: !f.owner || !f.object ? 0.5 : 1 }}>{st.loading ? 'Checking…' : 'Check'}</button>
        </div>
      </SectionCard>
      {st.error && <LiveErr c={c} msg={st.error} />}
      {d && !d.found && <SectionCard c={c}><LiveEmpty c={c} title="Object not found" subtitle={`${d.owner}.${d.object} does not exist in this container.`} /></SectionCard>}
      {d && d.found && (<>
        {d.check && (
          <div className="rounded-lg p-4" style={{ backgroundColor: hexToRgba(d.check.answer ? c.ok : c.warn, 0.1), border: `1px solid ${hexToRgba(d.check.answer ? c.ok : c.warn, 0.4)}` }}>
            <p className="text-sm" style={{ color: d.check.answer ? c.ok : c.warn }}>{!d.check.exists ? `${d.check.principal} is not a user or role in this container.` : d.check.answer ? `YES — ${d.check.principal} can reach ${d.owner}.${d.object}` : `NO — ${d.check.principal} has no grant on ${d.owner}.${d.object}`}</p>
            {d.check.reasons.length > 0 && <ul className="mt-2 flex flex-col gap-1 text-xs mono" style={{ color: c.textPrimary }}>{d.check.reasons.map((r, i) => <li key={i}>{r.privilege} — {r.via}</li>)}</ul>}
          </div>)}
        <p className="text-xs" style={{ color: c.textTertiary }}>{d.owner}.{d.object} is a {String(d.type).toLowerCase()}. {d.note}</p>
        <SectionCard c={c} title={`Granted directly on this object (${d.direct.length})`}>
          <div className="tbl-scroll"><DataTable c={c} rows={d.direct.map((x, i) => ({ ...x, _k: i }))} rowKey={(r) => r._k} empty="Nothing is granted directly on this object." thClass="px-4 py-2" cols={[{ key: 'grantee', label: 'Granted to' }, { key: 'kind', label: 'Kind' }, { key: 'privilege', label: 'Privilege' }, { key: 'grantable', label: 'Grant option' }, { key: 'grantor', label: 'Granted by' }]}
            renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono text-xs">{r.grantee}</td><td className="px-4 py-2 text-xs" style={{ color: c.textTertiary }}>{r.kind.toLowerCase()}</td><td className="px-4 py-2 mono text-xs">{r.privilege}</td><td className="px-4 py-2">{r.grantable ? privChip(c, 'grant option', 'warn') : '—'}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.grantor}</td></tr>)} /></div>
        </SectionCard>
        <SectionCard c={c} title={`Everyone who can reach it (${d.effective_total} users)`}>
          <div className="p-3 flex items-center gap-2 flex-wrap" style={{ borderBottom: `1px solid ${c.hairline}` }}>
            <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 220 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search user or role…" aria-label="Search who has access" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
            <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={showOra} onChange={(e) => setShowOra(e.target.checked)} style={{ accentColor: c.signal }} />Include Oracle-maintained users</label>
            {d.public.length > 0 && <span className="text-xs">{privChip(c, 'PUBLIC', 'warn')} <span style={{ color: c.warn }}>everyone has {[...new Set(d.public.map((p) => p.privilege))].join(', ')} through PUBLIC</span></span>}</div>
          <div className="tbl-scroll"><DataTable c={c} rows={eff} rowKey={(r) => r.user} empty="No users." thClass="px-4 py-2" cols={[{ key: 'user', label: 'User' }, { key: 'status', label: 'Status' }, { key: '_n', label: 'Privileges', get: (r) => r.access.map((a) => a.privilege).join(', ') }, { key: '_v', label: 'Why', get: (r) => r.access[0].via }]}
            renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono text-xs">{r.user}{r.oracle_maintained && <> {privChip(c, 'Oracle', 'muted')}</>}</td><td className="px-4 py-2 text-xs" style={{ color: r.status === 'OPEN' ? c.textSecondary : c.warn }}>{r.status}</td><td className="px-4 py-2 mono text-xs">{[...new Set(r.access.map((a) => a.privilege))].join(', ')}</td><td className="px-4 py-2 text-xs" style={{ color: c.textSecondary }}>{r.access.slice(0, 3).map((a) => a.via).join(' · ')}{r.count > 3 ? ` · +${r.count - 3} more` : ''}</td></tr>)} /></div>
        </SectionCard>
      </>)}
    </div>
  );
}

function PrivMap({ c, g, sel, mem }) {
  if (g.loading && !g.data) return <LiveSpinner c={c} />;
  if (g.error && !g.data) return <LiveErr c={c} msg={g.error} />;
  const d = g.data; if (!d || d.kind === 'NOT_FOUND') return <SectionCard c={c}><LiveEmpty c={c} title="Nothing to map" /></SectionCard>;
  return (
    <div className="flex flex-col gap-4">
      <SectionCard c={c} title={`${d.principal} → roles → what they carry`}>
        <div className="p-4"><p className="text-[11px] mb-2" style={{ color: c.textTertiary }}>Click a role to expand the roles inside it. Red = DBA, amber = held WITH ADMIN OPTION, "not default" = not active at login.</p>
          <MindMap key={'g-' + d.principal} root={buildPrivTree(d)} c={c} defaultExpanded={['root']} /></div>
      </SectionCard>
      {sel.kind === 'ROLE' && (
        <SectionCard c={c} title={`Who holds ${sel.name} (members)`}>
          <div className="p-4">{!mem ? <LiveSpinner c={c} compact /> : mem.found === false ? <p className="text-xs" style={{ color: c.textTertiary }}>No member information.</p> : <MindMap key={'m-' + sel.name} root={buildMembersTree(mem)} c={c} defaultExpanded={['root', 'us']} />}</div>
        </SectionCard>)}
    </div>
  );
}

function BackupsTab(props) {
  const { c, live, dbId, pdbId, isPdb, canRun } = props;
  const [mode, setMode] = useState(() => (isPdb ? 'logical' : (localStorage.getItem('dbops_backup_mode') || 'logical')));
  const kind = isPdb ? 'logical' : mode;
  useEffect(() => { if (kind === 'logical' && live && live.loadKind) live.loadKind('logicalbackups'); }, [kind, dbId, pdbId]);   // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (m) => { setMode(m); try { localStorage.setItem('dbops_backup_mode', m); } catch (_e) {} };
  const seg = (id, label) => (<button key={id} onClick={() => pick(id)} className="focusable text-sm px-5 py-1.5 rounded-md" style={{ backgroundColor: kind === id ? c.raised : 'transparent', color: kind === id ? c.textPrimary : c.textSecondary }}>{label}</button>);
  return (
    <div className="flex flex-col gap-4">
      {!isPdb && <div className="flex gap-1 rounded-lg p-1 w-fit" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>{seg('logical', 'Logical')}{seg('physical', 'Physical')}</div>}
      {kind === 'logical'
        ? <LogicalBackups c={c} dbId={dbId} pdbId={pdbId} canRun={canRun} data={live ? live.lbk.data : null} loading={live ? live.lbk.loading : true} error={live ? live.lbk.error : null} onRefresh={() => live && live.loadKind('logicalbackups', true)} />
        : <PhysicalBackups c={c} dbId={dbId} onRefresh={props.onRefresh} data={live ? live.backups.data : null} loading={live ? live.backups.loading : true} error={live ? live.backups.error : null} />}
    </div>
  );
}

function InstanceTab({ c, data, loading, error, onRefresh }) {
  const [mem, setMem] = useState(false);       // 28: memory map
  if (loading && !data) return <LiveSpinner c={c} />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No instance data" subtitle="Nothing returned by the agent yet." />;
  const { sga = {}, pga = {}, os: osr = {}, ram_check: rc = {} } = data;
  const modeName = { AMM: 'Automatic Memory Management (MEMORY_TARGET)', ASMM: 'Automatic Shared Memory Management (SGA_TARGET)', MANUAL: 'Manual memory sizing' }[data.mode] || data.mode;
  const tone = rc.level === 'crit' ? 'crit' : rc.level === 'warn' ? 'warn' : rc.level === 'ok' ? 'ok' : undefined;
  const findings = [];
  if (rc.level === 'crit' || rc.level === 'warn') findings.push({ level: rc.level, msg: `Planned database memory is ${fmtB(rc.planned_bytes)} — ${rc.pct}% of the server's ${fmtB(rc.ram_bytes)} RAM (resize procedure limits: warn above ${rc.warn_pct}%, critical above ${rc.crit_pct}%).` });
  if (pga.limit_ratio != null && pga.limit_ratio < 2) findings.push({ level: 'warn', msg: `PGA_AGGREGATE_LIMIT is only ${pga.limit_ratio}× the PGA target; the resize procedure keeps it at 2× so sessions are not killed under normal peaks.` });
  if (pga.over_allocations > 0) findings.push({ level: 'warn', msg: `PGA over-allocation count is ${pga.over_allocations}: the instance has needed more PGA than its target.` });
  const axis = { fill: c.textTertiary, fontSize: 10 }; const tip = { backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 12, color: c.textPrimary };
  const chart = (sga.breakdown || []).map((b) => ({ name: b.label, gb: Math.round((b.bytes / 1073741824) * 100) / 100, bytes: b.bytes }));
  const th = 'text-left font-normal px-4 py-2 text-xs'; const kv = (l, v, hint) => (<div key={l} className="flex items-baseline justify-between py-1.5" style={{ borderTop: `1px solid ${c.hairline}` }}><span className="text-xs" style={{ color: c.textTertiary }}>{l}</span><span className="text-xs mono" title={hint}>{v}</span></div>);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2"><span className="text-xs" style={{ color: c.textTertiary }}>Instance <span className="mono">{data.instance && data.instance.name}</span> · {modeName} · read-only view (resizing is a separate action)</span>
        <span className="ml-auto"><MapHeaderButton c={c} onClick={() => setMem(true)} label="Memory map" /></span>
        <button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button></div>
      <WarnNote c={c} list={data.warnings} /><FindingList c={c} list={findings} />
      {mem && <StaticMapModal c={c} title="Instance memory" root={instanceMemoryTree(data)} note="Read-only. SGA components, PGA and the planned share of server RAM, from this tab's own data." onClose={() => setMem(false)} />}
      <div className="grid grid-cols-4 gap-4">
        <KpiTile c={c} label="SGA in use / ceiling" value={fmtB(sga.in_use)} sub={`of ${fmtB(sga.max)} · target ${fmtB(sga.target)}`} />
        <KpiTile c={c} label="PGA in use / target" value={fmtB(pga.in_use)} sub={`of ${fmtB(pga.target)} · allocated ${fmtB(pga.allocated)}`} />
        <KpiTile c={c} label="Planned vs server RAM" value={rc.pct != null ? rc.pct + '%' : '—'} sub={`${fmtB(rc.planned_bytes)} of ${fmtB(rc.ram_bytes)}`} tone={tone} />
        <KpiTile c={c} label="PGA cache hit" value={pga.cache_hit_pct != null ? pga.cache_hit_pct + '%' : '—'} sub={`${fmtNum(pga.processes, 0)} processes`} tone={pga.cache_hit_pct != null && pga.cache_hit_pct < 90 ? 'warn' : undefined} />
      </div>
      <MemPlanBar c={c} sga={sga} pga={pga} rc={rc} />
      <div className="grid grid-cols-2 gap-4">
        <SectionCard c={c} title="SGA breakdown">
          <SgaComposition c={c} breakdown={sga.breakdown} />
        </SectionCard>
        <SectionCard c={c} title="PGA and host">
          <div className="p-4">
            {kv('PGA target', fmtB(pga.target))}{kv('PGA limit', pga.limit != null ? fmtB(pga.limit) + (pga.limit_ratio ? ` (${pga.limit_ratio}× target)` : '') : '—')}{kv('In use', fmtB(pga.in_use))}{kv('Allocated', fmtB(pga.allocated))}
            {kv('Highest allocated', fmtB(pga.max_allocated), 'since instance start')}{kv('Freeable', fmtB(pga.freeable))}{kv('Over-allocations', fmtNum(pga.over_allocations, 0))}
            {kv('Server RAM', fmtB(osr.ram_bytes))}{kv('Server free RAM', fmtB(osr.free_bytes))}{kv('CPUs', fmtNum(osr.cpus, 0))}
          </div>
        </SectionCard>
      </div>
      <SectionCard c={c} title="SGA components (automatic resizing)">
        <div className="tbl-scroll"><DataTable c={c} rows={sga.components || []} rowKey={(r) => r.component} empty="No components." thClass="px-4 py-2" cols={[{ key: 'component', label: 'Component' }, { key: 'current', label: 'Current', type: 'num' }, { key: 'min', label: 'Min', type: 'num' }, { key: 'max', label: 'Max', type: 'num' }, { key: 'ops', label: 'Resizes', type: 'num' }, { key: 'last_op', label: 'Last operation' }]}
          renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2">{r.component}</td><td className="px-4 py-2 mono text-right text-xs">{fmtB(r.current)}</td><td className="px-4 py-2 mono text-right text-xs" style={{ color: c.textSecondary }}>{fmtB(r.min)}</td><td className="px-4 py-2 mono text-right text-xs" style={{ color: c.textSecondary }}>{fmtB(r.max)}</td><td className="px-4 py-2 mono text-right text-xs">{fmtNum(r.ops, 0)}</td><td className="px-4 py-2 text-xs" style={{ color: c.textSecondary }}>{r.last_op ? r.last_op + (r.last_mode ? ' (' + r.last_mode.toLowerCase() + ')' : '') : '—'}</td></tr>)} /></div>
      </SectionCard>
      <SectionCard c={c} title="Memory parameters">
        <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Parameter', 'Value'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{['sga_target', 'sga_max_size', 'pga_aggregate_target', 'pga_aggregate_limit', 'memory_target', 'memory_max_target', 'db_cache_size', 'shared_pool_size', 'large_pool_size', 'java_pool_size', 'log_buffer', 'use_large_pages'].filter((k) => data.params && data.params[k] !== undefined).map((k) => {
            const v = data.params[k]; return (<tr key={k} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono text-xs">{k}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{typeof v === 'number' && v > 1048576 ? `${fmtB(v)}  (${v.toLocaleString()})` : String(v)}</td></tr>); })}</tbody></table>
      </SectionCard>
    </div>
  );
}

function ParametersTab({ c, data, loading, error, onRefresh }) {
  const [q, setQ] = useState(''); const [f, setF] = useState({ modified: false, restart: false, spfile: false, basic: false }); const [type, setType] = useState(''); const [scope, setScope] = useState('');
  if (loading && !data) return <LiveSpinner c={c} />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No parameter data" subtitle="Nothing returned by the agent yet." />;
  const all = data.params || []; const s = q.trim().toLowerCase();
  const rows = all.filter((p) => (!s || p.name.toLowerCase().includes(s) || (p.value || '').toLowerCase().includes(s) || (p.description || '').toLowerCase().includes(s))
    && (!f.modified || !p.default) && (!f.restart || p.restart_required) && (!f.spfile || p.in_spfile) && (!f.basic || p.basic) && (!type || p.type === type)
    && (!scope || (scope === 'session' ? p.session_modifiable : scope === 'immediate' ? p.sys_modifiable === 'IMMEDIATE' : scope === 'deferred' ? p.sys_modifiable === 'DEFERRED' : p.sys_modifiable === 'FALSE')));
  const types = [...new Set(all.map((p) => p.type))].sort();
  const sorted = [...rows].sort((x, y) => (x.default === y.default ? 0 : x.default ? 1 : -1));   // changed-from-default first
  const nChanged = all.filter((p) => !p.default).length, nSp = all.filter((p) => p.in_spfile).length, nStatic = all.filter((p) => p.restart_required && !p.default).length;
  const tog = (k, l) => (<button key={k} onClick={() => setF({ ...f, [k]: !f[k] })} className="focusable text-xs px-2.5 py-1 rounded-md" style={{ backgroundColor: f[k] ? hexToRgba(c.signal, 0.18) : c.raised, color: f[k] ? c.textPrimary : c.textSecondary, border: `1px solid ${c.hairline}` }}>{l}</button>);
  const selSt = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiTile c={c} label="Parameters" value={fmtNum(all.length, 0)} sub={data.truncated ? 'list capped' : 'from V$PARAMETER'} />
        <KpiTile c={c} label="Changed from default" value={fmtNum(nChanged, 0)} sub="listed first, marked in lime" onClick={() => setF({ ...f, modified: !f.modified })} />
        <KpiTile c={c} label="Set in spfile" value={fmtNum(nSp, 0)} sub={data.using_spfile ? 'persist across restarts' : 'no spfile in use'} />
        <KpiTile c={c} label="Changed & static" value={fmtNum(nStatic, 0)} sub="a change needs a restart" />
      </div>
      <SectionCard c={c}>
        <div className="p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-md flex-1" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 220 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, value or description…" aria-label="Search parameters" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
            <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={selSt}><option value="">Any type</option>{types.map((x) => <option key={x} value={x}>{x}</option>)}</select>
            <select aria-label="Change scope" value={scope} onChange={(e) => setScope(e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={selSt}><option value="">Any change scope</option><option value="immediate">Changeable now (ALTER SYSTEM)</option><option value="deferred">Deferred (new sessions)</option><option value="static">Needs restart</option><option value="session">Changeable per session</option></select>
            <button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">{tog('modified', 'Changed from default')}{tog('restart', 'Restart required')}{tog('spfile', 'Set in spfile')}{tog('basic', 'Basic only')}
            <span className="text-xs ml-auto" style={{ color: c.textTertiary }}>{rows.length} of {all.length} parameters{data.truncated ? ' (list capped)' : ''} · {data.using_spfile ? <>spfile <span className="mono">{data.spfile}</span></> : 'started from a text pfile (no spfile)'}</span></div>
        </div>
      </SectionCard>
      <SectionCard c={c}>
        <div className="tbl-scroll"><DataTable c={c} rows={sorted} rowKey={(r) => r.name} empty="No parameters match." thClass="px-4 py-2" cols={[
          { key: 'name', label: 'Name' }, { key: 'value', label: 'Value' }, { key: 'type', label: 'Type' }, { key: '_st', label: 'State', get: (r) => (r.default ? 'default' : 'changed') }, { key: '_ch', label: 'Change', get: (r) => (r.restart_required ? 'restart' : r.sys_modifiable === 'DEFERRED' ? 'deferred' : 'now') },
          { key: '_sp', label: 'spfile', get: (r) => (r.in_spfile ? 'yes' : 'no') }, { key: 'description', label: 'Description' }]}
          renderRow={(r) => (
            <tr style={{ borderTop: `1px solid ${c.hairline}`, boxShadow: r.default ? 'none' : `inset 2px 0 0 ${c.signal}` }}>
              <td className="px-4 py-2 mono text-xs" style={{ whiteSpace: 'nowrap', color: r.default ? c.textSecondary : c.textPrimary }}>{r.name}</td>
              <td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary, maxWidth: 320, wordBreak: 'break-all' }} title={r.value}>{r.value === '' ? <span style={{ color: c.textTertiary }}>(empty)</span> : r.value.length > 90 ? r.value.slice(0, 89) + '…' : r.value}</td>
              <td className="px-4 py-2 text-xs" style={{ color: c.textTertiary }}>{r.type}</td>
              <td className="px-4 py-2"><span className="text-[10px] mono px-1.5 py-0.5 rounded" style={{ backgroundColor: r.default ? c.raised : hexToRgba(c.signal, 0.16), color: r.default ? c.textTertiary : (c.mode === 'light' ? c.signal : c.signal) }}>{r.default ? 'default' : 'changed'}</span></td>
              <td className="px-4 py-2 text-xs" style={{ color: r.restart_required ? c.warn : c.textSecondary }}>{r.restart_required ? 'restart' : r.sys_modifiable === 'DEFERRED' ? 'deferred' : 'now'}{r.session_modifiable ? ' · session' : ''}</td>
              <td className="px-4 py-2 text-xs" style={{ color: c.textTertiary }}>{r.in_spfile ? 'yes' : '—'}</td>
              <td className="px-4 py-2 text-xs" style={{ color: c.textTertiary, maxWidth: 360 }} title={r.description}>{r.description && r.description.length > 80 ? r.description.slice(0, 79) + '…' : r.description}</td>
            </tr>)} /></div>
      </SectionCard>
      <p className="text-[11px]" style={{ color: c.textTertiary }}>Running values from V$PARAMETER; "set in spfile" from V$SPPARAMETER. Underscore (hidden) parameters are not exposed by Oracle here. Values that look like credentials are hidden. This view only reads — changing parameters is a separate, later action.</p>
    </div>
  );
}

function PhysicalBackups({ c, data, loading, error, onRefresh, dbId }) {
  const [alerts, setAlerts] = useState([]);
  useEffect(() => { let live = true; api('/api/alerts').then((d) => { if (live) setAlerts((d.alerts || []).filter((a) => Number(a.db_id) === Number(dbId) && BK_KINDS.includes(a.kind))); }).catch(() => {}); return () => { live = false; }; }, [dbId, data]);
  if (loading && !data) return <LiveSpinner c={c} />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No backup data" subtitle="Nothing returned by the agent yet." />;
  const sm = data.summary || {}; const last = sm.last || {};
  const worst = (kinds) => { const l = alerts.filter((a) => kinds.includes(a.kind)); return l.some((a) => a.sev === 'crit') ? 'crit' : l.length ? 'warn' : undefined; };
  const th = 'text-left font-normal px-4 py-2 text-xs';
  const findings = alerts.map((a) => ({ level: a.sev === 'crit' ? 'crit' : a.sev === 'warn' ? 'warn' : 'info', msg: a.msg }));
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data.warnings} />
      <div className="flex items-center gap-2">
        <span className="text-xs" style={{ color: c.textTertiary }}>RMAN history of the last 90 days · alert thresholds: DB backup warn 36 h / crit 72 h, archivelog backup warn 6 h / crit 24 h, a failed latest job within 48 h</span>
        <button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md ml-auto" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button>
      </div>
      <FindingList c={c} list={findings} />
      <div className="grid grid-cols-4 gap-4">
        <KpiTile c={c} label="Last database backup" value={fmtAgeH(sm.db_ok_h)} sub={`FULL ${fmtAgeH(sm.full_ok_h)} · INCR ${fmtAgeH(sm.incr_ok_h)}`} tone={worst(['backup_stale', 'no_backup'])} />
        <KpiTile c={c} label="Last archivelog backup" value={fmtAgeH(sm.arch_ok_h)} sub={sm.arch_ok_h == null ? 'none in 90 days' : ''} tone={worst(['archbackup_stale'])} />
        <KpiTile c={c} label="Latest job" value={last.status || '—'} sub={last.type ? `${last.type} · ${fmtAgeH(last.age_h)}` : 'no jobs'} tone={worst(['backup_failed'])} />
        <KpiTile c={c} label="Failed / warnings (7 d)" value={`${fmtNum(sm.failed_7d, 0)} / ${fmtNum(sm.warned_7d, 0)}`} sub={sm.running ? `${sm.running} running now` : `${fmtNum(sm.jobs_90d, 0)} jobs in 90 days`} tone={sm.failed_7d > 0 ? 'warn' : undefined} />
      </div>
      <BackupRpo c={c} sm={sm} jobs={data.jobs || []} />
      <BackupTrend c={c} dbId={dbId} refreshKey={data} />
      <SectionCard c={c} title="Recent RMAN jobs">
        <div className="tbl-scroll"><DataTable c={c} rows={data.jobs || []} rowKey={(r) => r.session_key} empty="No RMAN backup jobs recorded in this database." thClass="px-4 py-2" cols={[
          { key: 'session_key', label: 'Session', type: 'num' }, { key: 'type', label: 'Type' }, { key: 'status', label: 'Status' }, { key: 'start', label: 'Started' }, { key: 'elapsed_s', label: 'Elapsed', type: 'num' },
          { key: 'input_gb', label: 'Input GB', type: 'num' }, { key: 'output_gb', label: 'Output GB', type: 'num' }, { key: 'device', label: 'Device' }, { key: 'compression', label: 'Compr.', type: 'num' }]}
          renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono text-right">{r.session_key}</td><td className="px-4 py-2" style={{ color: c.textSecondary }}>{r.type}</td>
            <td className="px-4 py-2"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(bkTone(c, r.status), 0.14), color: bkTone(c, r.status) }}>{r.status}</span></td>
            <td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.start}</td><td className="px-4 py-2 mono text-right">{fmtSecs(r.elapsed_s)}</td><td className="px-4 py-2 mono text-right">{fmtNum(r.input_gb, 2)}</td>
            <td className="px-4 py-2 mono text-right">{fmtNum(r.output_gb, 2)}</td><td className="px-4 py-2" style={{ color: c.textSecondary }}>{r.device || '—'}</td><td className="px-4 py-2 mono text-right">{r.compression ? r.compression + '×' : '—'}</td></tr>)} /></div>
      </SectionCard>
      {(data.by_type || []).length > 0 && (
        <SectionCard c={c} title="Last 30 days by type and result">
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Type', 'Result', 'Jobs', 'Output GB', 'Avg elapsed'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.by_type.map((r) => (<tr key={r.type + r.status} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2">{r.type}</td><td className="px-4 py-2"><span className="text-xs mono" style={{ color: bkTone(c, r.status) }}>{r.status}</span></td><td className="px-4 py-2 mono">{r.jobs}</td><td className="px-4 py-2 mono">{fmtNum(r.output_gb, 2)}</td><td className="px-4 py-2 mono">{fmtSecs(r.avg_elapsed_s)}</td></tr>))}</tbody></table></div>
        </SectionCard>)}
      {data.fra && <p className="text-[11px]" style={{ color: c.textTertiary }}>Fast Recovery Area: {fmtNum(data.fra.used_gb, 1)} of {fmtNum(data.fra.limit_gb, 1)} GB used ({data.fra.pct_used == null ? '—' : data.fra.pct_used + '%'}) — details and purge on the Archivelog tab.</p>}
    </div>
  );
}

// ---- Alert log tab (no live alert-log source -> real empty state) ----
// ================= batch 25: Alert log — HISTORICAL (the de-noised record the monitoring script logged) | LIVE (raw tail of alert_<db>.log) =================
const ALERT_RANGES = [[1, 'Last 24 h'], [7, '7 days'], [14, '14 days'], [30, '30 days'], [90, '90 days']];
const ALERT_CODE_RE = /(?:ORA|UDE|TNS|EXP)-[0-9]+/;
const ALERT_TS_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}|Time:\s)/;
// R3a: ORA-00000 (and its 'success'/'not an error' siblings) are NOT errors — e.g. a successful KILL SESSION.
const isErrCode = (code) => !!code && !/^ORA-00000(\b|:|$)/i.test(code);
const lineHasError = (l) => !l.sys && (isErrCode(l.c) || (ALERT_CODE_RE.test(l.t) && !/ORA-00000/i.test(l.t)));
const LIVE_MAX_LINES = 5000;
const LIVE_AUTOSTOP_MS = 10 * 60 * 1000;
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The monitoring script ignores a line when ANY active code is followed by a non-digit (or the line end): "(code1|code2)([^0-9]|$)".
// COMMON rules apply everywhere; PRIMARY / STANDBY rules only to a database in that role. Codes are matched literally (not as regexes).
function alertIgnoreMatcher(rules, dbRole) {
  const role = /STANDBY/i.test(dbRole || '') ? 'STANDBY' : 'PRIMARY';
  const active = (rules || []).filter((r) => r.enabled && r.code && (r.role === 'COMMON' || r.role === role));
  if (!active.length) return () => null;
  const byCode = new Map(active.map((r) => [r.code, r]));
  const rx = new RegExp('(' + active.map((r) => escRe(r.code)).join('|') + ')([^0-9]|$)');
  return (line) => { const m = rx.exec(line); return m ? (byCode.get(m[1]) || { code: m[1] }) : null; };
}
const fmtAgeHrs = (h) => (h == null ? '—' : h < 1 ? Math.max(1, Math.round(h * 60)) + ' min ago' : h < 48 ? Math.round(h) + ' h ago' : Math.round(h / 24) + ' d ago');

function AlertDetail({ c, open, onClose, read, row }) {
  const [st, setSt] = useState({ loading: false, data: null, error: null });
  useEffect(() => {
    if (!open || !row) return;
    let live = true; setSt({ loading: true, data: null, error: null });
    read({ mode: 'detail', srno: row.srno }).then((d) => live && setSt({ loading: false, data: d, error: null })).catch((e) => live && setSt({ loading: false, data: null, error: e.message }));
    return () => { live = false; };
  }, [open, row]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = st.data && st.data.detail;
  const kv = (l, v) => (v == null || v === '' ? null : <div className="flex gap-3 py-1.5" style={{ borderTop: `1px solid ${c.hairline}` }}><span className="text-xs shrink-0" style={{ width: 110, color: c.textTertiary }}>{l}</span><span className="text-xs mono" style={{ wordBreak: 'break-word' }}>{v}</span></div>);
  return (
    <Modal open={open} onClose={onClose} title={row ? `${row.code} · entry ${row.srno}` : 'Entry'} c={c} width={760}>
      <div className="p-5 flex flex-col gap-3">
        {st.loading && <LiveSpinner c={c} compact />}
        {st.error && <LiveErr c={c} msg={st.error} />}
        {st.data && !d && <p className="text-sm" style={{ color: c.textTertiary }}>This entry is no longer in the table.</p>}
        {d && (<>
          <div>{kv('When', d.at)}{kv('Database', d.db_name)}{kv('Role', d.db_role)}{kv('PDB', d.pdb_name)}{kv('Server', d.server_ip)}{kv('Occurrences', d.occurrences != null ? String(d.occurrences) : null)}{kv('Alert log', d.path)}</div>
          <div><p className="text-xs mb-1" style={{ color: c.textTertiary }}>Error line</p><pre className="text-xs mono p-2.5 rounded-md" style={{ backgroundColor: c.void, color: c.crit, border: `1px solid ${c.hairline}`, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{d.line}</pre></div>
          {d.context && <div><p className="text-xs mb-1" style={{ color: c.textTertiary }}>Context (the lines around it in the alert log)</p><pre className="text-xs mono p-2.5 rounded-md" style={{ backgroundColor: c.void, color: c.textSecondary, border: `1px solid ${c.hairline}`, maxHeight: 280, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{d.context}</pre></div>}
          {d.remarks && <div><p className="text-xs mb-1" style={{ color: c.textTertiary }}>Remarks (DBA notes)</p><p className="text-sm">{d.remarks}</p></div>}
        </>)}
      </div>
    </Modal>
  );
}

function AlertHistory({ c, st, days, setDays, scope, setScope, dbName, onReload, read, canRun, dbId }) {
  const [f, setF] = useState({ server: '', role: '', pdb: '', code: '', q: '' }); const [open, setOpen] = useState(null); const [showRules, setShowRules] = useState(false);
  if (st.loading && !st.data) return <LiveSpinner c={c} />;
  if (st.error && !st.data) return <LiveErr c={c} msg={st.error} />;
  const d = st.data; if (!d) return <LiveEmpty c={c} title="No alert-log data" subtitle="Nothing returned by the agent yet." />;
  const note = <LogTableNote c={c} lt={d.logtable} tables={d.logtables} dbId={dbId} pdbId={null} canRun={canRun} onDone={onReload} />;
  if (d.resolved === false) return (<div className="flex flex-col gap-3">{note}<SectionCard c={c}><LiveEmpty c={c} title="No historical alert log on this database" subtitle="This database has no ORA_ALERT_LOG_DETAILS table — the monitoring script (which writes that table) is not installed or has not yet run here. Historical history lives on the database where the script runs; open the Alert log tab on that database, or press Re-detect after the script's first run. The Live tail below works without it." /></SectionCard></div>);
  if (d.found === false || d.usable === false) return (<div className="flex flex-col gap-3">{note}<SectionCard c={c}><LiveEmpty c={c} title="Alert-log table is not usable" subtitle={d.message || 'The table could not be read.'} /></SectionCard></div>);
  const s = f.q.trim().toLowerCase();
  const rows = (d.rows || []).filter((r) => (!f.server || r.server_ip === f.server) && (!f.role || r.db_role === f.role) && (!f.pdb || r.pdb_name === f.pdb) && (!f.code || r.code === f.code)
    && (!s || (r.line || '').toLowerCase().includes(s) || (r.remarks || '').toLowerCase().includes(s) || (r.code || '').toLowerCase().includes(s)));
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }; const pill = (on) => ({ backgroundColor: on ? hexToRgba(c.signal, 0.18) : c.raised, color: on ? c.textPrimary : c.textSecondary, border: `1px solid ${c.hairline}` });
  const axis = { fill: c.textTertiary, fontSize: 10 }; const tip = { backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 12, color: c.textPrimary };
  const days_ = (d.by_day || []).map((x) => ({ label: x.day.slice(5), occurrences: x.occurrences, rows: x.rows }));
  const tile = (l, v, sub, tone) => <KpiTile key={l} c={c} label={l} value={v} sub={sub} tone={tone} />;
  const recent = d.last_age_h != null && d.last_age_h < 1;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">{note}{d.ignoretable ? <span className="text-[11px]" style={{ color: c.textTertiary }}>De-noised with the ignore list <span className="mono">{d.ignoretable.owner}.{d.ignoretable.table}</span> (applied by the monitoring script when it logged).</span> : <span className="text-[11px]" style={{ color: c.textTertiary }}>No ignore list found on this database.</span>}</div>
      <SectionCard c={c}>
        <div className="p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex gap-1">{ALERT_RANGES.map(([n, l]) => <button key={n} onClick={() => setDays(n)} className="focusable text-xs px-2.5 py-1 rounded-md" style={pill(days === n)}>{l}</button>)}</div>
            <span style={{ width: 1, height: 18, backgroundColor: c.hairline }} />
            <div className="flex gap-1"><button onClick={() => setScope('this')} className="focusable text-xs px-2.5 py-1 rounded-md" style={pill(scope === 'this')} title={`Only entries whose database name is ${dbName}`}>This database</button><button onClick={() => setScope('all')} className="focusable text-xs px-2.5 py-1 rounded-md" style={pill(scope === 'all')} title="Every database that logs into this table (the monitoring script logs centrally)">All in this table</button></div>
            <button onClick={onReload} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md ml-auto" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-md flex-1" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 220 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Search error text, code or remarks…" aria-label="Search alert log" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
            {(d.servers || []).length > 1 && <select aria-label="Server" value={f.server} onChange={(e) => setF({ ...f, server: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={sel}><option value="">Any server</option>{d.servers.map((x) => <option key={x}>{x}</option>)}</select>}
            {(d.roles || []).length > 1 && <select aria-label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={sel}><option value="">Any role</option>{d.roles.map((x) => <option key={x}>{x}</option>)}</select>}
            {(d.pdbs || []).length > 0 && <select aria-label="PDB" value={f.pdb} onChange={(e) => setF({ ...f, pdb: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={sel}><option value="">Any PDB</option>{d.pdbs.map((x) => <option key={x}>{x}</option>)}</select>}
            {f.code && <button onClick={() => setF({ ...f, code: '' })} className="focusable flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full" style={{ backgroundColor: hexToRgba(c.signal, 0.16), color: c.textPrimary }}>{f.code}<X size={11} /></button>}
          </div>
        </div>
      </SectionCard>
      <div className="grid grid-cols-4 gap-4">
        {tile('Entries', fmtNum(d.range_rows, 0), `in the last ${d.days} day${d.days === 1 ? '' : 's'}`, d.range_rows ? 'warn' : 'ok')}
        {tile('Occurrences', fmtNum(d.range_occurrences, 0), 'repeats are counted once per run, with their count')}
        {tile('Distinct errors', fmtNum((d.by_code || []).length, 0), (d.by_code || []).length >= 40 ? 'top 40 shown' : 'codes seen')}
        {tile('Last error', d.last_age_h != null ? fmtAgeHrs(d.last_age_h) : 'none', d.last_at || 'nothing logged in this range', recent ? 'crit' : undefined)}
      </div>
      <div className="grid grid-cols-2 gap-4">
        <SectionCard c={c} title="Occurrences per day">
          {days_.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Nothing logged in this range.</p> : (
            <div className="p-3" style={{ height: 190 }}><ResponsiveContainer width="100%" height="100%"><BarChart data={days_} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
              <XAxis dataKey="label" tick={axis} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={30} /><YAxis tick={axis} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip contentStyle={tip} cursor={{ fill: hexToRgba(c.signal, 0.08) }} formatter={(v, n, p) => [v + ' occurrences · ' + p.payload.rows + ' entries', p.payload.label]} />
              <Bar dataKey="occurrences" fill={c.crit} radius={[3, 3, 0, 0]} isAnimationActive={false} /></BarChart></ResponsiveContainer></div>)}
        </SectionCard>
        <SectionCard c={c} title="Top errors (click to filter)">
          <div className="tbl-scroll" style={{ maxHeight: 190, overflowY: 'auto' }}><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Code', 'Entries', 'Occurrences', 'Last seen'].map((h) => <th key={h} className="text-left font-normal px-4 py-1.5 text-xs">{h}</th>)}</tr></thead>
            <tbody>{(d.by_code || []).map((k) => (<tr key={k.code} className="row-hover cursor-pointer" onClick={() => setF({ ...f, code: f.code === k.code ? '' : k.code })} style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: f.code === k.code ? c.raised : 'transparent' }}><td className="px-4 py-1.5 mono text-xs">{k.code}</td><td className="px-4 py-1.5 mono text-xs">{k.rows}</td><td className="px-4 py-1.5 mono text-xs">{k.occurrences}</td><td className="px-4 py-1.5 text-xs" style={{ color: c.textTertiary }}>{fmtAgeHrs(k.last_age_h)}</td></tr>))}</tbody></table></div>
        </SectionCard>
      </div>
      <SectionCard c={c} title={`Logged entries (${rows.length}${d.truncated ? ' of the newest ' + (d.rows || []).length + ' — narrow the range or filter' : ''})`}>
        <div className="tbl-scroll"><DataTable c={c} rows={rows} rowKey={(r) => r.srno} empty="No entries match." thClass="px-4 py-2" cols={[{ key: 'at', label: 'When' }, { key: 'db_name', label: 'Database' }, { key: 'db_role', label: 'Role' }, { key: 'pdb_name', label: 'PDB' }, { key: 'code', label: 'Error' }, { key: 'occurrences', label: 'Times', type: 'num' }, { key: 'line', label: 'Message' }, { key: 'remarks', label: 'Remarks' }]}
          renderRow={(r) => (
            <tr className="row-hover cursor-pointer" onClick={() => setOpen(r)} style={{ borderTop: `1px solid ${c.hairline}` }} title="Open this entry with its context">
              <td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary, whiteSpace: 'nowrap' }}>{r.at || '—'}</td><td className="px-4 py-2 mono text-xs">{r.db_name || '—'}</td><td className="px-4 py-2 text-xs" style={{ color: c.textTertiary }}>{r.db_role || '—'}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textTertiary }}>{r.pdb_name || '—'}</td>
              <td className="px-4 py-2 mono text-xs" style={{ color: c.crit, whiteSpace: 'nowrap' }}>{r.code}</td><td className="px-4 py-2 mono text-xs text-right">{r.occurrences != null ? r.occurrences : '—'}</td>
              <td className="px-4 py-2 text-xs" style={{ maxWidth: 380, color: c.textSecondary }} title={r.line}>{(r.line || '').length > 110 ? r.line.slice(0, 109) + '…' : r.line}</td><td className="px-4 py-2 text-xs" style={{ color: c.textTertiary, maxWidth: 160 }}>{r.remarks || ''}</td>
            </tr>)} /></div>
      </SectionCard>
      <SectionCard c={c} title={`Ignore rules (${(d.rules || []).length})`} action={<button onClick={() => setShowRules(!showRules)} className="focusable text-xs" style={{ color: c.signal }}>{showRules ? 'Hide' : 'Show'}</button>}>
        {showRules && ((d.rules || []).length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>{d.rules_message || 'No ignore rules found.'}</p> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Code', 'Applies to', 'Active', 'Why'].map((h) => <th key={h} className="text-left font-normal px-4 py-1.5 text-xs">{h}</th>)}</tr></thead>
            <tbody>{d.rules.map((r, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}`, opacity: r.enabled ? 1 : 0.5 }}><td className="px-4 py-1.5 mono text-xs">{r.code}</td><td className="px-4 py-1.5 text-xs" style={{ color: c.textSecondary }}>{r.role}</td><td className="px-4 py-1.5 text-xs">{r.enabled ? 'yes' : 'no'}</td><td className="px-4 py-1.5 text-xs" style={{ color: c.textTertiary }}>{r.info || '—'}</td></tr>))}</tbody></table>))}
        {!showRules && <p className="px-5 pb-3 text-[11px]" style={{ color: c.textTertiary }}>Errors matching these codes were skipped when the monitoring script logged — a line is ignored when a listed code is followed by a non-digit. COMMON applies everywhere, PRIMARY / STANDBY by role.</p>}
      </SectionCard>
      <AlertDetail c={c} open={!!open} row={open} onClose={() => setOpen(null)} read={read} />
    </div>
  );
}

function AlertLive({ c, read, rules, dbRole }) {
  const [running, setRunning] = useState(false); const [lines, setLines] = useState([]); const [meta, setMeta] = useState(null); const [err, setErr] = useState('');
  const [f, setF] = useState({ errors: false, hideIgnored: false, q: '', pdb: '' }); const [auto, setAuto] = useState(true); const [note, setNote] = useState('');
  const pos = useRef(null); const busy = useRef(false); const fails = useRef(0); const startedAt = useRef(0); const seq = useRef(0); const pane = useRef(null);
  const firstEnd = useRef(Infinity); const seenLen = useRef(0); const [unseen, setUnseen] = useState(0);
  const matcher = useMemo(() => alertIgnoreMatcher(rules, dbRole), [rules, dbRole]);
  const poll = useCallback(async () => {
    if (busy.current) return; busy.current = true;
    try {
      const p = pos.current == null ? { kb: 64 } : { pos: pos.current };
      const d = await read(p, true);
      fails.current = 0; setErr(''); pos.current = d.pos; setMeta({ file: d.file, path: d.path, size: d.size, role: d.role, status: d.status, age_s: d.age_s, at: new Date() });
      const add = []; if (d.rotated) add.push({ k: ++seq.current, sys: 'the alert log was rotated — continuing from the new file' }); if (d.gap && pos.current != null && d.lines.length) add.push({ k: ++seq.current, sys: 'a lot was written at once — older lines were skipped' });
      for (const l of d.lines) add.push({ k: ++seq.current, t: l.t, c: l.c, p: l.p });
      if (firstEnd.current === Infinity) firstEnd.current = seq.current;      // the initial 64 KB arrives still; only lines after it slide in
      if (add.length) setLines((cur) => { const n = cur.concat(add); return n.length > LIVE_MAX_LINES ? n.slice(n.length - LIVE_MAX_LINES) : n; });
    } catch (e) { fails.current += 1; setErr(e.message); if (fails.current >= 3) { setRunning(false); setNote('Stopped after 3 failed reads.'); } }
    busy.current = false;
  }, [read]);
  useEffect(() => {
    if (!running) return undefined;
    startedAt.current = Date.now(); setNote(''); poll();
    const t = setInterval(() => { if (Date.now() - startedAt.current > LIVE_AUTOSTOP_MS) { setRunning(false); setNote('Paused after 10 minutes — press Start to continue.'); return; } poll(); }, 4000);
    return () => clearInterval(t);
  }, [running, poll]);
  useEffect(() => { if (auto && pane.current) pane.current.scrollTop = pane.current.scrollHeight; }, [lines, auto]);
  // follow: scrolling up pauses following and counts what arrives meanwhile; back at the bottom resumes
  useEffect(() => { const grown = Math.max(0, lines.length - seenLen.current); seenLen.current = lines.length; if (auto) setUnseen(0); else if (grown) setUnseen((u) => u + grown); }, [lines, auto]);
  const onPaneScroll = () => { const el = pane.current; if (!el) return; const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 28; if (!atBottom && auto) setAuto(false); else if (atBottom && !auto) setAuto(true); };
  const marked = useMemo(() => lines.map((l) => (l.sys ? l : { ...l, ign: lineHasError(l) ? matcher(l.t) : null })), [lines, matcher]);
  const q = f.q.trim().toLowerCase();
  const baseShown = marked.filter((l) => l.sys || ((!f.errors || (lineHasError(l) && !l.ign)) && (!f.hideIgnored || !l.ign) && (!f.pdb || l.p === f.pdb) && (!q || l.t.toLowerCase().includes(q))));
  // R3b: with "Errors only" on, keep the timestamp line that directly precedes each shown error so the
  // error keeps its context (the timestamp/detail line was otherwise dropped).
  const shown = f.errors ? (() => { const out = []; for (const l of baseShown) { if (!l.sys && lineHasError(l) && !l.ign) { const prev = marked[marked.indexOf(l) - 1]; if (prev && !prev.sys && ALERT_TS_RE.test(prev.t) && !out.some((x) => x.k === prev.k)) out.push(prev); } out.push(l); } return out; })() : baseShown;
  const nErr = marked.filter((l) => lineHasError(l) && !l.ign).length; const nIgn = marked.filter((l) => l.ign).length;
  const pdbs = [...new Set(lines.filter((l) => l.p).map((l) => l.p))].sort();
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  return (
    <div className="flex flex-col gap-3">
      <div className="text-xs px-3 py-2 rounded-lg" style={{ backgroundColor: hexToRgba(c.info, 0.08), border: `1px solid ${hexToRgba(c.info, 0.3)}`, color: c.textPrimary }}><b style={{ color: c.info }}>LIVE</b> — the raw alert log, <b>not de-noised</b>. Lines your ignore list would skip are dimmed and tagged; the Historical view is the logged record.</div>
      <SectionCard c={c}>
        <div className="p-3 flex items-center gap-2 flex-wrap">
          <button onClick={() => setRunning(!running)} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: running ? hexToRgba(c.crit, 0.16) : c.signal, color: running ? c.crit : c.onSignal }}>{running ? 'Pause' : (lines.length ? 'Resume' : 'Start')}</button>
          <button onClick={() => { setLines([]); pos.current = null; }} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>Clear</button>
          <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={f.errors} onChange={(e) => setF({ ...f, errors: e.target.checked })} style={{ accentColor: c.signal }} />Errors only</label>
          <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={f.hideIgnored} onChange={(e) => setF({ ...f, hideIgnored: e.target.checked })} style={{ accentColor: c.signal }} />Hide ignored</label>
          <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} style={{ accentColor: c.signal }} />Follow</label>
          {pdbs.length > 0 && <select aria-label="PDB" value={f.pdb} onChange={(e) => setF({ ...f, pdb: e.target.value })} className="focusable text-xs px-2 py-1.5 rounded-md" style={sel}><option value="">All PDBs</option>{pdbs.map((x) => <option key={x}>{x}</option>)}</select>}
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md flex-1" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 160 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Filter lines…" aria-label="Filter lines" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
        </div>
        <div className="px-3 pb-2 flex items-center gap-3 text-[11px] flex-wrap" style={{ color: c.textTertiary }}>
          {running && <span className="flex items-center gap-1.5"><StatusDot status="ok" c={c} size={6} />live</span>}
          {meta ? <span>{meta.path} · {fmtB(meta.size)} · {meta.role || '—'} · last written {meta.age_s < 90 ? meta.age_s + ' s' : Math.round(meta.age_s / 60) + ' min'} ago</span> : <span>Press Start to begin reading the alert log (last 64 KB first, then new lines every 4 s).</span>}
          <span className="ml-auto">{lines.length} lines · <span style={{ color: nErr ? c.crit : undefined }}>{nErr} errors</span> · {nIgn} ignored</span>
        </div>
      </SectionCard>
      {err && <LiveErr c={c} msg={err} />}{note && <p className="text-xs" style={{ color: c.warn }}>{note}</p>}
      <div className="relative rounded-xl overflow-hidden" style={{ backgroundColor: CON.bg, border: `1px solid ${c.mode === 'light' ? '#1C2127' : c.hairline}`, boxShadow: c.mode === 'light' ? '0 12px 32px -16px rgba(0,0,0,0.45)' : 'none' }}>
        <div className="flex items-center gap-3 px-4 h-10 text-[11px]" style={{ backgroundColor: CON.bar, borderBottom: `1px solid ${CON.hair}`, color: CON.dim }}>
          <span className="inline-flex items-center gap-1.5 font-semibold tracking-wider" style={{ color: running ? CON.lime : CON.dim }}><span className={running ? 'breathe' : ''} style={{ width: 7, height: 7, borderRadius: 999, backgroundColor: running ? CON.lime : CON.gutter }} />{running ? 'LIVE' : lines.length ? 'PAUSED' : 'IDLE'}</span>
          <span className="mono truncate" style={{ color: CON.ts }}>{meta ? (meta.file || meta.path) : 'alert log'}</span>
          <span className="ml-auto mono whitespace-nowrap">{lines.length} lines · <span style={{ color: nErr ? CON.err : CON.dim }}>{nErr} errors</span> · {nIgn} ignored</span>
        </div>
        <div ref={pane} onScroll={onPaneScroll} role="log" aria-live="polite" aria-label="Alert log lines" className="mono text-[12px] py-2" style={{ height: 500, overflow: 'auto', lineHeight: 1.55, color: CON.text }}>
          {shown.length === 0 ? <div className="px-4 py-3" style={{ color: CON.dim }}>{lines.length ? 'No lines match the filters.' : running ? 'Waiting for the first lines…' : 'Press Start to stream the alert log.'}</div> : shown.map((l, i) => {
            if (l.sys) return <div key={l.k} className="px-4 py-1 text-center" style={{ color: CON.warn }}>— {l.sys} —</div>;
            const err = lineHasError(l) && !l.ign; const ts = ALERT_TS_RE.test(l.t); const anim = l.k > firstEnd.current;
            return (
              <div key={l.k} className={'flex gap-3 pr-4' + (anim ? ' log-in' : '')} style={{ backgroundColor: err ? CON.errBg : 'transparent', borderLeft: `2px solid ${err ? CON.err : 'transparent'}`, opacity: l.ign ? 0.55 : 1, marginTop: ts && i ? 6 : 0, paddingTop: ts && i ? 4 : 0, borderTop: ts && i ? `1px solid ${CON.hair}` : 'none' }}>
                <span className="select-none text-right shrink-0" aria-hidden="true" style={{ width: 46, color: CON.gutter }}>{i + 1}</span>
                <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', flex: 1, color: l.ign ? CON.dim : err ? '#FFD1D5' : ts ? CON.ts : CON.text }}>{hiCodes(l.t)}{l.ign && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: 'rgba(148,163,184,0.14)', color: CON.dim }}>ignored · {l.ign.code}</span>}</span>
              </div>);
          })}
        </div>
        {!auto && unseen > 0 && <button onClick={() => { setAuto(true); setUnseen(0); if (pane.current) pane.current.scrollTop = pane.current.scrollHeight; }} className="pop-in focusable absolute left-1/2 -translate-x-1/2 bottom-4 inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 h-8 rounded-full" style={{ backgroundColor: CON.lime, color: '#0B0D10', boxShadow: '0 8px 24px -8px rgba(184,242,74,0.6)' }}><ArrowDown size={13} />{unseen} new line{unseen === 1 ? '' : 's'}</button>}
      </div>
    </div>
  );
}

function AlertLogTab({ c, dbId, dbName, canRun }) {
  const [mode, setMode] = useState('history'); const [days, setDays] = useState(14); const [scope, setScope] = useState('this');
  const [st, setSt] = useState({ loading: true, data: null, error: null });
  const read = useCallback(async (params, fresh) => {
    const p = new URLSearchParams({ database_id: String(dbId), ...params }); if (fresh) p.set('fresh', '1');
    const kind = params.pos != null || params.kb != null ? 'alerttail' : 'alerthistory';
    return (await api('/api/cur/live/' + kind + '?' + p.toString()))[kind];
  }, [dbId]);
  const load = useCallback(async (fresh) => {
    setSt((s) => ({ ...s, loading: true, error: null }));
    try { const p = { mode: 'list', days }; if (scope === 'this' && dbName) p.dbname = dbName; setSt({ loading: false, data: await read(p, fresh), error: null }); } catch (e) { setSt({ loading: false, data: null, error: e.message }); }
  }, [read, days, scope, dbName]);
  useEffect(() => { load(false); }, [load]);
  const seg = (id, label) => (<button key={id} onClick={() => setMode(id)} className="focusable text-sm px-5 py-1.5 rounded-md" style={{ backgroundColor: mode === id ? c.raised : 'transparent', color: mode === id ? c.textPrimary : c.textSecondary }}>{label}</button>);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-1 rounded-lg p-1 w-fit" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>{seg('history', 'Historical')}{seg('live', 'Live')}</div>
      {mode === 'history'
        ? <AlertHistory c={c} st={st} days={days} setDays={setDays} scope={scope} setScope={setScope} dbName={dbName} onReload={() => load(true)} read={read} canRun={canRun} dbId={dbId} />
        : <AlertLive c={c} read={read} rules={st.data && st.data.rules} dbRole={st.data && st.data.db_role} />}
    </div>
  );
}


// ===========================================================================
// Batch 26a — Downtime: the DBA's downtime log (DOWNTIME_DETAILS) + the live heartbeat (DB_HEARTBEAT). Read-only.
// Owners are resolved per database by the hub; every state (not found / unusable / not open) is shown as a real state, never a blank.
// ===========================================================================
const dtEventTone = (c, ev, open) => (open ? c.crit : /abnormal|crash|failover|resetlog/i.test(ev || '') ? c.crit : /switchover/i.test(ev || '') ? c.warn : c.signal);
const fmtMin = (m) => { if (m == null || m === '') return '—'; const n = Number(m); if (n < 60) return n + ' min'; if (n < 1440) return Math.floor(n / 60) + 'h ' + (n % 60) + 'm'; return Math.floor(n / 1440) + 'd ' + Math.floor((n % 1440) / 60) + 'h'; };
function HeartbeatCard({ c, hb, facts }) {
  const st = hb && hb.state;
  const tone = st === 'alive' ? c.ok : st === 'stale' ? c.warn : st === 'silent' ? c.crit : c.textTertiary;
  const label = st === 'alive' ? 'Alive' : st === 'stale' ? 'Late' : st === 'silent' ? 'Silent' : 'No heartbeat';
  return (
    <SectionCard c={c} title="Heartbeat & uptime">
      <div className="p-5 grid grid-cols-3 gap-6">
        <div>
          <p className="text-xs" style={{ color: c.textTertiary }}>Heartbeat</p>
          <div className="flex items-center gap-2 mt-1.5"><StatusDot status={st === 'alive' ? 'ok' : st === 'stale' ? 'warn' : st === 'silent' ? 'crit' : 'unknown'} c={c} /><span className="text-xl mono" style={{ color: tone }}>{label}</span></div>
          <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{hb && hb.found ? (hb.last_beat ? 'last beat ' + hb.last_beat + ' · ' + fmtDur(hb.age_s) + ' ago' : 'table is empty') : hb && hb.message ? hb.message : 'DB_HEARTBEAT is not set up on this database'}</p>
        </div>
        <div>
          <p className="text-xs" style={{ color: c.textTertiary }}>Uptime</p>
          <p className="text-xl mono mt-1.5">{facts && facts.uptime_s != null ? fmtDur(facts.uptime_s) : '—'}</p>
          <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{facts && facts.startup_at ? 'since ' + facts.startup_at : 'startup time unknown'}</p>
        </div>
        <div>
          <p className="text-xs" style={{ color: c.textTertiary }}>Role · open mode</p>
          <p className="text-xl mono mt-1.5">{(facts && facts.role) || '—'}</p>
          <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{(facts && facts.open_mode) || '—'}{facts && facts.host ? ' · ' + facts.host : ''}</p>
        </div>
      </div>
    </SectionCard>
  );
}
function DowntimeTimeline({ c, hist }) {
  const W = 760, H = 64, pad = 12;
  const pts = (hist || []).filter((h) => h.age_h != null && h.age_h <= 365 * 24);
  const x = (ageH) => pad + (W - 2 * pad) * (1 - ageH / (365 * 24));
  const months = [0, 3, 6, 9, 12];
  return (
    <SectionCard c={c} title="Last 12 months">
      <div className="px-5 py-4">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ maxHeight: 90 }} role="img" aria-label="Downtime events over the last 12 months">
          <line x1={pad} x2={W - pad} y1={34} y2={34} stroke={c.hairline} strokeWidth="1.5" />
          {months.map((m) => <g key={m}><line x1={x(m * 30.4 * 24)} x2={x(m * 30.4 * 24)} y1={30} y2={38} stroke={c.hairline} /><text x={x(m * 30.4 * 24)} y={H - 4} fontSize="9" textAnchor="middle" fill={c.textTertiary}>{m === 0 ? 'now' : m + 'mo ago'}</text></g>)}
          {pts.map((h, i) => { const r = h.open ? 6 : Math.max(3.5, Math.min(9, 3 + Math.log10(1 + (h.downtime_min || 0)) * 2.2)); const col = dtEventTone(c, h.events, h.open);
            return <circle key={(h.sr_no || i) + '-' + i} cx={x(h.age_h)} cy={34} r={r} fill={hexToRgba(col, 0.35)} stroke={col} strokeWidth="1.5"><title>{(h.events || 'event') + ' · ' + (h.startup_time || h.shutdown_time || '') + ' · ' + fmtMin(h.downtime_min)}</title></circle>; })}
        </svg>
        <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>Each dot is one event; size follows the downtime. Red = abnormal restart / failover / still down, amber = switchover.{pts.length === 0 ? ' No events in the last 12 months.' : ''}</p>
      </div>
    </SectionCard>
  );
}
function DowntimeTab({ c, dbId, pdbId }) {
  const [st, setSt] = useState({ loading: true, data: null, error: null });
  const alive = useRef(true);
  const load = useCallback(async (fresh) => {
    setSt((s) => ({ ...s, loading: true, error: null }));
    try { const d = (await api('/api/cur/live/downtime?database_id=' + dbId + (pdbId ? '&pdb_id=' + pdbId : '') + (fresh ? '&fresh=1' : '')))['downtime']; if (alive.current) setSt({ loading: false, data: d, error: null }); }
    catch (e) { if (alive.current) setSt((s) => ({ loading: false, data: s.data, error: e.message })); }
  }, [dbId, pdbId]);
  useEffect(() => { alive.current = true; setSt({ loading: true, data: null, error: null }); load(false); const t = setInterval(() => load(false), 60000); return () => { alive.current = false; clearInterval(t); }; }, [load]);
  const d = st.data;
  const refresh = (<button onClick={() => load(true)} disabled={st.loading} className="focusable flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, opacity: st.loading ? 0.6 : 1 }}><RefreshCw size={12} className={st.loading ? 'spin-once' : ''} />Refresh</button>);
  if (!d) return (<div className="flex flex-col gap-4"><div className="flex justify-end">{refresh}</div>{st.error ? <SectionCard c={c}><EmptyState c={c} title="Could not read the downtime log" subtitle={st.error} /></SectionCard> : <SectionCard c={c}><div className="p-8 text-center text-sm" style={{ color: c.textTertiary }}>Reading the downtime log…</div></SectionCard>}</div>);
  if (d.resolved === false) return (<div className="flex flex-col gap-4"><div className="flex justify-end">{refresh}</div><SectionCard c={c}><EmptyState c={c} title="No downtime log found on this database" subtitle="DOWNTIME_DETAILS was not found under any non-Oracle schema. If the startup/shutdown triggers are installed, open Admin → Registry and re-detect the log tables." /></SectionCard></div>);
  const facts = d.facts || {};
  if (d.available === false) return (
    <div className="flex flex-col gap-4"><div className="flex justify-end">{refresh}</div>
      <HeartbeatCard c={c} hb={null} facts={facts} />
      <SectionCard c={c}><EmptyState c={c} title={d.state === 'not_open' ? 'Database is not open for reads' : d.state === 'not_found' ? 'Downtime table not found' : 'Downtime table is not usable'} subtitle={d.message} /></SectionCard>
    </div>);
  const sm = d.summary || {}; const hist = d.history || [];
  const lastTone = sm.events_30d > 0 ? 'warn' : 'ok';
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between"><p className="text-[11px]" style={{ color: c.textTertiary }}>{d.logtable ? d.logtable.owner + '.' + d.logtable.table : ''}{sm.total_rows != null ? ' · ' + sm.total_rows + ' events logged' : ''}{st.error ? ' · refresh failed: ' + st.error : ''}</p>{refresh}</div>
      <WarnNote c={c} list={d.warnings} />
      <HeartbeatCard c={c} hb={d.heartbeat} facts={facts} />
      <AvailabilityTiles c={c} sm={sm} />
      <div className="grid grid-cols-4 gap-4">
        <KpiTile c={c} label="Events (30 days)" value={sm.events_30d ?? 0} sub={fmtMin(sm.downtime_min_30d) + ' down'} tone={lastTone} />
        <KpiTile c={c} label="Events (12 months)" value={sm.events_365d ?? 0} sub={fmtMin(sm.downtime_min_365d) + ' down'} />
        <KpiTile c={c} label="Last event" value={sm.last_event_at ? sm.last_event_at.slice(0, 10) : '—'} sub={hist[0] ? (hist[0].events || 'event') : 'none logged'} />
        <KpiTile c={c} label="Abnormal restarts (12 mo)" value={(sm.by_event || []).filter((k) => /abnormal|crash|failover/i.test(k.event)).reduce((a, k) => a + (k.count || 0), 0)} sub="crash / failover" tone={(sm.by_event || []).some((k) => /abnormal|crash|failover/i.test(k.event)) ? 'crit' : 'ok'} />
      </div>
      <DowntimeTimeline c={c} hist={hist} />
      <SectionCard c={c} title={`Downtime history (${hist.length}${sm.total_rows > hist.length ? ' of ' + sm.total_rows : ''})`}>
        <DataTable c={c} rows={hist} rowKey={(h, i) => (h.sr_no != null ? h.sr_no : 'r') + '-' + i} empty="No downtime events logged." cols={[
          { key: 'shutdown_time', label: 'Shutdown' }, { key: 'startup_time', label: 'Startup' }, { key: 'downtime_min', label: 'Downtime', type: 'num' }, { key: 'events', label: 'Event' },
          { key: 'description', label: 'Description' }, { key: 'comments', label: 'Comments' }, { key: 'db_unique_name', label: 'Database' }, { key: 'host', label: 'Host' }]}
          renderRow={(h) => (
            <tr className="transition-colors duration-150 row-hover" style={{ borderTop: `1px solid ${c.hairline}` }}>
              <td className="px-5 py-2.5 mono text-xs">{h.shutdown_time || '—'}</td>
              <td className="px-5 py-2.5 mono text-xs">{h.startup_time || (h.open ? <span style={{ color: c.crit }}>not started</span> : '—')}</td>
              <td className="px-5 py-2.5 text-right mono">{fmtMin(h.downtime_min)}</td>
              <td className="px-5 py-2.5"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(dtEventTone(c, h.events, h.open), 0.14), color: dtEventTone(c, h.events, h.open) }}>{h.events || (h.open ? 'down' : '—')}</span></td>
              <td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary, maxWidth: 340 }}>{h.description || '—'}</td>
              <td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary, maxWidth: 240 }}>{h.comments || '—'}</td>
              <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{h.db_unique_name || '—'}</td>
              <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{h.host || '—'}</td>
            </tr>)} />
      </SectionCard>
    </div>
  );
}


// ===========================================================================
// Batch 26c — calm states. A database that cannot answer a read for an EXPECTED reason (mounted standby, no monitoring credential on the host)
// shows a note + what to do, never a red per-tab error. A MOUNTED physical standby is a healthy, first-class state.
// ===========================================================================
const MOUNTED_MATRIX = [
  { tab: 'Data Guard', ok: true, why: 'Fixed views (V$DATAGUARD_STATS, V$MANAGED_STANDBY, V$ARCHIVED_LOG) work while mounted — lags, gap and MRP are live.' },
  { tab: 'Instance', ok: true, why: 'V$INSTANCE / V$PARAMETER / V$SGA* are fixed views.' },
  { tab: 'Parameters', ok: true, why: 'V$PARAMETER is a fixed view.' },
  { tab: 'Health, Tablespaces, Objects, Users', ok: false, why: 'They read DBA_* dictionary views, which need an open database.' },
  { tab: 'Sessions', ok: false, why: 'The monitoring account cannot log in to a mounted database.' },
  { tab: 'Downtime, Alert-log history, Privileges, Backups log', ok: false, why: 'They read the DBA\'s log tables (user tables) — readable only when open.' },
  { tab: 'Archivelog, Redo', ok: false, why: 'Read through the monitoring account, which cannot log in while mounted.' },
];
function StandbyMountedCard({ c, info }) {
  return (
    <div className="flex flex-col gap-5">
      <SectionCard c={c} title="Standby — MOUNTED (recovering)">
        <div className="p-5">
          <div className="flex items-center gap-3"><StatusDot status="ok" c={c} size={10} /><p className="text-sm">This physical standby is mounted and applying redo. That is its normal state — <span style={{ color: c.textPrimary }}>it should not be opened</span>.</p></div>
          <p className="text-xs mt-3" style={{ color: c.textTertiary }}>Live open-mode views are unavailable by design; the Data Guard tab shows lag, gap and managed recovery from fixed views. {info && info.uptime ? 'Up ' + info.uptime + '.' : ''}</p>
        </div>
      </SectionCard>
      <SectionCard c={c} title="What is available while mounted">
        <table className="w-full text-sm"><tbody>{MOUNTED_MATRIX.map((m) => (
          <tr key={m.tab} style={{ borderTop: `1px solid ${c.hairline}` }}>
            <td className="px-5 py-2.5" style={{ width: 28 }}><StatusDot status={m.ok ? 'ok' : 'unknown'} c={c} size={7} /></td>
            <td className="py-2.5 pr-4 mono text-xs" style={{ whiteSpace: 'nowrap', color: m.ok ? c.textPrimary : c.textSecondary }}>{m.tab}</td>
            <td className="py-2.5 pr-5 text-xs" style={{ color: c.textTertiary }}>{m.why}</td>
          </tr>))}</tbody></table>
      </SectionCard>
    </div>
  );
}
function UnavailableCard({ c, u, tabLabel, onRetry }) {
  const gap = u && u.state === 'no_credential';
  return (
    <SectionCard c={c} title={gap ? 'Monitoring credential needed' : (tabLabel ? tabLabel + ' is not available right now' : 'Not available right now')} action={onRetry ? <button onClick={onRetry} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}>Retry</button> : null}>
      <div className="p-5 flex items-start gap-3"><StatusDot status={gap ? 'warn' : 'unknown'} c={c} size={9} /><div><p className="text-sm">{(u && u.message) || 'This view cannot be read right now.'}</p><p className="text-[11px] mt-1.5" style={{ color: c.textTertiary }}>{gap ? 'This is a configuration gap on the host, not a fault in the database.' : 'This is an expected state, not an error. It clears by itself when the database is open.'}</p></div></div>
    </SectionCard>
  );
}


// ===========================================================================
// Batch 27 Part B — the relation Map: ONE graph for every entity (object / tablespace / database / PDB), opened by a Map button.
// Shows the IMMEDIATE neighbourhood of one focus (read-only, capped); clicking a neighbour re-focuses on it (lazy expand, nothing walked recursively).
// Built on MindMap — there is no second graph component.
// ===========================================================================
const REL_IDENT = /^[A-Z][A-Z0-9_$#]{0,127}$/;
const REL_GROUPS = [
  ['part_of', 'Lives in'], ['depends_on', 'Depends on'], ['used_by', 'Used by'], ['granted_to', 'Granted to'], ['index', 'Indexes'], ['partitions', 'Partitions'],
  ['fk_parent', 'FK parents'], ['fk_child', 'FK children'], ['contains', 'Contains'], ['holds', 'Schemas with data'], ['largest', 'Largest segments'],
  ['peer', 'Data Guard peers'], ['listener', 'Listeners'],
  ['storage', 'Storage & profile'], ['has_role', 'Roles granted'], ['quota', 'Quotas'], ['owns', 'Owns'], ['owns_largest', 'Largest tables owned'], ['privs', 'Privileges'], ['held_by', 'Held by'],
];
// a map focus descriptor -> the query string of the read
function relQuery(dbId, f) {
  const q = ['database_id=' + dbId, 'mode=' + f.mode];
  if (f.mode === 'object') q.push('owner=' + encodeURIComponent(f.owner), 'object=' + encodeURIComponent(f.object));
  if (f.mode === 'tablespace') q.push('tablespace=' + encodeURIComponent(f.tablespace));
  if (f.mode === 'principal') q.push('principal=' + encodeURIComponent(f.principal));
  if (f.pdbId) q.push('pdb_id=' + f.pdbId);
  return q.join('&');
}
const relKey = (f) => [f.mode, f.owner || '', f.object || '', f.tablespace || '', f.principal || '', f.pdbId || ''].join('|');
// the graph (nodes + edges around one focus) -> the tree MindMap draws; neighbours that can be re-focused are marked `drill`
function relTree(g, pdbs) {
  const byId = Object.fromEntries((g.nodes || []).map((n) => [n.id, n]));
  const focus = byId[g.focus && g.focus.id]; if (!focus) return null;
  const sub = (n) => [n.type, n.status, n.privileges, n.gb != null ? n.gb + ' GB' : null, n.contents, n.open_mode, n.role, n.recovery].filter(Boolean).join(' · ');
  const tone = (n) => (/INVALID|UNUSABLE|ERROR|CLOSED|MOUNTED/i.test(n.status || '') ? 'crit' : undefined);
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
      children: ns.map((n) => ({ id: n.id, label: n.name, sublabel: sub(n), status: tone(n), drill: drillOf(n) })) });
  }
  return { id: focus.id, label: focus.name, sublabel: sub(focus), children: kids };
}
function MapButton({ c, onClick, title = 'Show relations', disabled }) {
  return (<button onClick={(e) => { e.stopPropagation(); if (!disabled) onClick(); }} title={disabled ? 'Names with lower-case or special characters are not supported by the map yet' : title} aria-label={title} disabled={disabled}
    className="focusable inline-flex items-center align-middle ml-2 p-0.5 rounded" style={{ color: disabled ? c.hairline : c.signal, opacity: disabled ? 0.6 : 1 }}><Share2 size={12} /></button>);
}
function RelationMapModal({ c, dbId, start, pdbs, onClose }) {
  const [trail, setTrail] = useState([start]);
  const [st, setSt] = useState({ loading: true, data: null, error: null });
  const cache = useRef({});
  const tok = useRef(0);
  const cur = trail[trail.length - 1];
  const load = useCallback(async (f, fresh) => {
    const k = relKey(f); const my = ++tok.current;
    if (!fresh && cache.current[k]) { setSt({ loading: false, data: cache.current[k], error: null }); return; }
    setSt((s) => ({ loading: true, data: fresh ? s.data : null, error: null }));
    try { const d = (await api('/api/cur/live/relations?' + relQuery(dbId, f) + (fresh ? '&fresh=1' : ''))).relations; cache.current[k] = d; if (tok.current === my) setSt({ loading: false, data: d, error: null }); }
    catch (e) { if (tok.current === my) setSt((s) => ({ loading: false, data: null, error: e.message })); }
  }, [dbId]);
  useEffect(() => { load(cur, false); }, [cur, load]);
  const drill = (n) => { if (n && n.drill) setTrail((t) => [...t, Object.assign({}, n.drill, { pdbId: n.drill.pdbId != null ? n.drill.pdbId : cur.pdbId })]); };
  const d = st.data;
  const tree = d && d.found !== false && d.nodes ? relTree(d, pdbs) : null;
  const unavailable = d && d.available === false;
  return (
    <Modal open onClose={onClose} title="Relations" c={c} width={1040}>
      <div className="p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <nav className="flex items-center gap-1 text-xs flex-wrap" aria-label="Map trail">{trail.map((f, i) => (<span key={i} className="flex items-center gap-1">{i > 0 && <ChevronRight size={11} style={{ color: c.textTertiary }} />}
            <button onClick={() => setTrail((t) => t.slice(0, i + 1))} disabled={i === trail.length - 1} className="focusable mono px-1.5 py-0.5 rounded" style={{ color: i === trail.length - 1 ? c.textPrimary : c.signal, backgroundColor: i === trail.length - 1 ? c.raised : 'transparent' }}>{f.label || f.object || f.tablespace || f.principal || 'Database'}</button></span>))}</nav>
          <button onClick={() => load(cur, true)} disabled={st.loading} className="focusable flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, opacity: st.loading ? 0.6 : 1 }}><RefreshCw size={12} className={st.loading ? 'spin-once' : ''} />Refresh</button>
        </div>
        {st.loading && !d && <div className="p-10 text-center text-sm" style={{ color: c.textTertiary }}>Reading relations…</div>}
        {st.error && <LiveErr c={c} msg={st.error} />}
        {unavailable && <UnavailableCard c={c} u={d} tabLabel="The relation map" />}
        {d && d.found === false && <SectionCard c={c}><EmptyState c={c} title="Nothing found" subtitle={d.message} /></SectionCard>}
        {tree && (<>
          {tree.children.length === 0 ? <SectionCard c={c}><EmptyState c={c} title="No relations found" subtitle="This entity has no dependents, grants, indexes or other neighbours in this database." /></SectionCard>
            : <MindMap key={relKey(cur) + '|' + (d.nodes || []).length} root={tree} c={c} zoomable defaultExpanded={[tree.id, ...tree.children.map((k) => k.id)]} onNodeClick={drill} />}
          <p className="text-[11px]" style={{ color: c.textTertiary }}>Read-only · immediate neighbours only · click a node marked ↗ to re-centre the map on it, or use the trail above to go back.
            {d.hidden_sys_refs ? ` ${d.hidden_sys_refs} reference(s) to SYS objects are hidden.` : ''}{d.truncated && d.truncated.nodes ? ' Node cap reached — the map is incomplete.' : ''}</p>
          <WarnNote c={c} list={d.warnings} />
        </>)}
      </div>
    </Modal>
  );
}


// ===========================================================================
// Batch 28 — maps for every tab whose data is a hierarchy or a relation. Entity maps (user / role, PDB, object) use the shared RelationMapModal;
// the tabs below already hold their data, so their map is built from it (no extra read): Data Guard topology, Redo layout, Instance memory.
// ===========================================================================
function MapHeaderButton({ c, onClick, label = 'Map', title }) {
  return (<button onClick={onClick} title={title || 'Show as a map'} className="focusable flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Share2 size={12} />{label}</button>);
}
function StaticMapModal({ c, title, root, note, onClose }) {
  return (
    <Modal open onClose={onClose} title={title} c={c} width={1040}>
      <div className="p-4 flex flex-col gap-3">
        <MindMap key={root.id} root={root} c={c} zoomable defaultExpanded={allParentIds(root)} />
        {note && <p className="text-[11px]" style={{ color: c.textTertiary }}>{note}</p>}
      </div>
    </Modal>
  );
}
const mapTone = (t) => (t === 'crit' ? 'crit' : t === 'warn' ? 'warn' : t === 'ok' ? 'ok' : undefined);
function redoLayoutTree(d) {
  const tone = (g) => (g.status === 'INACTIVE' && g.archived === 'NO' ? 'crit' : g.status === 'ACTIVE' ? 'warn' : undefined);
  const group = (g, pfx) => ({ id: `${pfx}g${g.group}`, label: `Group ${g.group} · ${fmtNum(g.size_mb, 0)} MB`, sublabel: [g.status, g.archived ? 'archived ' + g.archived : null, g.sequence != null ? 'seq ' + g.sequence : null].filter(Boolean).join(' · '), status: tone(g),
    children: (g.files || []).map((f, i) => ({ id: `${pfx}g${g.group}f${i}`, label: (f.path || '').split('/').pop() || f.path, sublabel: (f.path || '') + (f.in_fra ? ' · FRA' : '') + (f.status && f.status !== 'STALE' ? ' · ' + f.status : ''), status: f.status && f.status !== 'STALE' ? 'crit' : undefined })) });
  const threads = {}; (d.groups || []).forEach((g) => { (threads[g.thread] = threads[g.thread] || []).push(g); });
  const kids = Object.keys(threads).sort().map((t) => ({ id: 'rt' + t, label: 'Thread ' + t, sublabel: threads[t].length + ' group' + (threads[t].length === 1 ? '' : 's'), children: threads[t].map((g) => group(g, 'o')) }));
  if ((d.standby_groups || []).length) kids.push({ id: 'rsb', label: 'Standby redo logs', sublabel: d.standby_groups.length + ' groups', children: d.standby_groups.map((g) => group(g, 's')) });
  return { id: 'redo-root', label: 'Online redo', sublabel: (d.groups || []).length + ' groups', children: kids };
}
function archivelogFlowTree(d) {
  const db = d.db || {}, fra = d.fra, ds = d.destinations || [], sa = d.standby_apply || [];
  const arch = { id: 'a-arch', label: 'Archiving', sublabel: db.log_mode || '—', status: db.log_mode === 'NOARCHIVELOG' ? 'crit' : undefined, children: ds.map((x) => {
    const ap = sa.find((y) => y.dest_id === x.dest_id); const bad = x.error || (x.status && !/^(VALID|DEFERRED)$/i.test(x.status));
    const kids = []; if (x.error) kids.push({ id: 'a-de' + x.dest_id, label: 'Error', sublabel: x.error, status: 'crit' });
    if (ap) kids.push({ id: 'a-da' + x.dest_id, label: 'Standby apply', sublabel: `${ap.recovery_mode || '—'} · archived ${ap.archived_seq ?? '—'} / applied ${ap.applied_seq ?? '—'}`, status: ap.gap > 5 ? 'crit' : ap.gap > 1 ? 'warn' : undefined });
    return { id: 'a-d' + x.dest_id, label: x.destination || ('dest ' + x.dest_id), sublabel: [x.target, x.status].filter(Boolean).join(' · '), status: bad ? 'crit' : undefined, children: kids };
  }) };
  const kids = [arch];
  if (fra && (fra.location || fra.limit_gb != null)) {
    const pct = fra.pct_used;
    kids.push({ id: 'a-fra', label: 'Fast Recovery Area', sublabel: `${fmtNum(fra.used_gb, 1)} / ${fmtNum(fra.limit_gb, 1)} GB · ${pct == null ? '—' : pct + '%'}`, status: pct >= 90 ? 'crit' : pct >= 80 ? 'warn' : undefined, children: [
      { id: 'a-floc', label: 'Location', sublabel: fra.location || '—' }, { id: 'a-frec', label: 'Reclaimable', sublabel: fmtNum(fra.reclaimable_gb, 1) + ' GB' }]
      .concat((fra.usage || []).map((u, i) => ({ id: 'a-fu' + i, label: u.type, sublabel: (u.pct_used ?? 0) + '% of the FRA' })))
      .concat(d.deletion_policy != null ? [{ id: 'a-pol', label: 'RMAN deletion policy', sublabel: String(d.deletion_policy) }] : []) });
  }
  const flags = [db.flashback_on ? 'flashback ' + db.flashback_on : null, db.force_logging ? 'force logging ' + db.force_logging : null].filter(Boolean).join(' · ');
  return { id: 'a-root', label: 'Archivelog flow', sublabel: [db.role, db.open_mode, flags].filter(Boolean).join(' · '), children: kids };
}
function instanceMemoryTree(d) {
  const sga = d.sga || {}, pga = d.pga || {}, rc = d.ram_check || {};
  const kids = [
    { id: 'm-sga', label: 'SGA', sublabel: `${fmtB(sga.in_use)} of ${fmtB(sga.max)} · target ${fmtB(sga.target)}`, children: (sga.breakdown || []).map((b, i) => ({ id: 'm-sga' + i, label: b.label, sublabel: fmtB(b.bytes) })) },
    { id: 'm-pga', label: 'PGA', sublabel: `${fmtB(pga.in_use)} of ${fmtB(pga.target)}`, status: pga.over_allocations > 0 ? 'warn' : undefined, children: [
      { id: 'm-pga1', label: 'In use', sublabel: fmtB(pga.in_use) }, { id: 'm-pga2', label: 'Allocated', sublabel: fmtB(pga.allocated) }, { id: 'm-pga3', label: 'Target', sublabel: fmtB(pga.target) },
      { id: 'm-pga4', label: 'Limit (PGA_AGGREGATE_LIMIT)', sublabel: fmtB(pga.limit) + (pga.limit_ratio != null ? ` · ${pga.limit_ratio}× target` : ''), status: pga.limit_ratio != null && pga.limit_ratio < 2 ? 'warn' : undefined }] },
  ];
  if (rc.ram_bytes != null) kids.push({ id: 'm-ram', label: 'Server RAM', sublabel: `${fmtB(rc.planned_bytes)} planned of ${fmtB(rc.ram_bytes)} · ${rc.pct}%`, status: rc.level === 'crit' ? 'crit' : rc.level === 'warn' ? 'warn' : undefined });
  return { id: 'm-root', label: (d.instance && d.instance.name) || 'Instance', sublabel: d.mode || '', children: kids };
}


// ===========================================================================
// Batch 28 — session details + KILL (the named action `kill_session`: RBAC + audit like every action). One modal for the list row AND the map node.
// It shows who / what SQL / how long / who it blocks BEFORE the kill. PROD asks for the SID to be typed (extra confirmation, per policy).
// ===========================================================================
function SessionActionModal({ c, s, tree, canKill, env, dbId, dbName, onClose, onDone }) {
  const toast = useToast();
  const [typed, setTyped] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  // who blocks it / whom it blocks, from the blocking tree
  let blockedBy = null; const blocks = [];
  (function walk(list, parent) { (list || []).forEach((n) => { if (n.sid === s.sid) { blockedBy = parent; (function all(x) { (x.blocked || []).forEach((k) => { blocks.push(k.sid); all(k); }); })(n); } walk(n.blocked, n.sid); }); })(tree, null);
  if (blockedBy == null && s.blocking_session) blockedBy = s.blocking_session;
  const prod = String(env || '').toUpperCase() === 'PROD';
  const okTyped = !prod || typed.trim() === String(s.sid);
  const secs = s.elapsed_sec != null ? s.elapsed_sec : s.last_call_et;
  async function kill() {
    setBusy(true); setErr('');
    try {
      const j = await runAction({ database_id: dbId, action_name: 'kill_session', parameters: { sid: Number(s.sid), serial: Number(s.serial) } }, 60000);
      if (!j.finished) { setErr('Still running on the server — check the audit log for the result.'); setBusy(false); return; }
      if (j.status === 'COMPLETED') { toast.ok(`Session ${s.sid},${s.serial} killed on ${dbName}.`); onDone && onDone(); onClose(); return; }
      setErr(actionSummary(j) || 'The kill did not complete.');
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  const row = (l, v) => (<div className="flex items-baseline gap-3 py-1.5" style={{ borderTop: `1px solid ${c.hairline}` }}><span className="text-xs shrink-0" style={{ color: c.textTertiary, width: 92 }}>{l}</span><span className="text-sm mono min-w-0 break-words">{v}</span></div>);
  return (
    <Modal open onClose={busy ? () => {} : onClose} title={canKill ? 'Kill session?' : 'Session details'} c={c} width={640}>
      <div className="p-5 flex flex-col gap-3">
        <div>
          {row('Session', `${s.sid},${s.serial}`)}{row('User', (s.username || '—') + (s.machine ? ' @ ' + s.machine : ''))}{row('Program', s.program || '—')}
          {row('Running', secs != null ? fmtDur(secs) : '—')}{row(s.on_cpu ? 'Doing' : 'Waiting on', s.on_cpu ? 'ON CPU' + (s.last_wait_event ? ' (last wait: ' + s.last_wait_event + ')' : '') : (actOf(s) || '—') + (s.wait_class ? ' · ' + s.wait_class : '') + (s.wait_sec != null ? ' · ' + fmtDur(s.wait_sec) : ''))}
          {row('Blocked by', blockedBy ? 'SID ' + blockedBy : 'nobody')}
          {row('Blocking', blocks.length ? `${blocks.length} session${blocks.length === 1 ? '' : 's'} (SID ${blocks.slice(0, 8).join(', ')}${blocks.length > 8 ? ' …' : ''})` : 'nobody')}
        </div>
        <div><p className="text-xs mb-1" style={{ color: c.textTertiary }}>SQL</p><pre className="text-xs mono whitespace-pre-wrap p-3 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, maxHeight: 180, overflow: 'auto' }}>{s.sql_text || '(no SQL text — idle or not in the cache)'}</pre></div>
        {canKill && blocks.length > 0 && <p className="text-xs" style={{ color: c.warn }}>Killing it releases the {blocks.length} session{blocks.length === 1 ? '' : 's'} waiting behind it; its own transaction is rolled back.</p>}
        {canKill && blocks.length === 0 && <p className="text-xs" style={{ color: c.textTertiary }}>The session's open transaction is rolled back. This is audited like every action.</p>}
        {canKill && prod && (<label className="text-xs flex flex-col gap-1" style={{ color: c.crit }}>This is a PROD database — type the SID ({s.sid}) to confirm
          <input value={typed} onChange={(e) => setTyped(e.target.value)} className="text-sm px-3 py-1.5 rounded-md mono" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }} aria-label="Type the SID to confirm" /></label>)}
        {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} disabled={busy} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>{canKill ? 'Cancel' : 'Close'}</button>
          {canKill && <button onClick={kill} disabled={busy || !okTyped} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.crit, color: '#fff', opacity: busy || !okTyped ? 0.5 : 1 }}><XCircle size={12} />{busy ? 'Killing…' : `Kill session ${s.sid},${s.serial}`}</button>}
        </div>
      </div>
    </Modal>
  );
}



// ===========================================================================
// Shared small bits for the live tabs
// ===========================================================================
function TabSearch({ c, value, onChange, placeholder, right }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
        <Search size={12} style={{ color: c.textTertiary }} />
        <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="bg-transparent text-xs outline-none w-44" style={{ color: c.textPrimary }} />
        {value && <button onClick={() => onChange('')} className="focusable" style={{ color: c.textTertiary }}><X size={12} /></button>}
      </div>
      {right}
    </div>
  );
}
function WarnNote({ c, list }) {
  if (!list || !list.length) return null;
  return <div className="text-[11px] px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.1), color: c.warn }}>{list.join(' · ')}</div>;
}
const fmtNum = (v, d = 1) => (v == null || v === '' ? '—' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d }));
// ---- Shared date/time formatters (single source of truth for display format) ----
// Full date+time: DD-MM-YYYY HH:MI:SS AM (12-hour). Time-only: HH:MI:SS AM. Date-only: DD-MM-YYYY.
// Accepts a Date, an ISO string, or the agent's "YYYY-MM-DD HH24:MI:SS" string; returns '—' when empty.
const _pad2 = (n) => String(n).padStart(2, '0');
const _toDate = (v) => { if (!v) return null; if (v instanceof Date) return v; const s = String(v).trim(); if (!s) return null;
  const d = new Date(s.replace(' ', 'T')); if (!isNaN(d)) return d;
  const m = s.match(/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(:\d{2})?)?/); if (m) { const dd = new Date(s.slice(0,10)+'T'+(s.slice(11).replace('T','')||'00:00:00')); return isNaN(dd) ? null : dd; }
  return null; };
const fmtDateTime = (v) => { const d = _toDate(v); if (!d) return '—'; let h = d.getHours(); const ap = h < 12 ? 'AM' : 'PM'; h = h % 12; if (h === 0) h = 12;
  return _pad2(d.getDate()) + '-' + _pad2(d.getMonth()+1) + '-' + d.getFullYear() + ' ' + _pad2(h) + ':' + _pad2(d.getMinutes()) + ':' + _pad2(d.getSeconds()) + ' ' + ap; };
const fmtTime = (v) => { const d = _toDate(v); if (!d) return '—'; let h = d.getHours(); const ap = h < 12 ? 'AM' : 'PM'; h = h % 12; if (h === 0) h = 12;
  return _pad2(h) + ':' + _pad2(d.getMinutes()) + ':' + _pad2(d.getSeconds()) + ' ' + ap; };
const fmtDate = (v) => { const d = _toDate(v); if (!d) return '—'; return _pad2(d.getDate()) + '-' + _pad2(d.getMonth()+1) + '-' + d.getFullYear(); };
// Compact chart-axis label: DD-MM (date context); adds HH:MM when the view is intraday (hour-level span).
const fmtAxis = (v, withTime) => { const d = _toDate(v); if (!d) return ''; let h = d.getHours(); const ap = h < 12 ? 'AM' : 'PM'; h = h % 12; if (h === 0) h = 12;
  return withTime ? _pad2(d.getDate()) + '-' + _pad2(d.getMonth()+1) + ' ' + _pad2(h) + ':' + _pad2(d.getMinutes()) : _pad2(d.getDate()) + '-' + _pad2(d.getMonth()+1); };

const fmtDur = (sec) => { if (sec == null) return '—'; const s = Math.round(Number(sec)); const sign = s < 0 ? '-' : ''; const a = Math.abs(s); if (a < 60) return sign + a + 's'; if (a < 3600) { const mm = Math.floor(a / 60), ss = a % 60; return sign + mm + 'm' + (ss ? ' ' + ss + 's' : ''); } const hh = Math.floor(a / 3600), mm = Math.floor((a % 3600) / 60); return sign + hh + 'h' + (mm ? ' ' + mm + 'm' : ''); };

// ===========================================================================
// TABLESPACES — merged with Capacity. Expandable rows -> datafile detail.
// Columns follow the DBA's master tablespace query (allocated / free allocated / used /
// max extendable / free extendable / pct used / pct free) plus growth + predicted full date
// from the capacity rollups when history exists.
// ===========================================================================
// ===========================================================================
// Batch 36 — per-tab design primitives (design doc §13). One sequential scale for magnitude, one categorical set for
// categories (never status hues), status colours keep their meaning. Motion only on live data.
// ===========================================================================
const seqFill = (c, t) => hexToRgba(c.signal, 0.14 + 0.71 * Math.max(0, Math.min(1, Number(t) || 0)));
const seqInk = (c, t) => ((Number(t) || 0) > 0.5 ? c.onSignal : c.textSecondary);
const CAT_HUES = (c) => (c.mode === 'light' ? ['#7C3AED', '#0369A1', '#BE185D', '#7C6A48', '#475569', '#437A0C'] : ['#B794F6', '#7CC4FA', '#F28FC6', '#CDB892', '#94A3B8', '#B8F24A']);
const riskTone = (c, pct) => (pct >= 95 ? c.crit : pct >= 85 ? c.warn : null);   // = the alert engine's TS_WARN / TS_CRIT (85 / 95)
function Donut({ c, parts, size = 140, thick = 14, label, children }) {
  const r = (size - thick) / 2, C = 2 * Math.PI * r; const tot = parts.reduce((a, p) => a + (Number(p.v) || 0), 0) || 1; let off = 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={c.raised} strokeWidth={thick} />
        {parts.map((p, i) => { const len = (C * (Number(p.v) || 0)) / tot; const el = (
          <circle key={i} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={p.color} strokeWidth={thick} strokeDasharray={`${Math.max(0, len - (len > 3 ? 2 : 0))} ${C}`} strokeDashoffset={-off}
            style={{ transition: 'stroke-dasharray 700ms cubic-bezier(.2,.8,.2,1), stroke-dashoffset 700ms cubic-bezier(.2,.8,.2,1)' }}><title>{p.label}</title></circle>); off += len; return el; })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  );
}
// 24 hourly cells: intensity on the sequential scale; amber when above warnAt (a real threshold, not decoration)
function HeatStrip({ c, cells, warnAt, unit, emptyText }) {
  if (!cells || !cells.length) return <p className="p-5 text-xs" style={{ color: c.textTertiary }}>{emptyText}</p>;
  const max = Math.max(1, ...cells.map((x) => Number(x.v) || 0));
  const hotN = warnAt == null ? 0 : cells.filter((x) => x.v > warnAt).length;
  return (
    <div className="px-4 pt-4 pb-3">
      <div className="flex gap-[3px]">{cells.map((x, i) => { const t = (Number(x.v) || 0) / max; const hot = warnAt != null && x.v > warnAt; return (
        <div key={i} className="flex-1 min-w-0 flex flex-col items-center gap-1.5" title={`${x.label}:00 · ${fmtNum(x.v, 0)} ${unit}`}>
          <div className="w-full rounded-md flex items-end justify-center" style={{ height: 46, backgroundColor: x.v ? (hot ? hexToRgba(c.warn, 0.3 + 0.55 * t) : seqFill(c, t)) : c.raised, boxShadow: hot ? `inset 0 0 0 1px ${hexToRgba(c.warn, 0.7)}` : 'none' }}>
            {x.v > 0 && <span className="text-[10px] mono pb-1 leading-none" style={{ color: hot ? (c.mode === 'light' ? c.textPrimary : '#1A1200') : seqInk(c, t) }}>{fmtNum(x.v, 0)}</span>}
          </div>
          <span className="text-[10px] mono leading-none" style={{ color: c.textTertiary, visibility: i % 3 === 0 ? 'visible' : 'hidden' }}>{x.label}</span>
        </div>); })}</div>
      {warnAt != null && <p className="text-[11px] mt-2.5" style={{ color: hotN ? c.warn : c.textTertiary }}>{hotN ? `${hotN} hour${hotN === 1 ? '' : 's'} above ${warnAt} ${unit} per hour` : `Every hour at or below ${warnAt} ${unit} — amber marks an hour above that.`}</p>}
    </div>
  );
}
const hourCells = (rows, field) => (rows || []).map((r) => ({ label: String(r.hour).slice(11, 13), v: Number(r[field]) || 0 }));

// ---- Tablespaces: "fuel gauge" — used on the sequential scale, allocated-but-free lighter, autoextend headroom hatched, 85/95 ticks ----
function TsGauge({ c, t }) {
  const max = Math.max(Number(t.max_extendable_gb) || 0, Number(t.allocated_gb) || 0) || 1;
  const usedP = Math.min(100, ((Number(t.used_gb) || 0) / max) * 100), allocP = Math.min(100, ((Number(t.allocated_gb) || 0) / max) * 100);
  const risk = t.pct_used_of_max != null ? t.pct_used_of_max : t.pct_used; const tone = riskTone(c, Number(risk) || 0);
  return (
    <div className="relative h-2.5 rounded-full overflow-hidden" title={`${fmtNum(t.used_gb, 2)} GB used · ${fmtNum(t.allocated_gb, 2)} GB allocated · can grow to ${fmtNum(max, 2)} GB`}
      style={{ backgroundColor: c.raised, backgroundImage: `repeating-linear-gradient(135deg, ${hexToRgba(c.textTertiary, 0.14)} 0 3px, transparent 3px 7px)` }}>
      <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: allocP + '%', backgroundColor: c.hairline }} />
      <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: usedP + '%', backgroundColor: tone || seqFill(c, 0.35 + 0.5 * Math.min(1, (Number(risk) || 0) / 85)), transition: 'width 700ms cubic-bezier(.2,.8,.2,1)' }} />
      {[85, 95].map((p) => <span key={p} className="absolute inset-y-0" style={{ left: p + '%', width: 1.5, backgroundColor: hexToRgba(p === 95 ? c.crit : c.warn, 0.75) }} />)}
    </div>
  );
}
// UNDO split (agent >= 1.20.0): ACTIVE (in-flight transactions) + UNEXPIRED (kept for UNDO_RETENTION) = used; EXPIRED = reusable.
function UndoSplit({ c, u }) {
  if (!u) return null;
  const a = Number(u.active_gb) || 0, un = Number(u.unexpired_gb) || 0, ex = Number(u.expired_gb) || 0, tot = a + un + ex;
  const hues = CAT_HUES(c);
  const parts = [['Active', a, hues[1], 'in-flight transactions'], ['Unexpired', un, hues[3], 'kept for read consistency / flashback (UNDO_RETENTION)'], ['Expired', ex, c.hairline, 'reusable at once']];
  return (
    <div className="mb-3">
      <div className="flex items-center justify-between text-[11px] mb-1.5"><span className="eyebrow" style={{ color: c.textTertiary }}>Undo extents (DBA_UNDO_EXTENTS)</span>
        <span className="mono" style={{ color: c.textTertiary }}>{u.retention_s != null && <>retention {fmtDur(u.retention_s)}</>}{u.tuned_retention_s != null && <> · tuned {fmtDur(u.tuned_retention_s)}</>}</span></div>
      {tot > 0 && <div className="flex gap-[2px] h-2 rounded-full overflow-hidden">{parts.map(([l, v, col]) => v > 0 && <span key={l} title={`${l}: ${fmtNum(v, 2)} GB`} style={{ flexGrow: v, flexBasis: 0, backgroundColor: col }} />)}</div>}
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1.5">{parts.map(([l, v, col, d]) => <span key={l} className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: c.textSecondary }} title={d}><span className="inline-block rounded-sm" style={{ width: 7, height: 7, backgroundColor: col }} />{l}<span className="mono" style={{ color: c.textTertiary }}>{fmtNum(v, 2)} GB</span></span>)}</div>
    </div>);
}
function TsFiles({ c, t }) {
  return (<><UndoSplit c={c} u={t.undo} />{(t.datafiles || []).length ? (
    <table className="w-full text-xs"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>
      {['File #', 'Path', 'Size GB', 'Max GB', 'Free GB', 'Autoextend', 'Next (MB)', 'Status'].map((h, i) => <th key={h} className={'font-normal py-1 ' + (i >= 2 && i <= 4 || i === 6 ? 'text-right' : 'text-left')}>{h}</th>)}
    </tr></thead><tbody>{t.datafiles.map((f) => (
      <tr key={f.file_id} style={{ borderTop: `1px solid ${c.hairline}` }}>
        <td className="py-1.5 mono" style={{ color: c.textTertiary }}>{f.file_id}</td>
        <td className="py-1.5 mono" style={{ color: c.textSecondary, wordBreak: 'break-all' }}>{f.path}</td>
        <td className="py-1.5 text-right mono">{fmtNum(f.size_gb, 2)}</td>
        <td className="py-1.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.max_gb, 2)}</td>
        <td className="py-1.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.free_gb, 2)}</td>
        <td className="py-1.5" style={{ color: f.autoextensible ? c.textSecondary : c.warn }}>{f.autoextensible ? 'Yes' : 'No'}</td>
        <td className="py-1.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.next_mb, 0)}</td>
        <td className="py-1.5"><span className="mono">{f.status}</span></td>
      </tr>))}</tbody></table>
  ) : <p className="text-xs" style={{ color: c.textTertiary }}>No datafile detail returned.</p>}</>);
}
function TsGaugeList({ c, rows, cap, open, toggle, onMap }) {
  const riskOf = (t) => (t.pct_used_of_max != null ? t.pct_used_of_max : t.pct_used) || 0;
  const sorted = [...rows].sort((a, b) => riskOf(b) - riskOf(a));
  if (!sorted.length) return <p className="px-5 py-6 text-center text-xs" style={{ color: c.textTertiary }}>No tablespace matches.</p>;
  return (
    <div className="flex flex-col">
      {sorted.map((t) => { const risk = riskOf(t); const tone = riskTone(c, risk); const cp = cap[t.ts_name.toUpperCase()] || null; const isOpen = open.has(t.ts_name); const full = cp && cp.predicted_full_date;
        const soon = full ? (new Date(String(full).slice(0, 10)) - Date.now()) / 86400000 : null;
        return (<div key={t.ts_name} style={{ borderTop: `1px solid ${c.hairline}` }}>
          <div role="button" tabIndex={0} onClick={() => toggle(t.ts_name)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(t.ts_name); } }} aria-expanded={isOpen}
            className="focusable row-hover cursor-pointer grid items-center gap-4 px-5 py-3" style={{ gridTemplateColumns: '16px minmax(190px, 1.3fr) minmax(160px, 2fr) 72px minmax(120px, 0.9fr) minmax(110px, auto)' }}>
            <ChevronRight size={13} className={'chev' + (isOpen ? ' open' : '')} style={{ color: c.textTertiary }} />
            <div className="min-w-0"><div className="flex items-center gap-1.5 min-w-0"><span className="mono text-[13px] truncate">{t.ts_name}</span>{onMap && <MapButton c={c} onClick={() => onMap(t)} disabled={!REL_IDENT.test(t.ts_name || '')} />}</div>
              <div className="flex items-center gap-1.5 mt-0.5 text-[11px] whitespace-nowrap overflow-hidden" style={{ color: c.textTertiary }}><span>{t.kind || t.contents}</span>{t.autoextensible_status && <span>· autoextend {String(t.autoextensible_status).toLowerCase()}</span>}{t.non_extensible_files > 0 && <span style={{ color: c.warn }}>· {t.non_extensible_files} fixed file{t.non_extensible_files === 1 ? '' : 's'}</span>}{t.undo && Number(t.undo.expired_gb) > 0 && <span title="Expired undo is reused by Oracle at once, so it is not counted as used.">· {fmtNum(t.undo.expired_gb, 1)} GB expired (reusable)</span>}{Number(t.recyclebin_gb) > 0 && <span title={`${t.recyclebin_objects || 0} dropped object(s) in the recycle bin. Counted as used; freed by PURGE or when space runs short.`}>· {fmtNum(t.recyclebin_gb, 2)} GB in recycle bin</span>}</div></div>
            <TsGauge c={c} t={t} />
            <span className="mono text-[17px] font-medium text-right" style={{ color: tone || c.textPrimary }}>{risk >= 80 && risk < 100 ? Number(risk).toFixed(1) : fmtNum(risk, 0)}%</span>
            <span className="mono text-xs text-right" style={{ color: c.textSecondary }}>{fmtNum(t.used_gb, 1)} <span style={{ color: c.textTertiary }}>/ {fmtNum(Math.max(Number(t.max_extendable_gb) || 0, Number(t.allocated_gb) || 0), 1)} GB</span></span>
            <span className="text-right">{full ? <span className="inline-flex text-[11px] mono px-2 py-0.5 rounded-md whitespace-nowrap" title={cp.growth_pct_per_day != null ? `growing ${fmtNum(cp.growth_pct_per_day, 2)}% per day` : ''} style={{ backgroundColor: hexToRgba(soon != null && soon < 30 ? c.crit : soon != null && soon < 90 ? c.warn : c.textTertiary, 0.12), color: soon != null && soon < 30 ? c.crit : soon != null && soon < 90 ? c.warn : c.textSecondary }}>full {fmtDate(String(full).slice(0, 10))}</span> : <span className="text-[11px]" style={{ color: c.textTertiary }}>{cp && cp.growth_pct_per_day != null ? `+${fmtNum(cp.growth_pct_per_day, 2)}%/day` : 'no trend yet'}</span>}</span>
          </div>
          <Collapse open={isOpen}><div className="px-6 pb-4 pt-1" style={{ backgroundColor: c.raised }}><TsFiles c={c} t={t} /></div></Collapse>
        </div>); })}
    </div>
  );
}

// What a session is doing NOW. Agents >= 1.20.0 send `activity` ('ON CPU' unless STATE = WAITING);
// older agents only send `event`, which is the LAST wait and can be stale, so it is shown as-is.
const actOf = (x) => (x ? (x.activity != null ? x.activity : x.event) : null);
function ActivityCell({ c, x }) {
  const a = actOf(x);
  if (!a) return <span style={{ color: c.textTertiary }}>—</span>;
  if (x.on_cpu) return (<span className="inline-flex items-center gap-1.5" title={x.last_wait_event ? 'On CPU. Last wait: ' + x.last_wait_event : 'On CPU'}><span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: CAT_HUES(c)[0] }} /><span style={{ color: c.textPrimary }}>ON CPU</span>{x.wait_sec != null && <span className="mono" style={{ color: c.textTertiary }}>{fmtDur(x.wait_sec)}</span>}</span>);
  return (<span title={x.wait_class ? 'Wait class: ' + x.wait_class : ''}>{a}{x.wait_class && <span style={{ color: c.textTertiary }}> · {x.wait_class}</span>}{x.wait_sec != null && <span className="mono" style={{ color: c.textTertiary }}> · {fmtDur(x.wait_sec)}</span>}</span>);
}

// ---- Sessions: a live activity header — counters that tick, active/inactive split, and what active sessions are doing ----
// Source: summary.activity (agent >= 1.20.0) counts EVERY active user session by ON CPU / wait class, with Idle-class
// waits left out of the bar. Older agents: grouped from the listed sessions' event (may count CPU work as a wait).
function SessionActivity({ c, sm, active, blocked }) {
  const hues = CAT_HUES(c);
  let top, idle = 0, exact = Array.isArray(sm.activity);
  if (exact) { top = sm.activity.filter((m) => m.class !== 'Idle').map((m) => [m.class, Number(m.sessions) || 0]); idle = Number(sm.idle_wait) || 0; }
  else { const ev = {}; for (const a of active || []) { const k = actOf(a) || 'ON CPU'; ev[k] = (ev[k] || 0) + 1; } top = Object.entries(ev); }
  top.sort((a, b) => (a[0] === 'ON CPU' ? -1 : b[0] === 'ON CPU' ? 1 : b[1] - a[1]));
  const parts = top.slice(0, 5).map(([k, n], i) => ({ k, n, color: hues[i] })); const rest = top.slice(5).reduce((x, [, n]) => x + n, 0); if (rest) parts.push({ k: 'other', n: rest, color: c.hairline });
  const busy = top.reduce((x, [, n]) => x + n, 0);
  const tot = Number(sm.total) || 0, act = Number(sm.active) || 0;
  const counters = [['User sessions', sm.total, null], ['Active', sm.active, 'live'], ['Inactive', sm.inactive, null], ['Background', sm.background, null], ['Blocked', blocked, blocked > 0 ? 'crit' : null]];
  return (
    <div className="rounded-xl fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${blocked > 0 ? hexToRgba(c.crit, 0.4) : c.hairline}`, boxShadow: c.shadow }}>
      <div className="grid grid-cols-5">{counters.map(([l, v, k], i) => (
        <div key={l} className="px-5 py-4" style={{ borderLeft: i ? `1px solid ${c.hairline}` : 'none' }}>
          <div className="flex items-center gap-1.5"><span className="eyebrow" style={{ color: c.textTertiary }}>{l}</span>{k === 'live' && <span className="breathe inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: c.signal }} />}</div>
          <p className="text-[26px] leading-tight mono font-medium mt-1" style={{ color: k === 'crit' ? c.crit : c.textPrimary }}>{v == null ? '—' : <CountUp value={v} />}</p>
        </div>))}</div>
      <div className="grid grid-cols-2 gap-6 px-5 py-4" style={{ borderTop: `1px solid ${c.hairline}` }}>
        <div>
          <div className="flex items-center justify-between text-[11px] mb-1.5"><span className="eyebrow" style={{ color: c.textTertiary }}>Active share</span><span className="mono" style={{ color: c.textSecondary }}>{tot ? fmtNum((act / tot) * 100, 0) : 0}% active</span></div>
          <div className="flex h-2 rounded-full overflow-hidden" style={{ backgroundColor: c.raised }}><span style={{ width: (tot ? (act / tot) * 100 : 0) + '%', backgroundColor: c.signal, transition: 'width 600ms cubic-bezier(.2,.8,.2,1)' }} /></div>
        </div>
        <div>
          <div className="flex items-center justify-between text-[11px] mb-1.5"><span className="eyebrow" style={{ color: c.textTertiary }} title={exact ? 'All ACTIVE user sessions: ON CPU, or the wait class they are waiting in now (V$SESSION.STATE / WAIT_CLASS). Idle-class waits are not counted.' : 'Older agent: grouped by the last wait event of the listed sessions.'}>{exact ? 'Active sessions: on CPU or waiting on' : 'Active sessions are waiting on'}</span><span className="mono" style={{ color: c.textSecondary }}>{exact ? busy : (active || []).length}{idle > 0 && <span style={{ color: c.textTertiary }}> · +{idle} idle wait</span>}</span></div>
          {parts.length ? (<>
            <div className="flex gap-[2px] h-2 rounded-full overflow-hidden">{parts.map((p) => <span key={p.k} title={`${p.k} · ${p.n}`} style={{ flexGrow: p.n, flexBasis: 0, backgroundColor: p.color }} />)}</div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2">{parts.map((p) => <span key={p.k} className="inline-flex items-center gap-1.5 text-[11px] min-w-0" style={{ color: c.textSecondary }}><span className="inline-block rounded-sm shrink-0" style={{ width: 7, height: 7, backgroundColor: p.color }} /><span className="truncate" style={{ maxWidth: 180 }} title={p.k}>{p.k}</span><span className="mono" style={{ color: c.textTertiary }}>{p.n}</span></span>)}</div>
          </>) : <p className="text-xs" style={{ color: c.textTertiary }}>No active user sessions right now.</p>}
        </div>
      </div>
    </div>
  );
}

// ---- Redo: groups as slots in writing order (CURRENT = lime, ACTIVE = sand, INACTIVE = quiet; unarchived INACTIVE = rose) ----
// Data Guard: V$DATAGUARD_STATS lags are only as fresh as TIME_COMPUTED / DATUM_TIME (agent >= 1.20.0 sends their age).
// Over 2 minutes old, the lag shown may be out of date, so say so (an amber note, not an alarm).
function DgLagAge({ c, sb }) {
  const la = Number(sb.lag_age_s), da = Number(sb.datum_age_s);
  const msgs = [];
  if (sb.lag_age_s != null && la > 120) msgs.push(`Lag values were computed ${fmtDur(la)} ago, so they may be out of date.`);
  if (sb.datum_age_s != null && da > 120) msgs.push(`The standby last received data from the primary ${fmtDur(da)} ago.`);
  if (!msgs.length) return null;
  return <p className="text-[11px] mt-1.5 leading-snug" style={{ color: c.warn }} title="Source: V$DATAGUARD_STATS.TIME_COMPUTED and DATUM_TIME on the standby">{msgs.join(' ')}</p>;
}

function RedoSlots({ c, groups }) {
  const byThread = {}; (groups || []).forEach((g) => { (byThread[g.thread] = byThread[g.thread] || []).push(g); });
  const sand = CAT_HUES(c)[3];
  const threads = Object.keys(byThread).sort((a, b) => a - b);
  if (!threads.length) return null;
  return (
    <div className="px-5 pt-4 pb-3 flex flex-col gap-3" style={{ borderBottom: `1px solid ${c.hairline}` }}>
      {threads.map((th) => { const list = [...byThread[th]].sort((a, b) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0)); return (
        <div key={th} className="flex items-center gap-3">
          {threads.length > 1 && <span className="eyebrow shrink-0" style={{ color: c.textTertiary, width: 64 }}>Thread {th}</span>}
          <div className="flex items-stretch gap-2 flex-wrap">{list.map((g, i) => { const cur = g.status === 'CURRENT', act = g.status === 'ACTIVE'; const bad = g.archived === 'NO' && g.status === 'INACTIVE';
            const bg = cur ? c.signal : act ? hexToRgba(sand, 0.18) : c.raised; const ink = cur ? c.onSignal : c.textPrimary;
            return (<Fragment key={g.group}>
              <div className={'rounded-xl px-3.5 py-2.5 min-w-[92px]' + (cur ? ' breathe-ring' : '')} title={`Group ${g.group} · seq ${g.sequence} · ${g.status} · archived ${g.archived}`} style={{ backgroundColor: bg, border: `1px solid ${bad ? c.crit : cur ? c.signal : act ? hexToRgba(sand, 0.6) : c.hairline}`, color: ink }}>
                <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-semibold tracking-wider" style={{ opacity: 0.8 }}>G{g.group}</span><span className="text-[10px] font-semibold tracking-wider" style={{ color: cur ? ink : act ? sand : bad ? c.crit : c.textTertiary }}>{g.status}</span></div>
                <div className="mono text-[15px] font-medium mt-0.5">#{g.sequence}</div>
                <div className="text-[10px] mono" style={{ opacity: 0.7 }}>{fmtNum(g.size_mb, 0)} MB · {(g.files || []).length}×</div>
              </div>
              {i < list.length - 1 && <span className="self-center" style={{ color: c.textTertiary }}><ChevronRight size={14} /></span>}
            </Fragment>); })}</div>
        </div>); })}
      <p className="text-[11px]" style={{ color: c.textTertiary }}>Writing order, oldest → newest. Lime = being written now · sand = still needed for recovery · rose border = inactive but not archived.</p>
    </div>
  );
}

// ---- Alert log console palette: always a dark inset (a terminal), in both themes ----
const CON = { bg: '#07090B', bar: '#0D1013', hair: '#1C2127', text: '#C5CCD4', dim: '#5F6873', ts: '#7C8691', err: '#FF6B78', errBg: 'rgba(255,92,108,0.08)', warn: '#F5B53D', lime: '#B8F24A', gutter: '#3A424C' };
function hiCodes(text) {
  const parts = String(text).split(/((?:ORA|UDE|TNS|EXP)-[0-9]+)/g);
  return parts.map((p, i) => (i % 2 === 1 && isErrCode(p) ? <span key={i} className="px-1 rounded font-semibold" style={{ backgroundColor: 'rgba(255,92,108,0.16)', color: CON.err }}>{p}</span> : p));
}

function TablespacesTab({ c, dbId, noCapacity, data, loading, error, onRefresh, tick, onMap }) {
  const [q, setQ] = useState(''); const [open, setOpen] = useState(() => new Set()); const [cap, setCap] = useState({});
  const [view, setViewRaw] = useState(() => { try { return localStorage.getItem('dbops_ts_view') || 'gauge'; } catch (_e) { return 'gauge'; } });
  const setView = (v) => { try { localStorage.setItem('dbops_ts_view', v); } catch (_e) {} setViewRaw(v); };
  useEffect(() => {
    if (noCapacity) { setCap({}); return undefined; }     // growth history is collected at CDB level only
    let live = true;
    api('/api/capacity/tablespaces?database_id=' + dbId).then((d) => {
      if (!live) return; const m = {};
      (d.tablespaces || []).forEach((r) => { m[(r.tablespace_name || '').toUpperCase()] = r; });
      setCap(m);
    }).catch(() => { if (live) setCap({}); });
    return () => { live = false; };
  }, [dbId, tick, noCapacity]);
  if (loading && !data) return <LiveSpinner c={c} />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  const all = (data && data.tablespaces) || [];
  if (!all.length) return <LiveEmpty c={c} title="No tablespaces" subtitle="The agent returned no tablespaces for this database." />;
  const rows = all.filter((t) => !q || t.ts_name.toLowerCase().includes(q.toLowerCase()));
  const toggle = (n) => setOpen((o) => { const x = new Set(o); x.has(n) ? x.delete(n) : x.add(n); return x; });
  const totals = all.reduce((a, t) => ({ alloc: a.alloc + (t.allocated_gb || 0), used: a.used + (t.used_gb || 0) }), { alloc: 0, used: 0 });
  const riskOf = (t) => (t.pct_used_of_max != null ? t.pct_used_of_max : t.pct_used) || 0;
  const maxTot = all.reduce((a, t) => a + Math.max(Number(t.max_extendable_gb) || 0, Number(t.allocated_gb) || 0), 0);
  const atRisk = all.filter((t) => riskOf(t) >= 85); const critN = all.filter((t) => riskOf(t) >= 95).length;
  const fullest = [...all].sort((a, b) => riskOf(b) - riskOf(a))[0];
  const soonest = Object.values(cap).filter((x) => x && x.predicted_full_date).sort((a, b) => String(a.predicted_full_date).localeCompare(String(b.predicted_full_date)))[0];
  const viewToggle = (<div className="flex gap-0.5 rounded-lg p-0.5" role="group" aria-label="View" style={{ backgroundColor: c.raised }}>{[['gauge', 'Gauges'], ['table', 'Table']].map(([k, l]) => <button key={k} onClick={() => setView(k)} aria-pressed={view === k} className="focusable text-xs px-2.5 py-1 rounded-md" style={{ backgroundColor: view === k ? c.surface : 'transparent', color: view === k ? c.textPrimary : c.textTertiary, boxShadow: view === k ? c.shadow : 'none' }}>{l}</button>)}</div>);
  const th = 'text-left font-normal px-4 py-2 text-xs';
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data && data.warnings} />
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiTile c={c} label="Used of what it can grow to" value={maxTot ? fmtNum((totals.used / maxTot) * 100, 0) + '%' : '—'} sub={`${fmtNum(totals.used, 1)} of ${fmtNum(maxTot, 1)} GB · ${fmtNum(totals.alloc, 1)} GB allocated`} />
        <KpiTile c={c} label="At risk (≥ 85 %)" value={atRisk.length} sub={atRisk.length ? atRisk.slice(0, 3).map((t) => t.ts_name).join(', ') + (atRisk.length > 3 ? '…' : '') : 'none near their limit'} tone={critN ? 'crit' : atRisk.length ? 'warn' : undefined} />
        <KpiTile c={c} label="Fullest" value={fullest ? fmtNum(riskOf(fullest), 0) + '%' : '—'} sub={fullest ? fullest.ts_name : ''} tone={fullest && riskOf(fullest) >= 95 ? 'crit' : fullest && riskOf(fullest) >= 85 ? 'warn' : undefined} />
        <KpiTile c={c} label="Soonest full" value={soonest ? fmtDate(String(soonest.predicted_full_date).slice(0, 10)) : '—'} sub={soonest ? soonest.tablespace_name : noCapacity ? 'trend is tracked at CDB level' : 'needs a few days of history'} />
      </div>
      <SectionCard c={c} source="Read live by the agent (read_tablespaces): DBA_DATA_FILES + DBA_FREE_SPACE. Used = allocated − free; % = used ÷ what it can grow to (autoextend files: GREATEST(MAXBYTES, BYTES)). UNDO: used = ACTIVE + UNEXPIRED extents (DBA_UNDO_EXTENTS); expired undo is reusable. Temp: DBA_TEMP_FREE_SPACE. Growth and 'full' dates: the collector's daily history."
        title={`Tablespaces (${rows.length}${rows.length !== all.length ? ' of ' + all.length : ''}) · ${fmtNum(totals.used)} / ${fmtNum(totals.alloc)} GB used`}
        action={<TabSearch c={c} value={q} onChange={setQ} placeholder="Filter tablespaces…" right={<div className="flex items-center gap-2">{viewToggle}<button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button></div>} />}>
        {view === 'gauge' ? <TsGaugeList c={c} rows={rows} cap={cap} open={open} toggle={toggle} onMap={onMap} /> : (<div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}>
              <th className={th} style={{ width: 28 }}></th><th className={th}>Name</th><th className={th}>Type</th>
              <th className={th} style={{ minWidth: 170 }}>Used (of max)</th>
              <th className={th + ' text-right'}>Allocated GB</th><th className={th + ' text-right'}>Used GB</th><th className={th + ' text-right'}>Free (alloc.) GB</th>
              <th className={th + ' text-right'}>Max ext. GB</th><th className={th + ' text-right'}>Free ext. GB</th>
              <th className={th + ' text-right'}>% used</th><th className={th + ' text-right'}>% free</th>
              <th className={th}>Autoext.</th><th className={th + ' text-right'}>Non-ext.</th>
              <th className={th + ' text-right'} title="Trend over the last 7+ days of history">Growth %/day</th><th className={th}>Full in</th>
            </tr></thead>
            <tbody>{rows.flatMap((t) => {
              const isOpen = open.has(t.ts_name); const cp = cap[t.ts_name.toUpperCase()] || null;
              const risk = t.pct_used_of_max != null ? t.pct_used_of_max : t.pct_used;
              const growth = cp ? cp.growth_pct_per_day : null;
              const full = cp ? cp.predicted_full_date : null;
              const out = [(
                <tr key={t.ts_name} className="row-hover cursor-pointer transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => toggle(t.ts_name)}>
                  <td className="px-4 py-2.5">{isOpen ? <ChevronDown size={13} style={{ color: c.textTertiary }} /> : <ChevronRight size={13} style={{ color: c.textTertiary }} />}</td>
                  <td className="px-4 py-2.5 mono">{t.ts_name}{onMap && <MapButton c={c} onClick={() => onMap(t)} disabled={!REL_IDENT.test(t.ts_name || '')} />}</td>
                  <td className="px-4 py-2.5 text-xs" style={{ color: c.textSecondary }}>{t.kind || t.contents}</td>
                  <td className="px-4 py-2.5"><div className="flex items-center gap-2"><span className="mono text-xs w-12">{risk == null ? '—' : fmtNum(risk) + '%'}</span><div className="flex-1"><Bar1 pct={risk || 0} c={c} /></div></div></td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(t.allocated_gb, 2)}</td>
                  <td className="px-4 py-2.5 text-right mono">{fmtNum(t.used_gb, 2)}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(t.free_allocated_gb, 2)}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(t.max_extendable_gb, 2)}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(t.free_extendable_gb, 2)}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(t.pct_used, 2)}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(t.pct_free, 2)}</td>
                  <td className="px-4 py-2.5" style={{ color: c.textSecondary }}>{t.autoextensible_status}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: t.non_extensible_files > 0 ? c.warn : c.textSecondary }}>{t.non_extensible_files}</td>
                  <td className="px-4 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{growth == null ? '—' : fmtNum(growth, 2) + '%'}</td>
                  <td className="px-4 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{full ? String(full).slice(0, 10) : '—'}</td>
                </tr>)];
              if (isOpen) out.push((
                <tr key={t.ts_name + '-d'} style={{ backgroundColor: c.raised }}><td colSpan={15} className="px-6 py-3">
                  <UndoSplit c={c} u={t.undo} />
                  {(t.datafiles || []).length ? (
                    <table className="w-full text-xs"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>
                      {['File #', 'Path', 'Size GB', 'Max GB', 'Free GB', 'Autoextend', 'Next (MB)', 'Status'].map((h, i) => <th key={h} className={'font-normal py-1 ' + (i >= 2 && i <= 4 || i === 6 ? 'text-right' : 'text-left')}>{h}</th>)}
                    </tr></thead><tbody>{t.datafiles.map((f) => (
                      <tr key={f.file_id} style={{ borderTop: `1px solid ${c.hairline}` }}>
                        <td className="py-1.5 mono" style={{ color: c.textTertiary }}>{f.file_id}</td>
                        <td className="py-1.5 mono" style={{ color: c.textSecondary, wordBreak: 'break-all' }}>{f.path}</td>
                        <td className="py-1.5 text-right mono">{fmtNum(f.size_gb, 2)}</td>
                        <td className="py-1.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.max_gb, 2)}</td>
                        <td className="py-1.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.free_gb, 2)}</td>
                        <td className="py-1.5" style={{ color: f.autoextensible ? c.textSecondary : c.warn }}>{f.autoextensible ? 'Yes' : 'No'}</td>
                        <td className="py-1.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.next_mb, 0)}</td>
                        <td className="py-1.5"><span className="mono">{f.status}</span></td>
                      </tr>))}</tbody></table>
                  ) : <p className="text-xs" style={{ color: c.textTertiary }}>No datafile detail returned.</p>}
                </td></tr>));
              return out;
            })}
              {rows.length === 0 && <tr><td colSpan={15} className="px-5 py-6 text-center text-xs" style={{ color: c.textTertiary }}>No tablespace matches "{q}".</td></tr>}
            </tbody>
          </table>
        </div>)}
      </SectionCard>
      <p className="text-[11px]" style={{ color: c.textTertiary }}>Gauges: solid = used, lighter = allocated but free, hatched = what autoextend can still add; ticks at 85 % and 95 % are the alert thresholds. "Used (of max)" is measured against what the tablespace can grow to, which is the real exhaustion risk for autoextend files; "% used" is against what is allocated now. Growth and "Full in" appear once enough history has been collected.</p>
    </div>
  );
}

// ===========================================================================
// SESSIONS — summary, blocking tree, active + long-running (SQL via the click menu),
// undo / temp / PGA per session. Kill is offered from the Active / Long-running rows and from the blocking-map node (details modal).
// ===========================================================================
function BlockNode({ c, n, depth }) {
  return (
    <>
      <tr style={{ borderTop: `1px solid ${c.hairline}` }}>
        <td className="py-2 mono" style={{ paddingLeft: 16 + depth * 24, paddingRight: 20 }}><span className="inline-flex items-center gap-2">{depth > 0 && <span aria-hidden="true" style={{ width: 12, height: 16, marginTop: -12, borderLeft: `2px solid ${hexToRgba(c.crit, 0.45)}`, borderBottom: `2px solid ${hexToRgba(c.crit, 0.45)}`, borderBottomLeftRadius: 5 }} />}<span className="inline-block rounded-full" style={{ width: 7, height: 7, backgroundColor: depth === 0 ? c.crit : c.warn, boxShadow: depth === 0 ? `0 0 0 3px ${hexToRgba(c.crit, 0.18)}` : 'none' }} /><span style={{ color: depth === 0 ? c.crit : c.textPrimary }}>{n.sid},{n.serial}</span></span></td>
        <td className="px-5 py-2">{n.username || '—'}</td>
        <td className="px-5 py-2" style={{ color: c.textSecondary }}>{n.program || '—'}</td>
        <td className="px-5 py-2 text-xs" style={{ color: c.textSecondary }}>{depth === 0 ? (n.status === 'ACTIVE' ? 'ROOT BLOCKER' : 'ROOT BLOCKER (idle in txn)') : (actOf(n) || '—')}</td>
        <td className="px-5 py-2 mono text-xs" style={{ color: c.textSecondary }}>{fmtDur(n.seconds_in_wait)}</td>
        <td className="px-5 py-2"><SqlCell sql={n.sql_text} c={c} /></td>
      </tr>
      {(n.blocked || []).map((k) => <BlockNode key={k.sid} c={c} n={k} depth={depth + 1} />)}
    </>
  );
}
function countTree(list) { return (list || []).reduce((a, n) => a + 1 + countTree(n.blocked), 0); }

function SessionsTabLive({ c, data, loading, error, onRefresh, dbId, dbName, env, canRun, pdbId }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(null);                  // 28: the session whose details / kill modal is open
  const [showMap, setShowMap] = useState(false);          // 27A: the blocking-session map lives in THIS tab (list <-> map), not in a shared view
  if (loading && !data) return <LiveSpinner c={c} />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No session data" subtitle="Nothing returned by the agent yet." />;
  const sm = data.summary || {}; const ql = q.toLowerCase();
  const hit = (x) => !ql || [x.sid, x.username, x.machine, x.program, x.sql_id, x.event, x.activity, x.wait_class, x.sql_text].some((v) => String(v == null ? '' : v).toLowerCase().includes(ql));
  const act = (data.active || []).filter(hit), lr = (data.longRunning || []).filter(hit);
  const tree = data.blockingTree || []; const blocked = Math.max(countTree(tree) - tree.length, 0);
  const th = 'text-left font-normal px-5 py-2 text-xs';
  const canKill = !!canRun && !pdbId;                    // kill_session runs at the CDB / non-CDB level; PDB sessions are viewed here, killed from the CDB
  const full = (x) => Object.assign({}, x, ((data.active || []).concat(data.longRunning || [])).find((a) => a.sid === x.sid && (x.serial == null || a.serial === x.serial)) || {});
  const sessBtn = (x) => (<td className="px-5 py-2.5"><button onClick={() => setSel(full(x))} className="focusable flex items-center gap-1 text-[11px] px-2 py-0.5 rounded" style={{ color: canKill ? c.crit : c.textSecondary, backgroundColor: canKill ? hexToRgba(c.crit, 0.1) : c.raised }}>{canKill ? <><XCircle size={11} />Kill…</> : 'Details'}</button></td>);
  return (
    <div className="flex flex-col gap-5">
      {sel && <SessionActionModal c={c} s={sel} tree={tree} canKill={canKill} env={env} dbId={dbId} dbName={dbName} onClose={() => setSel(null)} onDone={onRefresh} />}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex-1 min-w-[320px]"><SessionActivity c={c} sm={sm} active={data.active || []} blocked={blocked} /></div>
      </div>
      <TabSearch c={c} value={q} onChange={setQ} placeholder="Filter sessions (SID, user, SQL…)" right={<button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button>} />
      <WarnNote c={c} list={data.warnings} />

      {tree.length > 0 && showMap ? (
        <SectionCard c={c} title={`Blocking session tree — ${tree.length} root blocker${tree.length > 1 ? 's' : ''}, ${blocked} blocked`}
          action={<button onClick={() => setShowMap(false)} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><List size={12} />Show list</button>}>
          <div className="p-4">
            <p className="text-[11px] mb-2" style={{ color: c.textTertiary }}>Click a node to expand or collapse it. The ⋯ button on a node opens its details{canKill ? ' — and Kill' : ''}.</p>
            {(() => { const root = buildBlockingMap(tree); return <MindMap key={'blk-' + countTree(tree)} root={root} c={c} defaultExpanded={allParentIds(root)} onNodeAct={(n) => n.sess && setSel(full(n.sess))} />; })()}
          </div>
        </SectionCard>
      ) : tree.length > 0 ? (
        <SectionCard c={c} title={`Blocking sessions — ${tree.length} root blocker${tree.length > 1 ? 's' : ''}, ${blocked} blocked`}
          action={<button onClick={() => setShowMap(true)} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.14), color: c.crit }}><Share2 size={12} />View as map</button>}>
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['SID,Serial', 'User', 'Program', 'Role / wait event', 'Waiting', 'SQL'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{tree.map((n) => <BlockNode key={n.sid} c={c} n={n} depth={0} />)}</tbody></table>
        </SectionCard>
      ) : (<div className="flex items-center gap-2.5 px-4 py-3 rounded-xl text-xs" style={{ backgroundColor: hexToRgba(c.ok, 0.07), border: `1px solid ${hexToRgba(c.ok, 0.25)}`, color: c.textSecondary }}><CheckCircle2 size={15} style={{ color: c.ok }} />No blocking sessions right now — nobody is waiting on another session's lock.</div>)}

      <SectionCard c={c} source="Read live by the agent (read_sessions): V$SESSION, USER sessions with STATUS = ACTIVE, longest-running first, max 100. Now = ON CPU unless STATE = WAITING (then the wait event and class); the time is the current wait, or time on CPU since the last wait. SQL text: V$SQL." title={`Active sessions (${act.length})`}>
        {act.length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>{q ? 'No active session matches.' : 'No active user sessions.'}</p> : (
          <DataTable c={c} rows={act} rowKey={(x) => x.sid + '-' + x.serial} cols={[
            { key: 'sid', label: 'SID,Serial', type: 'num' }, { key: 'username', label: 'User' }, { key: 'machine', label: 'Machine' }, { key: 'program', label: 'Program' },
            { key: 'elapsed_sec', label: 'Running', type: 'num' }, { key: 'activity', label: 'Now' }, { key: 'blocking_session', label: 'Blocked by', type: 'num' }, { key: 'sql_text', label: 'SQL' }, { key: '_act', label: '' }]}
            renderRow={(x) => (<tr key={x.sid + '-' + x.serial} style={{ borderTop: `1px solid ${c.hairline}` }}>
              <td className="px-5 py-2.5 mono">{x.sid},{x.serial}</td><td className="px-5 py-2.5">{x.username}</td>
              <td className="px-5 py-2.5 mono" style={{ color: c.textSecondary }}>{x.machine}</td><td className="px-5 py-2.5" style={{ color: c.textSecondary }}>{x.program}</td>
              <td className="px-5 py-2.5 mono text-xs">{fmtDur(x.elapsed_sec)}</td><td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary }}><ActivityCell c={c} x={x} /></td>
              <td className="px-5 py-2.5 mono" style={{ color: x.blocking_session ? c.crit : c.textTertiary }}>{x.blocking_session || '—'}</td>
              <td className="px-5 py-2.5"><SqlCell sql={x.sql_text} c={c} /></td>{sessBtn(x)}</tr>)} />)}
      </SectionCard>

      <SectionCard c={c} source="V$SESSION: ACTIVE user sessions whose current call has run ≥ 60 s (LAST_CALL_ET), max 30." title={`Long-running statements — over 1 min (${lr.length})`}>
        {lr.length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>None.</p> : (
          <DataTable c={c} rows={lr} rowKey={(x) => x.sid + '-' + x.serial} cols={[
            { key: 'sid', label: 'SID,Serial', type: 'num' }, { key: 'sql_id', label: 'SQL ID' }, { key: 'username', label: 'User' }, { key: 'elapsed_sec', label: 'Elapsed', type: 'num' },
            { key: 'activity', label: 'Now' }, { key: 'sql_text', label: 'SQL' }, { key: '_act', label: '' }]}
            renderRow={(x) => (<tr key={x.sid + '-' + x.serial} style={{ borderTop: `1px solid ${c.hairline}` }}>
              <td className="px-5 py-2.5 mono">{x.sid},{x.serial}</td><td className="px-5 py-2.5 mono">{x.sql_id}</td><td className="px-5 py-2.5">{x.username}</td>
              <td className="px-5 py-2.5 mono" style={{ color: x.elapsed_sec > 180 ? c.warn : c.textSecondary }}>{fmtDur(x.elapsed_sec)}</td>
              <td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary }}><ActivityCell c={c} x={x} /></td>
              <td className="px-5 py-2.5"><SqlCell sql={x.sql_text} c={c} /></td>{sessBtn(x)}</tr>)} />)}
      </SectionCard>

      <div className="grid grid-cols-3 gap-4">
        <SectionCard c={c} title="Undo by session">
          {(data.undo || []).length === 0 ? <p className="p-4 text-xs" style={{ color: c.textTertiary }}>No open transactions.</p> : (
            <table className="w-full text-xs"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['SID', 'User', 'Undo MB', 'Records'].map((h) => <th key={h} className="text-left font-normal px-4 py-2">{h}</th>)}</tr></thead>
              <tbody>{data.undo.map((u) => (<tr key={u.sid} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-1.5 mono">{u.sid},{u.serial}</td><td className="px-4 py-1.5">{u.username}</td><td className="px-4 py-1.5 mono">{fmtNum(u.undo_mb, 2)}</td><td className="px-4 py-1.5 mono" style={{ color: c.textSecondary }}>{fmtNum(u.undo_records, 0)}</td></tr>))}</tbody></table>)}
        </SectionCard>
        <SectionCard c={c} title="Temp by session">
          {(data.temp || []).length === 0 ? <p className="p-4 text-xs" style={{ color: c.textTertiary }}>No temp usage.</p> : (
            <table className="w-full text-xs"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['SID', 'User', 'Tablespace', 'Temp MB'].map((h) => <th key={h} className="text-left font-normal px-4 py-2">{h}</th>)}</tr></thead>
              <tbody>{data.temp.map((u, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-1.5 mono">{u.sid},{u.serial}</td><td className="px-4 py-1.5">{u.username}</td><td className="px-4 py-1.5 mono" style={{ color: c.textSecondary }}>{u.tablespace}</td><td className="px-4 py-1.5 mono">{fmtNum(u.temp_mb, 2)}</td></tr>))}</tbody></table>)}
        </SectionCard>
        <SectionCard c={c} title="PGA by session">
          {(data.pga || []).length === 0 ? <p className="p-4 text-xs" style={{ color: c.textTertiary }}>No data.</p> : (
            <table className="w-full text-xs"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['SID', 'User', 'OS pid', 'Used / alloc MB'].map((h) => <th key={h} className="text-left font-normal px-4 py-2">{h}</th>)}</tr></thead>
              <tbody>{data.pga.map((u) => (<tr key={u.sid} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-1.5 mono">{u.sid},{u.serial}</td><td className="px-4 py-1.5">{u.username}</td><td className="px-4 py-1.5 mono" style={{ color: c.textSecondary }}>{u.os_pid}</td><td className="px-4 py-1.5 mono">{fmtNum(u.pga_used_mb)} / {fmtNum(u.pga_alloc_mb)}</td></tr>))}</tbody></table>)}
        </SectionCard>
      </div>
    </div>
  );
}

// ===========================================================================
// MAP view (expandable tree): database structure, or the blocking chains
// ===========================================================================
function buildBlockingMap(tree) {
  function conv(n) { return { id: 'blk-' + n.sid, label: 'SID ' + n.sid + ' · ' + (n.username || '—'), sublabel: (actOf(n) && !(n.blocked || []).length ? actOf(n) : (n.program || '')), status: 'crit', act: true, sess: n, children: (n.blocked || []).map(conv) }; }
  return { id: 'blk-root', label: 'Blocking chains', sublabel: tree.length + ' root blocker' + (tree.length === 1 ? '' : 's'), children: tree.map(conv) };
}
function allParentIds(n, out = []) { if (n.children && n.children.length) { out.push(n.id); n.children.forEach((k) => allParentIds(k, out)); } return out; }
// ===========================================================================
// BATCH 20 — Archivelog + Redo tabs (auto-discovered from the database; actions are named, dry-run first)
// ===========================================================================
function parseJobOut(j) {
  const raw = String((j && j.output) || ''); const cut = raw.indexOf('\n[error] ');
  const body = (cut >= 0 ? raw.slice(0, cut) : raw).trim();
  try { const o = JSON.parse(body.split('\n').filter(Boolean).pop() || 'null'); if (o && Array.isArray(o.steps)) return o; } catch (_) { /* not our JSON */ }
  return null;
}
function RedoStepList({ c, steps }) {
  const icon = (s) => (s === 'ok' ? <CheckCircle2 size={14} style={{ color: c.ok }} /> : s === 'warn' ? <AlertTriangle size={14} style={{ color: c.warn }} /> : <XCircle size={14} style={{ color: c.crit }} />);
  return (<div className="flex flex-col gap-1.5">{(steps || []).map((s, k) => (
    <div key={k} className="flex items-start gap-2 text-xs"><span className="mt-0.5 shrink-0">{icon(s.status)}</span>
      <span style={{ wordBreak: 'break-word' }}><span className="font-medium">{s.name}</span><span style={{ color: c.textSecondary }}> — {s.detail}</span></span></div>))}</div>);
}

// One dialog for every redo/archive action. Low-risk: form -> Run. Structural: form -> PREVIEW (dry run, nothing changes)
// -> type the database name -> Apply. The hub enforces RBAC and env scope; the agent re-validates; PROD adds an acknowledgement.
function RedoActionModal({ c, open, onClose, spec, dbId, dbName, env, onDone }) {
  const toast = useToast();
  const [vals, setVals] = useState({}); const [phase, setPhase] = useState('form'); const [res, setRes] = useState(null); const [err, setErr] = useState(''); const [typed, setTyped] = useState(''); const [ack, setAck] = useState(false);
  useEffect(() => { if (open) { setAck(false); const v = {}; (spec.fields || []).forEach((f) => { v[f.key] = f.default != null ? f.default : (f.type === 'bool' ? false : ''); }); setVals(v); setPhase('form'); setRes(null); setErr(''); setTyped(''); } }, [open, spec.action]);   // eslint-disable-line react-hooks/exhaustive-deps
  const isProd = String(env || '').toUpperCase() === 'PROD';
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  function buildParams(dry) {
    const p = {};
    (spec.fields || []).forEach((f) => {
      const v = vals[f.key];
      if (f.type === 'int') { if (v !== '' && v != null) p[f.key] = Number(v); }
      else if (f.type === 'bool') p[f.key] = !!v;
      else if (v !== '' && v != null) p[f.key] = String(v).trim();
    });
    if (spec.structural) p.dry_run = dry;
    return p;
  }
  function validate() {
    for (const f of spec.fields || []) {
      const v = vals[f.key];
      if (f.type === 'int') {
        if (v === '' || v == null) { if (f.required !== false) return `${f.label} is required`; continue; }
        const n = Number(v);
        if (!Number.isInteger(n) || n < (f.min || 1) || (f.max && n > f.max)) return `${f.label} must be a whole number${f.max ? ` between ${f.min || 1} and ${f.max}` : ' of at least ' + (f.min || 1)}`;
      }
    }
    return '';
  }
  async function go(dry) {
    const bad = validate(); if (bad) { setErr(bad); return; }
    setErr(''); setPhase(dry ? 'previewing' : 'running');
    try {
      const j = await runAction({ database_id: dbId, action_name: spec.action, parameters: buildParams(dry) }, spec.timeoutMs || 120000);
      const out = parseJobOut(j);
      if (!j.finished) { setRes({ steps: [{ name: 'status', status: 'warn', detail: 'Still running on the server — the result is in the audit log when it finishes.' }], ok: false, plan: [] }); setPhase('done'); return; }
      const r = out || { ok: j.status === 'COMPLETED', steps: [{ name: j.status, status: j.status === 'COMPLETED' ? 'ok' : 'error', detail: actionSummary(j) }], plan: [] };
      setRes(r);
      if (dry) setPhase('preview');
      else { setPhase('done'); if (r.ok) toast.ok(`${spec.title}: done on ${dbName}.`); else toast.err(`${spec.title}: ${(r.steps.filter((s) => s.status === 'error').pop() || {}).detail || 'failed'}`); if (onDone) onDone(); }
    } catch (e) { setErr(e.message); setPhase('form'); }
  }
  const busy = phase === 'previewing' || phase === 'running';
  const mayApply = phase === 'preview' && res && res.ok && typed.trim().toUpperCase() === String(dbName).toUpperCase() && (!isProd || ack);
  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={spec.title} c={c} width={560}>
      <div className="p-5 flex flex-col gap-4">
        {isProd && (phase === 'form' || phase === 'previewing' || phase === 'running') && !spec.structural && <ProdAck c={c} checked={ack} onChange={setAck} what={spec.title.toLowerCase() + ' on ' + dbName} />}
        {isProd && spec.structural && phase !== 'done' && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.1), color: c.crit }}>{dbName} is a PRODUCTION database — the preview changes nothing; applying asks for an extra confirmation.</div>}
        {spec.intro && <p className="text-xs" style={{ color: c.textSecondary, whiteSpace: 'pre-wrap' }}>{spec.intro}</p>}
        {(phase === 'form' || phase === 'previewing' || phase === 'running') && (spec.fields || []).length > 0 && (
          <div className="grid grid-cols-2 gap-3">{spec.fields.map((f) => (
            <Field key={f.key} c={c} label={f.label + (f.required === false ? '' : ' *')} hint={f.hint}>
              {f.type === 'bool'
                ? <label className="flex items-center gap-2 text-xs mt-1" style={{ color: c.textSecondary }}><input type="checkbox" checked={!!vals[f.key]} onChange={(e) => setVals({ ...vals, [f.key]: e.target.checked })} style={{ accentColor: c.signal }} />{f.checkLabel || 'Yes'}</label>
                : f.type === 'select'
                  ? <select value={vals[f.key] || ''} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{(f.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                  : <input value={vals[f.key] == null ? '' : vals[f.key]} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} placeholder={f.placeholder || ''} className="text-sm px-3 py-1.5 rounded-md w-full mono" style={inp} />}
            </Field>))}</div>)}
        {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit, wordBreak: 'break-word' }}>{err}</div>}
        {res && (phase === 'preview' || phase === 'done') && (<div className="rounded-md p-3" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
          <p className="text-[11px] font-semibold tracking-wide mb-2" style={{ color: c.textTertiary }}>{phase === 'preview' ? 'PREVIEW — NOTHING HAS BEEN CHANGED' : (res.ok ? 'RESULT' : 'FAILED')}</p>
          <RedoStepList c={c} steps={res.steps} />
          {(res.plan || []).length > 0 && <pre className="mono text-[11px] mt-3 p-2 rounded" style={{ backgroundColor: c.void, color: c.textSecondary, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{res.plan.join('\n')}</pre>}
        </div>)}
        {phase === 'preview' && res && res.ok && !res.noop && isProd && <ProdAck c={c} checked={ack} onChange={setAck} what={spec.title.toLowerCase() + ' on ' + dbName} />}
        {phase === 'preview' && res && res.ok && !res.noop && (
          <Field c={c} label={`Type ${dbName} to apply`} hint="This runs the statements above for real. It is recorded in the audit log.">
            <input value={typed} onChange={(e) => setTyped(e.target.value)} className="text-sm px-3 py-1.5 rounded-md w-full mono" style={inp} autoFocus />
          </Field>)}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>{phase === 'done' ? 'Close' : 'Cancel'}</button>
          {phase === 'preview' && <button onClick={() => { setPhase('form'); setRes(null); setTyped(''); }} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textSecondary }}>Back</button>}
          {(phase === 'form' || phase === 'previewing') && <button onClick={() => go(!!spec.structural)} disabled={busy || (isProd && !spec.structural && !ack)} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy || (isProd && !spec.structural && !ack) ? 0.5 : 1 }}>{busy ? 'Working…' : (spec.structural ? 'Preview (dry run)' : (spec.runLabel || 'Run'))}</button>}
          {phase === 'running' && <button disabled className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: 0.6 }}>Working…</button>}
          {phase === 'preview' && res && res.ok && !res.noop && <button onClick={() => go(false)} disabled={!mayApply} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: spec.danger ? c.crit : c.signal, color: c.onSignal, opacity: mayApply ? 1 : 0.4 }}>{spec.applyLabel || 'Apply'}</button>}
        </div>
      </div>
    </Modal>
  );
}

const REDO_ACTION_SPECS = {
  switch: { action: 'switch_logfile', title: 'Switch log file', runLabel: 'Switch now', intro: 'Closes the CURRENT online redo log and starts the next one (ALTER SYSTEM SWITCH LOGFILE). Safe at any time; the result shows which group became CURRENT.' },
  archive: { action: 'archive_current', title: 'Archive current log', runLabel: 'Archive now', intro: 'ALTER SYSTEM ARCHIVE LOG CURRENT — switches and waits until the closed log is archived. Useful before a backup or to push the latest redo to the standby.' },
  checkpoint: { action: 'checkpoint_database', title: 'Checkpoint', runLabel: 'Checkpoint now', intro: 'ALTER SYSTEM CHECKPOINT — writes dirty buffers to disk so ACTIVE redo groups become INACTIVE (needed before a group can be dropped or reused). Brief I/O burst.' },
  addGroup: (d) => ({ action: 'add_redo_group', title: 'Add redo log group', structural: true, applyLabel: 'Add group', timeoutMs: 180000,
    intro: `Adds one group to this instance's thread. ${d && d.omf ? 'OMF is in use — Oracle chooses the file names.' : 'New files are created next to the existing members' + (d && d.dirs && d.dirs.length ? ' (' + d.dirs.join(', ') + ')' : '') + '.'} The preview shows the exact statement.`,
    fields: [{ key: 'size_mb', label: 'Size (MB)', type: 'int', min: 16, max: 102400, default: d && d.size ? d.size : 200, hint: 'Match the existing groups unless you are resizing.' },
             { key: 'members', label: 'Members', type: 'int', min: 1, max: 8, required: false, default: d && d.members ? d.members : '', hint: 'Copies of each group (multiplexing). Empty = same as the largest group.' }] }),
  addMember: (g, d) => ({ action: 'add_redo_member', title: `Add a member to group ${g}`, structural: true, applyLabel: 'Add member', timeoutMs: 180000,
    intro: d && d.omf ? 'OMF is in use — Oracle chooses the location.' : 'Mirrors the group into another directory (ideally another disk). The directory must already exist and be writable by the oracle user.',
    fields: [{ key: 'group', label: 'Group', type: 'int', min: 1, default: g }, ...(d && d.omf ? [] : [{ key: 'dir', label: 'Directory', type: 'text', required: true, placeholder: '/u03/oradata/redo', hint: 'Absolute path, e.g. a second disk.' }])] }),
  dropGroup: (g) => ({ action: 'drop_redo_group', title: `Drop redo group ${g}`, structural: true, danger: true, applyLabel: 'Drop group', timeoutMs: 180000,
    intro: 'Only an INACTIVE, archived group can be dropped, and at least 2 groups must remain. Without OMF the files stay on disk (they are listed in the result) — DBOps never deletes OS files.',
    fields: [{ key: 'group', label: 'Group', type: 'int', min: 1, default: g }] }),
  fra: (cur) => ({ action: 'set_fra_size', title: 'Set Fast Recovery Area size', structural: true, applyLabel: 'Set size', timeoutMs: 120000,
    intro: 'ALTER SYSTEM SET db_recovery_file_dest_size. Refused when below what the FRA already uses.',
    fields: [{ key: 'size_gb', label: 'New limit (GB)', type: 'int', min: 1, default: cur ? Math.ceil(cur) : '' }] }),
  purge: { action: 'purge_archivelogs', title: 'Purge archived logs', structural: true, danger: true, applyLabel: 'Purge now', timeoutMs: 260000,
    intro: 'Deletes archived redo logs older than the chosen age through RMAN (never rm). The preview counts exactly which logs qualify. With a standby, the RMAN deletion policy must be standby-aware or this refuses.',
    fields: [{ key: 'keep_hours', label: 'Keep the last (hours)', type: 'int', min: 1, default: 24, hint: 'Logs completed before this are candidates.' },
             { key: 'require_backup', label: 'Safety', type: 'bool', default: true, checkLabel: 'Only delete logs already backed up at least once' }] },
};

function FindingList({ c, list }) {
  if (!list || !list.length) return null;
  const tone = { crit: c.crit, warn: c.warn, info: c.textSecondary };
  return (<div className="flex flex-col gap-1.5">{list.map((f, k) => (
    <div key={k} className="flex items-start gap-2 text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(tone[f.level] || c.textSecondary, 0.09), border: `1px solid ${hexToRgba(tone[f.level] || c.textSecondary, 0.3)}` }}>
      <span className="mt-0.5 shrink-0" style={{ color: tone[f.level] || c.textSecondary }}>{f.level === 'crit' ? <XCircle size={13} /> : <AlertTriangle size={13} />}</span><span style={{ color: c.textPrimary }}>{f.msg}</span></div>))}</div>);
}
function SwitchChart({ c, rows, unit }) {
  const data = (rows || []).map((r) => ({ h: String(r.hour).slice(11, 16), v: Number(unit === 'mb' ? r.mb : r.switches) || 0 }));
  if (!data.length) return <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No log switches in the last 24 hours.</p>;
  return (<div style={{ height: 150 }} className="px-3 pt-3"><ResponsiveContainer width="100%" height="100%"><BarChart data={data} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
    <XAxis dataKey="h" tick={{ fontSize: 10, fill: c.textTertiary }} axisLine={false} tickLine={false} interval="preserveStartEnd" /><YAxis tick={{ fontSize: 10, fill: c.textTertiary }} axisLine={false} tickLine={false} allowDecimals={false} />
    <Tooltip cursor={{ fill: hexToRgba(c.signal, 0.08) }} contentStyle={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 11, color: c.textPrimary }} />
    <Bar dataKey="v" name={unit === 'mb' ? 'MB' : 'switches'} fill={c.signal} radius={[3, 3, 0, 0]} /></BarChart></ResponsiveContainer></div>);
}
const PillBtn = ({ c, onClick, children, disabled, tone, title }) => (
  <button onClick={onClick} disabled={disabled} title={title} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: tone === 'danger' ? hexToRgba(c.crit, 0.12) : c.raised, border: `1px solid ${tone === 'danger' ? hexToRgba(c.crit, 0.4) : c.hairline}`, color: tone === 'danger' ? c.crit : c.textPrimary, opacity: disabled ? 0.45 : 1, cursor: disabled ? 'not-allowed' : 'pointer' }}>{children}</button>);

// FRA / archive trend from the history the ONE collector writes (MET_ARCH_RAW). Alerts and the status dot read the same
// CUR_ARCH_STATUS row, so this chart's latest point, the alert and the dot always agree.
function ArchTrend({ c, dbId, refreshKey }) {
  const [days, setDays] = useState(30); const [res, setRes] = useState(null); const [err, setErr] = useState('');
  useEffect(() => {
    let live = true; setErr('');
    api('/api/cur/arch-history?database_id=' + dbId + '&days=' + days).then((r) => { if (live) setRes(r); }).catch((e) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [dbId, days, refreshKey]);
  const pts = ((res && res.points) || []).map((p) => ({ t: p.t, label: p.t ? fmtDateTime(p.t) : '', pct: p.fra_pct, gb: p.arch_gb, logs: p.arch_logs }));
  const cur = res && res.current;
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const axis = { fontSize: 10, fill: c.textTertiary };
  const tip = { backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 11, color: c.textPrimary };
  return (
    <SectionCard c={c} title="Trend (collected every cycle)" action={<select value={days} onChange={(e) => setDays(Number(e.target.value))} className="focusable text-xs px-2 py-1 rounded-md" style={sel} aria-label="Trend range"><option value={1}>Last 24 h</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={180}>Last 180 days (6 months)</option></select>}>
      {err ? <p className="p-5 text-xs" style={{ color: c.crit }}>{err}</p>
        : !res ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Loading…</p>
        : res.missing ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>History is not available yet — it needs migration 029 on the hub database and agent 1.9.0 on this server.</p>
        : pts.length < 2 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Collecting… the first points appear within a couple of collection cycles (the collector also feeds the alerts and the status dot).</p>
        : (<div className="grid grid-cols-2 gap-4 p-4">
            <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>FRA used %{cur && cur.fra_pct != null ? ` — now ${cur.fra_pct}%` : ''} · dashed lines = warn 85 / critical 95</p>
              <div style={{ height: 160 }}><ResponsiveContainer width="100%" height="100%"><LineChart data={pts} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
                <XAxis dataKey="label" tick={axis} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={40} tickFormatter={(v) => fmtAxis(v, days <= 1)} /><YAxis domain={[0, 100]} tick={axis} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tip} formatter={(v) => [v + '%', 'FRA used']} /><ReferenceLine y={85} stroke={c.warn} strokeDasharray="4 4" /><ReferenceLine y={95} stroke={c.crit} strokeDasharray="4 4" />
                <Line type="monotone" dataKey="pct" stroke={c.signal} strokeWidth={1.8} dot={false} isAnimationActive={false} connectNulls /></LineChart></ResponsiveContainer></div></div>
            <div><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Archived logs on disk, GB{cur && cur.arch_logs != null ? ` — now ${cur.arch_logs} logs` : ''}</p>
              <div style={{ height: 160 }}><ResponsiveContainer width="100%" height="100%"><LineChart data={pts} margin={{ top: 4, right: 8, left: -14, bottom: 0 }}>
                <XAxis dataKey="label" tick={axis} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={40} tickFormatter={(v) => fmtAxis(v, days <= 1)} /><YAxis tick={axis} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tip} formatter={(v) => [v + ' GB', 'archived']} />
                <Line type="monotone" dataKey="gb" stroke={c.ok} strokeWidth={1.8} dot={false} isAnimationActive={false} connectNulls /></LineChart></ResponsiveContainer></div></div>
          </div>)}
      {cur && cur.collected_at && <p className="px-4 pb-3 text-[11px]" style={{ color: c.textTertiary }}>Last collected {fmtDateTime(cur.collected_at)}{cur.avg_interval_min != null ? ` · logs switch every ${cur.avg_interval_min} min on average` : ''}.</p>}
    </SectionCard>
  );
}

function ArchivelogTab({ c, data, loading, error, onRefresh, onChanged, canRun, dbId, dbName, env }) {
  const [modal, setModal] = useState(null);
  const [flow, setFlow] = useState(false);        // 28: archivelog flow map
  if (loading && !data) return <LiveSpinner c={c} />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No archivelog data" subtitle="Nothing returned by the agent yet." />;
  const db = data.db || {}; const fra = data.fra; const inv = data.inventory; const primary = db.role === 'PRIMARY'; const act = canRun && primary;
  const spec = modal === 'fra' ? REDO_ACTION_SPECS.fra(fra ? fra.limit_gb : null) : REDO_ACTION_SPECS[modal];
  const th = 'text-left font-normal px-4 py-2 text-xs';
  const modeChip = (label, on, good) => (<span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(on === good ? c.ok : c.warn, 0.12), color: on === good ? c.ok : c.warn }}>{label}</span>);
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data.warnings} />
      <div className="flex flex-wrap items-center gap-2">
        {modeChip(db.log_mode || '—', db.log_mode, 'ARCHIVELOG')}{modeChip('force logging ' + (db.force_logging || '—'), db.force_logging, 'YES')}{modeChip('flashback ' + (db.flashback_on || '—'), db.flashback_on, 'YES')}
        <span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{db.role || '—'} · {db.open_mode || '—'}</span>
        <div className="flex flex-wrap items-center gap-2 ml-auto">
          {act && <PillBtn c={c} onClick={() => setModal('switch')}>Switch log file</PillBtn>}
        <MapHeaderButton c={c} onClick={() => setFlow(true)} label="Flow map" />
        {act && data.archiving && <PillBtn c={c} onClick={() => setModal('archive')}>Archive current log</PillBtn>}
          {act && fra && <PillBtn c={c} onClick={() => setModal('fra')}>FRA size…</PillBtn>}
          {act && data.archiving && <PillBtn c={c} tone="danger" onClick={() => setModal('purge')}>Purge…</PillBtn>}
          <button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button>
        </div>
      </div>
      {!canRun && <p className="text-[11px]" style={{ color: c.textTertiary }}>Your role can view this tab but not run actions.</p>}
      {canRun && !primary && <p className="text-[11px]" style={{ color: c.textTertiary }}>Actions run on the primary only — this database is {db.role || 'not a primary'}.</p>}
      <FindingList c={c} list={data.findings} />

      <div className="grid grid-cols-4 gap-4">
        <KpiTile c={c} label="Total on disk" value={inv ? fmtNum(inv.total_gb, 2) + ' GB' : '—'} sub={inv ? fmtNum(inv.count, 0) + ' logs · ' + (inv.oldest ? 'oldest ' + String(inv.oldest).slice(5, 16).replace('T', ' ') : '') : ''} />
        <KpiTile c={c} label="Oldest / newest" value={inv && inv.oldest ? String(inv.oldest).slice(5, 16).replace('T', ' ') : '—'} sub={inv && inv.newest ? 'newest ' + String(inv.newest).slice(5, 16).replace('T', ' ') : ''} />
        <KpiTile c={c} label="Never backed up" value={inv ? fmtNum(inv.not_backed_up, 0) : '—'} sub={inv ? fmtNum(inv.not_backed_up_gb, 2) + ' GB' : ''} tone={inv && inv.not_backed_up > 0 ? 'warn' : undefined} />
        <KpiTile c={c} label="Last 24 h" value={fmtNum(data.rate && data.rate.logs_24h, 0) + ' logs'} sub={fmtNum(data.rate && data.rate.mb_24h, 0) + ' MB · peak ' + fmtNum(data.rate && data.rate.peak_per_hour, 0) + '/h'} />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <SectionCard c={c} title="Fast Recovery Area">
          {!fra ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No FRA configured (db_recovery_file_dest is empty) — archived logs go to the destinations below.</p> : (
            <div className="p-5 flex flex-col gap-3">
              <p className="text-xs mono" style={{ color: c.textSecondary, wordBreak: 'break-all' }}>{fra.location}</p>
              {(() => { const used = Number(fra.used_gb) || 0, rec = Math.min(used, Number(fra.reclaimable_gb) || 0), lim = Number(fra.limit_gb) || 0; const pct = Number(fra.pct_used) || 0; const tone = riskTone(c, pct); const sand = CAT_HUES(c)[3];
                const leg = [[tone || seqFill(c, 0.85), 'Used, not reclaimable', used - rec], [sand, 'Reclaimable', rec], [c.raised, 'Free', Math.max(0, lim - used)]];
                return (<div className="flex items-center gap-6">
                  <Donut c={c} size={132} thick={13} label={`Fast Recovery Area ${fmtNum(pct, 0)} percent used`} parts={[{ v: used - rec, color: tone || seqFill(c, 0.85), label: 'used, not reclaimable' }, { v: rec, color: sand, label: 'reclaimable' }, { v: Math.max(0, lim - used), color: 'transparent', label: 'free' }]}>
                    <span className="text-[24px] leading-none mono font-medium" style={{ color: tone || c.textPrimary }}>{fra.pct_used == null ? '—' : fmtNum(pct, 0) + '%'}</span><span className="eyebrow mt-1" style={{ color: c.textTertiary }}>used</span>
                  </Donut>
                  <div className="flex flex-col gap-2 min-w-0 flex-1">{leg.map(([col, l, v]) => (<div key={l} className="flex items-center gap-2 text-xs"><span className="inline-block rounded-sm shrink-0" style={{ width: 9, height: 9, backgroundColor: col, boxShadow: col === c.raised ? `inset 0 0 0 1px ${c.hairline}` : 'none' }} /><span style={{ color: c.textSecondary }}>{l}</span><span className="ml-auto mono">{fmtNum(v, 1)} GB</span></div>))}
                    <div className="flex items-center gap-2 text-xs pt-1.5" style={{ borderTop: `1px solid ${c.hairline}` }}><span style={{ color: c.textTertiary }}>Limit</span><span className="ml-auto mono">{fmtNum(lim, 1)} GB</span></div></div>
                </div>); })()}
              {(fra.usage || []).length > 0 && <div className="flex flex-col gap-1.5 pt-1">{fra.usage.map((u) => (<div key={u.type} className="flex items-center gap-2 text-xs"><span className="w-36 truncate" style={{ color: c.textSecondary }}>{u.type}</span><div className="flex-1"><Bar1 pct={u.pct_used || 0} c={c} color={c.signal} /></div><span className="mono w-12 text-right">{u.pct_used}%</span></div>))}</div>}
            </div>)}
        </SectionCard>
        <SectionCard c={c} title="Archive destinations">
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['#', 'Status', 'Target', 'Destination'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{(data.destinations || []).map((d) => (<tr key={d.dest_id} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono">{d.dest_id}</td>
              <td className="px-4 py-2"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(d.status === 'VALID' && !d.error ? c.ok : c.crit, 0.12), color: d.status === 'VALID' && !d.error ? c.ok : c.crit }}>{d.status}</span></td>
              <td className="px-4 py-2" style={{ color: c.textSecondary }}>{d.target}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary, wordBreak: 'break-all' }}>{d.destination || '—'}{d.error ? <span style={{ color: c.crit }}> · {d.error}</span> : null}</td></tr>))}
              {(data.destinations || []).length === 0 && <tr><td colSpan={4} className="px-4 py-5 text-center text-xs" style={{ color: c.textTertiary }}>No active destination.</td></tr>}</tbody></table></div>
          {data.deletion_policy != null && <p className="px-4 py-2 text-[11px]" style={{ borderTop: `1px solid ${c.hairline}`, color: c.textTertiary }}>RMAN archivelog deletion policy: <span className="mono" style={{ color: c.textSecondary }}>{data.deletion_policy}</span></p>}
        </SectionCard>
      </div>

      {(data.standby_apply || []).length > 0 && (
        <SectionCard c={c} title="Standby apply position">
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Dest', 'Status', 'Mode', 'Archived seq', 'Applied seq', 'Gap'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.standby_apply.map((s) => (<tr key={s.dest_id} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono">{s.dest_id}</td><td className="px-4 py-2">{s.status}</td><td className="px-4 py-2" style={{ color: c.textSecondary }}>{s.recovery_mode || '—'}</td><td className="px-4 py-2 mono">{s.archived_seq == null ? '—' : s.archived_seq}</td><td className="px-4 py-2 mono">{s.applied_seq == null ? '—' : s.applied_seq}</td><td className="px-4 py-2" style={{ color: s.gap_status && s.gap_status !== 'NO GAP' ? c.warn : c.textSecondary }}>{s.gap_status || '—'}</td></tr>))}</tbody></table></div>
        </SectionCard>)}

      <ArchTrend c={c} dbId={dbId} refreshKey={data} />

      <div className="grid grid-cols-2 gap-4">
        <SectionCard c={c} title="Logs archived per hour (24 h)"><HeatStrip c={c} cells={hourCells(data.per_hour, 'switches')} unit="logs" emptyText="Nothing archived in the last 24 hours." /></SectionCard>
        <SectionCard c={c} title="Redo volume per hour, MB (24 h)"><SwitchChart c={c} rows={data.per_hour} unit="mb" /></SectionCard>
      </div>

      <SectionCard c={c} title="Last archived logs">
        <div className="tbl-scroll"><DataTable c={c} rows={data.recent || []} rowKey={(r) => r.thread + '-' + r.sequence} empty="No archived logs on disk." thClass="px-4 py-2" cols={[
          { key: 'sequence', label: 'Seq', type: 'num' }, { key: 'thread', label: 'Thread', type: 'num' }, { key: 'completed', label: 'Completed' }, { key: 'size_mb', label: 'MB', type: 'num' }, { key: 'backups', label: 'Backed up', type: 'num' }, { key: 'name', label: 'File' }]}
          renderRow={(r) => (<tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono text-right">{r.sequence}</td><td className="px-4 py-2 mono text-right">{r.thread}</td><td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{r.completed}</td><td className="px-4 py-2 mono text-right">{fmtNum(r.size_mb, 1)}</td>
            <td className="px-4 py-2 mono text-right" style={{ color: r.backups ? c.ok : c.textTertiary }}>{r.backups ? r.backups + '×' : 'never'}</td><td className="px-4 py-2 mono text-[11px]" style={{ color: c.textTertiary, wordBreak: 'break-all' }}>{r.name || '—'}</td></tr>)} /></div>
      </SectionCard>
      {flow && <StaticMapModal c={c} title="Archivelog flow" root={archivelogFlowTree(data)} note="Read-only. Archiving mode → destinations (and standby apply) → Fast Recovery Area usage, from this tab's own data." onClose={() => setFlow(false)} />}
      {spec && <RedoActionModal c={c} open={!!modal} onClose={() => setModal(null)} spec={spec} dbId={dbId} dbName={dbName} env={env} onDone={onChanged} />}
    </div>
  );
}

function RedoTab({ c, data, loading, error, onRefresh, onChanged, canRun, dbId, dbName, env }) {
  const [modal, setModal] = useState(null);      // 'switch' | 'checkpoint' | 'addGroup' | {kind:'addMember'|'dropGroup', group}
  const [layout, setLayout] = useState(false);   // 28: redo layout map
  if (loading && !data) return <LiveSpinner c={c} />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No redo data" subtitle="Nothing returned by the agent yet." />;
  const info = data.info || {}; const sw = data.switches || {}; const lay = data.layout || {}; const primary = info.role === 'PRIMARY'; const act = canRun && primary;
  const d = { omf: lay.omf, dirs: lay.member_dirs, size: lay.typical_size_mb, members: lay.typical_members };
  let spec = null;
  if (modal === 'switch' || modal === 'checkpoint') spec = REDO_ACTION_SPECS[modal];
  else if (modal === 'addGroup') spec = REDO_ACTION_SPECS.addGroup(d);
  else if (modal && modal.kind === 'addMember') spec = REDO_ACTION_SPECS.addMember(modal.group, d);
  else if (modal && modal.kind === 'dropGroup') spec = REDO_ACTION_SPECS.dropGroup(modal.group);
  const th = 'text-left font-normal px-4 py-2 text-xs';
  const stTone = (s) => (s === 'CURRENT' ? c.signal : s === 'ACTIVE' ? CAT_HUES(c)[3] : s === 'INACTIVE' ? c.textSecondary : c.textTertiary);
  const threadGroups = {}; (data.groups || []).forEach((g) => { threadGroups[g.thread] = (threadGroups[g.thread] || 0) + 1; });
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data.warnings} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{info.instance || '—'} · thread {info.thread == null ? '—' : info.thread} · {info.role || '—'} · {info.log_mode || '—'}</span>
        <div className="flex flex-wrap items-center gap-2 ml-auto">
          {act && <PillBtn c={c} onClick={() => setModal('switch')}>Switch log file</PillBtn>}
          {act && <PillBtn c={c} onClick={() => setModal('checkpoint')}>Checkpoint</PillBtn>}
          <button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button>
        </div>
      </div>
      {!canRun && <p className="text-[11px]" style={{ color: c.textTertiary }}>Your role can view this tab but not run actions.</p>}
      {canRun && !primary && <p className="text-[11px]" style={{ color: c.textTertiary }}>Structure changes run on the primary only — this database is {info.role || 'not a primary'}.</p>}
      <FindingList c={c} list={data.findings} />
      <div className="grid grid-cols-4 gap-4">
        <KpiTile c={c} label="Online groups" value={fmtNum((data.groups || []).length, 0)} sub={lay.typical_size_mb ? fmtNum(lay.typical_size_mb, 0) + ' MB each (largest)' : ''} />
        <KpiTile c={c} label="Switches, last 24 h" value={fmtNum(sw.last_24h, 0)} sub={'peak ' + fmtNum(sw.peak_per_hour, 0) + ' per hour'} />
        <KpiTile c={c} label="Avg interval" value={sw.avg_interval_min == null ? '—' : fmtNum(sw.avg_interval_min, 1) + ' min'} sub="aim for ~15–30 min" tone={sw.avg_interval_min != null && sw.avg_interval_min < 10 ? 'warn' : undefined} />
        <KpiTile c={c} label="Last switch" value={sw.last_switch ? String(sw.last_switch).slice(5, 16) : '—'} sub={lay.omf ? 'OMF layout' : (lay.member_dirs || []).length + ' member dir(s)'} />
      </div>
      <SectionCard c={c} title="Online redo log groups" action={<MapHeaderButton c={c} onClick={() => setLayout(true)} label="Layout map" />}>
        <RedoSlots c={c} groups={data.groups} />
        <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Group', 'Thread', 'Seq', 'Size', 'Status', 'Archived', 'Members'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{(data.groups || []).map((g) => (<tr key={g.group} style={{ borderTop: `1px solid ${c.hairline}`, verticalAlign: 'top' }}>
            <td className="px-4 py-2.5 mono">{g.group}</td><td className="px-4 py-2.5 mono">{g.thread}</td><td className="px-4 py-2.5 mono">{g.sequence}</td><td className="px-4 py-2.5 mono">{fmtNum(g.size_mb, 0)} MB</td>
            <td className="px-4 py-2.5"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(stTone(g.status), 0.14), color: stTone(g.status) }}>{g.status}</span></td>
            <td className="px-4 py-2.5" style={{ color: g.archived === 'NO' && g.status === 'INACTIVE' ? c.crit : c.textSecondary }}>{g.archived}</td>
            <td className="px-4 py-2.5">{(g.files || []).map((f, k) => (<div key={k} className="mono text-[11px]" style={{ color: f.status && f.status !== 'STALE' ? c.crit : c.textSecondary, wordBreak: 'break-all' }}>{f.path}{f.in_fra ? ' · FRA' : ''}{f.status ? ' · ' + f.status : ''}</div>))}{(g.files || []).length === 0 && <span style={{ color: c.textTertiary }}>—</span>}</td></tr>))}
            {(data.groups || []).length === 0 && <tr><td colSpan={7} className="px-4 py-6 text-center text-xs" style={{ color: c.textTertiary }}>No online redo groups returned.</td></tr>}</tbody></table></div>
      </SectionCard>
      {layout && <StaticMapModal c={c} title="Redo log layout" root={redoLayoutTree(data)} note="Read-only. Threads → groups → member files, from this tab's own data. Red = INACTIVE but not archived, or a member with a problem." onClose={() => setLayout(false)} />}
      {(data.standby_groups || []).length > 0 && (
        <SectionCard c={c} title="Standby redo log groups">
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Group', 'Thread', 'Seq', 'Size', 'Status', 'Archived', 'Members'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.standby_groups.map((g) => (<tr key={g.group} style={{ borderTop: `1px solid ${c.hairline}`, verticalAlign: 'top' }}><td className="px-4 py-2.5 mono">{g.group}</td><td className="px-4 py-2.5 mono">{g.thread}</td><td className="px-4 py-2.5 mono">{g.sequence}</td><td className="px-4 py-2.5 mono">{fmtNum(g.size_mb, 0)} MB</td><td className="px-4 py-2.5">{g.status}</td><td className="px-4 py-2.5">{g.archived}</td>
              <td className="px-4 py-2.5">{(g.files || []).map((f, k) => <div key={k} className="mono text-[11px]" style={{ color: c.textSecondary, wordBreak: 'break-all' }}>{f.path}</div>)}</td></tr>))}</tbody></table></div>
        </SectionCard>)}
      <div className="grid grid-cols-2 gap-4">
        <SectionCard c={c} title="Log switches per hour (24 h)"><HeatStrip c={c} cells={hourCells(sw.per_hour, 'switches')} warnAt={4} unit="switches" emptyText="No log switches in the last 24 hours." /></SectionCard>
        <SectionCard c={c} title="Redo-related parameters">
          <div className="p-4 flex flex-col gap-1.5">{Object.keys(data.params || {}).length === 0 ? <p className="text-xs" style={{ color: c.textTertiary }}>Not readable.</p> : Object.entries(data.params).map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3 text-xs"><span className="mono" style={{ color: c.textTertiary }}>{k}</span><span className="mono text-right" style={{ wordBreak: 'break-all' }}>{v === '' || v == null ? '—' : v}</span></div>))}</div>
        </SectionCard>
      </div>
      {spec && <RedoActionModal c={c} open={!!modal} onClose={() => setModal(null)} spec={spec} dbId={dbId} dbName={dbName} env={env} onDone={onChanged} />}
    </div>
  );
}

// ---- Database page (Batch 35 / Quiet Signal phase 2) ----
const HEALTH_WORD = { ok: 'Healthy', warn: 'Needs attention', crit: 'Critical', unknown: 'No data yet' };
function DbHero({ c, db, info, health, chips, kind, role, standby, env, parent, onMap, mapTitle }) {
  const col = health === 'crit' ? c.crit : health === 'warn' ? c.warn : health === 'ok' ? c.ok : c.textTertiary;
  return (
    <div className="rounded-2xl overflow-hidden fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${health === 'crit' ? hexToRgba(c.crit, 0.45) : c.hairline}`, boxShadow: c.shadow }}>
      <div className="px-5 pt-5 pb-4 flex items-start gap-4" style={{ background: `linear-gradient(180deg, ${hexToRgba(col, 0.08)}, ${hexToRgba(col, 0)} 90%)` }}>
        <span className="h-12 w-12 rounded-2xl flex items-center justify-center shrink-0" style={{ backgroundColor: hexToRgba(col, 0.14), color: col, boxShadow: `inset 0 0 0 1px ${hexToRgba(col, 0.3)}` }}><Database size={22} strokeWidth={1.75} /></span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 min-w-0"><h2 className="text-[24px] leading-tight font-semibold mono tracking-tight truncate">{db.name}</h2>{onMap && <MapButton c={c} title={mapTitle} onClick={onMap} />}</div>
          <div className="flex items-center gap-2 flex-wrap mt-2">
            <ToneChip c={c} tone={health}>{HEALTH_WORD[health] || HEALTH_WORD.unknown}</ToneChip>
            <span className="text-[11px] font-semibold tracking-wider px-2 py-0.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{kind}</span>
            {role && <span className="text-[11px] font-semibold tracking-wider px-2 py-0.5 rounded-md" style={{ backgroundColor: standby ? hexToRgba(c.warn, 0.14) : c.raised, color: standby ? c.warn : c.textSecondary }}>{role}</span>}
            {env && <EnvChip c={c} env={env} />}
            {parent && <span className="text-xs" style={{ color: c.textTertiary }}>in <span className="mono" style={{ color: c.textSecondary }}>{parent}</span></span>}
          </div>
        </div>
        {info && <span className="text-[11px] mono shrink-0 mt-1.5 inline-flex items-center gap-1.5" style={{ color: c.textTertiary }} title="when the agent last reported this database"><Clock size={11} />{timeOnly(info.collected_at)}</span>}
      </div>
      <dl className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', borderTop: `1px solid ${c.hairline}` }}>
        {chips.map((x) => (<div key={x.l} className="px-5 py-3 min-w-0"><dt className="eyebrow" style={{ color: c.textTertiary }}>{x.l}</dt><dd className="text-[13px] mono mt-1 truncate" title={String(x.v)} style={{ color: c.textPrimary }}>{x.v}</dd></div>))}
      </dl>
    </div>
  );
}
// underline tabs with a sliding lime indicator; ← → move between tabs; the wheel-stepping on the bar (v5) is kept by the caller
function TabStrip({ c, tabs, sel, onPick, barRef }) {
  const btns = useRef({}); const [ind, setInd] = useState(null);
  const measure = useCallback(() => { const b = btns.current[sel]; if (b) setInd({ left: b.offsetLeft, width: b.offsetWidth }); }, [sel]);
  useEffect(() => {
    measure();
    const b = btns.current[sel]; const bar = barRef.current;
    if (b && bar) { const x = b.offsetLeft - bar.scrollLeft; if (x < 16 || x + b.offsetWidth > bar.clientWidth - 28) b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' }); }
  }, [sel, tabs.length, measure, barRef]);
  useEffect(() => { window.addEventListener('resize', measure); const t = setTimeout(measure, 300); return () => { window.removeEventListener('resize', measure); clearTimeout(t); }; }, [measure]);   // fonts load late: re-measure once
  const onKey = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault(); const i = tabs.findIndex((t) => t.id === sel); const n = tabs[Math.min(tabs.length - 1, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)))];
    if (n) { onPick(n.id); setTimeout(() => btns.current[n.id] && btns.current[n.id].focus(), 0); }
  };
  return (
    <div ref={barRef} role="tablist" aria-label="Database sections" onKeyDown={onKey} title="Scroll here to step through tabs" className="noscrollbar relative flex gap-0.5 overflow-x-auto min-w-0 flex-1"
      style={{ WebkitMaskImage: 'linear-gradient(90deg, #000 calc(100% - 32px), transparent)', maskImage: 'linear-gradient(90deg, #000 calc(100% - 32px), transparent)' }}>
      {tabs.map((t) => { const on = t.id === sel; return (
        <button key={t.id} ref={(el) => { btns.current[t.id] = el; }} role="tab" aria-selected={on} tabIndex={on ? 0 : -1} onClick={() => onPick(t.id)}
          className="tab focusable relative shrink-0 px-3 h-11 text-[13px] font-medium rounded-t-md" style={{ color: on ? c.textPrimary : c.textTertiary }}>{t.label}</button>); })}
      {ind && <span aria-hidden="true" className="absolute bottom-0 rounded-full pointer-events-none" style={{ height: 2, left: ind.left + 8, width: Math.max(0, ind.width - 16), backgroundColor: c.signal, boxShadow: `0 0 12px ${hexToRgba(c.signal, 0.55)}`, transition: 'left 240ms cubic-bezier(.2,.8,.2,1), width 240ms cubic-bezier(.2,.8,.2,1)' }} />}
    </div>
  );
}
function DatabaseDetail({ db, tab, setTab, c, scope = 'root', scrollRef, viewSearch, canRun = false, canAdmin = false, onRegistryChanged, tick = 0, onNavigate }) {
  const toast = useToast();
  const isPdb = scope === 'pdb';
  const dbId = isPdb ? db.parentDbId : db.id;      // a PDB is read through its CDB's agent
  const pdbId = isPdb ? db.id : null;
  const pausedRef = useRef(false);
  const d = useDbDetail(dbId, tab, tick, pdbId, pausedRef);

  const live = d;
  const info = (live && live.state.data && live.state.data.db_id != null) ? live.state.data : null;   // CUR_DB_STATUS row (telemetry)
  const pdbCur = live.pdbCur.list;
  const pdbList = (pdbCur || []).filter((x) => !x.is_seed);
  const pdbRow = isPdb ? pdbList.find((x) => String(x.name).toUpperCase() === String(db.name).toUpperCase()) : null;
  const instState = String((info && info.instance_status) || '').toUpperCase();
  const dbDown = isDownState(instState);
  const pdbClosed = isPdb && !dbDown && !!pdbRow && !String(pdbRow.open_mode || '').toUpperCase().startsWith('READ');
  const role = (info && info.db_role) || db.role || '';
  const standby = /STANDBY/i.test(role);
  const readable = String((info && info.open_mode) || '').toUpperCase().startsWith('READ');
  const mountedStandby = !isPdb && standby && !readable && /^MOUNTED$/i.test(String((info && (info.open_mode || info.instance_status)) || ''));   // 26c: a recovering physical standby — healthy, fixed views only
  const dgHidden = !!info && info.dg_configured === false && !standby && !isPdb;                                                                // 26c: only an explicit "not configured" hides the tab
  const isAtp = !isPdb && db.dbType === 'ATP';       // reached by the hub through a wallet: no OS, no agent, no instance lifecycle
  const mapOk = !isAtp && !dbDown && !pdbClosed && !mountedStandby;                           // 27B: the dictionary must be readable (bequeath, open database)
  const isCdb = !isPdb && (info && info.is_cdb != null ? info.is_cdb : /^cdb$/i.test(db.cdbMode || ''));
  pausedRef.current = dbDown || pdbClosed;

  // Intelligent tab set: only what makes sense for THIS kind of database in THIS state.
  //  PDB        -> data views (no instance-level things)
  //  CDB root   -> instance views + PDBs (objects/fragmentation live in the PDBs, the root only holds Oracle's own objects)
  //  non-CDB    -> everything
  //  standby    -> no fragmentation/objects (identical to the primary); sessions/tablespaces/users only when it is open read-only
  //  down       -> a single status panel instead of a row of empty tabs
  const T = (id, label) => ({ id, label });
  let tabs;
  if (dbDown || pdbClosed) tabs = [T('health', 'Status')];
  else if (isAtp) tabs = [T('health', 'Health'), ...(isCdb ? [T('pdbs', `PDBs${pdbList.length ? ' (' + pdbList.length + ')' : ''}`)] : []), T('tablespaces', 'Tablespaces'), T('sessions', 'Sessions'), T('objects', 'Objects'), T('users', 'Users'), T('fragmentation', 'Fragmentation'), T('resources', 'Resources'), T('analysis', 'Analysis'), T('backups', 'Backups')];
  else if (isPdb) tabs = [T('health', 'Health'), T('tablespaces', 'Tablespaces'), T('sessions', 'Sessions'), T('objects', 'Objects'), T('users', 'Users'), T('fragmentation', 'Fragmentation'), T('privileges', 'Privileges'), T('backups', 'Backups'), T('downtime', 'Downtime')];
  else if (mountedStandby) tabs = [T('dataguard', 'Data Guard'), T('status', 'Status'), T('instance', 'Instance'), T('parameters', 'Parameters')];
  else if (standby) tabs = [T('health', 'Health'), ...(readable ? [T('tablespaces', 'Tablespaces'), T('sessions', 'Sessions'), T('users', 'Users')] : []), T('dataguard', 'Data Guard'), ...(readable ? [T('archivelog', 'Archivelog'), T('redo', 'Redo')] : []), T('backups', 'Backups'), T('privileges', 'Privileges'), T('instance', 'Instance'), T('parameters', 'Parameters'), T('alertlog', 'Alert log')];
  else if (isCdb) tabs = [T('health', 'Health'), T('pdbs', `PDBs${pdbList.length ? ' (' + pdbList.length + ')' : ''}`), T('tablespaces', 'Tablespaces'), T('sessions', 'Sessions'), T('users', 'Users'), T('dataguard', 'Data Guard'), T('archivelog', 'Archivelog'), T('redo', 'Redo'), T('backups', 'Backups'), T('privileges', 'Privileges'), T('instance', 'Instance'), T('parameters', 'Parameters'), T('alertlog', 'Alert log'), T('downtime', 'Downtime')];
  else tabs = [T('health', 'Health'), T('tablespaces', 'Tablespaces'), T('sessions', 'Sessions'), T('objects', 'Objects'), T('users', 'Users'), T('fragmentation', 'Fragmentation'), T('dataguard', 'Data Guard'), T('archivelog', 'Archivelog'), T('redo', 'Redo'), T('backups', 'Backups'), T('privileges', 'Privileges'), T('instance', 'Instance'), T('parameters', 'Parameters'), T('alertlog', 'Alert log'), T('downtime', 'Downtime')];
  if (dgHidden) tabs = tabs.filter((t) => t.id !== 'dataguard');
  const selTab = tabs.find((t) => t.id === tab) ? tab : tabs[0].id;           // the tab the user picked (drives the tab bar)
  const unavail = d.unav(selTab);                                              // 26c: that tab's read reported not_open / no_credential
  const activeTab = unavail ? '__unavailable' : selTab;                        // what renders: the calm card instead of the tab
  // the hook loads the reads of `tab`; when the effective tab differs (a mounted standby has no Health tab; Data Guard may be hidden) follow it
  useEffect(() => { if ((mountedStandby || dgHidden) && tab !== selTab) setTab(selTab); }, [mountedStandby, dgHidden, tab, selTab]);   // eslint-disable-line react-hooks/exhaustive-deps

  // magnetic wheel-scroll tab select (kept from v5)
  const [mapFocus, setMapFocus] = useState(null);                                              // 27B: the open relation Map (a focus descriptor) or null
  const tabBarRef = useRef(null);
  const wheelAccum = useRef(0);
  const wheelLocked = useRef(false);
  useEffect(() => {
    const el = tabBarRef.current;
    if (!el) return;
    function onWheel(e) {
      const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(delta) < 1) return;
      e.preventDefault();
      if (wheelLocked.current) return;
      wheelAccum.current += delta;
      if (Math.abs(wheelAccum.current) > 55) {
        const dir = wheelAccum.current > 0 ? 1 : -1;
        wheelAccum.current = 0;
        const idx = tabs.findIndex((t) => t.id === selTab);
        const next = tabs[Math.min(tabs.length - 1, Math.max(0, idx + dir))];
        if (next && next.id !== activeTab) {
          setTab(next.id); wheelLocked.current = true;
          setTimeout(() => { wheelLocked.current = false; }, 260);
        }
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [tabs, activeTab, setTab]);

  const v = (x) => (x == null || x === '' ? '—' : x);
  const sizeTxt = (g) => (g != null ? fmtNum(g, 2) + ' GB' : '—');
  const chips = !info ? [{ l: 'Telemetry', v: 'not received yet' }, { l: 'Host', v: v(db.hostname) }]
    : isPdb
      ? [{ l: 'PDB status', v: pdbRow ? v(pdbRow.open_mode) : (dbDown ? 'unknown (CDB down)' : '—') }, { l: 'Restricted', v: pdbRow ? v(pdbRow.restricted) : '—' }, { l: 'Open since', v: pdbRow && pdbRow.open_since ? fmtSince(pdbRow.open_since) : '—' }, { l: 'PDB size', v: sizeTxt(pdbRow && pdbRow.size_gb) },
         { l: 'CDB', v: v(db.parentDb) }, { l: 'CDB status', v: v(info.instance_status) }, { l: 'CDB uptime', v: v(info.uptime) }, { l: 'Log mode', v: v(info.log_mode) }, { l: 'Version', v: v(info.db_version || db.version) }, { l: 'Role', v: v(role) }, { l: 'Host', v: v(info.host_name || db.hostname) }]
      : [{ l: 'Status', v: v(info.instance_status) }, { l: 'Open mode', v: v(info.open_mode) }, { l: 'Log mode', v: v(info.log_mode) }, { l: 'Uptime', v: v(info.uptime) }, { l: 'Version', v: v(info.db_version || db.version) },
         { l: 'Type', v: isAtp ? 'ATP' : isCdb ? 'CDB' : 'Non-CDB' }, ...(isAtp ? [{ l: 'Access', v: 'hub → ATP (wallet)' }] : []), ...(isCdb ? [{ l: 'PDBs', v: String(pdbList.length) }] : []), { l: 'Role', v: v(role) }, { l: 'Total size', v: sizeTxt(info.db_size_gb) }, { l: 'Host', v: v(info.host_name || db.hostname) }, ...(info.db_unique_name && info.db_unique_name.toUpperCase() !== String(db.name).toUpperCase() ? [{ l: 'Unique name', v: info.db_unique_name }] : [])];
  const health = dbDown ? 'crit' : pdbClosed ? 'warn' : info ? dbHealth(info) : 'unknown';
  const known = new Set(((db.pdbs) || []).map((x) => String(x.name).toUpperCase()));
  const unregistered = !isPdb && canAdmin ? pdbList.filter((x) => !known.has(String(x.name).toUpperCase()) && !x.registered_id) : [];
  const ctxLines = [['Database', isPdb ? `${db.name} (PDB of ${db.parentDb})` : db.name], ['Type', isPdb ? 'PDB' : isAtp ? 'ATP' : isCdb ? 'CDB' : 'Non-CDB'], ['Host', v(db.hostname)], ['Environment', v(db.environment)], ['Role', v(role)], ['Version', v((info && info.db_version) || db.version)], ['Section', (tabs.find((t) => t.id === activeTab) || {}).label || '']];

  return (
    <ExportCtx.Provider value={{ lines: ctxLines }}>
    <div className="flex flex-col gap-5">
      <DbHero c={c} db={db} info={info} health={health} chips={chips} kind={isPdb ? 'PDB' : isAtp ? 'ATP' : isCdb ? 'CDB' : info ? 'NON-CDB' : '…'} role={!isPdb && role ? String(role).toUpperCase() : null} standby={standby} env={db.environment} parent={isPdb ? db.parentDb : null}
        onMap={mapOk ? () => setMapFocus({ mode: 'database', pdbId: isPdb ? pdbId : null, label: db.name }) : null} mapTitle={isPdb ? 'Show this PDB\'s relations' : 'Show this database\'s relations'} />

      {unregistered.length > 0 && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-md text-xs" style={{ backgroundColor: hexToRgba(c.signal, 0.1), color: c.textPrimary, border: `1px solid ${hexToRgba(c.signal, 0.3)}` }}>
          <span>{unregistered.length} pluggable database{unregistered.length > 1 ? 's' : ''} found that {unregistered.length > 1 ? 'are' : 'is'} not in the tree yet: <span className="mono">{unregistered.map((x) => x.name).join(', ')}</span></span>
          <button onClick={async () => { try { const r = await api('/api/registry/databases/' + dbId + '/sync-pdbs', { method: 'POST' }); if (onRegistryChanged) await onRegistryChanged(); toast.ok(r.added && r.added.length ? 'Added to tree: ' + r.added.join(', ') : 'Nothing new to add'); } catch (e) { toast.err(e.message); } }} className="focusable px-3 py-1 rounded-md shrink-0" style={{ backgroundColor: c.signal, color: c.onSignal }}>Add to tree</button>
        </div>
      )}

      {!isPdb && !dbDown && info && String(info.status_detail || '').startsWith('[config]') && (
        <SidGapBanner c={c} db={db} dbId={dbId} text={String(info.status_detail).slice(9)} canAdmin={canAdmin} onSaved={async () => { if (onRegistryChanged) await onRegistryChanged(); live.reload(); }} />)}

      {(dbDown || (pdbClosed)) && info && (pdbClosed
        ? <div className="rounded-xl p-6 fade-up" style={{ backgroundColor: hexToRgba(c.warn, 0.08), border: `1px solid ${hexToRgba(c.warn, 0.4)}` }}><p className="text-[11px] font-semibold tracking-widest uppercase" style={{ color: c.warn }}>PDB not open</p><h2 className="text-lg font-semibold mt-1">{db.name} is {pdbRow.open_mode}</h2><p className="text-sm mt-2" style={{ color: c.textSecondary }}>A closed PDB has no readable sessions, tablespaces or objects. Open it with <span className="mono">ALTER PLUGGABLE DATABASE {db.name} OPEN;</span> from the CDB. (A dashboard action for this is planned.)</p></div>
        : <DbDownPanel c={c} db={isPdb ? { ...db, name: db.name } : db} info={info} canRun={canRun} isPdbCtx={isPdb} isAtp={isAtp} onDone={() => live.reload()} />)}

      {!(dbDown || pdbClosed) && (<div className="sticky top-0 z-10 -mx-6 px-6 flex items-end justify-between gap-3" style={{ backgroundColor: c.void, borderBottom: `1px solid ${c.hairline}` }}>
        <TabStrip c={c} tabs={tabs} sel={selTab} onPick={setTab} barRef={tabBarRef} />
        <div className="pb-3 shrink-0"><RefreshBadge c={c} meta={d.meta(selTab)} /></div>
      </div>)}


      {activeTab === 'pdbs' && !dbDown && <PdbsTab c={c} pdbs={pdbCur} loading={live.pdbCur.loading} cdbSizeGb={info ? info.db_size_gb : null} onOpenPdb={(id) => onNavigate && onNavigate(`pdb-${id}`)} onMap={mapOk ? ((p) => setMapFocus({ mode: 'database', pdbId: p.registered_id, label: p.name })) : null} />}

      {mapFocus && <RelationMapModal c={c} dbId={dbId} start={mapFocus} pdbs={(db && db.pdbs) || []} onClose={() => setMapFocus(null)} />}
      {activeTab === 'status' && mountedStandby && <StandbyMountedCard c={c} info={info} />}
      {activeTab === '__unavailable' && <UnavailableCard c={c} u={unavail} tabLabel={(tabs.find((t) => t.id === selTab) || {}).label} onRetry={() => live.reload()} />}
      {activeTab === 'health' && !dbDown && !pdbClosed && !mountedStandby && (
        <HealthTab c={c} onMap={mapOk ? ((o, n) => setMapFocus({ mode: 'object', owner: o, object: n, pdbId: pdbId || null, label: o + '.' + n })) : null} onRefresh={() => live && live.reload()} data={live ? live.health.data : null} loading={live ? live.health.loading : true} error={live ? live.health.error : null} />
      )}

      {activeTab === 'tablespaces' && (
        <TablespacesTab c={c} dbId={dbId} onMap={mapOk ? ((t) => setMapFocus({ mode: 'tablespace', tablespace: t.ts_name, pdbId: pdbId || null, label: t.ts_name })) : null} noCapacity={isPdb} tick={tick} onRefresh={() => live && live.reload()} data={live ? live.tsl.data : null} loading={live ? live.tsl.loading : true} error={live ? live.tsl.error : null} />
      )}

      {activeTab === 'sessions' && (
        <SessionsTabLive c={c} dbId={dbId} dbName={db.name} env={db.environment} canRun={canRun} pdbId={pdbId} onRefresh={() => live && live.reload()} data={live ? live.sess.data : null} loading={live ? live.sess.loading : true} error={live ? live.sess.error : null} />
      )}

      {activeTab === 'objects' && <ObjectsTabLive c={c} onMap={mapOk ? ((o) => setMapFocus({ mode: 'object', owner: o.owner, object: o.object_name, pdbId: pdbId || null, label: o.owner + '.' + o.object_name })) : null} onRefresh={() => live && live.reload()} data={live ? live.objs.data : null} loading={live ? live.objs.loading : true} error={live ? live.objs.error : null} />}

      {activeTab === 'users' && <DbUsersTabLive c={c} onMap={mapOk ? ((u) => setMapFocus({ mode: 'principal', principal: u.username, pdbId: pdbId || null, label: u.username })) : null} onRefresh={() => live && live.reload()} data={live ? live.users.data : null} profiles={live ? live.profs.data : null} loading={live ? live.users.loading : true} error={live ? live.users.error : null} />}

      {activeTab === 'fragmentation' && <FragTabLive c={c} onMap={mapOk ? ((o, n) => setMapFocus({ mode: 'object', owner: o, object: n, pdbId: pdbId || null, label: o + '.' + n })) : null} data={live ? live.frag.data : null} loading={live ? live.frag.loading : true} error={live ? live.frag.error : null} />}

      {activeTab === 'dataguard' && (!isPdb && <DataGuardTabLive c={c} dbId={dbId} env={db.environment} onRefresh={() => live && live.reload()} data={live ? live.dg.data : null} loading={live ? live.dg.loading : true} error={live ? live.dg.error : null} />)}

      {activeTab === 'archivelog' && !isPdb && !isAtp && <ArchivelogTab c={c} dbId={dbId} dbName={db.name} env={db.environment} canRun={canRun} onRefresh={() => live && live.reload()} onChanged={() => live && live.reload()} data={live ? live.arch.data : null} loading={live ? live.arch.loading : true} error={live ? live.arch.error : null} />}

      {activeTab === 'redo' && !isPdb && !isAtp && <RedoTab c={c} dbId={dbId} dbName={db.name} env={db.environment} canRun={canRun} onRefresh={() => live && live.reload()} onChanged={() => live && live.reload()} data={live ? live.redo.data : null} loading={live ? live.redo.loading : true} error={live ? live.redo.error : null} />}

      {(activeTab === 'resources' || activeTab === 'analysis') && isAtp && <AtpPackView key={activeTab + dbId} c={c} dbId={dbId} pack={activeTab} />}
      {activeTab === 'backups' && isAtp && <BucketView c={c} dbId={dbId} embedded />}
      {activeTab === 'backups' && !isAtp && <BackupsTab c={c} live={live} dbId={dbId} pdbId={pdbId} isPdb={isPdb} canRun={canRun} onRefresh={() => live && live.reload()} />}
      {activeTab === 'privileges' && !isAtp && <PrivilegesTab c={c} dbId={dbId} pdbId={pdbId} />}
      {activeTab === 'instance' && !isPdb && !isAtp && <InstanceTab c={c} onRefresh={() => live && live.reload()} data={live ? live.inst.data : null} loading={live ? live.inst.loading : true} error={live ? live.inst.error : null} />}
      {activeTab === 'parameters' && !isPdb && !isAtp && <ParametersTab c={c} onRefresh={() => live && live.reload()} data={live ? live.prm.data : null} loading={live ? live.prm.loading : true} error={live ? live.prm.error : null} />}

      {activeTab === 'alertlog' && !isPdb && !isAtp && <AlertLogTab c={c} dbId={dbId} dbName={db.name} canRun={canRun} />}
      {activeTab === 'downtime' && !isAtp && !standby && <DowntimeTab c={c} dbId={dbId} pdbId={pdbId} />}
    </div>
    </ExportCtx.Provider>
  );
}


// ---------------- cron helpers (ported from the old live page, with fixes) ----------------
const CRON_DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const CRON_MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const CRON_MACROS = { '@reboot': 'At system reboot', '@yearly': 'Once a year (Jan 1, 00:00)', '@annually': 'Once a year (Jan 1, 00:00)', '@monthly': 'Monthly (1st, 00:00)', '@weekly': 'Weekly (Sun 00:00)', '@daily': 'Daily at 00:00', '@midnight': 'Daily at 00:00', '@hourly': 'Hourly (at minute 0)' };
const cronTime = (h, m) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
const CRON_NAME_DOW = ['SUN','MON','TUE','WED','THU','FRI','SAT'];
const CRON_NAME_MON = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
// critical = backups / exports / DB availability jobs: toggling or removing them needs a harder confirm
const CRIT_PATTERN = /rman|expdp|impdp|backup|restore|archivelog|dbavail|db_avail/i;

function cronNum(tok, names, offset) {
  const u = String(tok).toUpperCase();
  const i = names ? names.indexOf(u.slice(0, 3)) : -1;
  return i >= 0 ? i + offset : parseInt(tok, 10);
}
// Expand one field into the list of values it matches. min..max inclusive; dow 7 == 0.
function cronExpand(field, min, max, names, offset, isDow) {
  const out = new Set();
  for (const part of String(field).split(',')) {
    let step = 1, body = part;
    const sl = part.indexOf('/');
    if (sl > -1) { body = part.slice(0, sl); step = parseInt(part.slice(sl + 1), 10) || 1; }
    let lo, hi;
    if (body === '*' || body === '') { lo = min; hi = max; }
    else if (body.includes('-')) { const [a, b] = body.split('-'); lo = cronNum(a, names, offset); hi = cronNum(b, names, offset); }
    else { lo = cronNum(body, names, offset); hi = sl > -1 ? max : lo; }
    if (Number.isNaN(lo) || Number.isNaN(hi)) throw new Error('bad field');
    for (let n = lo; n <= hi; n += step) out.add(isDow ? n % 7 : n);
  }
  return [...out].sort((a, b) => a - b);
}
function cronRanges(nums) {
  if (!nums.length) return '';
  const ch = []; let s = nums[0], p = nums[0];
  for (let i = 1; i < nums.length; i++) { if (nums[i] === p + 1) p = nums[i]; else { ch.push([s, p]); s = p = nums[i]; } }
  ch.push([s, p]);
  return ch.map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(', ');
}
const cronStep = (f) => { const m = String(f).match(/^\*\/(\d+)$/); return m ? +m[1] : null; };

// [min, hour, dom, mon, dow] (strings) or a single '@macro' -> plain English
function cronHuman(fields) {
  if (fields.length === 1) return CRON_MACROS[fields[0].toLowerCase()] || fields[0];
  const [min, hour, dom, mon, dow] = fields;
  const mins = cronExpand(min, 0, 59), hours = cronExpand(hour, 0, 23);
  const doms = cronExpand(dom, 1, 31), mons = cronExpand(mon, 1, 12, CRON_NAME_MON, 1), dows = cronExpand(dow, 0, 7, CRON_NAME_DOW, 0, true);
  const allM = mins.length === 60, allH = hours.length === 24;
  const times = hours.flatMap((h) => mins.map((m) => cronTime(h, m)));
  const hstep = cronStep(hour), mstep = cronStep(min);
  let time;
  if (allM && allH) time = 'Every minute';
  else if (allM) time = hstep ? `Every minute, every ${hstep} hours` : `Every minute during hour ${cronRanges(hours)}`;
  else if (allH) {
    if (mstep) time = mstep >= 60 ? `Every ${Math.round(mstep / 60)} hours` : `Every ${mstep} minute${mstep > 1 ? 's' : ''}`;
    else time = `At minute ${cronRanges(mins)} of every hour`;
  } else if (hstep && mins.length === 1) time = `At minute ${mins[0]} every ${hstep} hours`;
  else time = times.length === 1 ? `At ${times[0]}` : `At ${times.slice(0, 6).join(', ')}${times.length > 6 ? ` (+${times.length - 6} more)` : ''}`;
  const q = [];
  if (dows.length !== 7) q.push('on ' + dows.map((n) => CRON_DOW[n]).join(', '));
  if (dom !== '*') q.push(`on day ${cronRanges(doms)} of the month`);
  if (mon !== '*') q.push('in ' + mons.map((n) => CRON_MON[n - 1]).join(', '));
  return (time + (q.length ? ' ' + q.join(' ') : '')).trim();
}

// One crontab line -> {kind:'job'|'other', enabled, fields, cmd, target} (target = canonical text sent to the agent)
const CRON_TOK = /^(\*|[0-9A-Za-z]+(-[0-9A-Za-z]+)?)(\/\d+)?(,(\*|[0-9A-Za-z]+(-[0-9A-Za-z]+)?)(\/\d+)?)*$/;
function cronParse(entry) {
  const raw = String(entry.line || '').trim();
  const enabled = entry.enabled !== false;
  const parts = raw.split(/\s+/);
  if (parts[0] && parts[0].startsWith('@') && CRON_MACROS[parts[0].toLowerCase()] && parts.length >= 2)
    return { kind: 'job', enabled, fields: [parts[0]], cmd: parts.slice(1).join(' '), target: raw };
  if (parts.length >= 6 && parts.slice(0, 5).every((f) => CRON_TOK.test(f) && /[0-9*A-Za-z]/.test(f))) {
    // a field list must contain a digit/star/day-name; the command should look like a path
    const cmd = parts.slice(5).join(' ');
    if (enabled || cmd.includes('/')) return { kind: 'job', enabled, fields: parts.slice(0, 5), cmd, target: parts.slice(0, 5).join(' ') + ' ' + cmd };
  }
  return { kind: 'other', enabled, raw };
}

// Extra confirmation for PRODUCTION targets (decision 2026-10-25: same functionality everywhere, a deliberate human step on PROD).
function ProdAck({ c, checked, onChange, what }) {
  return (
    <label className="flex items-start gap-2 text-xs px-3 py-2 rounded-md cursor-pointer" style={{ backgroundColor: hexToRgba(c.crit, 0.08), border: `1px solid ${hexToRgba(c.crit, 0.35)}`, color: c.textPrimary }}>
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} style={{ accentColor: c.crit, marginTop: 2 }} />
      <span><span className="font-semibold" style={{ color: c.crit }}>PRODUCTION.</span> I understand {what || 'this change'} takes effect immediately on a live system and I have checked it.</span>
    </label>);
}
function ConfirmDialog({ c, open, title, message, confirmLabel = 'Confirm', danger = true, busy, onConfirm, onCancel, prod = null }) {
  const [ack, setAck] = useState(false); const [typed, setTyped] = useState('');
  useEffect(() => { if (open) { setAck(false); setTyped(''); } }, [open]);
  const okProd = !prod || (ack && typed.trim().toUpperCase() === String(prod).toUpperCase());
  return (
    <Modal open={open} onClose={busy ? () => {} : onCancel} title={title} c={c} width={460}>
      <div className="p-5 flex flex-col gap-4">
        <p className="text-xs" style={{ color: c.textSecondary, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{message}</p>
        {prod && (<>
          <ProdAck c={c} checked={ack} onChange={setAck} />
          <Field c={c} label={`Type ${prod} to confirm`}><input value={typed} onChange={(e) => setTyped(e.target.value)} className="text-sm px-3 py-1.5 rounded-md w-full mono" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }} /></Field>
        </>)}
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} disabled={busy} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textSecondary }}>Cancel</button>
          <button onClick={onConfirm} disabled={busy || !okProd} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: danger ? c.crit : c.signal, color: c.onSignal, opacity: busy || !okProd ? 0.5 : 1 }}>{busy ? 'Working…' : confirmLabel}</button>
        </div>
      </div>
    </Modal>
  );
}

// The script behind a cron line: shown in a modal with a header (what/where/how big), the content, and buttons below.
function CronScriptModal({ c, server, line, onClose }) {
  const [state, setState] = useState({ loading: true, err: '', data: null }); const [idx, setIdx] = useState(0); const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true; setState({ loading: true, err: '', data: null }); setIdx(0);
    if (line) api('/api/servers/' + server.id + '/cron/script?line=' + encodeURIComponent(line)).then((d) => live && setState({ loading: false, err: '', data: d })).catch((e) => live && setState({ loading: false, err: e.message, data: null }));
    return () => { live = false; };
  }, [line, server && server.id]);
  const files = (state.data && state.data.files) || []; const f = files[idx];
  async function copy() { if (f && (await copyText(f.content))) { setCopied(true); setTimeout(() => setCopied(false), 1200); } }
  function download() { if (!f) return; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([f.content], { type: 'text/plain' })); a.download = (f.path.split('/').pop() || 'script.txt'); document.body.appendChild(a); a.click(); a.remove(); }
  const btn = { backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` };
  return (
    <Modal open={!!line} onClose={onClose} title={'Script — ' + (server ? server.hostname : '')} c={c} width={820}>
      <div className="p-5 flex flex-col gap-3">
        <p className="mono text-xs px-3 py-2 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, wordBreak: 'break-all' }}>{line}</p>
        {state.loading && <p className="text-sm py-6 text-center" style={{ color: c.textTertiary }}>Reading the script through the agent…</p>}
        {state.err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{state.err}</div>}
        {state.data && files.length === 0 && <p className="text-sm py-4" style={{ color: c.textSecondary }}>This job does not run a readable script file{(state.data.skipped || []).length ? ' — ' : '.'}{(state.data.skipped || []).map((x) => x.token + ' (' + x.reason + ')').join('; ')}</p>}
        {files.length > 1 && <div className="flex gap-1 flex-wrap">{files.map((x, i) => <Chip key={x.path} c={c} active={i === idx} onClick={() => setIdx(i)}>{x.path.split('/').pop()}</Chip>)}</div>}
        {f && (<>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs" style={{ color: c.textTertiary }}>
            <span className="mono" style={{ color: c.textPrimary, wordBreak: 'break-all' }}>{f.path}</span><span>{fmtNum(f.size, 0)} bytes</span><span>{f.lines} lines</span><span>modified {f.mtime}</span>
            {f.redacted > 0 && <span style={{ color: c.warn }}>{f.redacted} secret value{f.redacted > 1 ? 's' : ''} masked</span>}
            {f.truncated && <span style={{ color: c.warn }}>showing first 200 KB only</span>}
          </div>
          <pre className="text-xs mono p-3 rounded-md" style={{ backgroundColor: c.void, color: c.textSecondary, maxHeight: 420, overflow: 'auto', whiteSpace: 'pre', border: `1px solid ${c.hairline}` }}>{f.content.split('\n').map((l, i) => <div key={i}><span style={{ color: c.textTertiary, display: 'inline-block', width: 36, textAlign: 'right', marginRight: 12, userSelect: 'none' }}>{i + 1}</span>{l}</div>)}</pre>
        </>)}
        {state.data && (state.data.skipped || []).length > 0 && files.length > 0 && <p className="text-[11px]" style={{ color: c.textTertiary }}>Not shown: {(state.data.skipped || []).map((x) => x.token + ' (' + x.reason + ')').join('; ')}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={copy} disabled={!f} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ ...btn, opacity: f ? 1 : 0.5 }}><Copy size={12} />{copied ? 'Copied' : 'Copy'}</button>
          <button onClick={download} disabled={!f} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ ...btn, opacity: f ? 1 : 0.5 }}><Download size={12} />Download</button>
          <button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>Close</button>
        </div>
      </div>
    </Modal>
  );
}
// ===========================================================================
// ATP OBJECT-STORAGE BUCKET BROWSER (Batch 30 → rebuilt as a set-aware browser in Batch 31b / F-2c).
// The backups of the ATP-hosted databases live in OCI Object Storage buckets. The hub lists EVERY active bucket in one read
// (GET /api/atp/bucket-objects/all → DBMS_CLOUD.LIST_OBJECTS, metadata only, a SELECT). This view parses the object NAMES into backup
// SETS — one run = one 2nd-level folder, the files inside are its pieces — and shows cards, filters, an accordion table (set row →
// its pieces) and a selection bar. Nothing here can write, download, delete or restore an object; "Export CSV" only saves the listed
// metadata of the selected rows. Auto-refreshes every BUCKET_REFRESH_MS while the browser tab is visible, never two reads at once.
// An empty / "pending grants" answer is a valid state, not an error. The browser sends IDs only.
// Naming model (ATP-BUCKET-PATTERNS.md):  <SCHEDULE>_<DB>_<DD_MM_YYYY>/<DB>_<TYPE>_<MonDDYYYY>/<file>
// ===========================================================================
const BUCKET_KIND_NOTE = {
  privilege: 'Pending grants — the ATP user cannot run DBMS_CLOUD.LIST_OBJECTS yet. This view fills in by itself once EXECUTE on DBMS_CLOUD is granted.',
  credential: 'Object Storage rejected the credential used for this bucket.',
  not_found: 'The bucket (or its location) was not found.',
  network: 'The database could not reach Object Storage.',
};
function fmtBytes(b) {
  const n = Number(b); if (!Number.isFinite(n) || n <= 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0, v = n; while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return (i === 0 ? String(v) : v.toFixed(v >= 100 ? 0 : 2)) + ' ' + u[i];
}

// ---- bucket-parser:start — pure helpers (no React, no DOM). Unit-tested by slicing this block out of the file. ----
const BK_SCHED = ['Daily', 'Weekly', 'Halfyearly', 'Yearly'];
const BK_INTERVAL_D = { Daily: 1, Weekly: 7, Halfyearly: 183, Yearly: 366 };   // normal gap between two runs of a schedule
const BK_GRACE_D = { Daily: 1, Weekly: 2, Halfyearly: 30, Yearly: 45 };       // lateness allowed before the newest run counts as stale
const BK_TYPES = { full_dump: 'DataPump full', nodata: 'DataPump no-data', additional: 'DataPump additional', rman_full: 'RMAN full', rman_incr: 'RMAN incremental', trace: 'RMAN trace', config: 'Config files', other: 'Other' };
const BK_DATAPUMP = new Set(['full_dump', 'nodata', 'additional']);
const BK_AUX = new Set(['trace', 'config']);
const BK_MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const BK_PIECE_EXT = /\.(dmp|tar\.gz|tgz|gz|zip)$/i;
function _bkIso(y, m, d) {
  y = Number(y); m = Number(m); d = Number(d);
  if (!(y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const t = new Date(Date.UTC(y, m - 1, d)); if (t.getUTCMonth() !== m - 1) return null;     // rejects 31_02_2026
  return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}
// "21_11_2026" (top folder) -> "2026-11-21"
function bkDateDmy(s) { const m = /(?:^|_)(\d{1,2})_(\d{1,2})_(\d{4})(?=$|_)/.exec(String(s || '')); return m ? _bkIso(m[3], m[2], m[1]) : null; }
// "Nov212026" (2nd folder / leaf) -> "2026-11-21"; the first valid MonDDYYYY in the string wins
function bkDateMon(s) {
  const re = /([A-Za-z]{3})(\d{1,2})(\d{4})/g; const str = String(s || ''); let m;
  while ((m = re.exec(str))) { const mo = BK_MON[m[1].toLowerCase()]; const iso = mo ? _bkIso(m[3], mo, m[2]) : null; if (iso) return iso; }
  return null;
}
function bkType(s) {
  const t = String(s || '').toLowerCase();
  if (t.includes('rmantrace')) return 'trace';
  if (t.includes('config_files')) return 'config';
  if (t.includes('full_dump')) return 'full_dump';
  if (t.includes('nodata')) return 'nodata';
  if (t.includes('additional')) return 'additional';
  if (t.includes('rman')) return /incr/.test(t) ? 'rman_incr' : 'rman_full';
  return null;
}
// parseBucketPath(objectName, bucket) -> { schedule, db, date (YYYY-MM-DD), type, kind (piece|log|config|extra|folder|other), set, setKey, folder, file }
function parseBucketPath(name, bucket = null) {
  const raw = String(name || ''); const isFolder = raw.endsWith('/');
  const segs = raw.split('/').filter(Boolean); const file = segs.length ? segs[segs.length - 1] : raw;
  const out = { name: raw, bucket, file, isFolder, schedule: null, db: null, date: null, type: 'other', kind: isFolder ? 'folder' : 'other', set: null, setKey: null, folder: null };
  const m1 = segs.length ? /^(daily|weekly|halfyearly|yearly)_([a-z0-9]+)_(\d{1,2}_\d{1,2}_\d{4})$/i.exec(segs[0]) : null;
  if (!m1) {                                       // not a scheduled run: ATP_POC/, oci_upload*, fas_*, FAS_LOG* -> one "Other" group per top folder
    out.folder = segs.length > 1 ? segs[0] : '(bucket root)';
    out.setKey = isFolder ? null : 'other|' + (bucket || '') + '|' + out.folder;
    return out;
  }
  out.schedule = BK_SCHED.find((x) => x.toLowerCase() === m1[1].toLowerCase());
  out.db = m1[2].toLowerCase();
  const d1 = bkDateDmy(m1[3]);
  if (isFolder) { out.folder = segs.slice(0, 2).join('/'); out.date = (segs[1] && bkDateMon(segs[1])) || d1; out.type = (segs[1] && bkType(segs[1])) || 'other'; return out; }
  if (segs.length >= 3) {                          // the normal case: <schedule folder>/<run folder>/<file>
    out.folder = segs[0] + '/' + segs[1];
    out.type = bkType(segs[1]) || bkType(file) || 'other';
    out.date = bkDateMon(segs[1]) || bkDateMon(file) || d1;
    out.setKey = 'run|' + (bucket || '') + '|' + out.folder;
  } else {                                         // a file directly under the schedule folder: its own set per type
    out.folder = segs[0];
    out.type = bkType(file) || 'other';
    out.date = bkDateMon(file) || d1;
    out.setKey = 'run|' + (bucket || '') + '|' + out.folder + '|' + out.type;
  }
  const lf = file.toLowerCase();
  if (lf.endsWith('.log')) out.kind = 'log';
  else if (lf.includes('config_files')) out.kind = 'config';
  else {
    const n = /_(\d{1,3})\.(dmp|tar\.gz|tgz|gz|zip)$/i.exec(file);
    if (n) { out.kind = 'piece'; out.set = Number(n[1]); }
    else if (BK_PIECE_EXT.test(file)) out.kind = 'piece';
    else out.kind = 'extra';                       // ATP-native RMAN .BAK pieces, control files (ctl<DB>_c-…), anything else in the run
  }
  return out;
}
const bkWhen = (s) => s.latest || (s.date ? s.date + ' 00:00:00' : '');
function bkAgeDays(s, now) { const w = bkWhen(s); if (!w) return null; const t = new Date(w.replace(' ', 'T')).getTime(); return Number.isFinite(t) ? Math.max(0, (now - t) / 86400000) : null; }
const BK_KIND_ORDER = { piece: 0, extra: 1, config: 2, log: 3, other: 4 };
// groupIntoSets(objects [{name, bytes, created, modified, bucket}], now) -> sets, newest first
function groupIntoSets(objects, now = Date.now()) {
  const map = new Map();
  for (const o of objects || []) {
    const p = parseBucketPath(o.name, o.bucket);
    if (p.isFolder || !p.setKey) continue;
    let s = map.get(p.setKey);
    if (!s) { s = { key: p.setKey, bucket: p.bucket, folder: p.folder, schedule: p.schedule, db: p.db, type: p.type, date: p.date, files: [], size: 0, latest: null }; map.set(p.setKey, s); }
    const f = { name: o.name, file: p.file, bytes: Number(o.bytes) || 0, created: o.created || null, modified: o.modified || null, kind: p.kind, set: p.set };
    s.files.push(f); s.size += f.bytes;
    if (f.created && (!s.latest || f.created > s.latest)) s.latest = f.created;
    if (!s.date && p.date) s.date = p.date;
  }
  const sets = [...map.values()];
  const hi = (s) => s.files.reduce((m, f) => (f.kind === 'piece' && f.set != null ? Math.max(m, f.set) : m), 0);
  // DataPump splits into a FIXED number of pieces (e.g. _01…_04). Learn the usual count per DB+type from the data, so a run that is
  // missing its LAST piece (_01…_03 only) is still caught. RMAN piece counts grow with the database, so RMAN uses only its own highest number.
  const votes = new Map();
  for (const s of sets) {
    if (!BK_DATAPUMP.has(s.type)) continue; const h = hi(s); if (!h) continue;
    const k = s.db + '|' + s.type; const v = votes.get(k) || new Map(); v.set(h, (v.get(h) || 0) + 1); votes.set(k, v);
  }
  const usual = new Map();
  for (const [k, v] of votes) { let best = 0, n = -1; for (const [h, cnt] of v) if (cnt > n || (cnt === n && h > best)) { best = h; n = cnt; } usual.set(k, best); }
  for (const s of sets) {
    const pieces = s.files.filter((f) => f.kind === 'piece'); const logs = s.files.filter((f) => f.kind === 'log');
    const extras = s.files.filter((f) => f.kind === 'extra' || f.kind === 'config');
    const nums = new Set(pieces.filter((f) => f.set != null).map((f) => f.set));
    const h = hi(s); const learned = BK_DATAPUMP.has(s.type) ? (usual.get(s.db + '|' + s.type) || 0) : 0;
    const expected = h ? Math.max(h, learned) : pieces.length;
    const present = h ? nums.size : pieces.length;
    const missing = []; if (h) for (let i = 1; i <= expected; i++) if (!nums.has(i)) missing.push(i);
    const emptyPieces = pieces.filter((f) => f.bytes === 0).length;
    const emptyLog = logs.some((f) => f.bytes === 0);
    const noLog = BK_DATAPUMP.has(s.type) && logs.length === 0;
    const issues = []; let status;
    if (s.key.startsWith('other|') || BK_AUX.has(s.type) || s.type === 'other') status = 'other';
    else {
      if (!pieces.length && !extras.length) issues.push('no data pieces (log only)');
      if (missing.length) issues.push((missing.length > 1 ? 'missing pieces ' : 'missing piece ') + missing.join(', '));
      if (emptyPieces) issues.push(emptyPieces + (emptyPieces > 1 ? ' pieces are' : ' piece is') + ' 0 bytes');
      if (emptyLog) issues.push('the log is 0 bytes (possible failed or empty run)');
      if (noLog) issues.push('no .log file');
      status = (!pieces.length && !extras.length) || missing.length || emptyPieces ? 'incomplete' : emptyLog ? 'empty_log' : noLog ? 'no_log' : 'complete';
    }
    s.files.sort((a, b) => (BK_KIND_ORDER[a.kind] ?? 9) - (BK_KIND_ORDER[b.kind] ?? 9) || (a.set ?? 999) - (b.set ?? 999) || a.file.localeCompare(b.file));
    Object.assign(s, { pieces: pieces.length, present, expected, missing, logs: logs.length, extras: extras.length, emptyLog, noLog, issues, status, stale: false, newest: false, ageDays: null });
  }
  // Stale = the NEWEST run of an established cadence (db + schedule + type with >= 3 runs) is older than the schedule allows.
  // One-off / discontinued series (a couple of "Additional" runs) are not flagged forever.
  const groups = new Map();
  for (const s of sets) {
    if (s.status === 'other' || !s.schedule) continue;
    const k = s.db + '|' + s.schedule + '|' + s.type; const g = groups.get(k) || { n: 0, top: null };
    g.n++; if (!g.top || bkWhen(s) > bkWhen(g.top)) g.top = s; groups.set(k, g);
  }
  for (const g of groups.values()) {
    const s = g.top; s.newest = true; s.ageDays = bkAgeDays(s, now);
    const limit = BK_INTERVAL_D[s.schedule] + BK_GRACE_D[s.schedule];
    if (g.n >= 3 && s.ageDays != null && s.ageDays > limit) {
      s.stale = true; if (s.status === 'complete') s.status = 'stale';
      s.issues.push('newest ' + s.schedule.toLowerCase() + ' ' + (BK_TYPES[s.type] || s.type) + ' run is ' + Math.floor(s.ageDays) + ' days old (expected every ' + BK_INTERVAL_D[s.schedule] + 'd)');
    }
  }
  return sets.sort((a, b) => (bkWhen(a) < bkWhen(b) ? 1 : bkWhen(a) > bkWhen(b) ? -1 : 0));
}
// Coverage: schedule x DB -> newest scheduled run (any backup type) + a tone from its age.
function bucketCoverage(sets, now = Date.now()) {
  const dbs = [...new Set(sets.filter((s) => s.schedule && s.status !== 'other').map((s) => s.db))].sort();
  const cells = {};
  for (const sc of BK_SCHED) {
    cells[sc] = {};
    for (const db of dbs) {
      const top = sets.find((s) => s.schedule === sc && s.db === db && s.status !== 'other');   // sets are newest first
      if (!top) { cells[sc][db] = { tone: 'none', set: null, ageDays: null }; continue; }
      const age = bkAgeDays(top, now); const lim = BK_INTERVAL_D[sc] + BK_GRACE_D[sc];
      cells[sc][db] = { set: top, ageDays: age, tone: age == null ? 'none' : age <= lim ? 'ok' : age <= 2 * lim ? 'warn' : 'crit' };
    }
  }
  return { dbs, cells };
}
// CSV of the selected sets' METADATA (names/sizes/dates already on screen). Cells that a spreadsheet would run as a formula are quoted.
function bucketSetsCsv(sets) {
  const head = ['bucket', 'db', 'type', 'schedule', 'date', 'pieces_present', 'pieces_expected', 'missing_pieces', 'files', 'size_bytes', 'latest_piece_ist', 'status', 'issues', 'folder'];
  const esc = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = sets.map((s) => [s.bucket, s.db, BK_TYPES[s.type] || s.type, s.schedule, s.date, s.present, s.expected, s.missing.join(' '), s.files.length, s.size, s.latest, s.status, s.issues.join('; '), s.folder]);
  return [head, ...rows].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
}
// ---- bucket-parser:end ----

const BUCKET_REFRESH_MS = 15000;     // the batch-30 cadence (like the other live views); paused while the browser tab is hidden
const bkStatusMeta = (c) => ({
  complete: { label: 'Complete', color: c.ok, Icon: CheckCircle2 },
  incomplete: { label: 'Incomplete', color: c.crit, Icon: AlertTriangle },
  empty_log: { label: '0-byte log', color: c.warn, Icon: AlertTriangle },
  no_log: { label: 'No log', color: c.warn, Icon: AlertTriangle },
  stale: { label: 'Stale', color: c.warn, Icon: Clock },
  other: { label: 'Other', color: c.textTertiary, Icon: Circle },
});
const BK_STATUS_LABEL = { complete: 'Complete', incomplete: 'Incomplete', empty_log: '0-byte log', no_log: 'No log', stale: 'Stale', other: 'Other' };
const BK_TONE = (c, t) => (t === 'ok' ? c.ok : t === 'warn' ? c.warn : t === 'crit' ? c.crit : c.textTertiary);
function BkStatus({ c, s }) {
  const m = bkStatusMeta(c)[s.status] || bkStatusMeta(c).other; const I = m.Icon;
  return (
    <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded whitespace-nowrap" title={s.issues.join(' · ') || m.label} style={{ backgroundColor: hexToRgba(m.color, 0.12), color: m.color }}>
      <I size={11} />{m.label}{s.stale && s.status !== 'stale' && <Clock size={11} style={{ marginLeft: 2 }} />}
    </span>
  );
}
function BkPieces({ c, s }) {
  const rows = [...s.files];
  for (const n of s.missing) rows.push({ name: 'missing-' + n, file: `piece ${n} of ${s.expected} — not in the bucket`, missing: true, set: n, kind: 'piece', bytes: null });
  rows.sort((a, b) => (BK_KIND_ORDER[a.kind] ?? 9) - (BK_KIND_ORDER[b.kind] ?? 9) || (a.set ?? 999) - (b.set ?? 999));
  return (
    <div className="px-5 py-3 flex flex-col gap-2" style={{ backgroundColor: c.raised }}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]" style={{ color: c.textTertiary }}>
        <span className="mono" style={{ wordBreak: 'break-all' }}>{s.bucket} / {s.folder}</span>
        <span>{s.files.length} file{s.files.length === 1 ? '' : 's'} · {fmtBytes(s.size)}</span>
      </div>
      {s.issues.length > 0 && <div className="text-[11px] px-2.5 py-1.5 rounded-md" style={{ backgroundColor: hexToRgba(s.status === 'incomplete' ? c.crit : c.warn, 0.1), color: s.status === 'incomplete' ? c.crit : c.warn }}>{s.issues.join(' · ')}</div>}
      <table className="w-full text-xs">
        <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left font-normal py-1 pr-3">File</th><th className="text-left font-normal py-1 pr-3">Kind</th><th className="text-right font-normal py-1 pr-3">Size</th><th className="text-left font-normal py-1">Created (IST)</th></tr></thead>
        <tbody>{rows.map((f) => {
          const bad = f.missing || (f.kind === 'log' && f.bytes === 0) || (f.kind === 'piece' && f.bytes === 0);
          const col = f.missing ? c.crit : bad ? c.warn : c.textPrimary;
          return (<tr key={f.name} style={{ borderTop: `1px solid ${c.hairline}` }}>
            <td className="py-1.5 pr-3 mono" style={{ color: col, wordBreak: 'break-all' }}>{bad && <AlertTriangle size={11} className="inline mr-1" style={{ verticalAlign: '-1px' }} />}{f.file}</td>
            <td className="py-1.5 pr-3" style={{ color: c.textSecondary }}>{f.missing ? 'missing' : f.kind === 'piece' ? (f.set != null ? `piece ${f.set}` : 'piece') : f.kind === 'extra' ? 'RMAN file' : f.kind}</td>
            <td className="py-1.5 pr-3 text-right mono" title={f.bytes != null ? fmtNum(f.bytes, 0) + ' bytes' : ''}>{f.missing ? '—' : fmtBytes(f.bytes)}</td>
            <td className="py-1.5 mono" style={{ color: c.textSecondary }}>{f.missing ? '—' : fmtDateTime(f.created)}</td></tr>);
        })}</tbody>
      </table>
    </div>
  );
}
function BkCompare({ c, a, b, onClose }) {
  const diff = (b.size || 0) - (a.size || 0); const pct = a.size ? (diff / a.size) * 100 : null;
  const line = (label, fa, fb) => (<tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="py-1.5 pr-3 text-xs" style={{ color: c.textTertiary }}>{label}</td><td className="py-1.5 pr-3 text-xs mono">{fa}</td><td className="py-1.5 text-xs mono">{fb}</td></tr>);
  const pieceList = (s) => (<div className="flex flex-col gap-0.5">{s.files.map((f) => <div key={f.name} className="flex justify-between gap-2 text-[11px] mono"><span className="truncate" title={f.file}>{f.file}</span><span style={{ color: c.textSecondary }}>{fmtBytes(f.bytes)}</span></div>)}</div>);
  return (
    <Modal open onClose={onClose} title="Compare two backup sets" width={860} c={c}>
      <div className="p-5 flex flex-col gap-4">
        <table className="w-full"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left font-normal text-xs pb-1" /><th className="text-left font-normal text-xs pb-1">A</th><th className="text-left font-normal text-xs pb-1">B</th></tr></thead>
          <tbody>
            {line('Bucket / DB', `${a.bucket} · ${a.db || '—'}`, `${b.bucket} · ${b.db || '—'}`)}
            {line('Type', BK_TYPES[a.type], BK_TYPES[b.type])}
            {line('Schedule', a.schedule || '—', b.schedule || '—')}
            {line('Date', fmtDate(a.date), fmtDate(b.date))}
            {line('Pieces', a.expected ? `${a.present}/${a.expected}` : a.files.length + ' files', b.expected ? `${b.present}/${b.expected}` : b.files.length + ' files')}
            {line('Size', fmtBytes(a.size), fmtBytes(b.size))}
            {line('Latest piece (IST)', fmtDateTime(a.latest), fmtDateTime(b.latest))}
            {line('Status', BK_STATUS_LABEL[a.status], BK_STATUS_LABEL[b.status])}
          </tbody></table>
        <p className="text-xs" style={{ color: c.textSecondary }}>B is <span className="mono" style={{ color: c.textPrimary }}>{diff >= 0 ? '+' : '−'}{fmtBytes(Math.abs(diff))}</span>{pct != null && <> ({diff >= 0 ? '+' : '−'}{fmtNum(Math.abs(pct), 1)}%)</>} compared with A.</p>
        <div className="grid grid-cols-2 gap-4"><div><p className="text-xs mb-1" style={{ color: c.textTertiary }}>A — files</p>{pieceList(a)}</div><div><p className="text-xs mb-1" style={{ color: c.textTertiary }}>B — files</p>{pieceList(b)}</div></div>
      </div>
    </Modal>
  );
}
function BkBar({ c, label, value, total, color }) {
  const w = total > 0 ? Math.max(2, (value / total) * 100) : 0;
  return (<div className="flex flex-col gap-1"><div className="flex justify-between text-[11px]"><span style={{ color: c.textSecondary }}>{label}</span><span className="mono" style={{ color: c.textPrimary }}>{fmtBytes(value)}</span></div><div className="h-1.5 rounded" style={{ backgroundColor: c.raised }}><div className="h-1.5 rounded" style={{ width: w + '%', backgroundColor: color || c.signal }} /></div></div>);
}

function BucketView({ c, dbId = null, embedded = false }) {
  const [cfg, setCfg] = useState(null); const [cfgErr, setCfgErr] = useState('');
  const [dbSel, setDbSel] = useState(dbId);
  const [res, setRes] = useState(null); const [loading, setLoading] = useState(false); const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(''); const [autoNote, setAutoNote] = useState('');
  const [f, setF] = useState({ bucket: '', db: '', type: '', schedule: '', status: '', from: '', to: '', q: '' });
  const [open, setOpen] = useState(null); const [sel, setSel] = useState(() => new Set()); const [cmp, setCmp] = useState(false);
  const reqSeq = useRef(0); const inFlight = useRef(false);
  const dId = dbId != null ? dbId : dbSel;
  useEffect(() => {
    let live = true;
    api('/api/atp/buckets').then((d) => { if (!live) return; setCfg(d); if (dbId == null && d.databases.length) setDbSel((cur) => cur || d.databases[0].id); })
      .catch((e) => { if (live) setCfgErr(e.message); });
    return () => { live = false; };
  }, [dbId]);
  const load = useCallback(async (auto = false) => {
    if (!dId || inFlight.current) return;             // never two reads at once (the hub would 429 the second anyway)
    inFlight.current = true; const seq = ++reqSeq.current; setBusy(true); if (!auto) { setLoading(true); setErr(''); }
    try {
      const r = await api(`/api/atp/bucket-objects/all?database_id=${encodeURIComponent(dId)}`);
      if (seq === reqSeq.current) { setRes(r); setErr(''); setAutoNote(''); }
    } catch (e) {
      if (seq === reqSeq.current) { if (auto) setAutoNote('Last auto-refresh did not run: ' + e.message); else { setErr(e.message); } }
    } finally {
      inFlight.current = false;
      if (seq === reqSeq.current) { setBusy(false); setLoading(false); }
    }
  }, [dId]);
  useEffect(() => { if (!dId) return; setRes(null); setOpen(null); setSel(new Set()); load(false); }, [dId, load]);
  useEffect(() => {
    if (!dId) return;
    const t = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') load(true); }, BUCKET_REFRESH_MS);
    return () => clearInterval(t);
  }, [dId, load]);

  const buckets = (res && res.buckets) || [];
  const okBuckets = buckets.filter((b) => b.ok);
  const failed = buckets.filter((b) => !b.ok);
  const allPending = buckets.length > 0 && failed.length === buckets.length && failed.every((b) => b.kind === 'privilege');
  const truncated = okBuckets.filter((b) => b.truncated);
  const objects = useMemo(() => { const out = []; for (const b of okBuckets) for (const o of b.objects || []) out.push({ ...o, bucket: b.label || b.name }); return out; }, [res]); // eslint-disable-line react-hooks/exhaustive-deps
  const sets = useMemo(() => groupIntoSets(objects), [objects]);
  const cov = useMemo(() => bucketCoverage(sets), [sets]);
  const scheduled = useMemo(() => sets.filter((s) => s.status !== 'other'), [sets]);
  const dbs = cov.dbs;
  // newest FULL backup per DB (DataPump full or RMAN full) — what a DBA restores from; falls back to the newest run of any type
  const latestByDb = useMemo(() => dbs.map((db) => ({ db, s: scheduled.find((x) => x.db === db && (x.type === 'full_dump' || x.type === 'rman_full')) || scheduled.find((x) => x.db === db) || null })), [dbs, scheduled]);
  const storage = useMemo(() => {
    const byDb = new Map(), byType = new Map(); let total = 0;
    for (const s of sets) { total += s.size; const kd = s.db || 'other (loose files)'; byDb.set(kd, (byDb.get(kd) || 0) + s.size); const kt = s.status === 'other' ? 'other' : s.type; byType.set(kt, (byType.get(kt) || 0) + s.size); }
    const srt = (m) => [...m.entries()].sort((a, b) => b[1] - a[1]);
    return { total, byDb: srt(byDb), byType: srt(byType) };
  }, [sets]);
  const health = useMemo(() => ({
    incomplete: sets.filter((s) => s.status === 'incomplete').length,
    log: sets.filter((s) => s.status === 'empty_log' || s.status === 'no_log' || ((s.emptyLog || s.noLog) && s.status !== 'other')).length,
    stale: sets.filter((s) => s.stale).length,
    other: sets.filter((s) => s.status === 'other').length,
  }), [sets]);
  const qq = f.q.trim().toLowerCase();
  const statusOk = (s) => !f.status || (f.status === 'log' ? (s.emptyLog || s.noLog) && s.status !== 'other' : f.status === 'stale' ? s.stale : s.status === f.status);
  const shown = useMemo(() => sets.filter((s) =>
    (!f.bucket || s.bucket === f.bucket) && (!f.db || s.db === f.db) && (!f.type || (f.type === 'other' ? s.status === 'other' : s.type === f.type && s.status !== 'other')) &&
    (!f.schedule || s.schedule === f.schedule) && statusOk(s) && (!f.from || (s.date && s.date >= f.from)) && (!f.to || (s.date && s.date <= f.to)) &&
    (!qq || String(s.folder || '').toLowerCase().includes(qq) || s.files.some((x) => x.file.toLowerCase().includes(qq)))), [sets, f, qq]); // eslint-disable-line react-hooks/exhaustive-deps
  const setFv = (k, v) => setF((cur) => ({ ...cur, [k]: v }));
  const anyFilter = Object.values(f).some(Boolean);
  const selected = sets.filter((s) => sel.has(s.key));
  const selSize = selected.reduce((t, s) => t + s.size, 0);
  const toggleSel = (k) => setSel((cur) => { const n = new Set(cur); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const allShownSel = shown.length > 0 && shown.every((s) => sel.has(s.key));
  const toggleAll = () => setSel((cur) => { const n = new Set(cur); if (allShownSel) shown.forEach((s) => n.delete(s.key)); else shown.forEach((s) => n.add(s.key)); return n; });
  function exportCsv() {
    if (!selected.length) return;
    const d = new Date(); const stamp = d.getFullYear() + _pad2(d.getMonth() + 1) + _pad2(d.getDate()) + '_' + _pad2(d.getHours()) + _pad2(d.getMinutes());
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bucketSetsCsv(selected)], { type: 'text/csv;charset=utf-8' }));
    a.download = `atp_backup_sets_${stamp}.csv`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const noDb = cfg && dbId == null && cfg.databases.length === 0;
  const ss = selStyle(c);
  const bucketNames = [...new Set(okBuckets.map((b) => b.label || b.name))];
  const cols = [
    { key: '_sel', plain: true, label: <input type="checkbox" checked={allShownSel} onChange={toggleAll} aria-label="Select all shown sets" style={{ accentColor: c.signal }} /> },
    { key: '_n', plain: true, label: '#' },
    { key: 'db', label: 'DB', get: (s) => s.db || '(other)' },
    { key: 'type', label: 'Type', get: (s) => BK_TYPES[s.type] || s.type },
    { key: 'schedule', label: 'Schedule', get: (s) => s.schedule || '' },
    { key: 'date', label: 'Date' },
    { key: 'present', label: 'Pieces', type: 'num' },
    { key: 'size', label: 'Size', type: 'num' },
    { key: 'latest', label: 'Latest piece (IST)' },
    { key: 'status', label: 'Status', get: (s) => BK_STATUS_LABEL[s.status] },
  ];
  const td = 'px-3 py-2';
  return (
    <div className="flex flex-col gap-5">
      {!embedded && <div className="text-xs" style={{ color: c.textTertiary }}>Backups in OCI Object Storage, read through the ATP database (metadata only, SELECT-only), grouped into backup sets — one row per run, expand for its pieces. Auto-refreshes; use Refresh to reload now.</div>}
      <SectionCard c={c} title="Object Storage backups" action={<button onClick={() => load(false)} disabled={!dId || busy} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, color: c.textPrimary, opacity: !dId || busy ? 0.5 : 1 }}><RefreshCw size={13} style={busy ? { animation: 'spin-loop 0.9s linear infinite' } : undefined} />Refresh</button>}>
        <div className="px-5 py-3 flex flex-wrap items-center gap-3">
          {cfgErr && <span className="text-xs" style={{ color: c.crit }}>{cfgErr}</span>}
          {!cfg && !cfgErr && <span className="text-xs" style={{ color: c.textTertiary }}>Loading…</span>}
          {noDb && <span className="text-xs" style={{ color: c.textSecondary }}>No ATP database is registered (or none in your environments).</span>}
          {cfg && !noDb && dbId == null && cfg.databases.length > 1 && <select value={dbSel || ''} onChange={(e) => setDbSel(Number(e.target.value))} className="focusable text-sm px-3 py-1.5 rounded-md" style={ss} title="ATP database to read through">{cfg.databases.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.environment}</option>)}</select>}
          {cfg && !noDb && <span className="text-xs" style={{ color: c.textSecondary }}>{buckets.length ? `${okBuckets.length} of ${buckets.length} bucket${buckets.length === 1 ? '' : 's'} listed · ${fmtNum(objects.length, 0)} objects · ${fmtNum(sets.length, 0)} sets` : `${(cfg.buckets || []).length} bucket${(cfg.buckets || []).length === 1 ? '' : 's'} configured`}</span>}
          {res && res.queried_at && <span className="text-xs ml-auto" style={{ color: c.textTertiary }}>Listed {fmtDateTime(res.queried_at)}</span>}
        </div>
        {autoNote && <div className="px-5 pb-3 text-[11px]" style={{ color: c.textTertiary }}>{autoNote}</div>}
      </SectionCard>

      {loading && !res && <LiveSpinner c={c} variant="mixed" />}
      {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
      {allPending && (
        <div className="rounded-lg p-4 text-sm" style={{ backgroundColor: hexToRgba(c.info, 0.08), border: `1px solid ${hexToRgba(c.info, 0.3)}` }}>
          <p className="text-xs font-medium" style={{ color: c.info }}>No data yet — pending grants</p>
          <p className="mt-1" style={{ color: c.textSecondary }}>{BUCKET_KIND_NOTE.privilege}</p>
        </div>
      )}
      {!allPending && failed.length > 0 && (
        <div className="flex flex-col gap-1.5">{failed.map((b) => (
          <div key={b.id} className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(b.kind === 'privilege' ? c.info : c.warn, 0.08), color: b.kind === 'privilege' ? c.info : c.warn }}>
            <span className="font-medium">{b.label || b.name}:</span> {b.kind === 'privilege' ? 'pending grants' : 'could not list'} — {BUCKET_KIND_NOTE[b.kind] || 'the listing failed.'}{b.message && <span className="mono" style={{ color: c.textTertiary }}> {String(b.message).slice(0, 200)}</span>}
          </div>))}
        </div>
      )}
      {truncated.length > 0 && <WarnNote c={c} list={truncated.map((b) => `${b.label || b.name}: ${fmtNum(b.total, 0)} objects, showing the newest ${fmtNum(b.returned, 0)} — older sets may look incomplete`)} />}

      {res && okBuckets.length > 0 && sets.length === 0 && <p className="text-sm text-center py-8" style={{ color: c.textTertiary }}>The buckets have no objects.</p>}
      {res && sets.length > 0 && (<>
        {latestByDb.length > 0 && (
          <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${Math.min(latestByDb.length, 3)}, minmax(0, 1fr))` }}>
            {latestByDb.map(({ db, s }) => (
              <button key={db} onClick={() => setFv('db', f.db === db ? '' : db)} className="focusable text-left rounded-xl p-4 fade-up transition-colors duration-150 row-hover" style={{ backgroundColor: c.surface, border: `1px solid ${f.db === db ? c.signal : s && s.status === 'incomplete' ? hexToRgba(c.crit, 0.5) : c.hairline}` }}>
                <div className="flex items-center justify-between gap-2"><p className="text-xs" style={{ color: c.textTertiary }}>Latest full · <span className="mono" style={{ color: c.textSecondary }}>{db}</span></p>{s && <BkStatus c={c} s={s} />}</div>
                <p className="text-2xl mono mt-1.5" style={{ color: c.textPrimary }}>{s ? fmtDate(s.date) : '—'}</p>
                <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{s ? `${BK_TYPES[s.type]} · ${s.schedule} · ${fmtBytes(s.size)} · ${s.expected ? s.present + '/' + s.expected + ' pieces' : s.files.length + ' files'}` : 'no scheduled run found'}</p>
              </button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <SectionCard c={c} title="Coverage — newest run per schedule">
            {dbs.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No scheduled runs found.</p> : (
              <div className="p-4 overflow-x-auto"><table className="w-full text-xs">
                <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left font-normal pb-1.5" />{dbs.map((db) => <th key={db} className="text-left font-normal pb-1.5 mono">{db}</th>)}</tr></thead>
                <tbody>{BK_SCHED.map((sc) => (<tr key={sc} style={{ borderTop: `1px solid ${c.hairline}` }}>
                  <td className="py-1.5 pr-2" style={{ color: c.textSecondary }}>{sc}</td>
                  {dbs.map((db) => { const cell = cov.cells[sc][db]; const col = BK_TONE(c, cell.tone); return (
                    <td key={db} className="py-1.5 pr-2"><button onClick={() => setF((cur) => ({ ...cur, db, schedule: sc }))} className="focusable inline-flex items-center gap-1.5 rounded px-1 -mx-1 row-hover" title={cell.set ? `${BK_TYPES[cell.set.type]} · ${fmtDateTime(cell.set.latest)} · ${Math.floor(cell.ageDays || 0)} days ago` : 'no run of this schedule'}>
                      <span className="inline-block rounded-full" style={{ width: 7, height: 7, backgroundColor: cell.tone === 'none' ? 'transparent' : col, border: cell.tone === 'none' ? `1px solid ${c.textTertiary}` : 'none' }} />
                      <span className="mono" style={{ color: cell.set ? c.textPrimary : c.textTertiary }}>{cell.set ? fmtDate(cell.set.date) : 'none'}</span></button></td>); })}
                </tr>))}</tbody></table>
                <p className="text-[10px] mt-2" style={{ color: c.textTertiary }}>green = on time · amber = late · red = overdue (twice the schedule) · hollow = never</p>
              </div>)}
          </SectionCard>
          <SectionCard c={c} title={`Storage — ${fmtBytes(storage.total)}`}>
            <div className="p-4 flex flex-col gap-2.5">
              {storage.byDb.map(([k, v]) => <BkBar key={'d' + k} c={c} label={k} value={v} total={storage.total} />)}
              <div style={{ borderTop: `1px solid ${c.hairline}` }} className="my-0.5" />
              {storage.byType.map(([k, v]) => <BkBar key={'t' + k} c={c} label={BK_TYPES[k] || k} value={v} total={storage.total} color={hexToRgba(c.signal, 0.55)} />)}
            </div>
          </SectionCard>
          <SectionCard c={c} title="Health">
            <div className="p-4 grid grid-cols-2 gap-3">
              {[['incomplete', 'Incomplete sets', health.incomplete, 'crit'], ['log', 'Log problems', health.log, 'warn'], ['stale', 'Stale (overdue)', health.stale, 'warn'], ['other', 'Other / loose', health.other, null]].map(([k, label, n, tone]) => (
                <button key={k} onClick={() => setFv('status', f.status === k ? '' : k)} className="focusable text-left rounded-lg p-3 row-hover" style={{ backgroundColor: c.raised, border: `1px solid ${f.status === k ? c.signal : 'transparent'}` }}>
                  <p className="text-[11px]" style={{ color: c.textTertiary }}>{label}</p>
                  <p className="text-xl mono mt-0.5" style={{ color: n && tone ? BK_TONE(c, tone) : c.textPrimary }}>{fmtNum(n, 0)}</p>
                </button>))}
            </div>
          </SectionCard>
        </div>

        <SectionCard c={c} title={`Backup sets (${fmtNum(shown.length, 0)}${shown.length !== sets.length ? ' of ' + fmtNum(sets.length, 0) : ''})`} action={anyFilter ? <button onClick={() => setF({ bucket: '', db: '', type: '', schedule: '', status: '', from: '', to: '', q: '' })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}>Clear filters</button> : null}>
          <div className="px-5 py-3 flex flex-wrap items-center gap-2" style={{ borderBottom: `1px solid ${c.hairline}` }}>
            {bucketNames.length > 1 && <select value={f.bucket} onChange={(e) => setFv('bucket', e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={ss} aria-label="Bucket"><option value="">All buckets</option>{bucketNames.map((b) => <option key={b} value={b}>{b}</option>)}</select>}
            <select value={f.db} onChange={(e) => setFv('db', e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={ss} aria-label="Database"><option value="">All DBs</option>{dbs.map((d) => <option key={d} value={d}>{d}</option>)}</select>
            <select value={f.type} onChange={(e) => setFv('type', e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={ss} aria-label="Type"><option value="">All types</option>{['full_dump', 'nodata', 'additional', 'rman_full', 'rman_incr', 'other'].map((t) => <option key={t} value={t}>{BK_TYPES[t]}</option>)}</select>
            <select value={f.schedule} onChange={(e) => setFv('schedule', e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={ss} aria-label="Schedule"><option value="">All schedules</option>{BK_SCHED.map((s) => <option key={s} value={s}>{s}</option>)}</select>
            <select value={f.status} onChange={(e) => setFv('status', e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={ss} aria-label="Status"><option value="">All statuses</option><option value="complete">Complete</option><option value="incomplete">Incomplete</option><option value="log">Log problems</option><option value="stale">Stale</option><option value="other">Other</option></select>
            <span className="inline-flex items-center gap-1 text-xs" style={{ color: c.textTertiary }}><Calendar size={12} /><input type="date" value={f.from} onChange={(e) => setFv('from', e.target.value)} className="focusable text-xs px-2 py-1 rounded-md" style={ss} aria-label="From date" />–<input type="date" value={f.to} onChange={(e) => setFv('to', e.target.value)} className="focusable text-xs px-2 py-1 rounded-md" style={ss} aria-label="To date" /></span>
            <span className="relative"><Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2" style={{ color: c.textTertiary }} /><input value={f.q} onChange={(e) => setFv('q', e.target.value)} placeholder="Search folders / files…" className="focusable text-xs pl-6 pr-2.5 py-1.5 rounded-md" style={{ ...ss, minWidth: 200 }} /></span>
          </div>
          {sel.size > 0 && (
            <div className="px-5 py-2 flex flex-wrap items-center gap-3 text-xs" style={{ backgroundColor: hexToRgba(c.signal, 0.08), borderBottom: `1px solid ${c.hairline}` }}>
              <span style={{ color: c.textPrimary }}><span className="mono">{selected.length}</span> set{selected.length === 1 ? '' : 's'} · <span className="mono">{fmtBytes(selSize)}</span></span>
              <button onClick={exportCsv} className="focusable inline-flex items-center gap-1 px-2.5 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Download size={12} />Export CSV</button>
              <button onClick={() => setCmp(true)} disabled={selected.length !== 2} className="focusable inline-flex items-center gap-1 px-2.5 py-1 rounded-md" title={selected.length === 2 ? 'Compare the two selected sets' : 'Select exactly two sets to compare'} style={{ backgroundColor: c.raised, color: c.textPrimary, opacity: selected.length === 2 ? 1 : 0.5 }}><List size={12} />Compare</button>
              <button onClick={() => setSel(new Set())} className="focusable px-2 py-1 rounded-md ml-auto" style={{ color: c.textSecondary }}>Clear selection</button>
            </div>
          )}
          <DataTable c={c} rows={shown} sr={false} thClass="px-3 py-2" rowKey={(s) => s.key} empty="No backup sets match these filters." cols={cols}
            renderRow={(s, i) => { const isOpen = open === s.key; return (
              <Fragment key={s.key}>
                <tr onClick={() => setOpen(isOpen ? null : s.key)} className="cursor-pointer row-hover transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: sel.has(s.key) ? hexToRgba(c.signal, 0.06) : isOpen ? c.raised : undefined }}>
                  <td className="pl-3 pr-1 py-2" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sel.has(s.key)} onChange={() => toggleSel(s.key)} aria-label="Select this set" style={{ accentColor: c.signal }} /></td>
                  <td className="mono text-[11px] text-right" style={{ color: c.textTertiary, width: 28, paddingLeft: 2, paddingRight: 6 }}>{i + 1}</td>
                  <td className={td}><span className="inline-flex items-center gap-1.5">{isOpen ? <ChevronDown size={13} style={{ color: c.textTertiary }} /> : <ChevronRight size={13} style={{ color: c.textTertiary }} />}<span className="mono">{s.db || <span style={{ color: c.textTertiary }}>{s.folder}</span>}</span></span></td>
                  <td className={td + ' text-xs whitespace-nowrap'}>{BK_TYPES[s.type] || s.type}</td>
                  <td className={td + ' text-xs'} style={{ color: c.textSecondary }}>{s.schedule || '—'}</td>
                  <td className={td + ' mono text-xs whitespace-nowrap'}>{fmtDate(s.date)}</td>
                  <td className={td + ' mono text-xs text-right'} style={{ color: s.missing.length ? c.crit : c.textPrimary }}>{s.expected ? `${s.present}/${s.expected}` : `${s.files.length} file${s.files.length === 1 ? '' : 's'}`}</td>
                  <td className={td + ' mono text-xs text-right whitespace-nowrap'} title={fmtNum(s.size, 0) + ' bytes'}>{fmtBytes(s.size)}</td>
                  <td className={td + ' mono text-xs whitespace-nowrap'} style={{ color: c.textSecondary }}>{fmtDateTime(s.latest)}</td>
                  <td className={td}><BkStatus c={c} s={s} /></td>
                </tr>
                {isOpen && <tr><td colSpan={cols.length} style={{ padding: 0, borderTop: `1px solid ${c.hairline}` }}><BkPieces c={c} s={s} /></td></tr>}
              </Fragment>); }} />
        </SectionCard>
      </>)}
      {cmp && selected.length === 2 && <BkCompare c={c} a={selected[0]} b={selected[1]} onClose={() => setCmp(false)} />}
    </div>
  );
}

// ===========================================================================
// ATP RESOURCES / ANALYSIS (Batch 31 / F-2b). Fixed, named SELECT-only checks run on the ATP by the hub; nothing here can run SQL.
// SAFETY: manual only. A tab opening runs NOTHING (the tab bar steps on mouse-wheel, so an automatic query would fire by accident) —
// "Run checks" / "Refresh" is the only trigger, and the last result is remembered for this browser session so coming back to the tab is free.
// Empty is a valid answer: a view the ATP user cannot read yet shows "pending grants" and fills in by itself once the grant arrives.
// ===========================================================================
const PACK_CACHE = new Map();     // `${dbId}:${pack}` -> last response (browser session only)
const PACK_COPY = {
  resources: { title: 'Resources & limits', blurb: 'ECPU auto-scaling, throttling, consumer groups, memory, storage quota, client errors and automatic indexing — read from the ATP database, SELECT-only.',
    planned: ['Change ECPU / auto-scale limit (OCI)', 'Kill a runaway session'] },
  analysis: { title: 'Optimization candidates', blurb: 'Sequences close to their maximum, tables without a primary key and space that could be reclaimed. Empty is good news here.',
    planned: ['Rebuild an index', 'Shrink space on a table', 'Extend a sequence'] },
};
const PACK_KIND_NOTE = { privilege: 'No data yet — pending grants', unsupported: 'Not available on this database version', timeout: 'Stopped — took too long', skipped: 'Skipped this round' };
function packPretty(k) { return String(k).replace(/_/g, ' ').replace(/\bpct\b/i, '%').replace(/\bgb\b/i, 'GB').replace(/\bmb\b/i, 'MB').replace(/\bcpus?\b/i, (m) => m.toUpperCase()).replace(/\bsec\b/i, 's').replace(/^./, (ch) => ch.toUpperCase()); }
const PACK_DT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/;
function PackSection({ c, sec }) {
  const hasRows = sec.ok && sec.rows && sec.rows.length > 0;
  const cols = hasRows ? sec.columns.map((k, i) => ({ key: k, label: packPretty(k), type: sec.rows.some((r) => typeof r[i] === 'number') ? 'num' : undefined })) : [];
  const objs = hasRows ? sec.rows.map((r) => Object.fromEntries(sec.columns.map((k, i) => [k, r[i]]))) : [];
  const calm = !sec.ok && (sec.kind === 'privilege' || sec.kind === 'unsupported' || sec.kind === 'skipped');
  return (
    <SectionCard c={c} title={sec.title} action={sec.ok ? <span className="text-[11px] mono" style={{ color: c.textTertiary }}>{hasRows ? `${sec.rows.length} row${sec.rows.length === 1 ? '' : 's'}${sec.truncated ? '+' : ''}` : 'empty'}</span> : null}>
      {sec.desc && <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>{sec.desc}</p>}
      {!sec.ok && (
        <div className="m-5 rounded-lg p-3 text-sm" style={{ backgroundColor: hexToRgba(calm ? c.info : c.warn, 0.08), border: `1px solid ${hexToRgba(calm ? c.info : c.warn, 0.3)}` }}>
          <p className="text-xs font-medium" style={{ color: calm ? c.info : c.warn }}>{PACK_KIND_NOTE[sec.kind] || 'Could not run this check'}</p>
          {sec.message && <p className="mt-1 text-xs mono" style={{ color: c.textTertiary, wordBreak: 'break-word' }}>{sec.message}</p>}
        </div>
      )}
      {sec.ok && !hasRows && <p className="p-5 text-sm" style={{ color: c.textSecondary }}>{sec.empty || 'No rows.'}</p>}
      {hasRows && (
        <DataTable c={c} rows={objs} rowKey={(o, i) => i} empty="No rows." cols={cols}
          renderRow={(o, i) => (<tr key={i} className="transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }}>
            {sec.columns.map((k) => { const v = o[k]; const isNum = typeof v === 'number';
              return (<td key={k} className={'px-5 py-2.5 text-xs ' + (isNum ? 'text-right mono' : 'mono')} style={{ color: isNum ? c.textPrimary : c.textSecondary, maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={v == null ? '' : String(v)}>
                {v == null || v === '' ? '—' : isNum ? fmtNum(v, Number.isInteger(v) ? 0 : 2) : PACK_DT.test(String(v)) ? fmtDateTime(v) : String(v)}</td>); })}
          </tr>)} />
      )}
    </SectionCard>
  );
}
// ATP compute at a glance: CPU utilisation as a ring (lime scale, amber ≥ 80 %, rose ≥ 95 %), the auto-scale ceiling and throttling beside it
function AtpCompute({ c, pdb, sessions }) {
  const u = pdb && pdb.cpu_util_pct != null ? Number(pdb.cpu_util_pct) : null; const tone = u == null ? null : u >= 95 ? c.crit : u >= 80 ? c.warn : null;
  const thr = pdb && pdb.cpu_throttle_wait_sec != null ? Number(pdb.cpu_throttle_wait_sec) : null;
  const fact = (l, v, sub, col) => (<div className="min-w-0"><p className="eyebrow" style={{ color: c.textTertiary }}>{l}</p><p className="text-[20px] mono font-medium mt-0.5" style={{ color: col || c.textPrimary }}>{v}</p>{sub && <p className="text-[11px]" style={{ color: c.textTertiary }}>{sub}</p>}</div>);
  return (
    <div className="rounded-xl px-5 py-4 flex items-center gap-8 flex-wrap fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${tone ? hexToRgba(tone, 0.45) : c.hairline}`, boxShadow: c.shadow }}>
      <Donut c={c} size={124} thick={12} label={`CPU utilisation ${u == null ? 'unknown' : fmtNum(u, 0) + ' percent'}`} parts={u == null ? [] : [{ v: u, color: tone || seqFill(c, 0.85), label: 'used' }, { v: Math.max(0, 100 - u), color: 'transparent', label: 'idle' }]}>
        <span className="text-[22px] leading-none mono font-medium" style={{ color: tone || c.textPrimary }}>{u == null ? '—' : fmtNum(u, 0) + '%'}</span><span className="eyebrow mt-1" style={{ color: c.textTertiary }}>CPU</span>
      </Donut>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 flex-1 min-w-[280px]">
        {fact('Allocated CPUs', pdb && pdb.allocated_cpus != null ? fmtNum(pdb.allocated_cpus, 0) : '—', pdb && pdb.auto_scale_ceiling_pct != null ? `auto-scale ceiling ${fmtNum(pdb.auto_scale_ceiling_pct, 0)}%` : 'latest sample')}
        {fact('Throttle wait', thr == null ? '—' : fmtNum(thr, 2) + 's', 'CPU throttling by Resource Manager', thr > 0 ? c.warn : null)}
        {fact('Queued sessions', pdb && pdb.avg_queued_sessions != null ? fmtNum(pdb.avg_queued_sessions, 2) : '—', pdb && pdb.queued_px_stmts != null ? `${fmtNum(pdb.queued_px_stmts, 2)} queued PX stmts` : '', pdb && pdb.avg_queued_sessions > 0 ? c.warn : null)}
        {fact('User sessions', sessions ? fmtNum(sessions.total, 0) : '—', sessions ? `${fmtNum(sessions.active, 0)} active` : 'V$SESSION')}
      </div>
    </div>
  );
}
function AtpPackView({ c, dbId, pack }) {
  const key = `${dbId}:${pack}`; const copy = PACK_COPY[pack] || PACK_COPY.resources;
  const [res, setRes] = useState(() => PACK_CACHE.get(key) || null); const [loading, setLoading] = useState(false); const [err, setErr] = useState('');
  const seq = useRef(0);
  const run = useCallback(async () => {
    const my = ++seq.current; setLoading(true); setErr('');
    try { const r = await api(`/api/atp/pack?database_id=${encodeURIComponent(dbId)}&pack=${encodeURIComponent(pack)}`); PACK_CACHE.set(key, r); if (my === seq.current) setRes(r); }
    catch (e) { if (my === seq.current) setErr(e.message); }
    if (my === seq.current) setLoading(false);
  }, [dbId, pack, key]);
  useEffect(() => () => { seq.current++; }, []);
  const d = res && res.data; const secs = (d && d.ok && d.sections) || [];
  const by = (id) => secs.find((x) => x.id === id);
  const first = (id) => { const sc = by(id); return sc && sc.ok && sc.rows && sc.rows[0] ? Object.fromEntries(sc.columns.map((k, i) => [k, sc.rows[0][i]])) : null; };
  const pdb = first('rsrc_pdb');
  const sessions = (() => { const sc = by('sess_by_cg'); if (!sc || !sc.ok) return null; const ti = sc.columns.indexOf('total_sessions'), ai = sc.columns.indexOf('active_sessions'); return { total: sc.rows.reduce((a, r) => a + (Number(r[ti]) || 0), 0), active: sc.rows.reduce((a, r) => a + (Number(r[ai]) || 0), 0) }; })();
  const pending = secs.filter((x) => x.pending_grants).length;
  return (
    <div className="flex flex-col gap-5">
      <SectionCard c={c} title={copy.title} action={<button onClick={run} disabled={loading} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: res ? c.raised : c.signal, color: res ? c.textPrimary : c.onSignal, opacity: loading ? 0.5 : 1 }}><RefreshCw size={13} style={loading ? { animation: 'spin-loop 0.9s linear infinite' } : undefined} />{res ? 'Refresh' : 'Run checks'}</button>}>
        <div className="p-5 flex flex-wrap items-center gap-3">
          <p className="text-xs flex-1" style={{ color: c.textTertiary, minWidth: 260 }}>{copy.blurb} Runs only when you press the button.</p>
          {d && d.queried_at && <span className="text-xs" style={{ color: c.textTertiary }}>Checked {fmtDateTime(d.queried_at)}{d.duration_ms != null ? ` · ${(d.duration_ms / 1000).toFixed(1)}s` : ''}</span>}
        </div>
      </SectionCard>
      {loading && <LiveSpinner c={c} variant="table" />}
      {!loading && err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
      {!loading && d && !d.ok && (
        <div className="rounded-lg p-4 text-sm" style={{ backgroundColor: hexToRgba(c.warn, 0.08), border: `1px solid ${hexToRgba(c.warn, 0.3)}` }}>
          <p className="text-xs font-medium" style={{ color: c.warn }}>Could not reach the ATP database</p>
          <p className="mt-1 text-xs mono" style={{ color: c.textTertiary, wordBreak: 'break-word' }}>{d.message}</p>
        </div>
      )}
      {!loading && d && d.ok && (<>
        {pack === 'resources' && (pdb || sessions) && (
          <AtpCompute c={c} pdb={pdb} sessions={sessions} />
        )}
        {pending > 0 && <p className="text-xs" style={{ color: c.info }}>{pending} of {secs.length} sections are waiting for grants — they fill in by themselves once the ATP user can read those views.</p>}
        {secs.map((sec) => <PackSection key={sec.id} c={c} sec={sec} />)}
      </>)}
      {!loading && !res && !err && <p className="text-sm text-center py-8" style={{ color: c.textTertiary }}>Press “Run checks” to read the current state from the ATP database.</p>}
      <SectionCard c={c} title="Actions (not available yet)">
        <div className="p-5 flex flex-wrap gap-2">
          {copy.planned.map((a) => <button key={a} disabled title="Not executed in the proof of concept — read-only for now" className="text-xs px-3 py-1.5 rounded-md cursor-not-allowed" style={{ backgroundColor: c.raised, color: c.textTertiary, border: `1px dashed ${c.hairline}`, opacity: 0.7 }}>{a}</button>)}
        </div>
        <p className="px-5 pb-4 text-[11px]" style={{ color: c.textTertiary }}>Change-type operations are shown, never executed, until they are built as named, audited actions.</p>
      </SectionCard>
    </div>
  );
}

function CronPage({ c, server, canManage, tick = 0 }) {
  const [entries, setEntries] = useState([]); const [loading, setLoading] = useState(true); const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false); const [confirm, setConfirm] = useState(null); const [line, setLine] = useState(''); const [viewLine, setViewLine] = useState(null); const toast = useToast();
  const isProd = !!server && server.environment === 'PROD';
  const writable = canManage;      // same functionality in every environment; PROD asks for an extra confirmation
  const load = useCallback(async () => {
    if (!server) return;
    setErr('');
    try { const d = await api('/api/servers/' + server.id + '/cron'); setEntries(d.entries || []); }
    catch (e) { setEntries([]); setErr(e.message); }
    setLoading(false);
  }, [server && server.id]);
  useEffect(() => { setLoading(true); load(); }, [load]);
  useEffect(() => { if (tick > 0) load(); }, [tick]);   // eslint-disable-line react-hooks/exhaustive-deps
  const say = (ok, msg) => (ok ? toast.ok(msg) : toast.err(msg));

  async function run(action, job) {
    setBusy(true);
    try {
      const j = await runAction({ server_id: server.id, action_name: action, parameters: { cron_line: job.target } });
      if (j.status === 'COMPLETED') {
        const word = action === 'toggle_cron_entry' ? (job.enabled ? 'disabled' : 'enabled') : action === 'remove_cron_entry' ? 'removed' : 'added';
        say(true, `${job.fields.join(' ')} → ${word}`);
        setConfirm(null); if (action === 'add_cron_entry') setLine('');
      } else say(false, actionSummary(j));
    } catch (e) { say(false, e.message); }
    setBusy(false);
    await load();                       // always re-read the real crontab, never assume
  }

  if (!server) return <EmptyState c={c} title="Unknown server" />;
  const parsed = entries.map(cronParse);
  const jobs = parsed.filter((x) => x.kind === 'job'); const others = parsed.filter((x) => x.kind === 'other');
  const on = jobs.filter((j) => j.enabled).length;
  const human = (j) => { try { return cronHuman(j.fields); } catch (_e) { return j.fields.join(' '); } };
  const draft = line.trim() ? cronParse({ line: line.trim(), enabled: true }) : null;
  const draftOk = draft && draft.kind === 'job';
  let draftHuman = ''; if (draftOk) draftHuman = human(draft);
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };

  return (
    <div className="flex flex-col gap-4">
      {isProd && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.12), color: c.warn }}>PRODUCTION server. If Jenkins also manages this crontab it may overwrite changes made here — every change asks for an extra confirmation.</div>}
      {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
      <SectionCard c={c} title={`Crontab (${server.hostname}) — ${jobs.length} job${jobs.length === 1 ? '' : 's'} · ${on} on · ${jobs.length - on} off`}
        action={<button onClick={() => { setLoading(true); load(); }} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button>}>
        {loading ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>Loading from the agent…</p> : jobs.length === 0 ? (
          <EmptyState c={c} title="No cron jobs" subtitle={err ? 'Could not read the crontab.' : 'This host has no crontab entries.'} />
        ) : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['State', 'When', 'Schedule', 'Command', ...(canManage ? ['Script'] : []), ...(writable ? ['Toggle', 'Remove'] : [])].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{jobs.map((j, i) => { const crit = CRIT_PATTERN.test(j.cmd); return (
              <tr key={i} className="row-hover transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}`, opacity: j.enabled ? 1 : 0.55 }}>
                <td className="px-5 py-3 whitespace-nowrap">
                  <span className="text-xs mono px-1.5 py-0.5 rounded" style={{ backgroundColor: j.enabled ? hexToRgba(c.ok, 0.12) : hexToRgba(c.textTertiary, 0.15), color: j.enabled ? c.ok : c.textTertiary }}>{j.enabled ? 'on' : 'off'}</span>
                  {crit && <span className="ml-2 text-xs mono" style={{ color: c.warn }}>critical</span>}
                </td>
                <td className="px-5 py-3" style={{ minWidth: 200 }}>{human(j)}</td>
                <td className="px-5 py-3 mono text-xs whitespace-nowrap" style={{ color: c.textTertiary }}>{j.fields.join(' ')}</td>
                <td className="px-5 py-3 mono text-xs" style={{ color: j.enabled ? c.textSecondary : c.textTertiary, wordBreak: 'break-all' }}>{j.cmd}</td>
                {canManage && (<td className="px-5 py-3"><button onClick={() => setViewLine(j.target)} title="View the script this job runs" aria-label="View script" className="focusable flex items-center p-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, border: `1px solid ${c.hairline}` }}><FileText size={14} /></button></td>)}
                {writable && (<td className="px-5 py-3"><button onClick={() => setConfirm({ action: 'toggle_cron_entry', job: j, crit })} title={j.enabled ? 'Disable this job' : 'Enable this job'} aria-label={j.enabled ? 'Disable' : 'Enable'} className="focusable flex items-center p-1.5 rounded-md" style={{ backgroundColor: hexToRgba(j.enabled ? c.crit : c.ok, 0.14), color: j.enabled ? c.crit : c.ok }}>{j.enabled ? <PowerOff size={14} /> : <Power size={14} />}</button></td>)}
                {writable && (<td className="px-5 py-3"><button onClick={() => setConfirm({ action: 'remove_cron_entry', job: j, crit })} title="Remove this job" aria-label="Remove" className="focusable flex items-center p-1.5 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}><Trash2 size={14} /></button></td>)}
              </tr>); })}</tbody></table></div>
        )}
        {others.length > 0 && !loading && (<div className="px-5 py-3" style={{ borderTop: `1px solid ${c.hairline}` }}><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Other lines (environment settings, not jobs)</p>{others.map((o, i) => <p key={i} className="mono text-xs" style={{ color: c.textTertiary }}>{o.raw}</p>)}</div>)}
      </SectionCard>

      {writable && (
        <SectionCard c={c} title="Add a cron entry">
          <div className="p-5 flex flex-col gap-2">
            <div className="flex gap-2">
              <input value={line} onChange={(e) => setLine(e.target.value)} placeholder="0 2 * * * /u01/scripts/cleanup.sh" className="text-sm px-3 py-1.5 rounded-md flex-1 mono" style={inp} />
              <button disabled={!draftOk || busy} onClick={() => setConfirm({ action: 'add_cron_entry', job: draft, crit: CRIT_PATTERN.test(draft.cmd) })} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: draftOk ? 1 : 0.5 }}>Add</button>
            </div>
            <p className="text-[11px]" style={{ color: draft ? (draftOk ? c.ok : c.crit) : c.textTertiary }}>{!draft ? 'Five schedule fields followed by the command, on one line.' : draftOk ? 'Runs: ' + draftHuman : 'Not a valid cron line — need five schedule fields (or an @macro) followed by a command.'}</p>
          </div>
        </SectionCard>
      )}

      <CronScriptModal c={c} server={server} line={viewLine} onClose={() => setViewLine(null)} />
      {confirm && (() => {
        const { action, job, crit } = confirm; const verb = action === 'toggle_cron_entry' ? (job.enabled ? 'DISABLE' : 'ENABLE') : action === 'remove_cron_entry' ? 'REMOVE' : 'ADD';
        return (<ConfirmDialog c={c} open busy={busy} prod={isProd ? server.hostname : null} danger={action !== 'add_cron_entry' || crit}
          title={crit ? '⚠ Critical job' : verb.charAt(0) + verb.slice(1).toLowerCase() + ' cron job'}
          confirmLabel={verb.charAt(0) + verb.slice(1).toLowerCase()}
          message={(crit ? '⚠ This looks like a backup / RMAN / export / restore job.\n\n' : '') + job.target + '\n\n' + (crit ? `Are you sure you want to ${verb} it?` : `${verb} this job?` + (action === 'toggle_cron_entry' ? `\nNew state: ${job.enabled ? 'OFF (paused)' : 'ON (will run)'}` : ''))}
          onConfirm={() => run(action, job)} onCancel={() => setConfirm(null)} />);
      })()}
    </div>
  );
}
function AdminSettingsPage({ c, theme, setTheme, refreshInterval, setRefreshInterval }) {
  return (<SectionCard c={c} title="System settings"><div className="p-5 flex flex-col gap-4">
    <div className="flex items-center justify-between"><div><p className="text-sm">Default theme</p><p className="text-xs" style={{ color: c.textTertiary }}>Applies to this session — org-wide defaults land once backed by the database</p></div><select value={theme} onChange={(e) => setTheme(e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }}><option value="dark">Dark</option><option value="light">Light</option><option value="system">System</option></select></div>
    <div className="flex items-center justify-between"><div><p className="text-sm">Auto-refresh</p><p className="text-xs" style={{ color: c.textTertiary }}>How often to refresh live data</p></div><select value={refreshInterval} onChange={(e) => setRefreshInterval(e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }}><option value="off">Off</option><option value="5">5s</option><option value="10">10s</option><option value="30">30s</option><option value="60">1m</option><option value="300">5m</option></select></div>
  </div></SectionCard>);
}
const INTERVAL_PRESETS = [10, 15, 20, 30, 45, 60, 120, 300, 600, 900, 1800, 3600];
const fmtInterval = (sec) => (sec < 60 ? sec + ' s' : sec % 3600 === 0 ? sec / 3600 + ' h' : sec % 60 === 0 ? sec / 60 + ' min' : sec + ' s');
const PLANNED_COLLECTORS = [{ label: 'Data Guard lag', note: 'Not collected yet — arrives with Data Guard integration' }, { label: 'Backup status (RMAN)', note: 'Not collected yet — planned' }, { label: 'Alert log', note: 'Not collected yet — planned' }];
function CollectorRow({ c, col, onSave }) {
  const preset = INTERVAL_PRESETS.includes(col.interval_seconds);
  const [mode, setMode] = useState(preset ? 'preset' : 'custom'); const [custom, setCustom] = useState(String(col.interval_seconds)); const [busy, setBusy] = useState(false);
  useEffect(() => { setCustom(String(col.interval_seconds)); setMode(INTERVAL_PRESETS.includes(col.interval_seconds) ? 'preset' : 'custom'); }, [col.interval_seconds]);
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const presets = INTERVAL_PRESETS.filter((v) => v >= col.min_seconds && v <= col.max_seconds);
  const customN = Number(custom); const customOk = Number.isInteger(customN) && customN >= col.min_seconds && customN <= col.max_seconds;
  async function save(patch) { setBusy(true); try { await onSave(col.key, { interval_seconds: col.interval_seconds, enabled: col.enabled, ...patch }); } finally { setBusy(false); } }
  const stale = col.total > 0 && col.reporting < col.total;
  return (
    <tr style={{ borderTop: `1px solid ${c.hairline}` }}>
      <td className="px-5 py-3"><p className="text-sm">{col.label}</p><p className="text-[11px] mt-0.5" style={{ color: c.textTertiary, maxWidth: 360 }}>{col.description}</p></td>
      <td className="px-5 py-3">
        <div className="flex items-center gap-2">
          <select disabled={busy} value={mode === 'custom' ? 'custom' : String(col.interval_seconds)} onChange={(e) => { if (e.target.value === 'custom') setMode('custom'); else { setMode('preset'); save({ interval_seconds: Number(e.target.value) }); } }} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={sel}>
            {presets.map((v) => <option key={v} value={v}>{fmtInterval(v)}</option>)}<option value="custom">Custom…</option>
          </select>
          {mode === 'custom' && (<>
            <input value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^0-9]/g, ''))} className="text-xs px-2 py-1.5 rounded-md mono" style={{ ...sel, width: 72, borderColor: customOk ? c.hairline : c.crit }} />
            <span className="text-[11px]" style={{ color: c.textTertiary }}>seconds</span>
            <button disabled={!customOk || busy || customN === col.interval_seconds} onClick={() => save({ interval_seconds: customN })} className="focusable text-[11px] px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: !customOk || customN === col.interval_seconds ? 0.5 : 1 }}>Apply</button>
          </>)}
        </div>
        {mode === 'custom' && !customOk && <p className="text-[10px] mt-1" style={{ color: c.crit }}>Whole seconds, {col.min_seconds}–{col.max_seconds}.</p>}
      </td>
      <td className="px-5 py-3">{col.locked_on ? <span className="text-[11px]" style={{ color: c.textTertiary }} title="OS telemetry is the agent heartbeat">always on</span> : <Toggle on={col.enabled} onClick={() => save({ enabled: !col.enabled })} c={c} />}</td>
      <td className="px-5 py-3 mono text-xs" style={{ color: c.textSecondary }}>{col.last_run ? fmtDateTime(col.last_run) : '—'}</td>
      <td className="px-5 py-3 mono text-xs" style={{ color: !col.enabled ? c.textTertiary : stale ? c.warn : c.ok }}>{col.total ? col.reporting + ' / ' + col.total : '—'}</td>
    </tr>
  );
}
// ===========================================================================
// ADMIN → DATABASE ACCOUNTS (Phase C2, batch 42). The DBOps accounts of every database: which ones the agent uses, when
// each password expires, when it was rotated and when it is due; rotations waiting for an approval (PROD); and the
// actions: Rotate now · Approve / Cancel · Move to the new names · Lock unused legacy accounts. Every action runs on the
// database's own server as an audited WRITE job; no password ever reaches the hub or this page.
// Source: GET /api/credentials (REG_DB_CREDENTIAL_META from the agent's hourly report, SEC_CRED_ROTATIONS, CFG_CREDENTIAL_POLICY).
// ===========================================================================
const daysUntil = (iso) => (iso ? Math.round((new Date(iso).getTime() - Date.now()) / 86400000) : null);
function AcctChip({ c, a }) {
  const st = String(a.status || '');
  const bad = /EXPIRED|LOCKED/.test(st); const d = daysUntil(a.expires);
  const tone = bad ? (a.in_use ? 'crit' : 'muted') : d != null && d <= 14 ? (d <= 3 ? 'crit' : 'warn') : a.legacy ? 'muted' : 'ok';
  const col = tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : tone === 'ok' ? c.ok : c.textTertiary;
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] mono px-2 py-0.5 rounded-md whitespace-nowrap" title={`${a.username} · ${st}${a.profile ? ' · profile ' + a.profile : ''}${a.expires ? ' · expires ' + fmtDate(a.expires) : ' · no expiry'}${a.in_use ? ' · used by the agent' : ''}`}
      style={{ color: a.legacy && !a.in_use ? c.textTertiary : c.textPrimary, backgroundColor: c.raised, border: `1px solid ${a.in_use ? hexToRgba(c.signal, 0.45) : c.hairline}` }}>
      <span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: col }} />
      {a.username}
      <span style={{ color: c.textTertiary }}>{bad ? st.toLowerCase() : a.expires ? (d >= 0 ? d + ' d' : 'expired') : a.legacy ? 'legacy' : '—'}</span>
    </span>
  );
}
function RotState({ c, db }) {
  const r = db.open_request; const last = (db.history || [])[0];
  if (r && r.status === 'AWAITING_APPROVAL') return <ToneChip c={c} tone="warn">NEEDS APPROVAL</ToneChip>;
  if (r && r.status === 'QUEUED') return <ToneChip c={c} tone="info">ROTATING…</ToneChip>;
  if (last && last.status === 'FAILED') return <span title={last.result || ''}><ToneChip c={c} tone="crit">LAST ROTATION FAILED</ToneChip></span>;
  if (last && last.status === 'DONE') return <span className="text-[11px]" style={{ color: c.textTertiary }} title={last.result || ''}>rotated {fmtDate(last.requested_at)}</span>;
  return <span className="text-[11px]" style={{ color: c.textTertiary }}>—</span>;
}
function CredStepList({ c, steps }) {
  if (!steps || !steps.length) return null;
  return (<div className="flex flex-col gap-1.5">{steps.map((s, i) => { const col = s.status === 'error' ? c.crit : s.status === 'warn' ? c.warn : s.status === 'ok' ? c.ok : c.textTertiary; return (
    <div key={i} className="flex items-start gap-2 text-xs"><span className="mt-1 inline-block rounded-full shrink-0" style={{ width: 7, height: 7, backgroundColor: col }} />
      <span className="mono shrink-0" style={{ color: c.textSecondary, minWidth: 110 }}>{s.name}</span><span style={{ color: c.textPrimary, wordBreak: 'break-word' }}>{s.detail}</span></div>); })}</div>);
}
const CRED_ACTIONS = {
  rotate: { label: 'Rotate now', title: (n) => `Rotate the DBOps passwords of ${n}?`, msg: 'Each DBOps account of this database gets a new password on its own server: staged, set with ALTER USER, stored (0600), then verified with a login. The agent switches to it at once. A standby follows through redo.', danger: false },
  migrate: { label: 'Move to new names', title: (n) => `Move ${n} to the new account names?`, msg: 'Creates the MON/OPS accounts on the 180-day profile, logs in with them, then switches the agent to them. The legacy RO/WR accounts are left as they are (lock them later). Run the dry run first if unsure.', danger: false },
  retire: { label: 'Lock legacy accounts', title: (n) => `Lock the unused legacy accounts of ${n}?`, msg: 'Locks C##DBOPS_RO/WR or DBOPS_RO/WR — only those nothing uses: no session now, no login in the last 24 hours, not in any credential file on the server. Reversible (ACCOUNT UNLOCK).', danger: true },
};
function AdminCredentialsPage({ c, perms }) {
  const [data, setData] = useState(null); const [err, setErr] = useState(null); const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState(null); const [busy, setBusy] = useState(false); const [result, setResult] = useState(null);
  const canRun = (perms || []).includes('run.actions');
  const load = useCallback(() => { api('/api/credentials').then((d) => { setData(d); setErr(null); }).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  if (err && !data) return <LiveErr c={c} msg={err} />;
  if (!data) return <LiveSpinner c={c} />;
  const pol = data.policy || {};
  const dbs = (data.databases || []).filter((d) => d.type !== 'ATP');
  const rows = dbs.filter((d) => !q || (d.name + ' ' + d.host + ' ' + d.env + ' ' + d.accounts.map((a) => a.username).join(' ')).toLowerCase().includes(q.toLowerCase()));
  const inUse = dbs.flatMap((d) => d.accounts.filter((a) => a.in_use));
  const nextDue = (d) => { const xs = d.accounts.filter((a) => a.in_use && !a.legacy && a.next_due).map((a) => a.next_due).sort(); return xs[0] || null; };
  const dueSoon = dbs.filter((d) => { const n = daysUntil(nextDue(d)); return n != null && n <= 30; });
  const awaiting = dbs.filter((d) => d.open_request && d.open_request.status === 'AWAITING_APPROVAL');
  const legacyInUse = dbs.filter((d) => d.accounts.some((a) => a.legacy && a.in_use));
  const legacyOpen = dbs.filter((d) => d.accounts.some((a) => a.legacy && !a.in_use && !/LOCKED/.test(String(a.status))));
  const run = async () => {
    const { kind, db, dry, request } = confirm; setBusy(true);
    try {
      const r = request ? await api('/api/credentials/' + kind, { method: 'POST', body: JSON.stringify({ request_id: request.id }) })
                        : await api('/api/credentials/action', { method: 'POST', body: JSON.stringify({ db_id: db.id, kind, dry_run: !!dry }) });
      setResult({ title: `${db.name} — ${kind === 'approve' ? 'rotation approved' : kind === 'cancel' ? 'request cancelled' : CRED_ACTIONS[kind].label.toLowerCase()}${dry ? ' (dry run)' : ''}`, r });
    } catch (e) { setResult({ title: db.name, r: { ok: false, steps: [{ name: 'error', status: 'error', detail: e.message }] } }); }
    setBusy(false); setConfirm(null); load();
  };
  const btn = (label, onClick, tone, title) => (<button onClick={onClick} disabled={!canRun} title={canRun ? title || '' : 'Needs the run.actions permission'} className="focusable text-[11px] px-2.5 py-1 rounded-md whitespace-nowrap"
    style={{ backgroundColor: tone === 'signal' ? c.signal : c.raised, color: tone === 'signal' ? c.onSignal : tone === 'crit' ? c.crit : c.textPrimary, border: `1px solid ${tone === 'signal' ? c.signal : c.hairline}`, opacity: canRun ? 1 : 0.5 }}>{label}</button>);
  const th = 'text-left font-normal px-4 py-2 text-xs';
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiTile c={c} label="Accounts the agents use" value={inUse.length} sub={`${inUse.filter((a) => !a.legacy).length} on the new names · ${inUse.filter((a) => a.legacy).length} legacy`} />
        <KpiTile c={c} label="Rotation due ≤ 30 days" value={dueSoon.length} sub={dueSoon.length ? dueSoon.slice(0, 3).map((d) => d.name).join(', ') : `rotation at ${pol.rotate_after_days || 150} of ${pol.expiry_days || 180} days`} tone={dueSoon.some((d) => daysUntil(nextDue(d)) <= 0) ? 'warn' : undefined} />
        <KpiTile c={c} label="Waiting for approval" value={awaiting.length} sub={awaiting.length ? awaiting.map((d) => d.name).join(', ') : 'nothing waiting'} tone={awaiting.length ? 'warn' : undefined} />
        <KpiTile c={c} label="Still on legacy names" value={legacyInUse.length} sub={legacyInUse.length ? 'move them: their passwords never expire' : legacyOpen.length ? `${legacyOpen.length} database(s) with unused legacy accounts to lock` : 'all moved'} tone={legacyInUse.length ? 'warn' : undefined} />
      </div>
      <p className="text-[11px] px-1" style={{ color: c.textTertiary }}>
        Policy: passwords expire after {pol.expiry_days} days and are rotated at {pol.rotate_after_days}; alerts {pol.warn_days} days before expiry.
        Automatic rotation: {(pol.auto_envs || []).join(', ') || 'none'}{pol.prod_requires_approval ? '; PROD waits for an approval.' : '.'} Passwords live only on each database's own server (db_creds/, mode 0600) — never here.
      </p>
      <SectionCard c={c} title={`Database accounts (${rows.length}${rows.length !== dbs.length ? ' of ' + dbs.length : ''})`}
        source="GET /api/credentials: REG_DB_CREDENTIAL_META (agent report, hourly: DBA_USERS status / profile / expiry), SEC_CRED_ROTATIONS (requests and results), CFG_CREDENTIAL_POLICY. Next due = password set + rotate-after days."
        action={<TabSearch c={c} value={q} onChange={setQ} placeholder="Filter databases or accounts…" />}>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className={th}>Database</th><th className={th}>Accounts</th><th className={th}>Next rotation</th><th className={th}>State</th><th className={th + ' text-right'}>Actions</th></tr></thead>
          <tbody>{rows.map((d) => { const nd = nextDue(d); const n = daysUntil(nd); const r = d.open_request;
            const legacyUsed = d.accounts.some((a) => a.legacy && a.in_use); const legacyIdle = d.accounts.some((a) => a.legacy && !a.in_use && !/LOCKED/.test(String(a.status)));
            const rotatable = d.accounts.some((a) => a.in_use && !a.legacy);
            return (<tr key={d.id} style={{ borderTop: `1px solid ${c.hairline}` }}>
              <td className="px-4 py-3 align-top"><div className="flex items-center gap-2"><span className="mono text-[13px]">{d.name}</span><EnvChip c={c} env={d.env} /></div><p className="text-[11px] mt-0.5" style={{ color: c.textTertiary }}>{d.host}{d.sid ? ' · ' + d.sid : ''}{d.auto_rotates ? ' · rotates automatically' : ' · rotation needs approval'}</p></td>
              <td className="px-4 py-3 align-top"><div className="flex flex-wrap gap-1.5">{d.accounts.length ? d.accounts.map((a) => <AcctChip key={a.username} c={c} a={a} />) : <span className="text-[11px]" style={{ color: c.textTertiary }}>no report yet (agent 1.21.0+)</span>}</div></td>
              <td className="px-4 py-3 align-top mono text-xs whitespace-nowrap" style={{ color: n == null ? c.textTertiary : n <= 0 ? c.warn : c.textSecondary }}>{nd ? (n <= 0 ? 'due now' : 'in ' + n + ' d') : legacyUsed ? 'move first' : '—'}{nd && <p className="text-[10px]" style={{ color: c.textTertiary }}>{fmtDate(nd)}</p>}</td>
              <td className="px-4 py-3 align-top"><RotState c={c} db={d} /></td>
              <td className="px-4 py-3 align-top"><div className="flex flex-wrap justify-end gap-1.5">
                {r && r.status === 'AWAITING_APPROVAL' && <>{btn('Approve rotation', () => setConfirm({ kind: 'approve', db: d, request: r }), 'signal', 'Rotate now as the approver')}{btn('Cancel', () => setConfirm({ kind: 'cancel', db: d, request: r }), null)}</>}
                {rotatable && !(r && r.status === 'AWAITING_APPROVAL') && btn('Rotate now', () => setConfirm({ kind: 'rotate', db: d }), null)}
                {legacyUsed && <>{btn('Dry run', () => setConfirm({ kind: 'migrate', db: d, dry: true }), null, 'Move to the new names: show the plan only')}{btn('Move to new names', () => setConfirm({ kind: 'migrate', db: d }), 'signal')}</>}
                {!legacyUsed && legacyIdle && btn('Lock legacy', () => setConfirm({ kind: 'retire', db: d }), 'crit', 'Lock the legacy accounts nothing uses')}
              </div></td>
            </tr>); })}</tbody></table></div>
      </SectionCard>
      {confirm && (() => { const k = confirm.kind; const meta = CRED_ACTIONS[k] || { title: (nm) => k === 'approve' ? `Approve the password rotation of ${nm}?` : `Cancel the rotation request for ${nm}?`, msg: k === 'approve' ? 'You approve, and it runs now: new passwords on the database’s own server, verified with a login. Recorded with your name.' : 'The request is closed. A new one opens on the next hourly pass while the rotation is still due.', danger: k === 'cancel' };
        return <ConfirmDialog c={c} open busy={busy} danger={meta.danger} prod={!confirm.dry && confirm.db.env === 'PROD' && k !== 'cancel' ? confirm.db.name : null}
          title={meta.title(confirm.db.name) + (confirm.dry ? ' (dry run)' : '')} message={confirm.dry ? 'Shows what would happen. Nothing is created or changed.' : meta.msg}
          confirmLabel={confirm.dry ? 'Run the dry run' : k === 'approve' ? 'Approve and rotate' : k === 'cancel' ? 'Cancel the request' : meta.label} onCancel={() => setConfirm(null)} onConfirm={run} />; })()}
      {result && (<Modal open onClose={() => setResult(null)} title={result.title} c={c} width={640}><div className="p-5 flex flex-col gap-3">
        <div className="flex items-center gap-2">{result.r.ok === true ? <ToneChip c={c} tone="ok">DONE</ToneChip> : result.r.ok === null ? <ToneChip c={c} tone="info">STILL RUNNING</ToneChip> : <ToneChip c={c} tone="crit">FAILED</ToneChip>}
          {result.r.job_id && <span className="text-[11px] mono" style={{ color: c.textTertiary }}>job {result.r.job_id}</span>}</div>
        {result.r.ok === null && <p className="text-xs" style={{ color: c.textSecondary }}>The agent is still working. This page refreshes on its own; the result also appears in the audit log.</p>}
        <CredStepList c={c} steps={result.r.steps} />
        <div className="flex justify-end"><button onClick={() => setResult(null)} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }}>Close</button></div>
      </div></Modal>)}
    </div>
  );
}

function AdminCollectorsPage({ c }) {
  const toast = useToast(); const [cols, setCols] = useState(null); const [err, setErr] = useState('');
  const load = useCallback(() => { api('/api/admin/collectors').then((d) => { setCols(d.collectors || []); setErr(''); }).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { load(); }, [load]);
  async function save(key, body) {
    try { const d = await api('/api/admin/collectors/' + key, { method: 'PUT', body: JSON.stringify(body) }); setCols((cs) => cs.map((x) => (x.key === key ? d.collector : x))); toast.ok(d.collector.label + ': ' + fmtInterval(d.collector.interval_seconds) + (d.collector.enabled ? '' : ' (off)') + ' — agents pick it up within ~25 s'); }
    catch (e) { toast.err(e.message); }
  }
  return (
    <div className="flex flex-col gap-5">
      {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
      <SectionCard c={c} title="Collectors" action={<button onClick={load} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshCw size={12} />Refresh</button>}>
        {!cols ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>Loading…</p> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Collector', 'Runs every', 'Enabled', 'Last data', 'Servers reporting'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{cols.map((col) => <CollectorRow key={col.key} c={c} col={col} onSave={save} />)}</tbody></table>
        )}
        <p className="px-5 py-3 text-[11px]" style={{ color: c.textTertiary, borderTop: `1px solid ${c.hairline}` }}>Applies to every server. Agents fetch the schedule on their next poll (about 25 s) — nothing to restart. "Servers reporting" counts servers heard from within three intervals.</p>
      </SectionCard>
      <SectionCard c={c} title="Not collected yet">
        <div>{PLANNED_COLLECTORS.map((p, i) => (<div key={p.label} className="flex items-center justify-between px-5 py-3" style={{ borderTop: i === 0 ? 'none' : `1px solid ${c.hairline}`, opacity: 0.6 }}><span className="text-sm">{p.label}</span><span className="text-xs" style={{ color: c.textTertiary }}>{p.note}</span></div>))}</div>
      </SectionCard>
    </div>
  );
}
function PrefRow({ c, label, hint, children }) {
  return (<div className="flex items-center justify-between gap-6 py-3" style={{ borderTop: `1px solid ${c.hairline}` }}><div><p className="text-sm">{label}</p>{hint && <p className="text-xs mt-0.5" style={{ color: c.textTertiary }}>{hint}</p>}</div><div className="shrink-0">{children}</div></div>);
}
function ProfilePage({ c, user, theme, setTheme, prefs, setPrefs }) {
  const toast = useToast();
  const [cur, setCur] = useState(''); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [busy, setBusy] = useState(false);
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const inp = { ...sel, width: 260 };
  function applyTheme(v) { try { localStorage.setItem('dbops_theme_override', v); } catch (_e) {} setTheme(v); }
  async function changePw() {
    if (pw.length < 10) { toast.err('New password must be at least 10 characters.'); return; }
    if (pw !== pw2) { toast.err('The two new passwords do not match.'); return; }
    setBusy(true);
    try { await api('/api/auth/password', { method: 'POST', body: JSON.stringify({ current: cur, next: pw }) }); toast.ok('Password changed. Your other sessions were signed out.'); setCur(''); setPw(''); setPw2(''); }
    catch (e) { toast.err(e.message); }
    setBusy(false);
  }
  const seg = (opts, val, on) => (<div className="flex gap-1 rounded-md p-0.5" style={{ backgroundColor: c.raised }}>{opts.map(([v, l]) => (<button key={v} onClick={() => on(v)} className="focusable text-[11px] px-2.5 py-1 rounded transition-colors duration-150" style={{ backgroundColor: val === v ? c.surface : 'transparent', color: val === v ? c.textPrimary : c.textTertiary }}>{l}</button>))}</div>);
  return (
    <div className="flex flex-col gap-5 max-w-3xl">
      <SectionCard c={c} title="Account"><div className="p-5 grid grid-cols-3 gap-6">
        <div><p className="text-xs" style={{ color: c.textTertiary }}>Name</p><p className="text-sm mono mt-1">{(user && user.username) || '—'}</p></div>
        <div><p className="text-xs" style={{ color: c.textTertiary }}>Role</p><p className="text-sm mono mt-1">{(user && user.roles && user.roles[0]) || '—'}</p></div>
        <div><p className="text-xs" style={{ color: c.textTertiary }}>Environments</p><p className="text-sm mono mt-1">{((user && user.envs) || []).join(', ') || '—'}</p></div>
      </div></SectionCard>
      <SectionCard c={c} title="Appearance"><div className="px-5 pb-2">
        <PrefRow c={c} label="Theme" hint="Your own choice on this device">{seg([['dark', 'Dark'], ['light', 'Light'], ['system', 'System']], theme, applyTheme)}</PrefRow>
        <PrefRow c={c} label="Text size" hint="Scales all text in the dashboard">{seg([['sm', 'Small'], ['md', 'Default'], ['lg', 'Large']], prefs.fontSize, (v) => setPrefs({ fontSize: v }))}</PrefRow>
        <PrefRow c={c} label="Reduce motion" hint="Turns off animations and transitions"><Toggle on={!!prefs.reduceMotion} onClick={() => setPrefs({ reduceMotion: !prefs.reduceMotion })} c={c} /></PrefRow>
      </div></SectionCard>
      <SectionCard c={c} title="Defaults"><div className="px-5 pb-2">
        <PrefRow c={c} label="Auto-refresh on start" hint="Applied when the dashboard loads"><select value={prefs.refresh} onChange={(e) => setPrefs({ refresh: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={sel}>{[['off', 'Off'], ['5', '5 seconds'], ['10', '10 seconds'], ['30', '30 seconds'], ['60', '1 minute'], ['300', '5 minutes']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></PrefRow>
        <PrefRow c={c} label="Left panel on start" hint="Collapsed still expands over the page when you hover it">{seg([['open', 'Expanded'], ['collapsed', 'Collapsed']], prefs.sidebar, (v) => setPrefs({ sidebar: v }))}</PrefRow>
      </div><p className="px-5 pb-4 text-[11px]" style={{ color: c.textTertiary }}>Preferences are stored in this browser only.</p></SectionCard>
      <SectionCard c={c} title="Change password"><div className="p-5 flex flex-col gap-3">
        <input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} placeholder="Current password" className="text-sm px-3 py-1.5 rounded-md" style={inp} />
        <input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="New password (10+ characters)" className="text-sm px-3 py-1.5 rounded-md" style={inp} />
        <input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder="Repeat new password" className="text-sm px-3 py-1.5 rounded-md" style={inp} />
        <div><button onClick={changePw} disabled={busy || !cur || !pw} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy || !cur || !pw ? 0.5 : 1 }}>{busy ? 'Changing…' : 'Change password'}</button></div>
      </div></SectionCard>
    </div>
  );
}


// ===========================================================================
// PHASE 5 UI — Capacity planning (live) + full audit log (live)
// Both pull from the live hub (Phase 5 backend). Demo-data-free by design.
// ===========================================================================
// Color-code "time to full" + growth for a predicted_full_date.
function capacityTone(c, predictedFullDate, growthPctPerDay) {
  if (!predictedFullDate || !growthPctPerDay || growthPctPerDay <= 0) {
    return { color: c.textTertiary, label: '—' };
  }
  const days = Math.ceil((new Date(predictedFullDate) - new Date()) / 86400000);
  if (days <= 0) return { color: c.crit, label: 'full now' };
  if (days <= 14) return { color: c.crit, label: days + 'd' };
  if (days <= 60) return { color: c.warn, label: days + 'd' };
  return { color: c.ok, label: days + 'd' };
}

// Capacity table body — shared by the fleet CapacityPage and the per-DB CapacityTab.
// `rows` is the /api/capacity/tablespaces response shape.
function CapacityTable({ c, rows, showDb = false, onNavigateDb }) {
  return (
    <table className="w-full text-sm">
      <thead><tr style={{ color: c.textTertiary }} className="text-xs">
        {showDb && <th className="text-left px-5 py-2">Database</th>}
        <th className="text-left px-5 py-2">Tablespace</th>
        <th className="text-left px-5 py-2" style={{ width: 180 }}>Used %</th>
        <th className="text-right px-5 py-2">Free (GB)</th>
        <th className="text-right px-5 py-2">Growth %/day</th>
        <th className="text-right px-5 py-2">Full in</th>
        <th className="text-right px-5 py-2">Predicted full</th>
      </tr></thead>
      <tbody>
        {rows.map((t) => {
          const usedGb = t.free_gb != null ? t.free_gb.toFixed(1) : null;
          const growth = t.growth_pct_per_day;
          const tone = capacityTone(c, t.predicted_full_date, growth);
          const insufficient = t.history_days != null && t.history_days < 7;
          const rowKey = (showDb ? t.database_id + '|' : '') + t.tablespace_name;
          return (
            <tr key={rowKey} className="row-hover transition-colors duration-150"
               style={{ borderTop: `1px solid ${c.hairline}`, cursor: (showDb && onNavigateDb) ? 'pointer' : 'default' }}
               onClick={showDb && onNavigateDb ? () => onNavigateDb(t.database_id) : undefined}>
              {showDb && (<td className="px-5 py-2.5 mono" style={{ color: c.textSecondary }}>{t.database_id}</td>)}
              <td className="px-5 py-2.5 mono">{t.tablespace_name}</td>
              <td className="px-5 py-2.5">
                {t.used_pct != null ? (
                  <div className="flex items-center gap-2"><span className="mono text-xs w-9">{t.used_pct}%</span><Bar1 pct={t.used_pct} c={c} /></div>
                ) : <span style={{ color: c.textTertiary }}>—</span>}
              </td>
              <td className="px-5 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{usedGb ?? '—'}</td>
              <td className="px-5 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{growth != null ? (growth > 0 ? '+' : '') + growth.toFixed(3) : '—'}</td>
              <td className="px-5 py-2.5 text-right">
                {insufficient ? (
                  <span className="text-xs mono" title={"Only " + t.history_days + " of 7 days of history — prediction unavailable"} style={{ color: c.textTertiary }}>{t.history_days}/7d hist.</span>
                ) : (
                  <span className="text-xs mono" style={{ color: tone.color, fontWeight: 500 }}>{tone.label}</span>
                )}
              </td>
              <td className="px-5 py-2.5 text-right mono" style={{ color: tone.color }}>{t.predicted_full_date || '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// ---- CapacityPage: fleet-wide tablespace capacity (top-level rail page) ----
function CapacityPage({ c, servers, onNavigate }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);

  function load() {
    setErr(null);
    api('/api/capacity/tablespaces').then((d) => setRows(d.tablespaces || [])).catch((e) => { setRows([]); setErr(e.message); });
  }
  useEffect(() => { load(); }, []);

  const filling = (rows || []).filter((t) => t.growth_pct_per_day != null && t.growth_pct_per_day > 0).length;
  const pendingHist = (rows || []).filter((t) => t.history_days != null && t.history_days < 7).length;
  const dbCount = new Set((rows || []).map((t) => t.database_id)).size;

  function navDb(dbId) {
    for (const s of servers) for (const d of (s.databases || [])) {
      if (d.id === dbId) { onNavigate('db-' + d.id, 'tablespaces'); return; }
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <SectionCard c={c}>
        <div className="p-5 flex items-center justify-between">
          <div className="flex gap-8">
            {[
              { label: 'Databases', value: dbCount },
              { label: 'Tablespaces', value: (rows || []).length },
              { label: 'Filling (growth > 0)', value: filling },
              { label: 'Awaiting 7d history', value: pendingHist },
            ].map((s) => (
              <div key={s.label}>
                <p className="text-xs mono" style={{ color: c.textTertiary }}>{s.label}</p>
                <p className="text-lg font-medium mono mt-0.5">{s.value}</p>
              </div>
            ))}
          </div>
          <button onClick={load} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, color: c.textSecondary }} title="Refresh">
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
        <p className="px-5 pb-3 text-xs" style={{ color: c.textTertiary }}>
          Growth + predicted-full come from the 14-day REGR_SLOPE over MET_TABLESPACE_RAW.
          A tablespace shows "N/7d hist." until it has a week of telemetry, after which a
          growth rate + predicted-full-date appear.
        </p>
      </SectionCard>

      <SectionCard c={c} title="Fleet tablespace capacity">
        {rows === null ? (
          <div className="p-20 text-center text-sm" style={{ color: c.textTertiary }}>Loading capacity…</div>
        ) : rows.length === 0 ? (
          <EmptyState c={c} title="No tablespace capacity data" subtitle="Telemetry will populate this once the agents report tablespace metrics (and the nightly rollup MV refreshes)." />
        ) : err ? (
          <div className="p-20 text-center text-sm" style={{ color: c.crit }}>{err}</div>
        ) : (
          <CapacityTable c={c} rows={rows} showDb onNavigateDb={navDb} />
        )}
      </SectionCard>
    </div>
  );
}


// ---- Audit viewer (batch 19 timeline + batch 23 admin views): Activity · Sign-ins · People. view.audit only. ----
const AUDIT_CATS = [['', 'Everything'], ['ACTION', 'Actions'], ['AUTH', 'Sign-ins'], ['USER', 'Users'], ['REGISTRY', 'Registry'], ['AGENT', 'Agents'], ['SETTINGS', 'Settings'], ['AUDIT', 'Audit'], ['OTHER', 'Other']];
const AUDIT_RANGES = [['1h', 'Last hour', 3600e3], ['24h', 'Last 24 h', 86400e3], ['7d', 'Last 7 days', 7 * 86400e3], ['30d', 'Last 30 days', 30 * 86400e3], ['all', 'All time', 0]];
const AUDIT_LABEL = {
  login: 'Signed in', login_failed: 'Failed sign-in', logout: 'Signed out', password_changed: 'Changed own password', password_set_via_link: 'Set password via link',
  user_created: 'Created user', user_updated: 'Changed user', user_deleted: 'Deleted user', reset_link_sent: 'Sent password link',
  server_added: 'Added server', server_added_quick: 'Added server (quick)', database_added: 'Added database', database_removed: 'Removed database', database_sid_set: 'Set database SID', pdb_added: 'Added PDB', server_removed: 'Removed server',
  atp_wallet_uploaded: 'Uploaded ATP wallet', atp_database_added: 'Added ATP database', agent_enrolled: 'Agent enrolled', agent_revoke: 'Revoked agent credential', agent_regenerate: 'Regenerated install token',
  agent_setup: 'Completed server setup', install_command_generated: 'Generated install command', collector_changed: 'Changed collector', action_refused: 'Action refused', audit_exported: 'Exported the audit trail', logtables_resolved: 'Re-detected log tables',
};
// one-click answers to the questions an admin actually asks. Each sets a complete filter state.
const AUDIT_QUICK = [
  { k: 'failed-login', label: 'Failed sign-ins', set: { cat: 'AUTH', action: 'login_failed' } },
  { k: 'denied', label: 'Everything denied', set: { outcome: 'DENIED' } },
  { k: 'failed', label: 'Everything that failed', set: { outcome: 'FAILED' } },
  { k: 'users', label: 'User changes', set: { cat: 'USER' } },
  { k: 'registry', label: 'Registry changes', set: { cat: 'REGISTRY' } },
  { k: 'agents', label: 'Agent changes', set: { cat: 'AGENT' } },
  { k: 'settings', label: 'Settings changes', set: { cat: 'SETTINGS' } },
];
const auditLabel = (a) => AUDIT_LABEL[a] || String(a || '').replace(/_/g, ' ');
const fmtMs = (ms) => (ms == null ? '—' : ms < 1000 ? ms + ' ms' : ms < 60000 ? (ms / 1000).toFixed(1) + ' s' : Math.round(ms / 60000) + ' min');
const prettyJson = (v) => { if (v == null || v === '') return ''; try { return JSON.stringify(JSON.parse(v), null, 2); } catch (_e) { return String(v); } };
const ago = (iso) => { if (!iso) return '—'; const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000); return s < 60 ? Math.round(s) + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago'; };
const showVal = (v) => (v == null ? '—' : Array.isArray(v) ? (v.length ? v.join(', ') : '(none)') : typeof v === 'object' ? JSON.stringify(v) : String(v));
// "before → after" rows for an event whose detail carries the previous values (user changes). Only fields that really changed.
function auditChanges(detailText) {
  let d; try { d = JSON.parse(detailText); } catch (_e) { return null; }
  if (!d || typeof d.before !== 'object' || d.before === null) return null;
  const rows = [];
  for (const k of Object.keys(d.before)) { if (d[k] !== undefined && JSON.stringify(d[k]) !== JSON.stringify(d.before[k])) rows.push({ field: k, before: d.before[k], after: d[k] }); }
  if (d.password_reset_by_admin) rows.push({ field: 'password', before: '(not shown)', after: 'reset by an admin' });
  const rest = { ...d }; delete rest.before; delete rest.password_reset_by_admin;
  return { rows, rest, was: d.before };
}
function AuditDrawer({ c, entryKey, base, onClose, onFilter }) {
  const [full, setFull] = useState(null); const [err, setErr] = useState(''); const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true; setFull(null); setErr('');
    if (entryKey) api('/api/audit/entry?key=' + encodeURIComponent(entryKey)).then((d) => live && setFull(d)).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [entryKey]);
  useEffect(() => { const esc = (e) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, [onClose]);
  if (!entryKey) return null;
  const e = full || base || {}; const tone = e.outcome === 'OK' ? c.ok : e.outcome === 'FAILED' ? c.crit : e.outcome === 'DENIED' ? c.warn : c.signal;
  const row = (l, v) => (v == null || v === '' ? null : <div className="flex gap-3 py-1.5" style={{ borderTop: `1px solid ${c.hairline}` }}><span className="text-xs shrink-0" style={{ width: 96, color: c.textTertiary }}>{l}</span><span className="text-xs mono" style={{ color: c.textPrimary, wordBreak: 'break-word' }}>{v}</span></div>);
  const block = (l, v) => { const t = prettyJson(v); return t ? (<div className="flex flex-col gap-1"><span className="text-xs" style={{ color: c.textTertiary }}>{l}</span><pre className="text-[11px] mono p-2.5 rounded-md" style={{ backgroundColor: c.void, color: c.textSecondary, maxHeight: 220, overflow: 'auto', border: `1px solid ${c.hairline}`, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{t}</pre></div>) : null; };
  async function copy() { if (await copyText(JSON.stringify(full || base, null, 2))) { setCopied(true); setTimeout(() => setCopied(false), 1200); } }
  const ch = full && full.kind === 'event' ? auditChanges(full.detail) : null;
  const pill = { backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` };
  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-end" style={{ backgroundColor: 'rgba(0,0,0,0.35)' }} onClick={onClose}>
      <div onClick={(ev) => ev.stopPropagation()} className="h-full overflow-y-auto flex flex-col" style={{ width: 520, maxWidth: '100%', backgroundColor: c.surface, borderLeft: `1px solid ${c.hairline}` }}>
        <div className="flex items-start justify-between px-5 py-4" style={{ borderBottom: `1px solid ${c.hairline}` }}>
          <div className="min-w-0"><p className="text-sm font-medium">{auditLabel(e.action)}</p><p className="text-xs mono mt-0.5" style={{ color: c.textTertiary }}>{entryKey}</p></div>
          <div className="flex items-center gap-2 shrink-0"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(tone, 0.14), color: tone }}>{e.outcome || '—'}</span><button onClick={onClose} aria-label="Close" className="focusable p-1 rounded-md" style={{ color: c.textTertiary }}><X size={16} /></button></div>
        </div>
        <div className="p-5 flex flex-col gap-4">
          {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
          {onFilter && (e.actor || (e.targetType && e.targetId != null) || e.ip) && (
            <div className="flex flex-wrap gap-2">
              {e.actor && <button onClick={() => { onFilter({ actor: e.actor }); onClose(); }} className="focusable text-[11px] px-2.5 py-1 rounded-md" style={pill}>All activity by {e.actor}</button>}
              {e.targetType && e.targetId != null && <button onClick={() => { onFilter({ tgt: { type: e.targetType, id: e.targetId, label: e.target || e.targetType + ' #' + e.targetId } }); onClose(); }} className="focusable text-[11px] px-2.5 py-1 rounded-md" style={pill}>Everything on {e.target || e.targetType + ' #' + e.targetId}</button>}
              {e.ip && <button onClick={() => { onFilter({ ip: e.ip }); onClose(); }} className="focusable text-[11px] px-2.5 py-1 rounded-md" style={pill}>Everything from {e.ip}</button>}
            </div>)}
          <div>
            {row('When', e.at ? fmtDateTime(e.at) : null)}{row('Who', e.actor)}{row('Category', e.category)}{row('Target', e.target ? (e.targetType ? e.targetType + ' · ' : '') + e.target : null)}
            {row('From', e.ip)}{row('Took', e.durationMs != null ? fmtMs(e.durationMs) : null)}{row('Action version', e.version != null ? 'v' + e.version : null)}{row('Lane', e.lane)}{row('Ticket', e.ticket)}
            {row('Queued', full && full.queuedAt ? fmtDateTime(full.queuedAt) : null)}{row('Dispatched', full && full.dispatchedAt ? fmtDateTime(full.dispatchedAt) : null)}{row('Finished', full && full.finishedAt ? fmtDateTime(full.finishedAt) : null)}
            {row('Browser', e.userAgent)}
          </div>
          {!full && !err && <p className="text-xs" style={{ color: c.textTertiary }}>Loading full record…</p>}
          {ch && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs" style={{ color: c.textTertiary }}>What changed</span>
              {ch.rows.length === 0 ? <p className="text-xs" style={{ color: c.textTertiary }}>No field values differ from before (was: {showVal(ch.was)}).</p> : (
                <div className="rounded-md overflow-hidden" style={{ border: `1px solid ${c.hairline}` }}>
                  {ch.rows.map((r, i) => (
                    <div key={r.field} className="grid text-xs" style={{ gridTemplateColumns: '84px 1fr 1fr', borderTop: i ? `1px solid ${c.hairline}` : 'none' }}>
                      <span className="px-2.5 py-1.5" style={{ color: c.textTertiary }}>{r.field}</span>
                      <span className="px-2.5 py-1.5 mono" style={{ color: c.crit, backgroundColor: hexToRgba(c.crit, 0.07), wordBreak: 'break-word' }}>{showVal(r.before)}</span>
                      <span className="px-2.5 py-1.5 mono" style={{ color: c.ok, backgroundColor: hexToRgba(c.ok, 0.07), wordBreak: 'break-word' }}>{showVal(r.after)}</span>
                    </div>))}
                </div>)}
            </div>)}
          {full && block('Details', ch ? JSON.stringify(ch.rest) : full.detail)}{full && block('Parameters used', full.params)}{full && block('Output', full.output)}{full && block('Before state', full.before)}{full && block('After state', full.after)}
        </div>
        <div className="mt-auto flex justify-end gap-2 px-5 py-4" style={{ borderTop: `1px solid ${c.hairline}` }}>
          <button onClick={copy} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}><Copy size={12} />{copied ? 'Copied' : 'Copy as JSON'}</button>
          <button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>Close</button>
        </div>
      </div>
    </div>, document.body);
}
const AUDIT_EMPTY = { cat: '', outcome: '', actor: '', action: '', ip: '', tgt: null, q: '' };
function AuditLogPage({ c }) {
  const [tab, setTab] = useState('activity');
  const [entries, setEntries] = useState(null); const [err, setErr] = useState(''); const [more, setMore] = useState({ has: false, next: null }); const [busy, setBusy] = useState(false);
  const [range, setRange] = useState('24h'); const [f, setF] = useState(AUDIT_EMPTY); const [reads, setReads] = useState(false); const [qd, setQd] = useState('');
  const [live, setLive] = useState(false); const [sum, setSum] = useState(null); const [open, setOpen] = useState(null); const [fac, setFac] = useState({ actors: [], actions: [], ips: [] });
  const [people, setPeople] = useState(null); const [sig, setSig] = useState(null); const [sess, setSess] = useState(null); const [tabErr, setTabErr] = useState('');
  useEffect(() => { const t = setTimeout(() => setQd(f.q), 350); return () => clearTimeout(t); }, [f.q]);
  const patch = (p) => setF((cur) => ({ ...cur, ...p }));
  const jump = (p) => { setF({ ...AUDIT_EMPTY, ...p }); setTab('activity'); };           // "show me everything about this" — from any tab / the detail panel
  const rangeQs = useCallback(() => { const p = new URLSearchParams(); const r = AUDIT_RANGES.find((x) => x[0] === range); if (r && r[2]) p.set('from', new Date(Date.now() - r[2]).toISOString()); return p; }, [range]);
  const params = useCallback((before, extra) => {
    const p = rangeQs(); p.set('limit', '100');
    if (f.cat) p.set('cat', f.cat); if (f.outcome) p.set('outcome', f.outcome); if (f.actor) p.set('actor', f.actor); if (f.action) p.set('action', f.action); if (f.ip) p.set('ip', f.ip);
    if (f.tgt) { p.set('tt', f.tgt.type); p.set('tid', String(f.tgt.id)); }
    if (reads) p.set('reads', '1'); if (qd) p.set('q', qd); if (before) p.set('before', before);
    if (extra) for (const k of Object.keys(extra)) p.set(k, extra[k]);
    return p.toString();
  }, [rangeQs, f.cat, f.outcome, f.actor, f.action, f.ip, f.tgt, reads, qd]);
  const load = useCallback(async () => {
    setErr('');
    try { const d = await api('/api/audit?' + params()); setEntries(d.entries || []); setMore({ has: !!d.hasMore, next: d.next }); } catch (e) { setEntries([]); setErr(e.message); }
    api('/api/audit/summary').then(setSum).catch(() => {});
  }, [params]);
  useEffect(() => { if (tab !== 'activity') return; setEntries(null); load(); }, [load, tab]);
  useEffect(() => { api('/api/audit/facets?' + rangeQs().toString()).then(setFac).catch(() => {}); }, [rangeQs]);
  const loadTab = useCallback(() => {
    setTabErr('');
    if (tab === 'people') api('/api/audit/people?' + rangeQs().toString()).then((d) => setPeople(d.people || [])).catch((e) => { setPeople([]); setTabErr(e.message); });
    if (tab === 'signins') {
      api('/api/audit/signins?' + rangeQs().toString()).then(setSig).catch((e) => { setSig({ byIp: [], byUser: [], ready: true }); setTabErr(e.message); });
      api('/api/audit/sessions').then((d) => setSess(d.sessions || [])).catch(() => setSess([]));
    }
  }, [tab, rangeQs]);
  useEffect(() => { setPeople(null); setSig(null); loadTab(); }, [loadTab]);
  useEffect(() => { if (!live) return undefined; const t = setInterval(() => (tab === 'activity' ? load() : loadTab()), 15000); return () => clearInterval(t); }, [live, load, loadTab, tab]);
  async function loadMore() {
    setBusy(true);
    try { const d = await api('/api/audit?' + params(more.next)); setEntries((cur) => { const have = new Set((cur || []).map((x) => x.key)); return [...(cur || []), ...(d.entries || []).filter((x) => !have.has(x.key))]; }); setMore({ has: !!d.hasMore, next: d.next }); } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  // the export is built on the server from the SAME filters (not just the rows loaded here) and is itself audited
  function exportCsv() { const a = document.createElement('a'); a.href = '/api/audit/export?' + params(null, { limit: '500' }); a.download = 'dbops-audit.csv'; document.body.appendChild(a); a.click(); a.remove(); }
  const tone = (o) => (o === 'OK' ? c.ok : o === 'FAILED' ? c.crit : o === 'DENIED' ? c.warn : c.signal);
  const tile = (label, value, hint, color) => (<div className="rounded-lg p-4" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}><p className="text-xs" style={{ color: c.textTertiary }}>{label}</p><p className="text-2xl mono mt-1" style={{ color: color || c.textPrimary }}>{value == null ? '—' : value}</p>{hint && <p className="text-[10px] mt-1" style={{ color: c.textTertiary }}>{hint}</p>}</div>);
  const sel = (on) => ({ backgroundColor: on ? hexToRgba(c.signal, 0.18) : c.raised, color: on ? c.textPrimary : c.textSecondary, border: `1px solid ${c.hairline}` });
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const openEntry = (entries || []).find((e) => e.key === open);
  const chips = [f.cat && ['Type: ' + (AUDIT_CATS.find((x) => x[0] === f.cat) || [0, f.cat])[1], { cat: '' }], f.outcome && ['Result: ' + f.outcome, { outcome: '' }], f.actor && ['Who: ' + f.actor, { actor: '' }], f.action && ['What: ' + auditLabel(f.action), { action: '' }],
    f.ip && ['From: ' + f.ip, { ip: '' }], f.tgt && ['On: ' + f.tgt.label, { tgt: null }]].filter(Boolean);
  const quickOn = (qk) => Object.keys(qk.set).every((k) => f[k] === qk.set[k]) && chips.length === Object.keys(qk.set).length;
  const tabBtn = (id, label) => (<button key={id} onClick={() => setTab(id)} className="focusable text-sm px-4 py-1.5 rounded-md" style={{ backgroundColor: tab === id ? c.raised : 'transparent', color: tab === id ? c.textPrimary : c.textSecondary }}>{label}</button>);
  const rangeBar = (<div className="flex gap-1 flex-wrap">{AUDIT_RANGES.map(([k, l]) => <button key={k} onClick={() => setRange(k)} className="focusable text-xs px-2.5 py-1 rounded-md" style={sel(range === k)}>{l}</button>)}</div>);
  const liveBox = (<label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} style={{ accentColor: c.signal }} />Live (15 s)</label>);
  const burst = (r) => r.failed >= 5 || ((r.accounts || 0) >= 3 && r.failed > 0);
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-5 gap-4">
        {tile('Changes · 24 h', sum && sum.writes + sum.adminChanges, 'actions that changed something + admin changes')}
        {tile('Failures · 24 h', sum && sum.failed, 'failed or timed-out', sum && sum.failed ? c.crit : null)}
        {tile('Denied · 24 h', sum && sum.denied, 'refused / not permitted', sum && sum.denied ? c.warn : null)}
        {tile('Sign-ins · 24 h', sum && sum.loginOk, sum ? sum.loginFailed + ' failed' : '', sum && sum.loginFailed ? c.warn : null)}
        {tile('People active · 24 h', sum && sum.actors)}
      </div>
      {sum && sum.eventsReady === false && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.12), color: c.warn }}>Sign-ins and admin changes are not being recorded yet — apply migration 026. Until then this page shows queued actions only.</div>}
      <div className="flex gap-1 rounded-lg p-1 w-fit" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>{tabBtn('activity', 'Activity')}{tabBtn('signins', 'Sign-ins')}{tabBtn('people', 'People')}</div>

      {tab === 'activity' && (<>
        <SectionCard c={c}>
          <div className="p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {rangeBar}<span style={{ width: 1, height: 18, backgroundColor: c.hairline }} />
              <div className="flex gap-1 flex-wrap">{AUDIT_CATS.map(([k, l]) => <button key={k || 'all'} onClick={() => patch({ cat: k, action: k && f.cat !== k ? '' : f.action })} className="focusable text-xs px-2.5 py-1 rounded-md" style={sel(f.cat === k)}>{l}</button>)}</div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px]" style={{ color: c.textTertiary }}>Quick views</span>
              {AUDIT_QUICK.map((qk) => <button key={qk.k} onClick={() => setF({ ...AUDIT_EMPTY, q: f.q, ...qk.set })} className="focusable text-xs px-2.5 py-1 rounded-md" style={sel(quickOn(qk))}>{qk.label}</button>)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Who" value={f.actor} onChange={(e) => patch({ actor: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={inp}><option value="">Anyone</option>{fac.actors.map((a) => <option key={a} value={a}>{a}</option>)}</select>
              <select aria-label="What" value={f.action} onChange={(e) => patch({ action: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={inp}><option value="">Any action</option>{fac.actions.map((a) => <option key={a} value={a}>{auditLabel(a)}</option>)}</select>
              <select aria-label="Result" value={f.outcome} onChange={(e) => patch({ outcome: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={inp}><option value="">Any result</option><option value="OK">OK</option><option value="FAILED">Failed</option><option value="DENIED">Denied</option></select>
              <select aria-label="From" value={f.ip} onChange={(e) => patch({ ip: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={inp}><option value="">Any source address</option>{fac.ips.map((a) => <option key={a} value={a}>{a}</option>)}</select>
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-md flex-1" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 200 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={f.q} onChange={(e) => patch({ q: e.target.value })} placeholder="Search action, person, target, details…" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {chips.map(([l, clr]) => <button key={l} onClick={() => patch(clr)} className="focusable flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full" style={{ backgroundColor: hexToRgba(c.signal, 0.16), color: c.textPrimary }}>{l}<X size={11} /></button>)}
              {(chips.length > 0 || f.q) && <button onClick={() => setF(AUDIT_EMPTY)} className="focusable text-[11px] underline" style={{ color: c.textTertiary }}>Clear all</button>}
              <span className="flex-1" />
              <label className="flex items-center gap-1.5 text-xs" style={{ color: c.textSecondary }}><input type="checkbox" checked={reads} onChange={(e) => setReads(e.target.checked)} style={{ accentColor: c.signal }} />Include read-only lookups</label>
              {liveBox}
              <button onClick={load} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}><RefreshCw size={13} />Refresh</button>
              <button onClick={exportCsv} disabled={!entries || !entries.length} title="Exports everything matching these filters (up to 5000 rows), not just what is loaded" className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}`, opacity: entries && entries.length ? 1 : 0.5 }}><Download size={13} />Export CSV</button>
            </div>
          </div>
        </SectionCard>
        <SectionCard c={c} title={'Timeline' + (entries ? ` (${entries.length}${more.has ? '+' : ''})` : '')}>
          {entries === null ? <div className="p-16 text-center text-sm" style={{ color: c.textTertiary }}>Loading audit trail…</div>
            : err ? <div className="p-10 text-center text-sm" style={{ color: c.crit }}>{err}</div>
            : entries.length === 0 ? <EmptyState c={c} title="Nothing recorded for this selection" subtitle="Widen the time range, clear a filter, or include read-only lookups." />
            : (
              <>
                <DataTable c={c} rows={entries} rowKey={(e) => e.key} cols={[
                  { key: 'at', label: 'When' }, { key: 'actor', label: 'Who' }, { key: '_what', label: 'What', get: (e) => auditLabel(e.action) }, { key: 'target', label: 'Target' },
                  { key: 'outcome', label: 'Result' }, { key: 'durationMs', label: 'Took', type: 'num' }, { key: 'ip', label: 'From' }, { key: 'category', label: 'Type' }]}
                  renderRow={(e) => (
                    <tr className="row-hover cursor-pointer transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: open === e.key ? c.raised : 'transparent' }} onClick={() => setOpen(e.key)}>
                      <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary, whiteSpace: 'nowrap' }} title={e.at}>{e.at ? fmtDateTime(e.at) : '—'}</td>
                      <td className="px-5 py-2.5">{e.actor ? <button onClick={(ev) => { ev.stopPropagation(); patch({ actor: e.actor }); }} title={'Show only ' + e.actor} className="focusable hover:underline text-left">{e.actor}</button> : <span style={{ color: c.textTertiary }}>system</span>}</td>
                      <td className="px-5 py-2.5"><span>{auditLabel(e.action)}</span>{e.lane === 'READ' && <span className="ml-2 text-[10px] px-1.5 rounded" style={{ backgroundColor: c.raised, color: c.textTertiary }}>read</span>}<span className="block text-[10px] mono" style={{ color: c.textTertiary }}>{e.action}{e.version ? ' v' + e.version : ''}</span></td>
                      <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{e.target && e.targetType && e.targetId != null ? <button onClick={(ev) => { ev.stopPropagation(); patch({ tgt: { type: e.targetType, id: e.targetId, label: e.target } }); }} title="Show everything on this" className="focusable hover:underline text-left mono">{e.target}</button> : (e.target || '—')}</td>
                      <td className="px-5 py-2.5"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(tone(e.outcome), 0.14), color: tone(e.outcome) }}>{e.outcome || '—'}</span></td>
                      <td className="px-5 py-2.5 text-right mono text-xs" style={{ color: c.textSecondary }}>{fmtMs(e.durationMs)}</td>
                      <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{e.ip ? <button onClick={(ev) => { ev.stopPropagation(); patch({ ip: e.ip }); }} title="Show everything from this address" className="focusable hover:underline mono">{e.ip}</button> : '—'}</td>
                      <td className="px-5 py-2.5 text-xs" style={{ color: c.textTertiary }}>{e.category}</td>
                    </tr>)} />
                {more.has && <div className="p-4 text-center" style={{ borderTop: `1px solid ${c.hairline}` }}><button onClick={loadMore} disabled={busy} className="focusable text-xs px-4 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>{busy ? 'Loading…' : 'Load older entries'}</button></div>}
              </>
            )}
        </SectionCard>
      </>)}

      {tab === 'signins' && (<>
        <div className="flex flex-wrap items-center gap-3">{rangeBar}<span className="flex-1" />{liveBox}<button onClick={loadTab} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}><RefreshCw size={13} />Refresh</button></div>
        {tabErr && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{tabErr}</div>}
        {sig && sig.ready === false && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.12), color: c.warn }}>Sign-ins are not being recorded yet — apply migration 026.</div>}
        <SectionCard c={c} title={'Signed in now' + (sess ? ` (${sess.length})` : '')}>
          {sess === null ? <div className="p-8 text-center text-sm" style={{ color: c.textTertiary }}>Loading…</div> : sess.length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>Nobody is signed in.</p> : (
            <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Who', 'Role', 'Scope', 'From', 'Signed in', 'Last active', 'Session ends'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
              <tbody>{sess.map((s, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-5 py-2.5">{s.username}</td><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{(s.roles || []).join(', ')}</td><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{(s.envs || []).join(', ') || '—'}</td><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{s.ip || '—'}</td><td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary }}>{fmtDateTime(s.since)}</td><td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary }}>{ago(s.lastSeen)}</td><td className="px-5 py-2.5 text-xs" style={{ color: c.textTertiary }}>{fmtTime(s.expiresAt)}</td></tr>))}</tbody></table>)}
          <p className="px-5 pb-3 text-[10px]" style={{ color: c.textTertiary }}>Live sessions are held in the hub's memory, so a hub restart signs everyone out.</p>
        </SectionCard>
        <div className="grid grid-cols-2 gap-5">
          <SectionCard c={c} title="By source address" action={<button onClick={() => jump({ cat: 'AUTH' })} className="focusable text-xs" style={{ color: c.signal }}>All sign-in events →</button>}>
            {!sig ? <div className="p-8 text-center text-sm" style={{ color: c.textTertiary }}>Loading…</div> : sig.byIp.length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>No sign-ins in this range.</p> : (
              <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Address', 'OK', 'Failed', 'Accounts failed', 'Last'].map((h) => <th key={h} className="text-left font-normal px-4 py-2 text-xs">{h}</th>)}</tr></thead>
                <tbody>{sig.byIp.map((r) => (<tr key={r.ip || 'none'} className="row-hover cursor-pointer" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => r.ip && jump({ cat: 'AUTH', ip: r.ip })}><td className="px-4 py-2.5 mono text-xs">{r.ip || '—'}</td><td className="px-4 py-2.5 mono text-xs">{r.ok}</td><td className="px-4 py-2.5 mono text-xs" style={{ color: r.failed ? c.warn : c.textSecondary }}>{r.failed}{burst(r) && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: hexToRgba(c.crit, 0.14), color: c.crit }}>burst</span>}</td><td className="px-4 py-2.5 mono text-xs" style={{ color: r.accounts >= 3 ? c.warn : c.textSecondary }}>{r.accounts}</td><td className="px-4 py-2.5 text-xs" style={{ color: c.textTertiary }}>{ago(r.lastAt)}</td></tr>))}</tbody></table>)}
          </SectionCard>
          <SectionCard c={c} title="By account">
            {!sig ? <div className="p-8 text-center text-sm" style={{ color: c.textTertiary }}>Loading…</div> : sig.byUser.length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>No sign-ins in this range.</p> : (
              <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Account', 'OK', 'Failed', 'Addresses', 'Last success'].map((h) => <th key={h} className="text-left font-normal px-4 py-2 text-xs">{h}</th>)}</tr></thead>
                <tbody>{sig.byUser.map((r) => (<tr key={r.actor} className="row-hover cursor-pointer" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => jump({ cat: 'AUTH', actor: r.actor })}><td className="px-4 py-2.5">{r.actor}</td><td className="px-4 py-2.5 mono text-xs">{r.ok}</td><td className="px-4 py-2.5 mono text-xs" style={{ color: r.failed ? c.warn : c.textSecondary }}>{r.failed}</td><td className="px-4 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{r.ips}</td><td className="px-4 py-2.5 text-xs" style={{ color: c.textTertiary }}>{r.lastOkAt ? ago(r.lastOkAt) : 'never'}</td></tr>))}</tbody></table>)}
          </SectionCard>
        </div>
        <p className="text-[11px]" style={{ color: c.textTertiary }}>"Burst" = 5 or more failures from one address, or failures against 3 or more accounts. Repeated failures from the same address are recorded once per 30 s with a count, so a guessing loop cannot flood this table. Failed attempts for a name that is not a real account are grouped as "(unknown account)" and the typed text is not stored.</p>
      </>)}

      {tab === 'people' && (<>
        <div className="flex flex-wrap items-center gap-3">{rangeBar}<span className="flex-1" />{liveBox}<button onClick={loadTab} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}><RefreshCw size={13} />Refresh</button></div>
        {tabErr && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{tabErr}</div>}
        <SectionCard c={c} title={'People' + (people ? ` (${people.length})` : '')}>
          {people === null ? <div className="p-16 text-center text-sm" style={{ color: c.textTertiary }}>Loading…</div> : people.length === 0 ? <EmptyState c={c} title="Nobody was active in this range" subtitle="Widen the time range." /> : (
            <DataTable c={c} rows={people} rowKey={(p) => p.actor} cols={[{ key: 'actor', label: 'Who' }, { key: 'signIns', label: 'Sign-ins', type: 'num' }, { key: 'signInsFailed', label: 'Failed sign-ins', type: 'num' }, { key: 'changes', label: 'Admin changes', type: 'num' }, { key: 'actions', label: 'Actions run', type: 'num' }, { key: 'failed', label: 'Failed', type: 'num' }, { key: 'denied', label: 'Denied', type: 'num' }, { key: 'lastAt', label: 'Last active' }, { key: 'lastIp', label: 'Last from' }]}
              renderRow={(p) => (
                <tr className="row-hover cursor-pointer" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => jump({ actor: p.actor })} title={'Everything ' + p.actor + ' did'}>
                  <td className="px-5 py-2.5">{p.actor}</td><td className="px-5 py-2.5 text-right mono text-xs">{p.signIns}</td>
                  <td className="px-5 py-2.5 text-right mono text-xs" style={{ color: p.signInsFailed ? c.warn : c.textSecondary }}>{p.signInsFailed}</td>
                  <td className="px-5 py-2.5 text-right mono text-xs">{p.changes}</td><td className="px-5 py-2.5 text-right mono text-xs">{p.actions}</td>
                  <td className="px-5 py-2.5 text-right mono text-xs" style={{ color: p.failed ? c.crit : c.textSecondary }}>{p.failed}</td>
                  <td className="px-5 py-2.5 text-right mono text-xs" style={{ color: p.denied ? c.warn : c.textSecondary }}>{p.denied}</td>
                  <td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary }} title={p.lastAt}>{ago(p.lastAt)}</td><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{p.lastIp || '—'}</td>
                </tr>)} />)}
        </SectionCard>
        <p className="text-[11px]" style={{ color: c.textTertiary }}>Click a person to see everything they did. "Actions run" counts queued actions that change something (read-only lookups are excluded). Agents appear as <span className="mono">agent</span>; unknown names are failed sign-in attempts.</p>
      </>)}

      <p className="text-[11px]" style={{ color: c.textTertiary }}>Everything that changes state is recorded with who, when and from where; secrets and passwords are never stored. Visible to admin and Auditor roles only. Audit records cannot be edited or deleted by the application.</p>
      <AuditDrawer c={c} entryKey={open} base={openEntry} onClose={() => setOpen(null)} onFilter={(p) => { setF({ ...AUDIT_EMPTY, ...p }); setTab('activity'); }} />
    </div>
  );
}

// small detail block for the audit expand rows (renders CLOB text / null nicely)
function AuditDetail({ c, label, value }) {
  return (
    <div>
      <p className="text-xs mb-1" style={{ color: c.textTertiary }}>{label}</p>
      {value ? (
        <pre className="mono text-xs whitespace-pre-wrap break-words rounded p-2" style={{ backgroundColor: c.void, color: c.textSecondary, border: `1px solid ${c.hairline}`, maxHeight: 200, overflowY: 'auto' }}>{value}</pre>
      ) : (
        <p className="text-xs" style={{ color: c.textTertiary }}>—</p>
      )}
    </div>
  );
}

const PREF_DEFAULTS = { fontSize: 'md', reduceMotion: false, refresh: '30', sidebar: 'open', sidebarW: 288 };
const FONT_PX = { sm: 14, md: 16, lg: 18 };
function loadPrefs() { try { return { ...PREF_DEFAULTS, ...JSON.parse(localStorage.getItem('dbops_prefs') || '{}') }; } catch (_e) { return { ...PREF_DEFAULTS }; } }

// ===========================================================================
// Notification & Events center (batch 18). EVENTS (something happened: agent connected, server went offline,
// database down/recovered, a write action finished or failed, invite sent) — distinct from Alerts, which are
// active CONDITIONS derived from current state. Visibility is environment-scoped on the hub.
// ===========================================================================
const timeAgo = (iso) => { if (!iso) return ''; const sec = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000); if (sec < 60) return 'just now'; if (sec < 3600) return Math.floor(sec / 60) + ' min ago'; if (sec < 86400) return Math.floor(sec / 3600) + ' h ago'; return Math.floor(sec / 86400) + ' d ago'; };
function useNotifications(toast) {
  const [st, setSt] = useState({ items: [], unread: 0, lastSeen: 0, ready: true });
  const lastId = useRef(null);
  const load = useCallback(async () => {
    try {
      const d = await api('/api/notifications?limit=60');
      setSt(d);
      const top = d.items.length ? d.items[0].id : 0;
      if (lastId.current != null) {            // after the first load, a NEW event also pops a toast (max 3 at once)
        d.items.filter((x) => x.id > lastId.current && x.id > d.lastSeen).slice(0, 3).reverse()
          .forEach((x) => toast[x.severity === 'crit' ? 'err' : x.severity === 'ok' ? 'ok' : 'info'](x.title));
      }
      lastId.current = Math.max(lastId.current || 0, top);
    } catch (_e) { /* keep what we had */ }
  }, [toast]);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  const markRead = useCallback(async () => { try { await api('/api/notifications/read', { method: 'POST', body: '{}' }); await load(); } catch (_e) { /* ignore */ } }, [load]);
  return { ...st, reload: load, markRead };
}
function NotificationBell({ c, n, onNavigate }) {
  const [open, setOpen] = useState(false); const [only, setOnly] = useState('all'); const ref = useRef(null);
  const close = useCallback(() => { setOpen(false); if (n.unread > 0) n.markRead(); }, [n]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) close(); };
    const esc = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', away); window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc); };
  }, [open, close]);
  const sevCol = (s) => (s === 'crit' ? c.crit : s === 'warn' ? c.warn : s === 'ok' ? c.ok : c.signal);
  const items = n.items.filter((x) => only === 'all' || (only === 'problems' ? x.severity === 'crit' || x.severity === 'warn' : true));
  const go = (x) => { if (x.databaseId != null) onNavigate('db-' + x.databaseId); else if (x.serverId != null) onNavigate('srv-' + x.serverId); close(); };
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => (open ? close() : setOpen(true))} className="focusable relative p-1.5 rounded-md transition-colors duration-150" title="Notifications" aria-label="Notifications" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
        {n.unread > 0 ? <BellRing size={14} style={{ color: c.signal }} /> : <Bell size={14} style={{ color: c.textSecondary }} />}
        {n.unread > 0 && <span className="absolute -top-1.5 -right-1.5 text-[10px] mono px-1 rounded-full" style={{ backgroundColor: c.crit, color: '#fff', minWidth: 16, textAlign: 'center' }}>{n.unread > 99 ? '99+' : n.unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 rounded-lg shadow-xl z-50 flex flex-col" style={{ width: 400, maxHeight: 520, backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
          <div className="flex items-center justify-between px-4 py-3" style={{ borderBottom: `1px solid ${c.hairline}` }}>
            <h2 className="text-sm font-medium">Notifications</h2>
            <div className="flex items-center gap-2">
              <div className="flex gap-1 rounded-md p-0.5" style={{ backgroundColor: c.raised }}>{[['all', 'All'], ['problems', 'Problems']].map(([v, l]) => <Chip key={v} c={c} active={only === v} onClick={() => setOnly(v)}>{l}</Chip>)}</div>
              <button onClick={() => n.markRead()} disabled={n.unread === 0} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ color: n.unread ? c.signal : c.textTertiary }}>Mark all read</button>
            </div>
          </div>
          <div style={{ overflowY: 'auto' }}>
            {!n.ready ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Notifications need migration 025 on the database.</p>
              : items.length === 0 ? <p className="p-6 text-sm text-center" style={{ color: c.textTertiary }}>{only === 'problems' ? 'No problems reported.' : 'No events yet.'}</p>
              : items.map((x) => { const Icon = x.severity === 'ok' ? CheckCircle2 : x.severity === 'info' ? Circle : AlertTriangle; const unread = x.id > n.lastSeen; return (
                <button key={x.id} onClick={() => go(x)} className="focusable row-hover w-full text-left flex items-start gap-3 px-4 py-3" style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: unread ? hexToRgba(sevCol(x.severity), 0.06) : 'transparent' }}>
                  <span className="mt-0.5 shrink-0" style={{ color: sevCol(x.severity) }}><Icon size={14} /></span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-2"><span className="text-xs font-medium truncate" style={{ color: c.textPrimary }}>{x.title}</span>{unread && <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: c.signal }} />}</span>
                    {x.message && <span className="block text-[11px] mt-0.5" style={{ color: c.textSecondary, wordBreak: 'break-word' }}>{x.message}</span>}
                    <span className="flex items-center gap-2 mt-1 text-[10px]" style={{ color: c.textTertiary }}><span>{timeAgo(x.at)}</span>{x.env && <span className="mono px-1 rounded" style={{ backgroundColor: c.raised }}>{x.env}</span>}<span>{x.category}</span></span>
                  </span>
                </button>); })}
          </div>
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// SHELL (Batch 34 / Quiet Signal): command palette, fleet strip, live chip, theme toggle, count-up.
// Design doc: references/DBOps-UI-UX-DESIGN.md §7–§8.
// ===========================================================================
const prefersReducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches || !!document.querySelector('.reduce-motion'); } catch (_e) { return false; } };
// Counts from the previous value to the new one (400ms) — only when the value changes; instant under reduced motion.
function CountUp({ value, decimals = 0, format }) {
  const [shown, setShown] = useState(Number(value) || 0); const prev = useRef(Number(value) || 0);
  useEffect(() => {
    const to = Number(value) || 0, from = prev.current; prev.current = to;
    if (from === to || prefersReducedMotion()) { setShown(to); return undefined; }
    let raf; const t0 = performance.now(); const dur = 400;
    const step = (t) => { const k = Math.min(1, (t - t0) / dur); const e = 1 - Math.pow(1 - k, 3); setShown(from + (to - from) * e); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{format ? format(shown) : Number(shown).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}</>;
}
const healthTint = (c, h) => (h === 'crit' ? c.crit : h === 'warn' ? c.warn : h === 'ok' ? hexToRgba(c.ok, 0.55) : c.hairline);
// Fleet strip — one segment per database, coloured by health, on every page (design doc §7.2). Healthy = dim; problems stand out.
function FleetStrip({ c, fleet, onNavigate }) {
  const dbs = (fleet && fleet.data && fleet.data.databases) || [];
  if (!dbs.length) return null;
  const order = { crit: 0, warn: 1, unknown: 2, ok: 3 };
  const list = [...dbs].map((d) => ({ d, h: dbHealth(d) })).sort((a, b) => (order[a.h] ?? 9) - (order[b.h] ?? 9) || String(a.d.name).localeCompare(String(b.d.name)));
  const bad = list.filter((x) => x.h === 'crit' || x.h === 'warn').length;
  return (
    <div className="px-6 flex items-center gap-3" style={{ height: 18 }}>
      <div className="fleet-strip flex-1 flex gap-[3px]" role="list" aria-label={`Fleet health: ${dbs.length} databases, ${bad} need attention`}>
        {list.map(({ d, h }) => (
          <button key={d.id} role="listitem" onClick={() => onNavigate('db-' + d.id)} title={`${dbLabel({ name: d.name, host: d.host })} · ${h === 'ok' ? 'healthy' : h === 'unknown' ? 'no data' : isDownState(d.instance_status) ? d.instance_status : h === 'crit' ? 'critical' : 'warning'}`}
            aria-label={`${d.name} ${h}`} className="flex-1 h-full rounded-full" style={{ minWidth: 6, backgroundColor: healthTint(c, h) }} />
        ))}
      </div>
      <span className="text-[11px] mono shrink-0" style={{ color: bad ? (list[0].h === 'crit' ? c.crit : c.warn) : c.textTertiary }}>{bad ? `${bad} of ${dbs.length} need attention` : `${dbs.length} healthy`}</span>
    </div>
  );
}
function LiveChip({ c, interval, setInterval: setIv, elapsed, options }) {
  const on = interval !== 'off';
  return (
    <label className="relative flex items-center gap-2 h-8 pl-2.5 pr-1.5 rounded-lg cursor-pointer" title="Auto-refresh interval" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
      <span className={on ? 'breathe' : ''} style={{ width: 7, height: 7, borderRadius: 999, backgroundColor: on ? c.signal : c.textTertiary }} />
      <span className="text-xs" style={{ color: c.textSecondary }}>{on ? 'Live' : 'Paused'}<span className="mono ml-1.5" style={{ color: c.textTertiary }}>{elapsed}s</span></span>
      <select value={interval} onChange={(e) => setIv(e.target.value)} aria-label="Auto-refresh interval" className="bare text-xs bg-transparent outline-none cursor-pointer" style={{ color: c.textPrimary, border: 'none' }}>
        {options.map(([v, l]) => <option key={v} value={v} style={{ color: '#111' }}>{l}</option>)}
      </select>
    </label>
  );
}
function ThemeToggle({ c, mode, onToggle }) {
  return (
    <button onClick={onToggle} aria-label={mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} title={mode === 'dark' ? 'Light theme' : 'Dark theme'} className="focusable h-8 w-8 flex items-center justify-center rounded-lg overflow-hidden" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
      <span key={mode} className="pop-in inline-flex" style={{ color: c.textSecondary }}>{mode === 'dark' ? <Sun size={15} /> : <Moon size={15} />}</span>
    </button>
  );
}
// ---- Command palette (Ctrl/⌘K): jump to any page / server / database / PDB, or run a shell action ----
function paletteItems({ servers, fleet, perms, actions }) {
  const fd = Object.fromEntries((((fleet && fleet.data) || {}).databases || []).map((d) => [d.id, d]));
  const out = [];
  const pages = [['overview', 'Overview', LayoutDashboard], ['servers-list', 'All servers', Server], ['capacity', 'Capacity', TrendingUp], ['alerts', 'Alerts', Bell],
    ...(perms.includes('view.audit') ? [['audit', 'Audit log', FileText]] : []), ['admin-users', 'Users & roles', Users], ['admin-registry', 'Registry — add servers & databases', Plus],
    ['admin-collectors', 'Collectors', RefreshCw], ['admin-credentials', 'Database accounts', KeyRound], ['admin-settings', 'System settings', Settings], ['profile', 'Profile & appearance', User]];
  for (const [id, label, icon] of pages) out.push({ group: 'Pages', id, label, icon, hay: label });
  for (const s of servers || []) {
    const env = String(s.environment || '').toUpperCase();
    out.push({ group: 'Servers', id: 'srv-' + s.id, label: s.hostname, sub: (ENV_META[env] || {}).label || env || '', env, icon: s.connectionMethod === 'hub_direct' ? Cloud : Server, mono: true, hay: s.hostname + ' ' + env + ' ' + ((ENV_META[env] || {}).label || '') });
    for (const d of s.databases || []) {
      const h = dbHealth(fd[d.id]);
      out.push({ group: 'Databases', id: 'db-' + d.id, label: d.name, sub: s.hostname, env, health: fd[d.id] ? h : null, icon: Database, mono: true, hay: d.name + ' ' + s.hostname + ' ' + env });
      for (const p of d.pdbs || []) out.push({ group: 'Databases', id: 'pdb-' + p.id, label: p.name, sub: `PDB in ${d.name} · ${s.hostname}`, env, icon: Database, mono: true, pdb: true, hay: p.name + ' ' + d.name + ' ' + s.hostname + ' pdb' });
    }
  }
  for (const a of actions) out.push({ group: 'Actions', id: 'act:' + a.id, label: a.label, icon: a.icon, run: a.run, hint: a.hint, hay: a.label + ' ' + (a.keywords || '') });
  return out;
}
function CommandPalette({ c, open, onClose, servers, fleet, perms, actions, onNavigate }) {
  const [q, setQ] = useState(''); const [act, setAct] = useState(0); const listRef = useRef(null); const inputRef = useRef(null);
  useEffect(() => { if (open) { setQ(''); setAct(0); setTimeout(() => inputRef.current && inputRef.current.focus(), 0); } }, [open]);
  const all = useMemo(() => (open ? paletteItems({ servers, fleet, perms, actions }) : []), [open, servers, fleet, perms, actions]);
  const results = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return all.filter((x) => x.group === 'Pages' || x.group === 'Actions').slice(0, 14);
    const scored = [];
    for (const it of all) {
      const hay = it.hay.toLowerCase(); if (!words.every((w) => hay.includes(w))) continue;
      const l = it.label.toLowerCase(); const score = (l === words[0] ? 0 : l.startsWith(words[0]) ? 1 : l.includes(words[0]) ? 2 : 3) + (it.group === 'Pages' ? 0.5 : 0);
      scored.push([score, it]);
    }
    const order = { Databases: 0, Servers: 1, Pages: 2, Actions: 3 };
    return scored.sort((a, b) => order[a[1].group] - order[b[1].group] || a[0] - b[0]).slice(0, 40).map((x) => x[1]);
  }, [q, all]);
  useEffect(() => { setAct(0); }, [q]);
  useEffect(() => { const el = listRef.current && listRef.current.querySelector('[data-active="1"]'); if (el) el.scrollIntoView({ block: 'nearest' }); }, [act]);
  if (!open) return null;
  const choose = (it) => { if (!it) return; onClose(); if (it.run) it.run(); else onNavigate(it.id); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAct((a) => Math.min(results.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAct((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(results[act]); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };
  let lastGroup = null;
  return createPortal(
    <div className="overlay fixed inset-0 z-[80] flex justify-center px-4" style={{ backgroundColor: 'rgba(5,7,9,0.55)', paddingTop: '12vh' }} onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Command palette" onMouseDown={(e) => e.stopPropagation()} className="pop-in w-full flex flex-col rounded-2xl overflow-hidden self-start" style={{ maxWidth: 640, backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadowPop, maxHeight: '70vh' }}>
        <div className="flex items-center gap-3 px-4 h-14" style={{ borderBottom: `1px solid ${c.hairline}` }}>
          <Search size={17} style={{ color: c.textTertiary }} />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Jump to a database, server or page — or run an action…" aria-label="Command palette search"
            role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-activedescendant={results[act] ? 'cmdk-' + act : undefined}
            className="bare flex-1 min-w-0 bg-transparent text-[15px] outline-none" style={{ color: c.textPrimary }} />
          <kbd className="k">Esc</kbd>
        </div>
        <div ref={listRef} id="cmdk-list" role="listbox" className="flex-1 overflow-y-auto p-2">
          {results.length === 0 && <p className="text-sm text-center py-10" style={{ color: c.textTertiary }}>Nothing matches “{q}”.</p>}
          {results.map((it, i) => {
            const head = it.group !== lastGroup ? <p key={'h' + it.group} className="eyebrow px-2.5 pt-2.5 pb-1" style={{ color: c.textTertiary }}>{it.group}</p> : null; lastGroup = it.group;
            const on = i === act; const I = it.icon || Circle;
            return (<Fragment key={it.id}>{head}
              <div id={'cmdk-' + i} role="option" aria-selected={on} data-active={on ? '1' : '0'} onMouseMove={() => setAct(i)} onClick={() => choose(it)}
                className="relative flex items-center gap-3 px-2.5 h-10 rounded-lg cursor-pointer" style={{ backgroundColor: on ? c.raised : 'transparent' }}>
                {on && <span className="absolute left-0 top-2 bottom-2 rounded-full" style={{ width: 2, backgroundColor: c.signal }} />}
                <I size={15} style={{ color: on ? c.textPrimary : c.textTertiary, opacity: it.pdb ? 0.7 : 1 }} />
                <span className={'text-sm truncate ' + (it.mono ? 'mono' : '')} style={{ color: c.textPrimary }}>{it.label}</span>
                {it.sub && <span className="text-xs truncate" style={{ color: c.textTertiary }}>{it.sub}</span>}
                <span className="ml-auto flex items-center gap-2 shrink-0">
                  {it.env && <span className="inline-block rounded-full" title={it.env} style={{ width: 6, height: 6, backgroundColor: envHue(c, it.env) }} />}
                  {it.health && <StatusDot status={it.health} c={c} size={6} />}
                  {it.hint && <kbd className="k">{it.hint}</kbd>}
                  {on && <CornerDownLeft size={13} style={{ color: c.textTertiary }} />}
                </span>
              </div></Fragment>);
          })}
        </div>
        <div className="flex items-center gap-4 px-4 h-9 text-[11px]" style={{ borderTop: `1px solid ${c.hairline}`, color: c.textTertiary }}>
          <span><kbd className="k">↑</kbd> <kbd className="k">↓</kbd> move</span><span><kbd className="k">↵</kbd> open</span><span><kbd className="k">Esc</kbd> close</span>
          <span className="ml-auto inline-flex items-center gap-1.5"><Sparkles size={12} /><kbd className="k">/</kbd> filter sidebar · <kbd className="k">[</kbd> fold it</span>
        </div>
      </div>
    </div>, document.body);
}
const isMac = () => { try { return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent); } catch (_e) { return false; } };

export default function OpsConsoleV3({ user, onLogout }) {
  // theme = the user's choice ('dark' | 'light' | 'system'); mode = what is actually shown
  const [theme, setThemeRaw] = useState(() => { try { return localStorage.getItem('dbops_theme_override') || 'dark'; } catch (_e) { return 'dark'; } });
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
  const [selectedId, setSelectedId] = useState('overview');
  const [dbTab, setDbTab] = useState('health');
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
  const [search, setSearch] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);
  // keyboard (design doc §8.2): Ctrl/⌘K palette · "/" sidebar filter · "[" fold the sidebar — ignored while typing
  useEffect(() => {
    function onKey(e) {
      if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen((v) => !v); return; }
      const t = e.target; const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') { e.preventDefault(); setSidebarOpen(true); setTimeout(() => { const el = document.getElementById('sidebar-filter'); if (el) el.focus(); }, 60); }
      else if (e.key === '[') { e.preventDefault(); setSidebarOpen((v) => !v); }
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
  useEffect(() => { try { document.title = pageTitle + ' · DBOps'; } catch (_e) {} });   // browser tab shows where you are
  const selectedServer = servers.find((s) => `srv-${s.id}` === selectedId);
  const selectedDb = servers.flatMap((s) => (s.databases || []).map((d) => ({ ...d, hostname: s.hostname, serverId: s.id, environment: d.environment || s.environment }))).find((d) => `db-${d.id}` === selectedId);
  const selectedPdb = (() => { if (!selectedId.startsWith('pdb-')) return null; for (const s of servers) for (const d of s.databases || []) for (const p of d.pdbs || []) if (`pdb-${p.id}` === selectedId) return { ...p, hostname: s.hostname, parentDb: d.name, parentDbId: d.id, version: d.version, role: d.role, cdbMode: 'PDB', environment: d.environment || s.environment }; return null; })();

  let content;
  if (regLoading && servers.length === 0) content = <div className="p-20 text-center text-sm" style={{ color: c.textTertiary }}>Loading registry…</div>;
  else if (selectedId === 'overview') content = (<div className="flex flex-col gap-5"><SetupBanner c={c} servers={servers} onOpen={setSetupFor} /><Overview c={c} fleet={fleet} onNavigate={navigateTo} /></div>);
  else if (selectedId === 'servers-list') content = <ServersListPage c={c} servers={servers} fleet={fleet} onNavigate={navigateTo} />;
  else if (selectedId === 'alerts') content = <AlertsPage c={c} onNavigate={navigateTo} />;
  else if (selectedId === 'profile') content = <ProfilePage c={c} user={user} theme={theme} setTheme={setTheme} prefs={prefs} setPrefs={setPrefs} />;
  else if (selectedId === 'admin-users') content = <AdminUsersPage c={c} />;
  else if (selectedId === 'admin-registry') content = <RegistryPage c={c} servers={servers} reload={reload} canAdmin={(user && user.perms || []).includes('manage.settings')} onOpenSetup={setSetupFor} />;
  else if (selectedId === 'admin-collectors') content = <AdminCollectorsPage c={c} />;
  else if (selectedId === 'admin-credentials') content = <AdminCredentialsPage c={c} perms={(user && user.perms) || []} />;
  else if (selectedId === 'admin-settings') content = <AdminSettingsPage c={c} theme={theme} setTheme={setTheme} refreshInterval={refreshInterval} setRefreshInterval={setRefreshInterval} />;
  else if (selectedId === 'capacity') content = <CapacityPage c={c} servers={servers} onNavigate={navigateTo} />;
  else if (selectedId === 'audit') content = <AuditLogPage c={c} />;
  else if (selectedId.startsWith('bucket-')) content = <BucketView c={c} />;
  else if (selectedId.startsWith('cron-')) content = <CronPage c={c} tick={tick} server={servers.find((x) => `cron-${x.id}` === selectedId)} canManage={(user && user.perms || []).includes('manage.crontab') && (user && user.perms || []).includes('run.actions')} />;
  else if (selectedPdb) content = <DatabaseDetail db={selectedPdb} tab={dbTab} setTab={setDbTab} c={c} scope="pdb" scrollRef={mainScrollRef} viewSearch={viewSearch} tick={tick} />;
  else if (selectedDb) content = <DatabaseDetail db={selectedDb} tab={dbTab} setTab={setDbTab} c={c} scope="root" scrollRef={mainScrollRef} viewSearch={viewSearch} tick={tick} onNavigate={navigateTo} canAdmin={(user && user.perms || []).includes('manage.settings')} onRegistryChanged={reload} canRun={(user && user.perms || []).includes('run.actions')} />;
  else if (selectedServer) content = <ServerDetail server={selectedServer} c={c} canRun={(user && user.perms || []).includes('run.actions')} canAdmin={(user && user.perms || []).includes('manage.settings')} onRegistryChanged={reload} onNavigate={navigateTo} />;
  else content = <Overview c={c} fleet={fleet} onNavigate={navigateTo} />;

  const userPerms = (user && user.perms) || [];
  const railItems = [{ id: 'overview', icon: LayoutDashboard, label: 'Overview' }, { id: 'servers-list', icon: Server, label: 'All servers' }, { id: 'capacity', icon: TrendingUp, label: 'Capacity' }, { id: 'alerts', icon: Bell, label: 'Alerts' }, { id: 'audit', icon: ShieldCheck, label: 'Audit log', show: userPerms.includes('view.audit') }, { id: 'admin-users', icon: Users, label: 'Users & roles' }].filter((r) => r.show !== false);
  const sidebarBody = (overlay) => (
    <div className="h-full flex flex-col pt-4 pb-2 px-2" style={{ backgroundColor: c.surface }}>
      <div className="px-2.5 mb-4 flex items-center justify-between">
        <button onClick={() => navigateTo('overview')} className="focusable flex items-center gap-2.5 rounded-lg" title="Overview"><LogoMark size={26} /><Wordmark color={c.textPrimary} accent={c.signal} size={14} /></button>
        <button onClick={() => { if (overlay) { setSidebarOpen(true); setHoverOpen(false); } else setSidebarOpen(false); }} className="focusable h-7 w-7 flex items-center justify-center rounded-md row-hover" style={{ color: c.textTertiary }} title={overlay ? 'Pin open' : 'Collapse  [ '} aria-label={overlay ? 'Pin the sidebar open' : 'Collapse the sidebar'}>{overlay ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}</button></div>
      <div className="px-1.5 mb-3"><div className="flex items-center gap-2 px-2.5 h-8 rounded-lg" style={{ backgroundColor: c.raised, border: `1px solid ${search ? hexToRgba(c.signal, 0.5) : 'transparent'}` }}><Search size={13} className="shrink-0" style={{ color: c.textTertiary }} /><input id="sidebar-filter" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setSearch(''); e.currentTarget.blur(); } }} placeholder="Filter infrastructure" aria-label="Filter infrastructure" className="bare bg-transparent text-[13px] flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} />{search ? <button onClick={() => setSearch('')} aria-label="Clear filter" className="focusable shrink-0" style={{ color: c.textTertiary }}><X size={13} /></button> : <kbd className="k">/</kbd>}</div></div>
      <InfraNav c={c} envs={infra} query={search} collapsed={collapsed} toggle={toggleExpand} selectedId={selectedId} onSelect={handleSelect} alertCrit={alertCounts.crit || 0} alertWarn={alertCounts.warn || 0} showAudit={((user && user.perms) || []).includes('view.audit')} />
    </div>
  );
  const refreshOptions = [['off', 'Off'], ['5', '5s'], ['10', '10s'], ['30', '30s'], ['60', '1m'], ['300', '5m']];

  return (
    <ToastCtx.Provider value={toastApi}>
    <PipCtx.Provider value={{ activeFor: pipDb, start: startPip, stop: () => setPip(null) }}>
    <div className={"app-root w-full h-screen flex overflow-hidden" + (prefs.reduceMotion ? " reduce-motion" : "")} style={{ backgroundColor: c.void, color: c.textPrimary, '--c-signal-a': hexToRgba(c.signal, 0.28), '--shadow-hover': c.shadowHover, '--c-void': c.void, '--c-surface': c.surface, '--c-raised': c.raised, '--c-hairline': c.hairline, '--c-text-primary': c.textPrimary, '--c-text-secondary': c.textSecondary, '--c-text-tertiary': c.textTertiary, '--c-signal': c.signal }}>
      <style>{GLOBAL_STYLE}</style>
      <aside className="shrink-0 h-full relative" style={{ width: sidebarOpen ? sideW : 64, borderRight: `1px solid ${c.hairline}`, transition: resizing ? 'none' : 'width 220ms cubic-bezier(.2,.8,.2,1)', zIndex: 30, backgroundColor: c.surface, userSelect: resizing ? 'none' : undefined }}
        onMouseEnter={() => { if (sidebarOpen) return; clearTimeout(hoverTimer.current); hoverTimer.current = setTimeout(() => setHoverOpen(true), 120); }}
        onMouseLeave={() => { clearTimeout(hoverTimer.current); hoverTimer.current = setTimeout(() => setHoverOpen(false), 250); }}>
        {sidebarOpen && <div role="separator" aria-orientation="vertical" aria-label="Resize sidebar" title="Drag to resize · double-click to reset" onMouseDown={startResize} onDoubleClick={() => { setSideW(SIDEBAR_DEFAULT); setPrefs({ sidebarW: SIDEBAR_DEFAULT }); }} className="absolute top-0 h-full" style={{ right: -3, width: 6, cursor: 'col-resize', zIndex: 35, backgroundColor: resizing ? hexToRgba(c.signal, 0.5) : 'transparent' }} />}
        {sidebarOpen ? sidebarBody(false) : (
          <>
            <div className="h-full flex flex-col items-center py-4" style={{ backgroundColor: c.surface }}>
              <div className="mb-3"><LogoMark size={28} /></div>
              <button onClick={() => { setSidebarOpen(true); setHoverOpen(false); }} className="focusable p-1.5 rounded-md mb-4 transition-colors duration-150" style={{ color: c.textTertiary }} title="Pin open"><ChevronRight size={15} /></button>
              <div className="flex flex-col gap-1">{railItems.filter((it) => it.show !== false).map((it) => (<button key={it.id} onClick={() => navigateTo(it.id)} className="focusable relative p-2 rounded-lg row-hover" style={{ backgroundColor: selectedId === it.id ? c.raised : 'transparent', color: selectedId === it.id ? c.textPrimary : c.textTertiary }} title={it.label} aria-label={it.label}>{selectedId === it.id && <span className="absolute -left-2 top-2 bottom-2 rounded-full" style={{ width: 2, backgroundColor: c.signal }} />}<it.icon size={17} /></button>))}</div>
            </div>
            {hoverOpen && (<div className="absolute left-0 top-0 h-full overflow-hidden" style={{ width: sideW, backgroundColor: c.surface, borderRight: `1px solid ${c.hairline}`, boxShadow: c.shadowPop, animation: 'sidebar-in 180ms cubic-bezier(.2,.8,.2,1)', zIndex: 40 }}>{sidebarBody(true)}</div>)}
          </>
        )}
      </aside>
      <main className="flex-1 flex flex-col min-w-0 h-full">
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
            <button onClick={() => { reload(); setTick((n) => n + 1); doRefresh(); }} aria-label="Refresh now" title="Refresh now" className="focusable h-8 w-8 flex items-center justify-center rounded-lg" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}><RefreshCw size={14} className={spinning ? 'spin-once' : ''} style={{ color: c.textSecondary }} /></button>
            <NotificationBell c={c} n={notif} onNavigate={navigateTo} />
            <ThemeToggle c={c} mode={mode} onToggle={() => setTheme(mode === 'dark' ? 'light' : 'dark')} />
            <button onClick={() => navigateTo('profile')} className="focusable h-8 w-8 rounded-full flex items-center justify-center text-xs font-semibold ml-1" style={{ backgroundColor: hexToRgba(roleColor, 0.16), color: c.mode === 'light' ? c.signal : roleColor, boxShadow: selectedId === 'profile' ? `0 0 0 2px ${roleColor}` : 'none' }} title={((user && user.username) || '') + ' · profile & settings'} aria-label="Profile and settings">{(user && user.username ? user.username[0] : (userRole && userRole[0]) || '?').toUpperCase()}</button>
            <button onClick={onLogout} className="focusable h-8 w-8 flex items-center justify-center rounded-lg row-hover" style={{ color: c.textTertiary }} title="Sign out" aria-label="Sign out"><LogOut size={15} /></button>
          </div>
        </header>
        <FleetStrip c={c} fleet={fleet} onNavigate={navigateTo} />
        <Modal open={!!setupFor} onClose={() => setSetupFor(null)} title="Server connected — confirm its details" c={c} width={680}><div className="p-5">{setupFor && <PostConnectForm c={c} serverId={setupFor.id} onDone={async () => { setSetupFor(null); await reload(); }} />}</div></Modal>
        <ExportCtx.Provider value={{ lines: [['Page', path.map((x) => x.label).join(' › ')], ...(selectedServer ? [['Server', selectedServer.hostname], ['Environment', selectedServer.environment || '—']] : [])] }}>
        <div ref={mainScrollRef} className="flex-1 overflow-y-auto px-6 pt-3 pb-8"><div key={selectedId} className="page-in">{content}</div></div>
        </ExportCtx.Provider>
      </main>
      <ToastHost c={c} toasts={toasts} dismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />
      <CommandPalette c={c} open={paletteOpen} onClose={() => setPaletteOpen(false)} servers={servers} fleet={fleet} perms={(user && user.perms) || []} onNavigate={navigateTo}
        actions={[
          { id: 'theme', label: mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme', icon: mode === 'dark' ? Sun : Moon, run: () => setTheme(mode === 'dark' ? 'light' : 'dark'), keywords: 'theme dark light appearance' },
          { id: 'system', label: 'Follow the system theme', icon: Settings, run: () => setTheme('system'), keywords: 'theme auto os' },
          { id: 'side', label: sidebarOpen ? 'Collapse the sidebar' : 'Expand the sidebar', icon: sidebarOpen ? ChevronLeft : ChevronRight, run: () => setSidebarOpen((v) => !v), hint: '[', keywords: 'sidebar panel fold' },
          { id: 'refresh', label: 'Refresh now', icon: RefreshCw, run: () => { reload(); setTick((n) => n + 1); doRefresh(); }, keywords: 'reload' },
          { id: 'logout', label: 'Sign out', icon: LogOut, run: onLogout, keywords: 'logout exit' },
        ]} />
      <DrPipWatch c={c} dbId={pipDb} dbLabel={pipLabel} active={pipDb != null} onClose={() => setPip(null)} onOpenTab={() => pipDb != null && navigateTo('db-' + pipDb, 'dataguard')} />
    </div>
    </PipCtx.Provider>
    </ToastCtx.Provider>
  );
}