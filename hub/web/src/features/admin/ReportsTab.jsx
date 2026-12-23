// features/admin/ReportsTab.jsx — Batch 77 (feature plan 1.5, D10): Admin › External notifications › Reports.
// One card per report (daily morning check, weekly summary, monthly for managers): on/off, when (a strip of the next two weeks
// lights up the send days as you change the day and time; the monthly one shows the next three "calendar pages"), which
// environments, which groups (the same group cards as the rules) and who that reaches, "Preview now" (real data, nothing sent)
// and "Send now". The hub decides when a report is due (server/lib/reportBuild.js); this page draws the same rule (lib/schedule.js).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { fmtSince } from '../../lib/format';
import { stripDays, upcomingSends, validTime } from '../../lib/schedule';
import { useToast } from '../../design/components/toast';
import { SectionCard } from '../../design/components/card';
import { EmptyState, Field, Modal, ToneChip, Toggle } from '../../design/components/core';
import { AvatarStack, Check, ChoiceChips, NumberStepper, Segmented, TimeField } from '../../design/components/forms';
import { envHue, hexToRgba } from '../../design/tokens';
import { Btn, GroupPicker, peopleOf, reach } from './notifyParts';
import { CalendarDays, CalendarRange, Eye, FileText, Send, Sunrise } from 'lucide-react';

