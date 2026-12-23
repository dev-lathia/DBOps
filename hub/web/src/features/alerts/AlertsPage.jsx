// features/alerts/AlertsPage.jsx — the Alerts page as an inbox (Batch 74, feature plan 1.1 / 1.2 / 1.6).
// Batch 54: alerts are remembered (migration 047). Batch 74 (migration 050): two kinds — A (a condition: closes by itself) and
// B (an event or an "unplanned outage — please review" record: closed by a person, or expires after 7 days); and the people side:
// "I'm on it", notes, assign, snooze, close with a reason, each on the alert's timeline (and in the audit trail).
// Tabs: Open · Needs review · Acknowledged · Snoozed · Unconfirmed / clearing · Resolved. Click an alert -> its panel.
// Batch 79: the panel shows the alert kind's RUNBOOK (team's, per environment, or DBOps' starter), "Last time" (what fixed this kind
// before, the same target first) and "What fixed it?" (open or resolved alerts). The close choices use the form kit (no native selects).
import { AllClear } from '../../design/components/motion';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { Chip, Collapse, LiveErr, LiveSpinner, Modal } from '../../design/components/core';
import { SectionCard } from '../../design/components/card';
import { CheckCircle2 } from 'lucide-react';
import { ago, dbLabel, fmtDur, fmtSince } from '../../lib/format';
import { AlertRow } from '../overview/Overview';
import { useToast } from '../../design/components/toast';
import { PickChips, Segmented } from '../../design/components/forms';   // Batch 79
import { FixCards, FixForm, RunbookView } from './Knowledge';   // Batch 79
import { BookOpen, History, Lightbulb, MessageSquarePlus, UserPlus } from 'lucide-react';   // Batch 79
import { hexToRgba } from '../../design/tokens';   // Batch 79
import { affectedText, groupByOutage } from '../../lib/alertGroups';   // Batch 79
import { ChevronDown } from 'lucide-react';   // Batch 79
import { useHandoff } from '../../hooks/useHandoff';   // Batch 83
import { ALERTS_CHANGED } from './alertMenu';           // Batch 83

const lasted = (from, to) => (from && to ? fmtDur(Math.max(0, (new Date(to) - new Date(from)) / 1000)) : '—');
const sevLabel = { crit: 'Critical', warn: 'Warning', info: 'Info' };
const REASONS = [['fixed', 'Fixed'], ['expected', 'Expected'], ['false_alarm', 'False alarm'], ['duplicate', 'Duplicate']];
const CAUSES = [['os_patch', 'OS patch'], ['db_patch', 'Database patch'], ['planned_work', 'Planned work'], ['crash', 'Crash'], ['network', 'Network'], ['storage', 'Storage'], ['human_error', 'Human error'], ['other', 'Other']];
const ACT_LABEL = { note: 'note', ack: "I'm on it", unack: 'no longer on it', assign: 'assigned', snooze: 'snoozed', unsnooze: 'un-snoozed', close: 'closed', review: 'reviewed', seen: 'seen in the alert log', fix: 'what fixed it' };
// Batch 78: the outage review says how the instance went down (from its alert log); the matching cause is pre-selected (still a person's choice)
export const suggestedCause = (msg) => (/Clean shutdown/.test(msg || '') ? 'planned_work' : /— Crash|Crash at|Crash:/.test(msg || '') ? 'crash' : '');

