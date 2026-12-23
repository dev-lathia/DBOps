// features/maintenance/MaintenancePage.jsx — Batch 75 (feature plan 1.3): planned downtime.
//   MaintenancePage   the calendar as an agenda (past 30 days, next 30 days): each window with its target, reason, tentative /
//                     confirmed, and Confirm / End; "Plan downtime" form (one-off or repeating, tentative or confirmed).
//   MaintenanceBar    on a database or server page: the banner while a window is active, "Start maintenance now", "End now".
// GET / POST /api/maintenance… ; writes need manage.maintenance (canManage).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHandoff } from '../../hooks/useHandoff';   // Batch 83
import { Wrench } from 'lucide-react';
import { api } from '../../lib/api';
import { hexToRgba } from '../../design/tokens';
import { SectionCard } from '../../design/components/card';
import { LiveErr, LiveSpinner } from '../../design/components/core';
import { useToast } from '../../design/components/toast';
import { fmtDateTime } from '../../lib/format';
import { ChoiceChips, PickChips, Select } from '../../design/components/forms';

const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const pad = (n) => String(n).padStart(2, '0');
const localInput = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
const hm = (iso) => { const d = new Date(iso); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const dayLabel = (iso) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short' });

// names for scope ids, from the registry list the shell already has
export function useTargetNames(servers) {
  return useMemo(() => {
    const db = {}, srv = {};
    for (const s of servers || []) { srv[s.id] = s.hostname; for (const d of s.databases || []) db[d.id] = d.name + ' (' + s.hostname + ')'; }
    return { db, srv, label: (w) => (w.scope_type === 'DATABASE' ? db[w.scope_id] || 'database ' + w.scope_id : w.scope_type === 'SERVER' ? (srv[w.scope_id] || 'server ' + w.scope_id) + ' (all its databases)' : 'environment ' + w.environment) };
  }, [servers]);
}

export function MaintenancePage({ c, servers, canManage }) {
  const toast = useToast();
  const names = useTargetNames(servers);
  const [st, setSt] = useState({ loading: true, data: null, error: null }); const [form, setForm] = useState(false);
  useHandoff('dbops.plan', (v) => { if (canManage) setForm(v && v.scope_type ? v : true); });   // Batch 83: "Planned downtime…" from a right-click menu
  const load = useCallback(() => { api('/api/maintenance?days_back=30&days_ahead=30').then((d) => setSt({ loading: false, data: d, error: null })).catch((e) => setSt({ loading: false, data: null, error: e.message })); }, []);
  useEffect(() => { load(); }, [load]);
  if (st.loading) return <LiveSpinner c={c} label="Reading maintenance…" />;
  if (st.error) return <LiveErr c={c} msg={st.error} />;
  const now = new Date();
  const occ = [];
  for (const w of st.data.windows || []) for (const o of w.occurrences || []) occ.push({ w, ...o });
  occ.sort((a, b) => new Date(a.start) - new Date(b.start));
  const upcoming = occ.filter((o) => new Date(o.end) >= now), past = occ.filter((o) => new Date(o.end) < now).reverse();
  async function act(w, what) {
    try { await api('/api/maintenance/' + w.id + '/' + what, { method: 'POST', body: '{}' }); toast.ok(what === 'confirm' ? 'Confirmed — it is now a planned window' : 'Ended'); load(); }
    catch (e) { toast.err(e.message); }
  }
  const row = (o, i, isPast) => {
    const active = new Date(o.start) <= now && now < new Date(o.end); const tent = o.w.status === 'TENTATIVE';
    return (
      <div key={o.w.id + '-' + o.start + '-' + i} className="flex items-center gap-3 px-5 py-2.5" style={{ borderTop: `1px solid ${c.hairline}`, opacity: isPast ? 0.7 : 1 }}>
        <div className="w-32 shrink-0"><p className="text-xs mono">{dayLabel(o.start)}</p><p className="text-[11px] mono" style={{ color: c.textTertiary }}>{hm(o.start)}–{hm(o.end)}</p></div>
        <div className="flex-1 min-w-0">
          <p className="text-sm">{names.label(o.w)}</p>
          <p className="text-[11px]" style={{ color: c.textTertiary }}>{o.w.reason}{o.w.recur !== 'NONE' ? ' · repeats ' + (o.w.recur === 'DAILY' ? 'daily' : 'weekly on ' + (o.w.recur_days || '')) : ''}{o.w.source === 'AFTERWARDS' ? ' · marked planned afterwards' : o.w.source === 'NOW' ? ' · started on the spot' : o.w.source === 'COMMAND' ? ' · from the server (dbops_maint.py)' : ''}{o.w.created_by ? ' · by ' + o.w.created_by : ''}</p>
        </div>
        <span className="text-[10px] px-1.5 py-0.5 rounded shrink-0" style={tent ? { border: `1px dashed ${c.textTertiary}`, color: c.textSecondary } : { backgroundColor: hexToRgba(active ? c.warn : c.signal, 0.14), color: active ? c.warn : c.signal }}>
          {tent ? 'tentative' : active ? 'in progress' : o.w.ended_at ? 'ended' : 'planned'}</span>
        {canManage && !isPast && !o.w.ended_at && (
          <span className="flex gap-1.5 shrink-0">
            {tent && <button onClick={() => act(o.w, 'confirm')} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>Confirm</button>}
            <button onClick={() => act(o.w, 'end')} className="focusable text-[11px] px-2 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{active ? 'End now' : 'Cancel'}</button>
          </span>)}
      </div>);
  };
  return (
    <div className="flex flex-col gap-5 max-w-5xl">
      {!st.data.ready && <p className="text-xs" style={{ color: c.warn }}>Planned downtime needs migration 051.</p>}
      <SectionCard c={c} title={`Planned downtime — next 30 days (${upcoming.length})`} action={canManage && <button onClick={() => setForm(true)} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>Plan downtime</button>}>
        <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>Inside a confirmed window, alerts are still recorded but marked "in maintenance": no outside message and no "please review" record. A <b>tentative</b> window is only a proposal — it changes nothing until someone presses Confirm.</p>
        {upcoming.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Nothing planned.</p> : upcoming.map((o, i) => row(o, i, false))}
      </SectionCard>
      {form && <PlanForm key={form === true ? 'new' : form.scope_type + form.scope_id} c={c} servers={servers} preset={form === true ? null : form} onClose={() => setForm(false)} onSaved={() => { setForm(false); load(); }} />}
      <SectionCard c={c} title={`Past 30 days (${past.length})`}>
        {past.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>None.</p> : past.map((o, i) => row(o, i, true))}
      </SectionCard>
    </div>
  );
}

function PlanForm({ c, servers, onClose, onSaved, preset }) {   // preset (Batch 83): { scope_type, scope_id } from a right-click menu
  const toast = useToast();
  const here = useRef(null);
  useEffect(() => { if (preset && here.current && here.current.scrollIntoView) here.current.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const start0 = new Date(Date.now() + 86400000); start0.setMinutes(0, 0, 0);
  const [f, setF] = useState({ scope_type: (preset && preset.scope_type) || 'DATABASE', scope_id: preset && preset.scope_id != null ? String(preset.scope_id) : '', environment: 'PROD', reason: '', starts_at: localInput(start0), ends_at: localInput(new Date(start0.getTime() + 2 * 3600000)), recur: 'NONE', days: [], recur_until: '', status: 'CONFIRMED' });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const dbs = []; for (const s of servers || []) for (const d of s.databases || []) dbs.push({ id: d.id, label: d.name + ' (' + s.hostname + ')' });
  async function save() {
    setBusy(true);
    try {
      await api('/api/maintenance', { method: 'POST', body: JSON.stringify({ scope_type: f.scope_type, scope_id: f.scope_type === 'ENVIRONMENT' ? null : Number(f.scope_id), environment: f.environment,
        reason: f.reason, starts_at: new Date(f.starts_at).toISOString(), ends_at: new Date(f.ends_at).toISOString(), recur: f.recur, recur_days: f.days.join(','),
        recur_until: f.recur_until ? new Date(f.recur_until + 'T23:59:00').toISOString() : null, status: f.status }) });
      toast.ok(f.status === 'TENTATIVE' ? 'Saved as tentative' : 'Planned'); onSaved();
    } catch (e) { toast.err(e.message); } finally { setBusy(false); }
  }
  const lbl = (t) => <span className="text-[11px] w-28 shrink-0" style={{ color: c.textTertiary }}>{t}</span>;
  return (
    <div ref={here}><SectionCard c={c} title="Plan downtime" action={<div className="flex gap-2"><button onClick={onClose} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={sel}>Cancel</button>
      <button disabled={busy} onClick={save} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>{busy ? 'Saving…' : 'Save'}</button></div>}>
      <div className="p-5 flex flex-col gap-3 text-xs">
        <div className="flex items-center gap-2">{lbl('For')}
          <Select value={f.scope_type} onChange={(e) => set('scope_type', e.target.value)} className="focusable px-2 py-1.5 rounded-md" style={sel}><option value="DATABASE">a database</option><option value="SERVER">a server (all its databases)</option><option value="ENVIRONMENT">a whole environment</option></Select>
          {f.scope_type === 'DATABASE' && <Select value={f.scope_id} onChange={(e) => set('scope_id', e.target.value)} className="focusable px-2 py-1.5 rounded-md flex-1" style={sel}><option value="">choose…</option>{dbs.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</Select>}
          {f.scope_type === 'SERVER' && <Select value={f.scope_id} onChange={(e) => set('scope_id', e.target.value)} className="focusable px-2 py-1.5 rounded-md flex-1" style={sel}><option value="">choose…</option>{(servers || []).map((s) => <option key={s.id} value={s.id}>{s.hostname}</option>)}</Select>}
          {f.scope_type === 'ENVIRONMENT' && <Select value={f.environment} onChange={(e) => set('environment', e.target.value)} className="focusable px-2 py-1.5 rounded-md" style={sel}>{['PROD', 'TEST', 'DEV', 'RND'].map((x) => <option key={x}>{x}</option>)}</Select>}
        </div>
        <div className="flex items-center gap-2">{lbl('Why')}<input value={f.reason} onChange={(e) => set('reason', e.target.value)} placeholder="e.g. July RU patch (19.28)" className="focusable px-2.5 py-1.5 rounded-md flex-1" style={sel} /></div>
        <div className="flex items-center gap-2">{lbl('From / to')}<input type="datetime-local" value={f.starts_at} onChange={(e) => set('starts_at', e.target.value)} className="focusable px-2 py-1.5 rounded-md" style={sel} /><span>–</span><input type="datetime-local" value={f.ends_at} onChange={(e) => set('ends_at', e.target.value)} className="focusable px-2 py-1.5 rounded-md" style={sel} /></div>
        <div className="flex items-center gap-2 flex-wrap">{lbl('Repeat')}
          <Select value={f.recur} onChange={(e) => set('recur', e.target.value)} className="focusable px-2 py-1.5 rounded-md" style={sel}><option value="NONE">no</option><option value="DAILY">every day</option><option value="WEEKLY">every week on…</option></Select>
          {f.recur === 'WEEKLY' && <ChoiceChips c={c} value={f.days} onChange={(v) => set('days', DAYS.filter((d) => v.includes(d)))} ariaLabel="Days of the week" options={DAYS.map((d) => [d, d.charAt(0) + d.slice(1).toLowerCase()])} />}
          {f.recur !== 'NONE' && <>{lbl('until (optional)')}<input type="date" value={f.recur_until} onChange={(e) => set('recur_until', e.target.value)} className="focusable px-2 py-1.5 rounded-md" style={sel} /></>}
        </div>
        <div className="flex items-center gap-3">{lbl('Status')}
          <PickChips c={c} value={f.status} onChange={(v) => set('status', v)} ariaLabel="Status" options={[['CONFIRMED', 'Confirmed'], ['TENTATIVE', 'Tentative']]} />
          <span className="text-[11px]" style={{ color: c.textTertiary }}>{f.status === 'TENTATIVE' ? 'Only a proposal; confirm it later.' : 'Alerts inside it are "in maintenance".'}</span>
        </div>
      </div>
    </SectionCard></div>
  );
}

// On a database or server page. scope = 'DATABASE' | 'SERVER'.
export function MaintenanceBar({ c, scope, id, canManage }) {
  const toast = useToast();
  const [d, setD] = useState(null); const [open, setOpen] = useState(false);
  const load = useCallback(() => { api('/api/maintenance?days_back=0&days_ahead=7&' + (scope === 'SERVER' ? 'server_id=' : 'database_id=') + id).then(setD).catch(() => setD(null)); }, [scope, id]);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);
  const now = new Date();
  let active = null, next = null;
  for (const w of (d && d.windows) || []) for (const o of w.occurrences || []) {
    const s = new Date(o.start), e = new Date(o.end);
    if (w.status !== 'TENTATIVE' && s <= now && now < e) active = { w, ...o };
    else if (s > now && (!next || s < new Date(next.start))) next = { w, ...o };
  }
  async function start(minutes) {
    const reason = window.prompt('Reason for the maintenance (e.g. OS patch):', 'Maintenance'); if (!reason) return;
    try { await api('/api/maintenance/now', { method: 'POST', body: JSON.stringify({ scope_type: scope, scope_id: id, minutes, reason }) }); toast.ok('Maintenance started for ' + (minutes >= 60 ? minutes / 60 + ' h' : minutes + ' min')); setOpen(false); load(); }
    catch (e) { toast.err(e.message); }
  }
  async function end() { try { await api('/api/maintenance/' + active.w.id + '/end', { method: 'POST', body: '{}' }); toast.ok('Maintenance ended'); load(); } catch (e) { toast.err(e.message); } }
  if (!d || (!active && !next && !canManage)) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl px-4 py-2.5 text-xs" style={active ? { backgroundColor: hexToRgba(c.warn, 0.1), border: `1px solid ${hexToRgba(c.warn, 0.4)}` } : { backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
      <Wrench size={14} style={{ color: active ? c.warn : c.textTertiary }} />
      {active ? <span><b>Planned downtime until {hm(active.end)}</b> — {active.w.reason}{active.w.source === 'COMMAND' ? ` (started from the server${active.w.created_by ? ' by ' + active.w.created_by.replace(/^cmd:/, '') : ''})` : ''}. Alerts here are marked "in maintenance".</span>
        : next ? <span style={{ color: c.textSecondary }}>Next {next.w.status === 'TENTATIVE' ? 'tentative ' : ''}planned downtime: {fmtDateTime(next.start)} – {hm(next.end)} · {next.w.reason}</span>
          : <span style={{ color: c.textTertiary }}>No planned downtime in the next 7 days.</span>}
      {canManage && <span className="ml-auto flex items-center gap-1.5">
        {active ? <button onClick={end} className="focusable px-2.5 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}>End now</button>
          : open ? <>{[30, 60, 120, 240].map((m) => <button key={m} onClick={() => start(m)} className="focusable px-2 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}>{m >= 60 ? m / 60 + ' h' : m + ' min'}</button>)}<button onClick={() => setOpen(false)} className="focusable px-2 py-1" style={{ color: c.textTertiary }}>×</button>
            {/* Batch 78: the same from a patch script on the server (agent 1.30.0) */}
            <span className="mono text-[10.5px] px-2 py-1 rounded-md" data-tip="Run on the server as the agent's user (normally oracle); the agent folder is shown on the server's page" style={{ color: c.textTertiary, border: `1px dashed ${c.hairline}` }}>or in a script: &lt;agent&gt;/scripts/dbops_maint.py start {scope === 'SERVER' ? '--server' : '--db NAME'} --for 2h --reason "OS patch"</span></>
            : <button onClick={() => setOpen(true)} className="focusable px-2.5 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}>Start maintenance now</button>}
      </span>}
    </div>
  );
}

// Overview: what is planned in the next 7 days (fleet data carries .planned).
export function PlannedThisWeek({ c, planned, servers, onOpen }) {
  const names = useTargetNames(servers);
  const occ = []; for (const w of planned || []) for (const o of w.occurrences || []) occ.push({ w, ...o });
  occ.sort((a, b) => new Date(a.start) - new Date(b.start));
  if (!occ.length) return null;
  return (
    <SectionCard c={c} title={`Planned this week (${occ.length})`} action={<button onClick={onOpen} className="focusable text-xs underline" style={{ color: c.signal }}>All planned downtime</button>}>
      {occ.slice(0, 6).map((o, i) => (
        <div key={o.w.id + '-' + i} className="flex items-center gap-3 px-5 py-2 text-xs" style={{ borderTop: `1px solid ${c.hairline}` }}>
          <span className="mono w-40 shrink-0" style={{ color: c.textSecondary }}>{dayLabel(o.start)} {hm(o.start)}–{hm(o.end)}</span>
          <span className="flex-1 min-w-0 truncate">{names.label(o.w)} · <span style={{ color: c.textTertiary }}>{o.w.reason}</span></span>
          {o.w.status === 'TENTATIVE' && <span className="text-[10px] px-1.5 rounded" style={{ border: `1px dashed ${c.textTertiary}`, color: c.textSecondary }}>tentative</span>}
        </div>))}
    </SectionCard>
  );
}
