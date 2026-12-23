// features/about/AboutPage.jsx — Batch 67 (versions in the app): "what exactly is this DBOps?" in one page.
// Data: GET /api/version (version/VERSION.json + RELEASE-NOTES.json on the hub, the schema the migration runner recorded,
// the agents' reported versions). Read-only. Also the one-time "What's new" banner shown after an update.
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Sparkles, X } from 'lucide-react';
import { Lockup } from '../../brand.jsx';
import { api } from '../../lib/api';
import { hexToRgba } from '../../design/tokens';
import { SectionCard } from '../../design/components/card';
import { LiveErr, LiveSpinner, ToneChip, WarnNote } from '../../design/components/core';
import { fmtDateTime } from '../../lib/format';

const SEEN_KEY = 'dbops_seen_version';
const when = (h) => (h.applied_at ? fmtDateTime(String(h.applied_at).length === 10 ? h.applied_at + ' 00:00:00' : h.applied_at) : (h.built ? 'built ' + h.built : '—'));

export function useVersionInfo() {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  useEffect(() => {
    let on = true;
    api('/api/version').then((d) => { if (on) setState({ loading: false, data: d, error: null }); }).catch((e) => { if (on) setState({ loading: false, data: null, error: e.message }); });
    return () => { on = false; };
  }, []);
  return state;
}

function Fact({ c, label, value, tone, hint }) {
  const col = tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : c.textPrimary;
  return (
    <div className="rounded-xl px-4 py-3" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }} data-tip={hint || undefined}>
      <p className="eyebrow" style={{ color: c.textTertiary }}>{label}</p>
      <p className="text-lg mono mt-1" style={{ color: col }}>{value || '—'}</p>
    </div>
  );
}