export function AlertsPage({ c, onNavigate, canAct = true, canMaint = false, canRunbook = false }) {   // canAct = ack.alerts (Batch 74); canRunbook = manage.settings (Batch 79)
  const [st, setSt] = useState({ loading: true, error: null, alerts: [], pending: [], reviews: [], resolved: [], history: [], thresholds: null, lifecycle: null });
  const [f, setF] = useState('all'); const [tab, setTab] = useState('open');
  // Batch 76: "Open in DBOps" in an email / Chat message links to /alerts?alert=<id> and opens that alert's panel
  const [openId, setOpenId0] = useState(() => { try { const v = Number(new URLSearchParams(window.location.search).get('alert')); return v > 0 ? v : null; } catch (_) { return null; } });
  const [openTab, setOpenTab] = useState(null);   // Batch 83: the right-click menu opens the panel on Runbook / What fixed it?
  const setOpenId = (id) => { setOpenId0(id); if (id == null) setOpenTab(null); if (id == null) { try { if (window.location.search) window.history.replaceState(window.history.state, '', window.location.pathname); } catch (_) { /* ignore */ } } };
  const load = useCallback(() => { api('/api/alerts').then((d) => setSt({ loading: false, error: null, alerts: d.alerts || [], pending: d.pending || [], reviews: d.reviews || [], resolved: d.resolved || [], history: d.history || [], thresholds: d.thresholds || null, lifecycle: d.lifecycle || null })).catch((e) => setSt((p) => ({ ...p, loading: false, error: e.message }))); }, []);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  useEffect(() => { window.addEventListener(ALERTS_CHANGED, load); return () => window.removeEventListener(ALERTS_CHANGED, load); }, [load]);   // Batch 83
  useHandoff('dbops.alert', (v) => { if (v && v.id) { setOpenTab(v.tab || null); setOpenId0(v.id); } });   // Batch 83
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
  const open = (a) => { if (a.id) { setOpenTab(null); setOpenId(a.id); } else onNavigate(a.db_id ? `db-${a.db_id}` : a.server_id ? `srv-${a.server_id}` : 'alerts'); };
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
            : groupByOutage(list).map((g, i) => g.children.length   // Batch 79: a server's offline alert holds the alerts of its databases
              ? <OutageGroup key={g.a.key || i} c={c} g={g} onNavigate={onNavigate} onOpen={open} last={i} />
              : <AlertRow key={g.a.key || i} c={c} a={g.a} onNavigate={onNavigate} onOpen={open} last={i} />)}
        </SectionCard>)}

      {tab === 'resolved' && (
        <SectionCard c={c} title={`Resolved — last ${t.resolved_show_days ?? 7} days (${resolved.length})`}>
          {resolved.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>{lc.ready === false ? 'Needs migration 047.' : 'Nothing resolved in this period.'}</p> : (
            <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Resolved', 'Where', 'What', 'Worst', 'Lasted', ''].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
              <tbody>{resolved.map((r) => (
                <tr key={r.id} onClick={() => setOpenId(r.id)} className="row-hover" style={{ borderTop: `1px solid ${c.hairline}`, cursor: 'pointer' }}>
                  <td className="px-5 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textSecondary }} data-tip={fmtSince(r.resolved_at)}>{ago(r.resolved_at)}</td>
                  <td className="px-5 py-2.5 mono text-xs">{dbLabel({ name: r.source, host: r.host })}{r.env && <span className="text-[10px] ml-2 px-1.5 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textTertiary }}>{r.env}</span>}</td>
                  <td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary, wordBreak: 'break-word' }}>{r.msg}</td>
                  <td className="px-5 py-2.5 text-xs" style={{ color: r.peak_sev === 'crit' ? c.crit : r.peak_sev === 'warn' ? c.warn : c.textTertiary }}>{sevLabel[r.peak_sev] || r.peak_sev}</td>
                  <td className="px-5 py-2.5 mono text-xs whitespace-nowrap" style={{ color: c.textSecondary }} data-tip={`from ${fmtSince(r.first_seen)} to ${fmtSince(r.resolved_at)}`}>{lasted(r.first_seen, r.resolved_at)}</td>
                  <td className="px-5 py-2.5 text-[11px]" style={{ color: c.textTertiary }}>{r.resolve_note === 'target_removed' ? 'target removed' : r.resolve_note === 'expired' ? 'expired, not reviewed' : r.resolve_note === 'closed' ? 'closed by a person' : 'cleared'}{r.reopen_count > 0 ? ` · came back ${r.reopen_count}×` : ''}</td>
                </tr>))}</tbody></table>)}
        </SectionCard>)}

      <SectionCard c={c} title="Status history">
        {st.history.length === 0 ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No changes recorded yet (needs migration 020; a row is written only when a state actually changes).</p> : (
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['When', 'What', 'From', 'To', 'Detail'].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{st.history.map((h, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{fmtSince(h.at)}</td><td className="px-5 py-2.5 mono">{h.name}</td>
              <td className="px-5 py-2.5 text-xs">{h.from || '—'}</td><td className="px-5 py-2.5 text-xs">{h.to || '—'}</td><td className="px-5 py-2.5 text-xs" style={{ color: c.textTertiary }}>{h.detail || ''}</td></tr>))}</tbody></table>)}
      </SectionCard>
      <AlertPanel c={c} id={openId} tab={openTab} canAct={canAct} canMaint={canMaint} canRunbook={canRunbook} onRunbook={(kind) => { try { sessionStorage.setItem('dbops.runbook.kind', kind); } catch (_) { /* ignore */ } setOpenId(null); onNavigate('admin-runbooks'); }}
        onClose={() => setOpenId(null)} onChanged={load} onGo={(r, tab2) => { setOpenId(null); if (tab2 && r.entity_type === 'DATABASE') onNavigate(`db-${r.entity_id}`, tab2); else go(r); }} />
    </div>
  );
}