const META = {
  daily: { icon: Sunrise, line: 'The morning check: what needs action, the last 24 hours, what fills up within 30 days, passwords expiring, planned downtime today.' },
  weekly: { icon: CalendarDays, line: 'Availability per database, alerts and time to fix against the week before, noisiest alerts, growth, backups, what changed.' },
  monthly: { icon: CalendarRange, line: 'For managers: the month’s availability, outages, growth and the capacity outlook. Prints on one page.' },
};
const WEEK = [['MON', 'Mon'], ['TUE', 'Tue'], ['WED', 'Wed'], ['THU', 'Thu'], ['FRI', 'Fri'], ['SAT', 'Sat'], ['SUN', 'Sun']];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n) => String(n).padStart(2, '0');
const when = (d) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function ReportsTab({ c, d }) {
  const [r, setR] = useState(null); const [err, setErr] = useState('');
  const load = useCallback(() => api('/api/admin/notify/reports').then((x) => { setR(x); setErr(''); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (err && !r) return <SectionCard c={c} title="Reports"><p className="p-5 text-xs" style={{ color: c.crit }}>{err}</p></SectionCard>;
  if (!r) return <SectionCard c={c} title="Reports"><p className="p-5 text-xs" style={{ color: c.textTertiary }}>Loading…</p></SectionCard>;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs" style={{ color: c.textTertiary }}>Reports go to recipient groups by email (and, if you like, a short card in their Google Chat spaces). Everything in them is what DBOps saw itself; nobody types anything in. The same reports are open to everyone in the app under <b>Reports</b>, filtered to what they may see.</p>
      {!d.groups.length && <SectionCard c={c} title="Reports"><EmptyState c={c} icon={FileText} title="Add a recipient group first" subtitle="A report is sent to one or more groups (Groups tab)." /></SectionCard>}
      {d.groups.length > 0 && r.reports.map((rep) => <ReportCard key={rep.kind} c={c} d={d} rep={rep} onSaved={setR} />)}
    </div>);
}

// The send days as a strip (daily / weekly) or three calendar pages (monthly). Computed live from the form, so changing the
// weekday or the time moves the dots immediately.
function SendStrip({ c, kind, f, on }) {
  const now = new Date();
  const next = upcomingSends(kind, f, now, 3);
  if (kind === 'monthly') return (
    <div className="flex gap-2" aria-label="Next sends">{next.map((x, i) => (
      <div key={i} className="rounded-xl overflow-hidden text-center fade-up" style={{ width: 74, border: `1px solid ${i === 0 && on ? hexToRgba(c.signal, 0.6) : c.hairline}`, animationDelay: i * 40 + 'ms', opacity: on ? 1 : 0.55 }}>
        <div className="text-[10px] font-semibold uppercase tracking-wider py-1" style={{ backgroundColor: i === 0 && on ? c.signal : c.raised, color: i === 0 && on ? c.onSignal : c.textSecondary }}>{MONTHS[x.getMonth()]} {String(x.getFullYear()).slice(2)}</div>
        <div className="mono text-[22px] font-semibold leading-8 pt-1" style={{ color: c.textPrimary }}>{x.getDate()}</div>
        <div className="mono text-[10px] pb-1.5" style={{ color: c.textTertiary }}>{pad(x.getHours())}:{pad(x.getMinutes())}</div>
      </div>))}</div>);
  const days = stripDays(kind, f, now, 14);
  return (
    <div aria-label="The next two weeks" className="flex gap-1">{days.map((x, i) => {
      const hot = x.sends && on; const first = next[0] && x.date.toDateString() === next[0].toDateString();
      return (<div key={i} className="flex flex-col items-center gap-1" style={{ flex: 1, minWidth: 0 }} data-tip={x.sends ? 'Sends ' + when(new Date(x.date.getFullYear(), x.date.getMonth(), x.date.getDate(), ...f.at.split(':').map(Number))) : ''}>
        <span className="text-[9px] uppercase" style={{ color: x.today ? c.textPrimary : c.textTertiary }}>{DAYS[x.date.getDay()].slice(0, 2)}</span>
        <span className="mono text-[11px] inline-flex items-center justify-center rounded-md" style={{ width: '100%', maxWidth: 30, height: 26,
          backgroundColor: hot ? (first ? c.signal : hexToRgba(c.signal, 0.16)) : c.raised, color: hot && first ? c.onSignal : x.sends ? c.textPrimary : c.textTertiary,
          border: `1px solid ${x.today ? c.textTertiary : 'transparent'}`, transition: 'background-color var(--dur-2) var(--ease-out)' }}>{x.date.getDate()}</span>
      </div>);
    })}</div>);
}

function ReportCard({ c, d, rep, onSaved }) {
  const toast = useToast(); const m = META[rep.kind]; const Icon = m.icon;
  const toForm = (s) => ({ ...s, envs: s.envs.includes('ANY') ? [] : s.envs, groups: s.groups || [] });
  const [f, setF] = useState(toForm(rep.settings)); const [busy, setBusy] = useState(''); const [preview, setPreview] = useState(null);
  useEffect(() => { setF(toForm(rep.settings)); }, [rep.settings]);   // eslint-disable-line react-hooks/exhaustive-deps
  const body = (x) => ({ ...x, envs: x.envs.length ? x.envs : ['ANY'] });
  const dirty = !same(body(f), { ...rep.settings, groups: rep.settings.groups || [] });
  const rc = useMemo(() => reach(d, f.groups), [d, f.groups]);
  const canOn = f.groups.length > 0 && validTime(f.at);
  const next = upcomingSends(rep.kind, f, new Date(), 1)[0];
  async function save(x = f, msg = 'Report saved') {
    setBusy('save');
    try { const out = await api('/api/admin/notify/reports/' + rep.kind, { method: 'PUT', body: JSON.stringify(body(x)) }); onSaved(out); toast.ok(msg); }
    catch (e) { toast.err(e.message); } finally { setBusy(''); }
  }
  async function sendNow() {
    if (!window.confirm(`Send the ${rep.label.toLowerCase()} now to ${rc.gs.map((g) => g.name).join(', ')}?\n\nIt is built from the data as it is right now. Today's scheduled one still goes out.`)) return;
    setBusy('send');
    try { const r = await api('/api/admin/notify/reports/' + rep.kind + '/send', { method: 'POST' }); r.ok ? toast.ok(`Sent: ${r.sent} message${r.sent === 1 ? '' : 's'}`) : toast.err('Not sent: ' + (r.error || 'see the delivery log'));
      onSaved(await api('/api/admin/notify/reports')); }
    catch (e) { toast.err(e.message); } finally { setBusy(''); }
  }
  const last = rep.last;
  return (
    <section className="rounded-2xl overflow-hidden" style={{ border: `1px solid ${f.on ? hexToRgba(c.signal, 0.45) : c.hairline}`, backgroundColor: c.surface, transition: 'border-color var(--dur-2) var(--ease-out)' }}>
      <header className="px-5 py-4 flex items-start gap-3.5" style={{ borderBottom: `1px solid ${c.hairline}` }}>
        <span className="inline-flex items-center justify-center rounded-xl shrink-0" style={{ width: 38, height: 38, backgroundColor: f.on ? c.signal : c.raised, color: f.on ? c.onSignal : c.textSecondary, transition: 'all var(--dur-2) var(--ease-out)' }}><Icon size={18} strokeWidth={2} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold" style={{ color: c.textPrimary }}>{rep.label}</p>
          <p className="text-[12px] leading-5 mt-0.5" style={{ color: c.textTertiary }}>{m.line}</p>
        </div>
        <span className="flex items-center gap-2.5 shrink-0 pt-1">
          {f.on && next ? <ToneChip c={c} tone="ok">next {when(next)}</ToneChip> : <ToneChip c={c} tone="none">off</ToneChip>}
          <span data-tip={canOn ? '' : 'Choose at least one group first'}><Toggle c={c} on={f.on} onClick={() => { if (!f.on && !canOn) { toast.err('Choose at least one group first'); return; } const x = { ...f, on: !f.on }; setF(x); save(x, x.on ? rep.label + ' switched on' : rep.label + ' switched off'); }} /></span>
        </span>
      </header>
      <div className="p-5 grid gap-6" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
        <div className="flex flex-col gap-4">
          <Field c={c} label="When">
            <div className="flex flex-col gap-3">
              {rep.kind === 'weekly' && <Segmented c={c} size="sm" ariaLabel="Day of the week" value={f.weekday} onChange={(weekday) => setF({ ...f, weekday })} options={WEEK} />}
              {rep.kind === 'monthly' && <span className="inline-flex items-center gap-2 text-xs" style={{ color: c.textSecondary }}>on day <NumberStepper c={c} ariaLabel="Day of the month" value={f.monthday} onChange={(v) => setF({ ...f, monthday: v })} min={1} max={28} width={32} presets={[1, 2, 15]} /></span>}
              <span className="inline-flex items-center gap-2 text-xs" style={{ color: c.textSecondary }}>at <TimeField c={c} ariaLabel="Send time" value={f.at} onChange={(at) => setF({ ...f, at })} presets={['07:00', '08:00', '09:00']} /></span>
            </div>
          </Field>
          <SendStrip c={c} kind={rep.kind} f={f} on={f.on} />
          <p className="text-[11px] -mt-1" style={{ color: c.textTertiary }}>{rep.kind === 'daily' ? 'Covers the 24 hours before it is sent.' : rep.kind === 'weekly' ? 'Covers the 7 full days before the send day, compared with the 7 before.' : 'Covers the previous calendar month, compared with the one before.'} Hub time.</p>
        </div>
        <div className="flex flex-col gap-4">
          <Field c={c} label="Covers"><ChoiceChips c={c} ariaLabel="Environments" anyLabel="All environments" value={f.envs} onChange={(envs) => setF({ ...f, envs })} options={d.environments.map((e) => [e, e, { dot: envHue(c, e) }])} /></Field>
          <Field c={c} label="Sent to"><GroupPicker c={c} d={d} value={f.groups} onChange={(groups) => setF({ ...f, groups })} min={180} /></Field>
          <Check c={c} checked={f.chat} onChange={(chat) => setF({ ...f, chat })} label="Also post a short card in the groups' Google Chat spaces" description="The headline, the numbers, the first few items and a button to the full report." />
        </div>
      </div>
      <footer className="px-5 py-3 flex items-center gap-3 flex-wrap" style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: c.raised }}>
        <span className="text-[11px] flex items-center gap-2 flex-1 min-w-[220px]" style={{ color: c.textTertiary }}>
          {rc.emails.length ? <AvatarStack c={c} people={peopleOf(d, rc.emails)} size={18} /> : null}
          {f.groups.length ? <>reaches {rc.emails.length} {rc.emails.length === 1 ? 'person' : 'people'}{f.chat && rc.chat.length ? ` · ${rc.chat.length} Chat space${rc.chat.length === 1 ? '' : 's'}` : ''}</> : 'no group chosen yet'}
          {last && last.at ? <span className="ml-2">· last {last.why === 'sent now' || /^sent now/.test(last.why || '') ? 'sent by hand' : 'sent'} {fmtSince(last.at)}{last.ok === false ? <b style={{ color: c.crit }}> — failed: {last.error}</b> : last.sent != null ? ` (${last.sent} ok)` : ''}</span> : null}
        </span>
        <Btn c={c} onClick={() => setPreview(rep.kind)}><Eye size={12} className="inline -mt-0.5 mr-1" />Preview now</Btn>
        <Btn c={c} disabled={!!busy || dirty || !rep.settings.groups.length} title={dirty ? 'Save first' : !rep.settings.groups.length ? 'Choose a group first' : ''} onClick={sendNow}><Send size={12} className="inline -mt-0.5 mr-1" />{busy === 'send' ? 'Sending…' : 'Send now'}</Btn>
        <Btn c={c} primary disabled={!dirty || !!busy || (f.on && !canOn)} onClick={() => save()}>{busy === 'save' ? 'Saving…' : 'Save'}</Btn>
      </footer>
      <ReportPreview c={c} kind={preview} label={rep.label} onClose={() => setPreview(null)} />
    </section>);
}