export function AboutPage({ c, servers = [] }) {
  const { loading, data, error } = useVersionInfo();
  const [open, setOpen] = useState(() => new Set());
  useEffect(() => { if (data && data.current && data.current.version) { try { localStorage.setItem(SEEN_KEY, data.current.version); } catch (_e) {} } }, [data]);
  const hostOf = useMemo(() => Object.fromEntries((servers || []).map((s) => [Number(s.id), s.hostname])), [servers]);
  if (loading) return <LiveSpinner c={c} />;
  if (error) return <LiveErr c={c} msg={error} />;
  const cur = data.current || {};
  const hist = [...(data.history || [])].reverse();
  const notes = data.notes || {};
  const sch = data.schema || {};
  const ag = data.agents || {};
  const toggle = (v) => setOpen((s) => { const n = new Set(s); if (n.has(v)) n.delete(v); else n.add(v); return n; });
  const th = 'text-left font-normal px-4 py-2 text-xs';
  return (
    <div className="flex flex-col gap-5 max-w-5xl">
      {/* Brand 1: the About moment carries the full logo on graphite in both themes (the brand's own surface) */}
      <div className="rounded-2xl px-7 py-6 flex flex-wrap items-center gap-x-8 gap-y-4" style={{ backgroundColor: '#0B0D10', border: `1px solid ${c.hairline}`,
        backgroundImage: 'radial-gradient(ellipse at 0% 50%, rgba(186,252,110,0.10) 0%, rgba(186,252,110,0) 55%), radial-gradient(ellipse at 100% 0%, rgba(34,209,70,0.08) 0%, rgba(34,209,70,0) 50%)' }}>
        <Lockup height={48} textColor="#ECEFF2" title="DBOps — Database Operations" />
        <div className="min-w-0" style={{ color: '#ECEFF2' }}>
          <h1 className="text-xl font-semibold">DBOps {cur.version || '—'}</h1>
          <p className="text-sm" style={{ color: '#A3ABB4' }}>{cur.name || ''}{cur.applied_at ? ' · applied ' + fmtDateTime(String(cur.applied_at).length === 10 ? cur.applied_at + ' 00:00:00' : cur.applied_at) : ''}{cur.applied_by ? ' by ' + cur.applied_by : ''}</p>
        </div>
      </div>
      <WarnNote c={c} list={data.warnings} />
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Fact c={c} label="Hub / web" value={cur.hub || cur.version} />
        <Fact c={c} label="Last batch" value={(data.pending_batches || []).length ? data.pending_batches[data.pending_batches.length - 1].batch : cur.batch} />
        <Fact c={c} label="Schema" value={sch.newest ? sch.newest + (sch.required ? ' (needs ' + sch.required + ')' : '') : 'unknown'} tone={sch.ok ? null : 'crit'} hint="The highest migration recorded by database/dbops_migrate.sh" />
        <Fact c={c} label="Agent package" value={ag.latest} hint="The agent version this hub hands out on update" />
        <Fact c={c} label="Lowest agent accepted" value={ag.min} />
      </div>

      {(data.pending_batches || []).length > 0 && (
        <SectionCard c={c} title={`Applied since ${cur.version} — part of the next release`}>
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Batch', 'What', 'Applied'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.pending_batches.map((p) => (<tr key={p.batch} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-2 mono">{p.batch}</td><td className="px-4 py-2">{p.name}</td><td className="px-4 py-2 mono text-xs">{p.applied_at ? fmtDateTime(p.applied_at) : '—'}</td></tr>))}</tbody></table>
        </SectionCard>
      )}

      <SectionCard c={c} title="Release history">
        <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['', 'Version', 'Name', 'Batches', 'On this system'].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
          <tbody>{hist.map((h) => { const isOpen = open.has(h.version); const n = notes[h.version] || []; return (
            <FragmentRow key={h.version} c={c} h={h} n={n} isOpen={isOpen} onToggle={() => toggle(h.version)} isCurrent={h.version === cur.version} />); })}</tbody></table>
      </SectionCard>

      <SectionCard c={c} title={`Agents (${(ag.list || []).length})`}>
        {(ag.list || []).length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>No agent has reported yet.</p> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Server', 'Version', 'Status', 'Last heartbeat', ''].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
            <tbody>{ag.list.map((a) => (<tr key={a.server_id} style={{ borderTop: `1px solid ${c.hairline}` }}>
              <td className="px-4 py-2 mono">{hostOf[a.server_id] || ('server ' + a.server_id)}</td><td className="px-4 py-2 mono">{a.version || '—'}</td>
              <td className="px-4 py-2 text-xs">{a.status || '—'}</td><td className="px-4 py-2 mono text-xs">{a.last_heartbeat_at ? fmtDateTime(a.last_heartbeat_at) : '—'}</td>
              <td className="px-4 py-2">{a.must_update ? <ToneChip c={c} tone="crit">MUST UPDATE</ToneChip> : a.update_available ? <ToneChip c={c} tone="warn">UPDATE AVAILABLE</ToneChip> : <ToneChip c={c} tone="ok">CURRENT</ToneChip>}</td>
            </tr>))}</tbody></table>)}
      </SectionCard>
      {data.rule && <p className="text-[11px]" style={{ color: c.textTertiary }}>{data.rule}</p>}
    </div>
  );
}
function FragmentRow({ c, h, n, isOpen, onToggle, isCurrent }) {
  return (
    <>
      <tr onClick={n.length ? onToggle : undefined} className={n.length ? 'row-hover cursor-pointer' : ''} style={{ borderTop: `1px solid ${c.hairline}` }}>
        <td className="pl-4 py-2 w-6" style={{ color: c.textTertiary }}>{n.length ? (isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : null}</td>
        <td className="px-4 py-2 mono" style={{ color: isCurrent ? c.signal : c.textPrimary }}>{h.version}</td>
        <td className="px-4 py-2">{h.name}</td><td className="px-4 py-2 mono text-xs">{h.batches || '—'}</td>
        <td className="px-4 py-2 mono text-xs" style={{ color: c.textSecondary }}>{when(h)}</td>
      </tr>
      {isOpen && <tr><td /><td colSpan={4} className="px-4 pb-3"><ul className="list-disc pl-5 text-sm flex flex-col gap-1" style={{ color: c.textSecondary }}>{n.map((x, i) => <li key={i}>{x}</li>)}</ul>
        {Array.isArray(h.batch_list) && h.batch_list.length > 0 && <p className="text-[11px] mt-2" style={{ color: c.textTertiary }}>{h.batch_list.map((b) => 'Batch ' + b.batch + ': ' + b.name).join(' · ')}</p>}</td></tr>}
    </>
  );
}

// One-time notice after an update: shown until the user opens About or dismisses it. The first visit ever only remembers the version.
export function WhatsNewBanner({ c, onOpen }) {
  const { data } = useVersionInfo();
  const [hidden, setHidden] = useState(false);
  const v = data && data.current ? data.current.version : null;
  let seen = null; try { seen = localStorage.getItem(SEEN_KEY); } catch (_e) { seen = null; }
  useEffect(() => { if (v && seen == null) { try { localStorage.setItem(SEEN_KEY, v); } catch (_e) {} } }, [v, seen]);
  if (!v || hidden || seen == null || seen === v) return null;
  const n = (data.notes || {})[v] || [];
  const dismiss = () => { try { localStorage.setItem(SEEN_KEY, v); } catch (_e) {} setHidden(true); };
  return (
    <div className="flex items-center gap-3 rounded-xl px-4 py-3 mb-4 fade-up" style={{ backgroundColor: hexToRgba(c.signal, 0.08), border: `1px solid ${hexToRgba(c.signal, 0.3)}` }}>
      <Sparkles size={16} style={{ color: c.signal }} />
      <p className="text-sm flex-1 min-w-0" style={{ color: c.textSecondary }}><b style={{ color: c.textPrimary }}>DBOps {v}</b>{data.current.name ? ' — ' + data.current.name : ''}{n.length ? ': ' + n[0] : ''}</p>
      <button onClick={() => { dismiss(); onOpen && onOpen(); }} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}>What's new</button>
      <button onClick={dismiss} aria-label="Dismiss" className="focusable p-1 rounded" style={{ color: c.textTertiary }}><X size={14} /></button>
    </div>
  );
}
