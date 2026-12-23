// features/admin/ReachTest.jsx — Batch 82 (feature plan §1 item 10, "try first"): Admin › External notifications › Reach test.
// Sends one Google Chat card or one email with a one-off link; the person opens it where they read alerts and presses Confirm.
// The list shows each visit (device kind · network kind · signed in) and a verdict, so the team can decide whether an
// "Acknowledge" button in Chat cards / emails is worth building. Kept by the hub in memory for 48 hours (a test, not a feature).
import { useCallback, useEffect, useState } from 'react';
import { Bot, Check as CheckIcon, Mail, MessageSquare, Monitor, Send, Smartphone, Tablet } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtSince } from '../../lib/format';
import { hexToRgba } from '../../design/tokens';
import { SectionCard } from '../../design/components/card';
import { Segmented, Select } from '../../design/components/forms';
import { useToast } from '../../design/components/toast';

const DEVICE = { phone: [Smartphone, 'Phone'], tablet: [Tablet, 'Tablet'], computer: [Monitor, 'Computer'], scanner: [Bot, 'Link scanner'] };
const STEPS = [['Send', 'a card or an email with a one-off link'], ['Open', 'it where you read alerts — also a phone on mobile data'], ['Confirm', 'on the page: a person, not a link scanner']];

export function ReachTest({ c, d }) {
  const toast = useToast();
  const spaces = (d.destinations || []).filter((x) => x.dtype === 'GCHAT' && x.active);
  const [via, setVia] = useState(spaces.length ? 'GCHAT' : 'EMAIL'); const [dest, setDest] = useState(spaces[0] ? String(spaces[0].id) : ''); const [to, setTo] = useState('');
  const [list, setList] = useState(null); const [busy, setBusy] = useState(false);
  const load = useCallback(() => api('/api/admin/notify/reach-tests').then((r) => setList(r.tests || [])).catch(() => setList((x) => x || [])), []);
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [load]);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim());
  const ready = via === 'GCHAT' ? !!dest : emailOk;
  const why = via === 'GCHAT' && !spaces.length ? 'No Google Chat space is switched on (Channels tab)' : via === 'EMAIL' && !emailOk ? 'Enter one email address' : '';
  async function send() {
    setBusy(true);
    try { const r = await api('/api/admin/notify/reach-test', { method: 'POST', body: JSON.stringify(via === 'GCHAT' ? { channel: 'GCHAT', dest_id: Number(dest) } : { channel: 'EMAIL', to: to.trim() }) });
      if (r.send && r.send.ok) toast.ok('Test sent to ' + r.target.replace(/^[^:]+: /, '') + ' — open it on your phone'); else toast.err('Not sent: ' + ((r.send && r.send.error) || 'unknown error'));
      await load(); }
    catch (e) { toast.err(e.message); }
    setBusy(false);
  }
  const base = (d.settings && d.settings.link_base) || '';
  return (
    <div className="flex flex-col gap-4">
      <SectionCard c={c} title="Can a Chat button or an email link reach DBOps?">
        <div className="p-5 flex flex-col gap-5">
          <p className="text-sm max-w-3xl" style={{ color: c.textSecondary }}>Before an <b style={{ color: c.textPrimary }}>Acknowledge</b> button is added to alert cards and emails, check that the link opens from where people read alerts. Nothing changes in DBOps; the test link works for 48 hours.</p>
          <ol className="grid gap-2" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
            {STEPS.map(([t, line], i) => (
              <li key={t} className="flex items-start gap-3 rounded-xl p-3" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
                <span className="mono text-[11px] font-semibold inline-flex items-center justify-center rounded-full shrink-0" style={{ width: 22, height: 22, backgroundColor: hexToRgba(c.signal, 0.16), color: c.textPrimary }}>{i + 1}</span>
                <span className="min-w-0"><span className="block text-[13px] font-medium">{t}</span><span className="block text-[11px] leading-4 mt-0.5" style={{ color: c.textTertiary }}>{line}</span></span>
              </li>))}
          </ol>
          <div className="flex items-center gap-3 flex-wrap">
            <Segmented c={c} ariaLabel="Send through" value={via} onChange={setVia} options={[['GCHAT', 'Google Chat', { icon: MessageSquare }], ['EMAIL', 'Email', { icon: Mail }]]} />
            {via === 'GCHAT'
              ? (spaces.length
                ? <Select value={dest} onChange={(e) => setDest(e.target.value)} aria-label="Google Chat space" className="focusable text-xs px-3 h-8 rounded-lg" style={{ minWidth: 200 }}>{spaces.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
                : <span className="text-xs" style={{ color: c.warn }}>No Google Chat space is switched on — add one on the Channels tab, or use email.</span>)
              : <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@company.com" aria-label="Email address" spellCheck={false}
                  className="focusable text-[13px] px-3 h-8 rounded-lg outline-none" style={{ minWidth: 260, backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }} />}
            <button type="button" onClick={send} disabled={!ready || busy} data-tip={why || undefined} className="focusable inline-flex items-center gap-1.5 text-xs font-medium px-4 h-8 rounded-lg"
              style={{ backgroundColor: ready && !busy ? c.signal : c.raised, color: ready && !busy ? c.onSignal : c.textTertiary, border: `1px solid ${ready && !busy ? 'transparent' : c.hairline}` }}><Send size={13} />{busy ? 'Sending…' : 'Send test'}</button>
          </div>
          <p className="text-[11px] -mt-2" style={{ color: c.textTertiary }}>The link points to <span className="mono" style={{ color: c.textSecondary }}>{base || 'the hub address'}</span>/reach/… (the "Link address" on the Channels tab).</p>
        </div>
      </SectionCard>

      <SectionCard c={c} title="Results" action={<span className="text-[11px]" style={{ color: c.textTertiary }}>updates every 10 s · kept 48 h, until the hub restarts</span>}>
        {!list ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Loading…</p>
          : !list.length ? <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No test yet. Send one above, then open it on your phone.</p>
            : <div className="flex flex-col">{list.map((t, i) => <TestRow key={t.id} c={c} t={t} first={i === 0} />)}</div>}
      </SectionCard>
      <p className="text-[11px] px-1 max-w-3xl" style={{ color: c.textTertiary }}>How to read it: <b>works from a phone on the internet</b> → the Acknowledge button can work for everyone; <b>only from a private network</b> → it works in the office or on the VPN only; <b>only a link scanner</b> or nothing → the hub cannot be reached from there, and acknowledging stays in DBOps. Note the result in the batch log.</p>
    </div>);
}

