// features/alerts/AlertsPage.jsx — the Alerts page as an inbox (Batch 74, feature plan 1.1 / 1.2 / 1.6).
// Batch 54: alerts are remembered (migration 047). Batch 74 (migration 050): two kinds — A (a condition: closes by itself) and
// B (an event or an "unplanned outage — please review" record: closed by a person, or expires after 7 days); and the people side:
// "I'm on it", notes, assign, snooze, close with a reason, each on the alert's timeline (and in the audit trail).
// Tabs: Open · Needs review · Acknowledged · Snoozed · Unconfirmed / clearing · Resolved. Click an alert -> its panel.
import { AllClear } from '../../design/components/motion';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { Chip, LiveErr, LiveSpinner, Modal } from '../../design/components/core';
import { SectionCard } from '../../design/components/card';
import { CheckCircle2 } from 'lucide-react';
import { ago, dbLabel, fmtDur, fmtSince } from '../../lib/format';
import { AlertRow } from '../overview/Overview';
import { useToast } from '../../design/components/toast';

const lasted = (from, to) => (from && to ? fmtDur(Math.max(0, (new Date(to) - new Date(from)) / 1000)) : '—');
const sevLabel = { crit: 'Critical', warn: 'Warning', info: 'Info' };
const REASONS = [['fixed', 'Fixed'], ['expected', 'Expected'], ['false_alarm', 'False alarm'], ['duplicate', 'Duplicate']];
const CAUSES = [['os_patch', 'OS patch'], ['db_patch', 'Database patch'], ['planned_work', 'Planned work'], ['crash', 'Crash'], ['network', 'Network'], ['storage', 'Storage'], ['human_error', 'Human error'], ['other', 'Other']];
const ACT_LABEL = { note: 'note', ack: "I'm on it", unack: 'no longer on it', assign: 'assigned', snooze: 'snoozed', unsnooze: 'un-snoozed', close: 'closed', review: 'reviewed', seen: 'seen in the alert log' };
// Batch 78: the outage review says how the instance went down (from its alert log); the matching cause is pre-selected (still a person's choice)
export const suggestedCause = (msg) => (/Clean shutdown/.test(msg || '') ? 'planned_work' : /— Crash|Crash at|Crash:/.test(msg || '') ? 'crash' : '');