// Batch 79 (plan 1.7 #6): the server is offline — its databases' alerts are the same problem, folded under it (open to see them).
function OutageGroup({ c, g, onNavigate, onOpen, last }) {
  const [show, setShow] = useState(false);
  return (<div>
    <AlertRow c={c} a={g.a} onNavigate={onNavigate} onOpen={onOpen} last={last} />
    <div className="pl-11 pr-5 pb-3 -mt-1">
      <button type="button" onClick={() => setShow((v) => !v)} aria-expanded={show} className="focusable inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full"
        style={{ color: c.textSecondary, backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
        <ChevronDown size={12} style={{ transform: show ? 'rotate(180deg)' : 'none', transition: 'transform var(--dur-1) var(--ease-out)' }} />
        {affectedText(g.children)} — caused by this outage</button>
      <Collapse open={show}><div className="mt-2 rounded-xl overflow-hidden" style={{ border: `1px solid ${c.hairline}`, boxShadow: `inset 3px 0 0 ${hexToRgba(c.textTertiary, 0.4)}` }}>
        {g.children.map((x, i) => <AlertRow key={x.key || i} c={c} a={x} onNavigate={onNavigate} onOpen={onOpen} last={i} />)}
      </div></Collapse>
    </div>
  </div>);
}

// One alert: what, where, since; its timeline; and what you can do with it.
export function AlertPanel({ c, id, tab: wantTab = null, onClose, onChanged, onGo, canAct = true, canMaint = false, canRunbook = false, onRunbook }) {   // tab (Batch 83): open on 'runbook' | 'fixes'
  const toast = useToast();
  const [d, setD] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(''); const [to, setTo] = useState(''); const [reason, setReason] = useState('fixed'); const [cause, setCause] = useState('');
  const [kTab, setKTab] = useState('runbook');   // Batch 79: Runbook · Last time · Timeline
  useEffect(() => {
    if (!id) return; setD(null); setErr(''); setNote(''); setTo(''); setReason('fixed'); setCause('');
    api('/api/alerts/' + id).then((x) => { setD(x); setKTab(wantTab ? wantTab : x && x.knowledge && x.knowledge.runbook ? 'runbook' : (x && x.knowledge && x.knowledge.fixes && x.knowledge.fixes.length) ? 'fixes' : 'timeline');
      if (x && x.alert && x.alert.kind === 'outage_review') setCause(suggestedCause(x.alert.msg)); }).catch((e) => setErr(e.message));
  }, [id, wantTab]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!id) return null;
  async function act(action, body) {
    setBusy(true);
    try { const x = await api('/api/alerts/' + id + '/' + action, { method: 'POST', body: JSON.stringify(body || {}) }); setD((o) => ({ ...x, knowledge: x.knowledge || (o && o.knowledge) })); setNote(''); onChanged && onChanged(); toast.ok('Saved'); }
    catch (e) { toast.err(e.message); } finally { setBusy(false); }
  }
  // Batch 79: "What fixed it?" — kept with the alert kind; shown next time under "Last time"
  async function saveFix(body) {
    setBusy(true);
    try { const x = await api('/api/alerts/' + id + '/fix', { method: 'POST', body: JSON.stringify(body) }); setD(x); setKTab('fixes'); toast.ok('Fix saved — the next person will see it'); return true; }
    catch (e) { toast.err(e.message); return false; } finally { setBusy(false); }
  }
  const a = d && d.alert; const open = a && !a.resolved_at; const isB = a && a.alert_class === 'B';
  // Batch 79 layout: padded sections with a label each — the alert, what you can do, (review), what DBOps knows.
  const tone = a ? (a.sev === 'crit' ? c.crit : a.sev === 'warn' ? c.warn : c.info || c.textSecondary) : c.textSecondary;
  const field = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const btn = (label, onClick, primary, disabled, Icon) => (
    <button type="button" disabled={busy || disabled} onClick={onClick} className="focusable inline-flex items-center justify-center gap-1.5 h-9 px-3.5 text-[13px] font-medium rounded-lg whitespace-nowrap"
      style={{ ...(primary ? { backgroundColor: c.signal, color: c.onSignal } : field), opacity: busy || disabled ? 0.5 : 1, transition: 'opacity var(--dur-1) var(--ease-out)' }}>{Icon && <Icon size={14} />}{label}</button>);
  const Label = ({ children }) => <p className="eyebrow mb-2" style={{ color: c.textTertiary }}>{children}</p>;
  const inputRow = (value, setValue, placeholder, label, Icon, onGo) => (
    <div className="flex gap-2">
      <label className="flex-1 flex items-center gap-2 h-9 px-3 rounded-lg focus-within:ring-2" style={{ ...field, '--tw-ring-color': hexToRgba(c.signal, 0.35) }}>
        <Icon size={14} style={{ color: c.textTertiary, flexShrink: 0 }} />
        <input value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && value.trim()) onGo(); }} placeholder={placeholder} aria-label={placeholder}
          className="flex-1 min-w-0 bg-transparent outline-none text-[13px]" style={{ color: c.textPrimary }} />
      </label>
      {btn(label, onGo, false, !value.trim())}
    </div>);
  return (
    <Modal c={c} open={!!id} onClose={onClose} title={a ? (isB ? 'Needs review' : 'Alert') + ' · ' + (a.source || '') : 'Alert'} width={680}>
      <div className="p-5">{/* the Modal leaves padding to its content, like every other dialog */}
      {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
      {!d && !err && <p className="text-xs" style={{ color: c.textTertiary }}>Loading…</p>}
      {a && (
        <div className="flex flex-col gap-5">
          {/* the alert */}
          <div className="rounded-xl px-4 py-3.5" style={{ backgroundColor: hexToRgba(tone, 0.07), border: `1px solid ${hexToRgba(tone, 0.3)}`, boxShadow: `inset 3px 0 0 ${tone}` }}>
            <div className="flex items-center gap-2 mb-1.5 flex-wrap">
              <span className="eyebrow px-2 py-0.5 rounded-full" style={{ color: tone, backgroundColor: hexToRgba(tone, 0.14) }}>{a.resolved_at ? 'Closed' : sevLabel[a.sev] || a.sev}</span>
              {a.env && <span className="text-[11px] mono" style={{ color: c.textTertiary }}>{a.env}</span>}
            </div>
            <p className="text-sm leading-relaxed" style={{ color: c.textPrimary }}>{a.msg}</p>
            <p className="text-[11px] mt-2 leading-relaxed" style={{ color: c.textTertiary }}>{dbLabel({ name: a.source, host: a.host })} · since {fmtSince(a.first_seen)}{a.resolved_at ? ' · closed ' + fmtSince(a.resolved_at) + (a.close_reason ? ' (' + a.close_reason.replace(/_/g, ' ') + ')' : '') : ''}
              {a.ack_by ? ' · on it: ' + a.ack_by : ''}{a.assigned_to ? ' · assigned: ' + a.assigned_to : ''}{a.snoozed_until && new Date(a.snoozed_until) > new Date() ? ' · snoozed until ' + fmtSince(a.snoozed_until) : ''}</p>
            {a.entity_id != null && <div className="flex flex-wrap gap-4 mt-2"><button type="button" onClick={() => onGo(a)} className="focusable text-xs underline" style={{ color: c.signal }}>Open {a.entity_type === 'SERVER' ? 'the server' : 'the database'}</button>
              {a.kind === 'ora_error' && a.entity_type === 'DATABASE' && <button type="button" onClick={() => onGo(a, 'alertlog')} className="focusable text-xs underline" style={{ color: c.signal }}>Open its alert log</button>}</div>}
          </div>
          {open && !canAct && <p className="text-xs" style={{ color: c.textTertiary }}>Your role can see alerts but not act on them.</p>}
          {/* what you can do */}
          {open && canAct && (
            <div>
              <Label>Act</Label>
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap gap-2">
                  {!a.ack_by ? btn("I'm on it", () => act('ack'), true) : btn('No longer on it', () => act('unack'))}
                  {a.snoozed_until && new Date(a.snoozed_until) > new Date() ? btn('Un-snooze', () => act('unsnooze'))
                    : <>{btn('Snooze 1 h', () => act('snooze', { for: '1h' }))}{btn('4 h', () => act('snooze', { for: '4h' }))}{btn('Until tomorrow 08:00', () => act('snooze', { for: 'tomorrow' }))}</>}
                </div>
                {inputRow(to, setTo, 'Assign to (username)', 'Assign', UserPlus, () => act('assign', { to }))}
                {inputRow(note, setNote, 'Add a note (e.g. disk extended by 50 GB)', 'Add note', MessageSquarePlus, () => act('note', { text: note }))}
                {!isB && <p className="text-[11px]" style={{ color: c.textTertiary }}>This alert closes by itself when the problem is gone.</p>}
              </div>
            </div>)}
          {/* B alerts: a person closes them */}
          {open && canAct && isB && (
            <div className="rounded-xl p-4 flex flex-col gap-3.5" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
              <p className="text-[13px] font-semibold" style={{ color: c.textPrimary }}>{a.kind === 'outage_review' ? 'Close the review' : 'Close the alert'}</p>
              {a.kind === 'outage_review' && <div>
                <p className="text-[11px] mb-1.5" style={{ color: c.textTertiary }}>What caused it?{cause && suggestedCause(a.msg) === cause ? ' — suggested from the alert log' : ''}</p>
                <PickChips c={c} size="sm" value={cause} onChange={setCause} options={CAUSES} ariaLabel="Cause" allowNone /></div>}
              <div>
                <p className="text-[11px] mb-1.5" style={{ color: c.textTertiary }}>How did it end?</p>
                <Segmented c={c} size="sm" value={reason} onChange={setReason} options={REASONS} ariaLabel="Close reason" />
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                {btn(a.kind === 'outage_review' ? 'Close review' : 'Close', () => act('close', { reason, cause: cause || undefined, text: note || undefined }), true, a.kind === 'outage_review' && !cause && !note.trim())}
                {/* Batch 75: record the outage as planned (counts as planned downtime; the SLA figure leaves it out) */}
                {a.kind === 'outage_review' && canMaint && btn('This was planned', () => act('planned', { text: note || undefined }))}
              </div>
            </div>)}
          {/* Batch 79: what DBOps knows about this kind of alert */}
          {(() => { const k = d.knowledge || {}; const nFix = (k.fixes || []).length + (k.own_fixes || []).length;
            return (<div className="flex flex-col gap-4 pt-5" style={{ borderTop: `1px solid ${c.hairline}` }}>
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <p className="eyebrow" style={{ color: c.textTertiary }}>About this kind of alert</p>
                <Segmented c={c} size="sm" value={kTab} onChange={setKTab} ariaLabel="About this alert" options={[['runbook', 'Runbook', { icon: BookOpen }], ['fixes', 'Last time' + (nFix ? ' · ' + nFix : ''), { icon: Lightbulb }], ['timeline', 'Timeline', { icon: History }]]} />
              </div>
              {kTab === 'runbook' && (k.runbook ? <RunbookView c={c} rb={k.runbook} onEdit={canRunbook && onRunbook ? () => onRunbook(a.kind) : null} />
                : <p className="text-xs" style={{ color: c.textTertiary }}>No runbook for this kind of alert yet.{canRunbook && onRunbook ? <> <button type="button" onClick={() => onRunbook(a.kind)} className="focusable underline" style={{ color: c.signal }}>Write one</button></> : ' An admin can write one in Admin › Runbooks.'}</p>)}
              {kTab === 'fixes' && (<div className="flex flex-col gap-3">
                {(k.own_fixes || []).length > 0 && <><p className="eyebrow" style={{ color: c.textTertiary }}>On this alert</p><FixCards c={c} fixes={k.own_fixes} own /></>}
                {(k.fixes || []).length > 0 && <><p className="eyebrow" style={{ color: c.textTertiary }}>The last times this was fixed</p><FixCards c={c} fixes={k.fixes} /></>}
                {!nFix && <p className="text-xs leading-relaxed" style={{ color: c.textTertiary }}>{k.ready === false ? 'Needs migration 055.' : 'Nobody has said yet what fixes this kind of alert. When you fix it, write it below — it shows here next time.'}</p>}
              </div>)}
              {kTab === 'timeline' && (
                <ol className="flex flex-col gap-2 text-xs">
                  <li style={{ color: c.textSecondary }}><span className="mono" style={{ color: c.textTertiary }}>{fmtSince(a.first_seen)}</span> · raised{a.peak_sev && a.peak_sev !== a.sev ? ' (worst: ' + a.peak_sev + ')' : ''}</li>
                  {(d.events || []).map((e, i) => <li key={i} style={{ color: c.textSecondary }}><span className="mono" style={{ color: c.textTertiary }}>{fmtSince(e.at)}</span> · {e.by || 'dbops'} · {ACT_LABEL[e.action] || e.action}{e.text ? ': ' + e.text : ''}</li>)}
                  {a.resolved_at && <li style={{ color: c.ok }}><span className="mono" style={{ color: c.textTertiary }}>{fmtSince(a.resolved_at)}</span> · {a.resolve_note === 'cleared' ? 'resolved (the problem is gone)' : a.resolve_note === 'expired' ? 'expired, not reviewed' : a.resolve_note === 'target_removed' ? 'target removed' : 'closed'}</li>}
                </ol>)}
              {canAct && k.ready !== false && <FixForm c={c} busy={busy} resolved={!open} compact={!!open} onSave={saveFix} />}
            </div>); })()}
        </div>)}
      </div>
    </Modal>
  );
}