// "Preview now": the report built from the data as it is now, exactly as it would be sent (nothing is sent).
function ReportPreview({ c, kind, label, onClose }) {
  const [p, setP] = useState(null); const [err, setErr] = useState(''); const [phone, setPhone] = useState(false);
  useEffect(() => { if (!kind) return; setP(null); setErr(''); api('/api/admin/notify/reports/' + kind + '/preview').then(setP).catch((e) => setErr(e.message)); }, [kind]);
  return (<Modal c={c} open={!!kind} onClose={onClose} width={780} title={'Preview · ' + label}>
    <div className="p-5 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-[11px]" style={{ color: c.textTertiary }}>Built from the data as it is right now — nothing is sent.</p>
        <Segmented c={c} size="sm" ariaLabel="Width" value={phone} onChange={setPhone} options={[[false, 'Desktop'], [true, 'Phone']]} />
      </div>
      {err ? <p className="text-xs" style={{ color: c.crit }}>{err}</p> : !p ? <p className="text-xs" style={{ color: c.textTertiary }}>Building the report…</p> : (<>
        <div className="rounded-xl px-4 py-3" style={{ backgroundColor: c.raised }}><p className="text-xs"><span className="inline-block w-16" style={{ color: c.textTertiary }}>Subject</span><b>{p.subject}</b></p>
          {p.gaps && p.gaps.length ? <p className="text-[11px] mt-1" style={{ color: c.warn }}>Left out (could not be read): {p.gaps.join(', ')}</p> : null}</div>
        <div className="flex justify-center rounded-xl" style={{ backgroundColor: '#EEF0EB', border: `1px solid ${c.hairline}` }}>
          <iframe title="Report preview" sandbox="" srcDoc={p.html} style={{ width: phone ? 390 : '100%', height: 720, border: 0, transition: 'width var(--dur-3) var(--ease-out)' }} /></div>
      </>)}
    </div>
  </Modal>);
}