export function AlertsPage({ c, onNavigate, canAct = true, canMaint = false }) {   // canAct = ack.alerts (Batch 74)
  const [st, setSt] = useState({ loading: true, error: null, alerts: [], pending: [], reviews: [], resolved: [], history: [], thresholds: null, lifecycle: null });
  const [f, setF] = useState('all'); const [tab, setTab] = useState('open');
  // Batch 76: "Open in DBOps" in an email / Chat message links to /alerts?alert=<id> and opens that alert's panel
  const [openId, setOpenId0] = useState(() => { try { const v = Number(new URLSearchParams(window.location.search).get('alert')); return v > 0 ? v : null; } catch (_) { return null; } });
  const setOpenId = (id) => { setOpenId0(id); if (id == null) { try { if (window.location.search) window.history.replaceState(window.history.state, '', window.location.pathname); } catch (_) { /* ignore */ } } };
  const load = useCallback(() => { api('/api/alerts').then((d) => setSt({ loading: false, error: null, alerts: d.alerts || [], pending: d.pending || [], reviews: d.reviews || [], resolved: d.resolved || [], history: d.history || [], thresholds: d.thresholds || null, lifecycle: d.lifecycle || null })).catch((e) => setSt((p) => ({ ...p, loading: false, error: e.message }))); }, []);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  if (st.loading) return <LiveSpinner c={c} label="Reading the alerts…" />;
  if (st.error && !st.alerts.length) return <LiveErr c={c} msg={st.error} />;
  const keep = (a) => f === 'all' || a.sev === f;
  const openA = st.alerts.filter((a) => !a.ack_by && !a.snoozed_until), ackA = st.alerts.filter((a) => a.ack_by && !a.snoozed_until), snzA = st.alerts.filter((a) => a.snoozed_until);
  const tabs = [['open', 'Open', openA.length], ['review', 'Needs review', st.reviews.length], ['ack', 'Acknowledged', ackA.length], ['snoozed', 'Snoozed', snzA.length], ['pending', 'Unconfirmed / clearing', st.pending.length], ['resolved', 'Resolved', st.resolved.length]];
  const list = (tab === 'open' ? openA : tab === 'ack' ? ackA : tab === 'snoozed' ? snzA : tab === 'review' ? st.reviews : st.pending).filter(keep);
  const resolved = st.resolved.filter((r) => f === 'all' || r.peak_sev === f);
  const n = (s) => st.alerts.filter((a) => a.sev === s).length;
  const t = st.thresholds || {}; const lc = st.lifecycle || {};
  const go = (r) => onNavigate(r.entity_type === 'DATABASE' && r.entity_id != null ? `db-${r.entity_id}` : r.entity_type === 'SERVER' && r.entity_id != null ? `srv-${r.entity_id}` : 'alerts');
  const open = (a) => { if (a.id) setOpenId(a.id); else onNavigate(a.db_id ? `db-${a.db_id}` : a.server_id ? `srv-${a.server_id}` : 'alerts'); };
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        {[['all', `All (${st.alerts.length})`], ['crit', `Critical (${n('crit')})`], ['warn', `Warning (${n('warn')})`]].map(([k, l]) => <Chip key={k} c={c} active={f === k} onClick={() => setF(k)}>{l}</Chip>)}
        <span className="text-[11px] ml-auto" style={{ color: c.textTertiary }}>
          {lc.ready === false ? 'Alert history is off until migration 047 is applied — alerts are shown live only.'
            : lc.evaluated_at ? `Checked every minute · last check ${ago(lc.evaluated_at)}${lc.ok === false ? ' (failed — see the hub log)' : ''}` : 'Checked every minute'}
        </span>
      </div>
      <div role="tablist" className="flex flex-wrap gap-1" style={{ borderBottom: `1px solid ${c.hairline}` }}>
        {tabs.map(([id, label, cnt]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className="focusable px-3 h-9 text-[13px] font-medium" style={{ color: tab === id ? c.textPrimary : c.textTertiary, borderBottom: `2px solid ${tab === id ? c.signal : 'transparent'}` }}>
            {label}{cnt ? <span className="mono ml-1.5 text-[11px]" style={{ color: id === 'review' && cnt ? c.warn : c.textTertiary }}>{cnt}</span> : null}
          </button>))}
      </div>

      {tab !== 'resolved' && (
        <SectionCard c={c} title={tabs.find((x) => x[0] === tab)[1]}>
          {tab === 'review' && <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>Things that <b>happened</b> (an unplanned outage, an ORA- error in a database's alert log) wait here until someone says what it was. A repeated error adds to its count instead of opening another. They close after 7 days if nobody does ("expired, not reviewed").</p>}
          {tab === 'pending' && <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}><b>Unconfirmed</b>: the hub cannot check right now (server offline, database down, a check could not run) — never marked resolved on missing information. <b>Clearing</b>: no longer seen; resolved after {t.resolve_after_min ?? 2} min without coming back.</p>}
          {tab === 'snoozed' && <p className="px-5 pt-3 text-[11px]" style={{ color: c.textTertiary }}>Hidden from the Overview until the time shown; an alert that gets worse comes back at once.</p>}
          {list.length === 0 && tab === 'open' ? (<AllClear c={c} title="All clear" sub="No open alerts: nothing needs action."><p className="text-xs mt-2 max-w-xl" style={{ color: c.textTertiary }}>Evaluated from the latest telemetry: database down or unreachable, tablespace ≥ {t.ts_warn_pct ?? 85} %, filesystem ≥ {t.disk_warn_pct ?? 85} %, Fast Recovery Area ≥ {t.fra_warn_pct ?? 85} %, backups, accounts.</p></AllClear>)
            : list.length === 0 ? (<div className="p-10 text-center"><span style={{ color: c.ok }}><CheckCircle2 size={34} /></span><p className="text-sm font-medium mt-3">Nothing here</p></div>)
            : list.map((a, i) => <AlertRow key={a.key || i} c={c} a={a} onNavigate={onNavigate} onOpen={open} last={i} />)}
        </SectionCard>)}

      {tab === 'resolved' && (
        <SectionCard c={c} title={`Resolved — last ${t.resolved_show_days ?? 7} days (${resolved.length})`}>
          {resolved.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>{lc.ready === false ? 'Needs migration 047.' : 'Nothing resolved in this period.'}</p> : (
            <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Resolved', 'Where', 'What', 'Worst', 'Lasted', ''].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
              <tbody>{resolved.map((r) => (
                <tr key={r.id} onClick={() => setOpenId(r.id)} className="row-hover" style={{ borderTop: `1px solid ${c.hairline}`, cursor: 'pointer' }}>
                  <td className="px-5 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textSecondary }} title={fmtSince(r.resolved_at)}>{ago(r.resolved_at)}</td>
                  <td className="px-5 py-2.5 mono text-xs">{dbLabel({ name: r.source, host: r.host })}{r.env && <span className="text-[10px] ml-2 px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textTertiary }}>{r.env}</span>}</td>
                  <td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary, wordBreak: 'break-word' }}>{r.msg}</td>
                  <td className="px-5 py-2.5 text-xs" style={{ color: r.peak_sev === 'crit' ? c.crit : r.peak_sev === 'warn' ? c.warn : c.textTertiary }}>{sevLabel[r.peak_sev] || r.peak_sev}</td>
                  <td className="px-5 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textSecondary }} title={`from ${fmtSince(r.first_seen)} to ${fmtSince(r.resolved_at)}`}>{lasted(r.first_seen, r.resolved_at)}</td>
                  <td className="px-5 py-2.5 text-[11px]" style={{ color: c.textTertiary }}>{r.resolve_note === 'target_removed' ? 'target removed' : r.resolve_note === 'expired' ? 'expired, not reviewed' : r.resolve_note === 'closed' ? 'closed by a person' : 'cleared'}{r.reopen_count > 0 ? ` · came back ${r.reopen_count}×` : ''}</td>
                </tr>))}</tbody></table>)}
        </SectionCard>)}

      <SectionCard c={c} title="Status history">
        {st.history.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No changes recorded yet (needs migration 020; a row is written only when a state actually changes).</p> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['When', 'What', 'From', 'To', 'Detail'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{st.history.map((h, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{fmtSince(h.at)}</td><td className="px-5 py-2.5 mono">{h.name}</td>
              <td className="px-5 py-2.5 text-xs">{h.from || '—'}</td><td className="px-5 py-2.5 text-xs">{h.to || '—'}</td><td className="px-5 py-2.5 text-xs" style={{ color: c.textTertiary }}>{h.detail || ''}</td></tr>))}</tbody></table>)}
      </SectionCard>
      <AlertPanel c={c} id={openId} canAct={canAct} canMaint={canMaint} onClose={() => setOpenId(null)} onChanged={load} onGo={(r, tab2) => { setOpenId(null); if (tab2 && r.entity_type === 'DATABASE') onNavigate(`db-${r.entity_id}`, tab2); else go(r); }} />
    </div>
  );
}

