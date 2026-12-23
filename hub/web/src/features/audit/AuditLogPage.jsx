// features/audit/AuditLogPage.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../design/components/motion';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { copyText } from '../../lib/exportTables';
import { createPortal } from 'react-dom';
import { hexToRgba } from '../../design/tokens';
import { Copy, Download, Search, X } from 'lucide-react';
import { ago, fmtDateTime, fmtMs, fmtTime } from '../../lib/format';
import { SectionCard } from '../../design/components/card';
import { EmptyState } from '../../design/components/core';
import { DataTable } from '../../design/components/DataTable';
import { Check, Select } from '../../design/components/forms';

// ---- Audit viewer (batch 19 timeline + batch 23 admin views): Activity · Sign-ins · People. view.audit only. ----
export const AUDIT_CATS = [['', 'Everything'], ['ACTION', 'Actions'], ['AUTH', 'Sign-ins'], ['USER', 'Users'], ['REGISTRY', 'Registry'], ['AGENT', 'Agents'], ['SETTINGS', 'Settings'], ['AUDIT', 'Audit'], ['OTHER', 'Other']];
export const AUDIT_RANGES = [['1h', 'Last hour', 3600e3], ['24h', 'Last 24 h', 86400e3], ['7d', 'Last 7 days', 7 * 86400e3], ['30d', 'Last 30 days', 30 * 86400e3], ['all', 'All time', 0]];
export const AUDIT_LABEL = {
  login: 'Signed in', login_failed: 'Failed sign-in', logout: 'Signed out', password_changed: 'Changed own password', password_set_via_link: 'Set password via link',
  user_created: 'Created user', user_updated: 'Changed user', user_deleted: 'Deleted user', reset_link_sent: 'Sent password link',
  server_added: 'Added server', server_added_quick: 'Added server (quick)', database_added: 'Added database', database_removed: 'Removed database', database_sid_set: 'Set database SID', pdb_added: 'Added PDB', server_removed: 'Removed server',
  atp_wallet_uploaded: 'Uploaded ATP wallet', atp_database_added: 'Added ATP database', agent_enrolled: 'Agent enrolled', agent_revoke: 'Revoked agent credential', agent_regenerate: 'Regenerated install token',
  agent_setup: 'Completed server setup', install_command_generated: 'Generated install command', collector_changed: 'Changed collector', action_refused: 'Action refused', audit_exported: 'Exported the audit trail', logtables_resolved: 'Re-detected log tables',
};
// one-click answers to the questions an admin actually asks. Each sets a complete filter state.
export const AUDIT_QUICK = [
  { k: 'failed-login', label: 'Failed sign-ins', set: { cat: 'AUTH', action: 'login_failed' } },
  { k: 'denied', label: 'Everything denied', set: { outcome: 'DENIED' } },
  { k: 'failed', label: 'Everything that failed', set: { outcome: 'FAILED' } },
  { k: 'users', label: 'User changes', set: { cat: 'USER' } },
  { k: 'registry', label: 'Registry changes', set: { cat: 'REGISTRY' } },
  { k: 'agents', label: 'Agent changes', set: { cat: 'AGENT' } },
  { k: 'settings', label: 'Settings changes', set: { cat: 'SETTINGS' } },
];
export const auditLabel = (a) => AUDIT_LABEL[a] || String(a || '').replace(/_/g, ' ');
export const prettyJson = (v) => { if (v == null || v === '') return ''; try { return JSON.stringify(JSON.parse(v), null, 2); } catch (_e) { return String(v); } };
export const showVal = (v) => (v == null ? '—' : Array.isArray(v) ? (v.length ? v.join(', ') : '(none)') : typeof v === 'object' ? JSON.stringify(v) : String(v));
// "before → after" rows for an event whose detail carries the previous values (user changes). Only fields that really changed.
export function auditChanges(detailText) {
  let d; try { d = JSON.parse(detailText); } catch (_e) { return null; }
  if (!d || typeof d.before !== 'object' || d.before === null) return null;
  const rows = [];
  for (const k of Object.keys(d.before)) { if (d[k] !== undefined && JSON.stringify(d[k]) !== JSON.stringify(d.before[k])) rows.push({ field: k, before: d.before[k], after: d[k] }); }
  if (d.password_reset_by_admin) rows.push({ field: 'password', before: '(not shown)', after: 'reset by an admin' });
  const rest = { ...d }; delete rest.before; delete rest.password_reset_by_admin;
  return { rows, rest, was: d.before };
}
export function AuditDrawer({ c, entryKey, base, onClose, onFilter }) {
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
export const AUDIT_EMPTY = { cat: '', outcome: '', actor: '', action: '', ip: '', tgt: null, q: '' };
export function AuditLogPage({ c }) {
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
  const liveBox = (<Check c={c} checked={live} onChange={(v) => setLive(v)} label={"Live (15 s)"} />);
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
              <Select aria-label="Who" value={f.actor} onChange={(e) => patch({ actor: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={inp}><option value="">Anyone</option>{fac.actors.map((a) => <option key={a} value={a}>{a}</option>)}</Select>
              <Select aria-label="What" value={f.action} onChange={(e) => patch({ action: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={inp}><option value="">Any action</option>{fac.actions.map((a) => <option key={a} value={a}>{auditLabel(a)}</option>)}</Select>
              <Select aria-label="Result" value={f.outcome} onChange={(e) => patch({ outcome: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={inp}><option value="">Any result</option><option value="OK">OK</option><option value="FAILED">Failed</option><option value="DENIED">Denied</option></Select>
              <Select aria-label="From" value={f.ip} onChange={(e) => patch({ ip: e.target.value })} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={inp}><option value="">Any source address</option>{fac.ips.map((a) => <option key={a} value={a}>{a}</option>)}</Select>
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-md flex-1" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, minWidth: 200 }}><Search size={13} style={{ color: c.textTertiary }} /><input value={f.q} onChange={(e) => patch({ q: e.target.value })} placeholder="Search action, person, target, details…" className="bg-transparent text-sm flex-1 min-w-0 outline-none" style={{ color: c.textPrimary }} /></div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {chips.map(([l, clr]) => <button key={l} onClick={() => patch(clr)} className="focusable flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full" style={{ backgroundColor: hexToRgba(c.signal, 0.16), color: c.textPrimary }}>{l}<X size={11} /></button>)}
              {(chips.length > 0 || f.q) && <button onClick={() => setF(AUDIT_EMPTY)} className="focusable text-[11px] underline" style={{ color: c.textTertiary }}>Clear all</button>}
              <span className="flex-1" />
              <Check c={c} checked={reads} onChange={(v) => setReads(v)} label={"Include read-only lookups"} />
              {liveBox}
              <button onClick={load} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}><RefreshMark size={13} mono />Refresh</button>
              <button onClick={exportCsv} disabled={!entries || !entries.length} data-tip="Exports everything matching these filters (up to 5000 rows), not just what is loaded" className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}`, opacity: entries && entries.length ? 1 : 0.5 }}><Download size={13} />Export CSV</button>
            </div>
          </div>
        </SectionCard>
        <SectionCard c={c} title={'Timeline' + (entries ? ` (${entries.length}${more.has ? '+' : ''})` : '')}>
          {entries === null ? <div className="p-16 text-center text-sm" style={{ color: c.textTertiary }}>Loading audit trail…</div>
            : err ? <div className="p-10 text-center text-sm" style={{ color: c.crit }}>{err}</div>
            : entries.length === 0 ? <EmptyState c={c} title="Nothing recorded for this selection" subtitle="Widen the time range, clear a filter, or include read-only lookups." />
            : (
              <>
                <DataTable c={c} rows={entries} rowKey={(e) => e.key} rowMenu={(e) => [   // Batch 83: the row's right-click items
                  { id: 'open', label: 'Details', icon: 'open', run: () => setOpen(e.key) },
                  { id: 'who', label: 'Only activity by ' + e.actor, icon: 'user', show: !!e.actor, run: () => patch({ actor: e.actor }) },
                  { id: 'what', label: 'Only this action', icon: 'filter', show: !!e.action, run: () => patch({ action: e.action }) }]} cols={[
                  { key: 'at', label: 'When' }, { key: 'actor', label: 'Who' }, { key: '_what', label: 'What', get: (e) => auditLabel(e.action) }, { key: 'target', label: 'Target' },
                  { key: 'outcome', label: 'Result' }, { key: 'durationMs', label: 'Took', type: 'num' }, { key: 'ip', label: 'From' }, { key: 'category', label: 'Type' }]}
                  renderRow={(e) => (
                    <tr className="row-hover cursor-pointer transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: open === e.key ? c.raised : 'transparent' }} onClick={() => setOpen(e.key)}>
                      <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary, whiteSpace: 'nowrap' }} data-tip={e.at}>{e.at ? fmtDateTime(e.at) : '—'}</td>
                      <td className="px-5 py-2.5">{e.actor ? <button onClick={(ev) => { ev.stopPropagation(); patch({ actor: e.actor }); }} data-tip={'Show only ' + e.actor} aria-label={'Show only ' + e.actor} className="focusable hover:underline text-left">{e.actor}</button> : <span style={{ color: c.textTertiary }}>system</span>}</td>
                      <td className="px-5 py-2.5"><span>{auditLabel(e.action)}</span>{e.lane === 'READ' && <span className="ml-2 text-[10px] px-1.5 rounded" style={{ backgroundColor: c.raised, color: c.textTertiary }}>read</span>}<span className="block text-[10px] mono" style={{ color: c.textTertiary }}>{e.action}{e.version ? ' v' + e.version : ''}</span></td>
                      <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{e.target && e.targetType && e.targetId != null ? <button onClick={(ev) => { ev.stopPropagation(); patch({ tgt: { type: e.targetType, id: e.targetId, label: e.target } }); }} data-tip="Show everything on this" aria-label="Show everything on this" className="focusable hover:underline text-left mono">{e.target}</button> : (e.target || '—')}</td>
                      <td className="px-5 py-2.5"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(tone(e.outcome), 0.14), color: tone(e.outcome) }}>{e.outcome || '—'}</span></td>
                      <td className="px-5 py-2.5 text-right mono text-xs" style={{ color: c.textSecondary }}>{fmtMs(e.durationMs)}</td>
                      <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{e.ip ? <button onClick={(ev) => { ev.stopPropagation(); patch({ ip: e.ip }); }} data-tip="Show everything from this address" aria-label="Show everything from this address" className="focusable hover:underline mono">{e.ip}</button> : '—'}</td>
                      <td className="px-5 py-2.5 text-xs" style={{ color: c.textTertiary }}>{e.category}</td>
                    </tr>)} />
                {more.has && <div className="p-4 text-center" style={{ borderTop: `1px solid ${c.hairline}` }}><button onClick={loadMore} disabled={busy} className="focusable text-xs px-4 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>{busy ? 'Loading…' : 'Load older entries'}</button></div>}
              </>
            )}
        </SectionCard>
      </>)}

      {tab === 'signins' && (<>
        <div className="flex flex-wrap items-center gap-3">{rangeBar}<span className="flex-1" />{liveBox}<button onClick={loadTab} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}><RefreshMark size={13} mono />Refresh</button></div>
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
        <div className="flex flex-wrap items-center gap-3">{rangeBar}<span className="flex-1" />{liveBox}<button onClick={loadTab} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}><RefreshMark size={13} mono />Refresh</button></div>
        {tabErr && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{tabErr}</div>}
        <SectionCard c={c} title={'People' + (people ? ` (${people.length})` : '')}>
          {people === null ? <div className="p-16 text-center text-sm" style={{ color: c.textTertiary }}>Loading…</div> : people.length === 0 ? <EmptyState c={c} title="Nobody was active in this range" subtitle="Widen the time range." /> : (
            <DataTable c={c} rows={people} rowKey={(p) => p.actor} cols={[{ key: 'actor', label: 'Who' }, { key: 'signIns', label: 'Sign-ins', type: 'num' }, { key: 'signInsFailed', label: 'Failed sign-ins', type: 'num' }, { key: 'changes', label: 'Admin changes', type: 'num' }, { key: 'actions', label: 'Actions run', type: 'num' }, { key: 'failed', label: 'Failed', type: 'num' }, { key: 'denied', label: 'Denied', type: 'num' }, { key: 'lastAt', label: 'Last active' }, { key: 'lastIp', label: 'Last from' }]}
              renderRow={(p) => (
                <tr className="row-hover cursor-pointer" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => jump({ actor: p.actor })} data-tip={'Everything ' + p.actor + ' did'}>
                  <td className="px-5 py-2.5">{p.actor}</td><td className="px-5 py-2.5 text-right mono text-xs">{p.signIns}</td>
                  <td className="px-5 py-2.5 text-right mono text-xs" style={{ color: p.signInsFailed ? c.warn : c.textSecondary }}>{p.signInsFailed}</td>
                  <td className="px-5 py-2.5 text-right mono text-xs">{p.changes}</td><td className="px-5 py-2.5 text-right mono text-xs">{p.actions}</td>
                  <td className="px-5 py-2.5 text-right mono text-xs" style={{ color: p.failed ? c.crit : c.textSecondary }}>{p.failed}</td>
                  <td className="px-5 py-2.5 text-right mono text-xs" style={{ color: p.denied ? c.warn : c.textSecondary }}>{p.denied}</td>
                  <td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary }} data-tip={p.lastAt}>{ago(p.lastAt)}</td><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{p.lastIp || '—'}</td>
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
export function AuditDetail({ c, label, value }) {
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
