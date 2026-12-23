// features/team/TeamParts.jsx — Batch 80 (feature plan §13): the pieces of a team broadcast on screen.
//   MessageText   the text with its @mentions marked          LevelTag   Important / Info
//   ViewLink      "Sent from PRODCDB › Backups" (or "no access")  Progress  seen / replied of N (the sender's view)
//   BroadcastCard one message: who, when, text, page, then Seen / the reply box (received) or who saw / answered (sent)
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, CheckCheck, ChevronDown, CornerDownRight, Lock, MessageSquare, Send } from 'lucide-react';
import { hexToRgba } from '../../design/tokens';
import { Avatar, TextArea } from '../../design/components/forms';
import { Collapse } from '../../design/components/core';
import { useToast } from '../../design/components/toast';
import { api } from '../../lib/api';
import { ago, fmtSince } from '../../lib/format';
import { textParts } from '../../lib/broadcastText';
import { useContextMenu } from '../../design/components/contextMenu';   // Batch 83
import { broadcastItems } from '../../lib/menuModel';                    // Batch 83

export function MessageText({ c, text, me, clamp }) {
  return (
    <p className={'text-[13px] leading-[20px] whitespace-pre-wrap' + (clamp ? ' line-clamp-3' : '')} style={{ color: c.textPrimary, overflowWrap: 'anywhere' }}>
      {textParts(text).map((p, i) => (p.mention
        ? <span key={i} className="font-medium rounded px-0.5" style={{ color: p.mention === String(me || '').toLowerCase() || p.mention === 'all' ? c.textPrimary : c.signal,
          backgroundColor: hexToRgba(c.signal, p.mention === String(me || '').toLowerCase() ? 0.22 : 0.1) }}>{p.text}</span>
        : <span key={i}>{p.text}</span>))}
    </p>);
}
export function LevelTag({ c, level }) {
  if (level !== 'IMPORTANT') return null;
  return <span className="eyebrow px-2 py-0.5 rounded-full shrink-0" style={{ color: c.warn, backgroundColor: hexToRgba(c.warn, 0.14) }}>Important</span>;
}
export function ViewLink({ c, view, ok, onOpen }) {
  if (!view) return null;
  if (ok === false) return (
    <span className="inline-flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-md" style={{ color: c.textTertiary, backgroundColor: c.raised, border: `1px solid ${c.hairline}` }} data-tip="Your role does not include this environment">
      <Lock size={11} /> {view.label} · no access</span>);
  return (
    <button type="button" onClick={() => onOpen && onOpen(view)} className="focusable inline-flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-md row-hover"
      style={{ color: c.textSecondary, backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
      <span style={{ color: c.textTertiary }}>Sent from</span> <span className="font-medium" style={{ color: c.textPrimary }}>{view.label}</span> <ArrowUpRight size={12} style={{ color: c.signal }} />
    </button>);
}
export function Progress({ c, counts, replyNeeded }) {
  const n = counts.all || 0; const done = replyNeeded ? counts.replied : counts.seen; const pct = n ? Math.round((done / n) * 100) : 0;
  return (
    <div className="flex items-center gap-3 min-w-0">
      <div className="h-1.5 rounded-full overflow-hidden flex-1 min-w-[80px]" style={{ backgroundColor: c.raised }}>
        <div className="h-full rounded-full" style={{ width: pct + '%', backgroundColor: pct === 100 ? c.ok : c.signal, transition: 'width var(--dur-2) var(--ease-out)' }} />
      </div>
      <span className="text-[11px] mono whitespace-nowrap" style={{ color: pct === 100 ? c.ok : c.textSecondary }}>
        {replyNeeded ? `${counts.replied} of ${n} replied` : `${counts.seen} of ${n} seen`}{replyNeeded && counts.seen > counts.replied ? ` · ${counts.seen - counts.replied} seen` : ''}</span>
    </div>);
}

// Who it reached (the sender opens it): each person with Seen / their reply.
function WhoList({ c, id, me }) {
  const [d, setD] = useState(null); const [err, setErr] = useState('');
  useEffect(() => { let live = true; api('/api/broadcasts/' + id).then((x) => live && setD(x)).catch((e) => live && setErr(e.message)); return () => { live = false; }; }, [id]);
  if (err) return <p className="text-xs" style={{ color: c.crit }}>{err}</p>;
  if (!d) return <p className="text-xs" style={{ color: c.textTertiary }}>Loading…</p>;
  return (
    <ul className="flex flex-col gap-2">
      {d.recipients.map((r) => (
        <li key={r.user} className="flex items-start gap-2.5">
          <Avatar c={c} name={r.user} email={r.user} size={22} />
          <div className="flex-1 min-w-0">
            <p className="text-xs flex items-center gap-2 flex-wrap"><span className="font-medium" style={{ color: c.textPrimary }}>{r.user}</span>
              <span style={{ color: r.replied_at ? c.ok : r.seen_at ? c.textSecondary : c.textTertiary }}>{r.replied_at ? 'replied ' + ago(r.replied_at) : r.seen_at ? 'seen ' + ago(r.seen_at) : 'not seen yet'}</span></p>
            {r.reply_text && <div className="mt-1 rounded-lg px-2.5 py-1.5" style={{ backgroundColor: c.raised }}><MessageText c={c} text={r.reply_text} me={me} /></div>}
          </div>
        </li>))}
    </ul>);
}

export function BroadcastCard({ c, b, me, box = 'received', onSeen, onReply, onOpenView, compact = false }) {
  const toast = useToast();
  const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const [who, setWho] = useState(false);
  const mine = box === 'sent'; const unread = !mine && !b.seen_at && !b.replied_at; const imp = b.level === 'IMPORTANT';
  const edge = imp && unread ? c.warn : unread ? c.signal : 'transparent';
  async function go(fn, okMsg) { setBusy(true); try { await fn(); if (okMsg) toast.ok(okMsg); return true; } catch (e) { toast.err(e.message); return false; } finally { setBusy(false); } }
  // Batch 83: right-click = Seen / Reply / Open the page it was sent from / Copy text / Who saw it (the card's own buttons)
  const cardRef = useRef(null);
  const cm = useContextMenu((_e, x) => (compact ? null : broadcastItems(b, x.act, { seen: () => go(() => onSeen(b.id)), reply: () => { const t = cardRef.current && cardRef.current.querySelector('textarea'); if (t) t.focus(); },
    openView: () => onOpenView && onOpenView(b.view), who: () => setWho(true) }, mine)));
  return (
    <article ref={cardRef} {...(compact ? {} : cm)} className={compact ? 'px-4 py-3' : 'rounded-xl px-4 py-3.5'} aria-label={`Message from ${b.sender}`}
      style={compact ? { borderTop: `1px solid ${c.hairline}`, boxShadow: `inset 3px 0 0 ${edge}`, backgroundColor: unread ? hexToRgba(edge, 0.05) : 'transparent' }
        : { backgroundColor: c.surface, border: `1px solid ${imp && unread ? hexToRgba(c.warn, 0.45) : c.hairline}`, boxShadow: `inset 3px 0 0 ${edge}` }}>
      <header className="flex items-center gap-2.5 mb-2 min-w-0">
        <Avatar c={c} name={b.sender} email={b.sender} size={compact ? 22 : 26} />
        <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
          <span className="text-[13px] font-semibold truncate" style={{ color: c.textPrimary }}>{mine ? 'You' : b.sender}</span>
          {mine && <span className="text-[11px] truncate" style={{ color: c.textTertiary }}>to {b.rcpt_spec}</span>}
          <LevelTag c={c} level={b.level} />
          {b.reply_needed && <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full" style={{ color: c.textSecondary, border: `1px solid ${c.hairline}` }}><MessageSquare size={10} /> reply needed</span>}
          {b.gchat && <span className="text-[10px]" style={{ color: c.textTertiary }}>· also in Chat</span>}
        </div>
        <time className="text-[11px] mono shrink-0" style={{ color: c.textTertiary }} data-tip={fmtSince(b.sent_at)} dateTime={b.sent_at}>{ago(b.sent_at)}</time>
      </header>
      <div className={compact ? 'pl-[32px]' : 'pl-[36px]'}>
        <MessageText c={c} text={b.body} me={me} clamp={compact} />
        {b.view && (compact   /* compact lives inside the bell's row button: plain text, no nested button */
          ? <p className="mt-1 text-[11px] truncate" style={{ color: c.textTertiary }}>Sent from {b.view.label}{b.view_ok === false ? ' · no access' : ''}</p>
          : <div className="mt-2.5"><ViewLink c={c} view={b.view} ok={b.view_ok} onOpen={onOpenView} /></div>)}
        {/* received: Seen, or the short reply */}
        {!mine && !compact && (
          <div className="mt-3">
            {b.replied_at ? (
              <p className="text-xs flex items-start gap-2" style={{ color: c.textSecondary }}><CornerDownRight size={13} style={{ color: c.ok, marginTop: 2, flexShrink: 0 }} />
                <span className="min-w-0"><span style={{ color: c.ok }}>You replied {ago(b.replied_at)}:</span> <span style={{ color: c.textPrimary, overflowWrap: 'anywhere' }}>{b.reply_text}</span></span></p>
            ) : b.reply_needed ? (
              <div className="flex flex-col gap-2">
                <TextArea c={c} value={text} onChange={setText} placeholder="Your short reply (Ctrl+Enter sends)" max={500} minRows={2} maxRows={6} ariaLabel="Your reply"
                  onSubmit={() => text.trim() && go(() => onReply(b.id, text.trim()), 'Reply sent').then((ok) => ok && setText(''))} />
                <div className="flex items-center gap-2">
                  <button type="button" disabled={busy || !text.trim()} onClick={() => go(() => onReply(b.id, text.trim()), 'Reply sent').then((ok) => ok && setText(''))}
                    className="focusable inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy || !text.trim() ? 0.5 : 1 }}><Send size={13} /> Send reply</button>
                  {b.seen_at && <span className="text-[11px]" style={{ color: c.textTertiary }}>seen {ago(b.seen_at)}</span>}
                </div>
              </div>
            ) : b.seen_at ? (
              <p className="inline-flex items-center gap-1.5 text-[11px]" style={{ color: c.ok }}><CheckCheck size={13} /> Seen {ago(b.seen_at)}</p>
            ) : (
              <button type="button" disabled={busy} onClick={() => go(() => onSeen(b.id))} className="focusable inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium"
                style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy ? 0.5 : 1 }}><Check size={13} strokeWidth={2.6} /> Seen</button>
            )}
          </div>)}
        {/* sent: how far it got, and who */}
        {mine && b.counts && (
          <div className="mt-3 flex flex-col gap-2">
            <div className="flex items-center gap-3"><div className="flex-1 min-w-0"><Progress c={c} counts={b.counts} replyNeeded={b.reply_needed} /></div>
              {!compact && <button type="button" onClick={() => setWho((v) => !v)} aria-expanded={who} className="focusable inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-md" style={{ color: c.textSecondary }}>
                Who <ChevronDown size={12} style={{ transform: who ? 'rotate(180deg)' : 'none', transition: 'transform var(--dur-1) var(--ease-out)' }} /></button>}
            </div>
            {!compact && <Collapse open={who}><div className="pt-2">{who && <WhoList c={c} id={b.id} me={me} />}</div></Collapse>}
          </div>)}
      </div>
    </article>);
}