function TestRow({ c, t, first }) {
  const tone = { ok: c.ok, warn: c.warn, crit: c.crit, info: c.info }[t.verdict.tone] || c.textTertiary;
  const Via = t.channel === 'GCHAT' ? MessageSquare : Mail;
  return (
    <div className="px-5 py-4 flex flex-col gap-2.5" style={{ borderTop: first ? 'none' : `1px solid ${c.hairline}` }}>
      <div className="flex items-center gap-3 flex-wrap">
        <span className="inline-flex items-center justify-center rounded-lg shrink-0" style={{ width: 28, height: 28, backgroundColor: c.raised, color: c.textSecondary }}><Via size={14} /></span>
        <span className="text-[13px] font-medium">{t.target}</span>
        <span className="text-[11px]" style={{ color: c.textTertiary }}>sent {fmtSince(t.at)} by {t.by}</span>
        <span className="ml-auto inline-flex items-center gap-2 text-xs" style={{ color: tone }}><span className="inline-block rounded-full" style={{ width: 8, height: 8, backgroundColor: tone }} />{t.verdict.text}</span>
      </div>
      {t.visits.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pl-10">{t.visits.map((v, k) => {
          const [I, label] = DEVICE[v.device] || DEVICE.computer; const conf = v.kind === 'confirm';
          return (<span key={k} className="inline-flex items-center gap-1.5 text-[11px] px-2.5 h-7 rounded-full"
            data-tip={`${conf ? 'Confirmed' : 'Opened'} ${fmtSince(v.at)}${v.signed_in ? ' · signed in to DBOps' : ''}`}
            style={{ backgroundColor: conf ? hexToRgba(c.ok, 0.12) : c.raised, border: `1px solid ${conf ? hexToRgba(c.ok, 0.45) : c.hairline}`, color: v.device === 'scanner' ? c.textTertiary : c.textPrimary }}>
            {conf ? <CheckIcon size={12} style={{ color: c.ok }} /> : <I size={12} />}{conf ? 'Confirmed' : label}<span style={{ color: c.textTertiary }}>· {v.network}</span></span>);
        })}</div>)}
    </div>);
}
