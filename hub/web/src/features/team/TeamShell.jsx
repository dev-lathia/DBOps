// features/team/TeamShell.jsx — Batch 80 (feature plan §13.1, §13.4): the team broadcasts in the app frame.
//   TeamButton       the round floating button, bottom right of every page (T opens it too). It starts with one action, so a click
//                    opens "Tell the team" at once; it becomes a speed dial when Ask Dev joins (Phase 9).
//   ImportantBanner  an Important message stays on top until Seen (or replied); several = "1 of 3" with Next.
//   TeamBellList     the bell's "Team" list: this person's messages of the last 7 days, newest first.
import { useEffect, useState } from 'react';
import { ArrowRight, Bot, Check, ChevronRight, Megaphone } from 'lucide-react';
import { hexToRgba } from '../../design/tokens';
import { SymbolParts } from '../../design/components/motion';
import { useToast } from '../../design/components/toast';
import { BroadcastCard, MessageText } from './TeamParts';
import { isDemoEnabled } from '../../demo/mockFetch';

export function TeamButton({ c, onClick, unseen = 0 }) {
  const [menu, setMenu] = useState(false);
  const demo = isDemoEnabled();
  return (
    <div className="fixed z-40" data-tour="team-fab" style={{ right: 24, bottom: 24 }}>
      {demo && menu && (
        <div className="pop-in absolute right-0 bottom-full mb-2.5 p-1.5 rounded-xl flex flex-col gap-1" style={{ width: 176, backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadowPop }}>
          <button type="button" onClick={() => { setMenu(false); onClick(); }} className="focusable flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-xs font-medium row-hover" style={{ color: c.textPrimary }}>
            <Megaphone size={14} style={{ color: c.signal }} /> Tell the team
          </button>
          <button type="button" onClick={() => { setMenu(false); window.dispatchEvent(new CustomEvent('dbops:ask-dev')); }} className="focusable flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-xs font-medium row-hover" style={{ color: c.textPrimary }}>
            <Bot size={14} style={{ color: c.ok }} /> Ask Dev AI
          </button>
        </div>
      )}
      <button type="button" onClick={() => (demo ? setMenu((v) => !v) : onClick())} data-tip={demo ? 'Tell the team & Ask Dev AI' : 'Tell the team'} data-tip-keys="T"   /* Batch 82: the kit tooltip (design/components/tip.jsx) */
        aria-label="Tell the team (T)" className="focusable lift relative h-14 w-14 rounded-full flex items-center justify-center"
        style={{ background: `radial-gradient(120% 120% at 30% 20%, ${hexToRgba('#FEFFC4', 0.16)}, transparent 55%), ${c.mode === 'light' ? '#14181D' : '#0D1014'}`,
          boxShadow: `0 10px 30px ${hexToRgba('#000000', c.mode === 'light' ? 0.25 : 0.5)}, 0 0 0 1px ${hexToRgba('#00AE45', 0.45)}, inset 0 1px 0 ${hexToRgba('#FFFFFF', 0.08)}` }}>
        <SymbolParts size={22} />
        {unseen > 0 && <span className="absolute -top-1 -right-1 text-[10px] mono px-1.5 rounded-full" style={{ backgroundColor: c.signal, color: c.onSignal, minWidth: 18, textAlign: 'center', boxShadow: `0 0 0 2px ${c.void}` }}>{unseen > 9 ? '9+' : unseen}</span>}
      </button>
    </div>);
}

export function ImportantBanner({ c, team, onOpenAll }) {
  const toast = useToast();
  const list = (team.received || []).filter((x) => (team.important || []).includes(x.id));
  const [i, setI] = useState(0); const [busy, setBusy] = useState(false);
  useEffect(() => { if (i >= list.length) setI(0); }, [list.length, i]);
  if (!list.length) return null;
  const b = list[Math.min(i, list.length - 1)];
  const onWarn = c.mode === 'light' ? '#FFFFFF' : '#111111';   // readable on the amber in both themes
  async function seen() { setBusy(true); try { await team.seen(b.id); } catch (e) { toast.err(e.message); } finally { setBusy(false); } }
  return (
    <div role="status" aria-live="polite" className="mx-6 mt-3 rounded-xl px-4 py-3 flex items-start gap-3 fade-up"
      style={{ backgroundColor: hexToRgba(c.warn, 0.08), border: `1px solid ${hexToRgba(c.warn, 0.4)}`, boxShadow: `inset 3px 0 0 ${c.warn}` }}>
      <span className="h-8 w-8 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: hexToRgba(c.warn, 0.16), color: c.warn }}><Megaphone size={16} /></span>
      <div className="flex-1 min-w-0">
        <p className="text-[11px] mb-0.5 flex items-center gap-2 flex-wrap" style={{ color: c.textTertiary }}>
          <span className="eyebrow" style={{ color: c.warn }}>Important</span><span>from <b style={{ color: c.textPrimary }}>{b.sender}</b></span>
          {list.length > 1 && <span className="mono">{Math.min(i, list.length - 1) + 1} of {list.length}</span>}</p>
        <MessageText c={c} text={b.body} me={team.me} clamp />
      </div>
      <div className="flex items-center gap-2 shrink-0 self-center">
        {list.length > 1 && <button type="button" onClick={() => setI((x) => (x + 1) % list.length)} aria-label="Next important message" className="focusable h-8 w-8 flex items-center justify-center rounded-lg" style={{ color: c.textSecondary, backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}><ChevronRight size={15} /></button>}
        {b.reply_needed
          ? <button type="button" onClick={() => onOpenAll(b.id)} className="focusable inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium" style={{ backgroundColor: c.warn, color: onWarn }}>Reply <ArrowRight size={13} /></button>
          : <button type="button" disabled={busy} onClick={seen} className="focusable inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] font-medium" style={{ backgroundColor: c.warn, color: onWarn, opacity: busy ? 0.6 : 1 }}><Check size={13} strokeWidth={2.6} /> Seen</button>}
        <button type="button" onClick={() => onOpenAll(b.id)} className="focusable text-[12px] underline px-1" style={{ color: c.textSecondary }}>Open</button>
      </div>
    </div>);
}

export function TeamBellList({ c, team, onOpenAll }) {
  if (team.ready === false) return <p className="p-5 text-xs" style={{ color: c.textTertiary }}>Team broadcasts need migration 056 on the database.</p>;
  const items = team.received || [];
  if (!items.length) return <p className="p-6 text-sm text-center" style={{ color: c.textTertiary }}>No messages from the team in the last 7 days.</p>;
  return (
    <div>
      {items.slice(0, 30).map((b) => (
        <button key={b.id} type="button" onClick={() => onOpenAll(b.id)} className="focusable row-hover block w-full text-left">
          <BroadcastCard c={c} b={b} me={team.me} compact />
        </button>))}
      <button type="button" onClick={() => onOpenAll(null)} className="focusable row-hover w-full flex items-center justify-center gap-1.5 px-4 py-2.5 text-[12px] font-medium"
        style={{ color: c.signal, borderTop: `1px solid ${c.hairline}` }}>See all broadcasts <ArrowRight size={13} /></button>
    </div>);
}