// One alert: what, where, since; its timeline; and what you can do with it.
export function AlertPanel({ c, id, onClose, onChanged, onGo, canAct = true, canMaint = false }) {
  const toast = useToast();
  const [d, setD] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(''); const [to, setTo] = useState(''); const [reason, setReason] = useState('fixed'); const [cause, setCause] = useState('');
  useEffect(() => {
    if (!id) return; setD(null); setErr(''); setNote(''); setTo(''); setReason('fixed'); setCause('');
    api('/api/alerts/' + id).then((x) => { setD(x); if (x && x.alert && x.alert.kind === 'outage_review') setCause(suggestedCause(x.alert.msg)); }).catch((e) => setErr(e.message));
  }, [id]);
  if (!id) return null;
  async function act(action, body) {
    setBusy(true);
    try { const x = await api('/api/alerts/' + id + '/' + action, { method: 'POST', body: JSON.stringify(body || {}) }); setD(x); setNote(''); onChanged && onChanged(); toast.ok('Saved'); }
    catch (e) { toast.err(e.message); } finally { setBusy(false); }
  }
  const a = d && d.alert; const open = a && !a.resolved_at; const isB = a && a.alert_class === 'B';
  const sel = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const btn = (label, onClick, primary, disabled) => <button disabled={busy || disabled} onClick={onClick} className="focusable text-xs px-3 py-1.5 rounded-md" style={primary ? { backgroundColor: c.signal, color: c.onSignal, opacity: busy || disabled ? 0.5 : 1 } : { ...sel, opacity: busy || disabled ? 0.5 : 1 }}>{label}</button>;
  return (
    <Modal c={c} open={!!id} onClose={onClose} title={a ? (isB ? 'Needs review' : 'Alert') + ' · ' + (a.source || '') : 'Alert'} width={620}>
      {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
      {!d && !err && <p className="text-xs" style={{ color: c.textTertiary }}>Loading…</p>}
      {a && (
        <div className="flex flex-col gap-4">
          <div>
            <p className="text-sm" style={{ color: a.sev === 'crit' ? c.crit : a.sev === 'warn' ? c.warn : c.textSecondary }}>{a.msg}</p>
            <p className="text-[11px] mt-1" style={{ color: c.textTertiary }}>{dbLabel({ name: a.source, host: a.host })}{a.env ? ' · ' + a.env : ''} · since {fmtSince(a.first_seen)}{a.resolved_at ? ' · closed ' + fmtSince(a.resolved_at) + (a.close_reason ? ' (' + a.close_reason.replace(/_/g, ' ') + ')' : '') : ''}
              {a.ack_by ? ' · on it: ' + a.ack_by : ''}{a.assigned_to ? ' · assigned: ' + a.assigned_to : ''}{a.snoozed_until && new Date(a.snoozed_until) > new Date() ? ' · snoozed until ' + fmtSince(a.snoozed_until) : ''}</p>
            {a.entity_id != null && <span className="inline-flex gap-4"><button onClick={() => onGo(a)} className="focusable text-xs underline mt-1" style={{ color: c.signal }}>Open {a.entity_type === 'SERVER' ? 'the server' : 'the database'}</button>
              {a.kind === 'ora_error' && a.entity_type === 'DATABASE' && <button onClick={() => onGo(a, 'alertlog')} className="focusable text-xs underline mt-1" style={{ color: c.signal }}>Open its alert log</button>}</span>}
          </div>
          {open && !canAct && <p className="text-[11px]" style={{ color: c.textTertiary }}>Your role can see alerts but not act on them.</p>}
          {open && canAct && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap gap-2">
                {!a.ack_by ? btn("I'm on it", () => act('ack'), true) : btn('No longer on it', () => act('unack'))}
                {a.snoozed_until && new Date(a.snoozed_until) > new Date() ? btn('Un-snooze', () => act('unsnooze'))
                  : <>{btn('Snooze 1 h', () => act('snooze', { for: '1h' }))}{btn('4 h', () => act('snooze', { for: '4h' }))}{btn('Until tomorrow 08:00', () => act('snooze', { for: 'tomorrow' }))}</>}
              </div>
              <div className="flex gap-2">
                <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="Assign to (username)" className="focusable text-xs px-2.5 py-1.5 rounded-md flex-1" style={sel} />
                {btn('Assign', () => act('assign', { to }), false, !to.trim())}
              </div>
              <div className="flex gap-2">
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note (e.g. disk extended by 50 GB)" className="focusable text-xs px-2.5 py-1.5 rounded-md flex-1" style={sel} />
                {btn('Add note', () => act('note', { text: note }), false, !note.trim())}
              </div>
              {isB && (
                <div className="flex flex-wrap items-center gap-2 pt-2" style={{ borderTop: `1px solid ${c.hairline}` }}>
                  {a.kind === 'outage_review' && cause && suggestedCause(a.msg) === cause && <span className="text-[11px]" style={{ color: c.textTertiary }}>suggested from the alert log:</span>}
                  {a.kind === 'outage_review' && <select value={cause} onChange={(e) => setCause(e.target.value)} className="focusable text-xs px-2 py-1.5 rounded-md" style={sel} aria-label="Cause"><option value="">What caused it?</option>{CAUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
                  <select value={reason} onChange={(e) => setReason(e.target.value)} className="focusable text-xs px-2 py-1.5 rounded-md" style={sel} aria-label="Close reason">{REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                  {btn(a.kind === 'outage_review' ? 'Close review' : 'Close', () => act('close', { reason, cause: cause || undefined, text: note || undefined }), true, a.kind === 'outage_review' && !cause && !note.trim())}
                  {/* Batch 75: record the outage as planned (counts as planned downtime; the SLA figure leaves it out) */}
                  {a.kind === 'outage_review' && canMaint && btn('This was planned', () => act('planned', { text: note || undefined }))}
                </div>)}
              {!isB && <p className="text-[11px]" style={{ color: c.textTertiary }}>This alert closes by itself when the problem is gone.</p>}
            </div>)}
          <div>
            <p className="eyebrow mb-2" style={{ color: c.textTertiary }}>Timeline</p>
            <div className="flex flex-col gap-1.5 text-xs">
              <p style={{ color: c.textSecondary }}><span className="mono" style={{ color: c.textTertiary }}>{fmtSince(a.first_seen)}</span> · raised{a.peak_sev && a.peak_sev !== a.sev ? ' (worst: ' + a.peak_sev + ')' : ''}</p>
              {(d.events || []).map((e, i) => <p key={i} style={{ color: c.textSecondary }}><span className="mono" style={{ color: c.textTertiary }}>{fmtSince(e.at)}</span> · {e.by || 'dbops'} · {ACT_LABEL[e.action] || e.action}{e.text ? ': ' + e.text : ''}</p>)}
              {a.resolved_at && <p style={{ color: c.ok }}><span className="mono" style={{ color: c.textTertiary }}>{fmtSince(a.resolved_at)}</span> · {a.resolve_note === 'cleared' ? 'resolved (the problem is gone)' : a.resolve_note === 'expired' ? 'expired, not reviewed' : a.resolve_note === 'target_removed' ? 'target removed' : 'closed'}</p>}
            </div>
          </div>
        </div>)}
    </Modal>
  );
}
