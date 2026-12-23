// features/admin/notifyParts.jsx — Batch 77: pieces shared by the External notifications page and its Reports tab
// (moved out of NotificationsPage.jsx unchanged, plus GroupPicker — the group cards of the rule form, now also used by reports).
import { fmtSince } from '../../lib/format';
import { ToneChip } from '../../design/components/core';
import { AvatarStack } from '../../design/components/forms';
import { hexToRgba } from '../../design/tokens';
import { Check as CheckIcon } from 'lucide-react';

export function useStyles(c) {
  const input = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  const btn = (primary, disabled) => ({ backgroundColor: primary ? c.signal : c.raised, color: primary ? c.onSignal : c.textSecondary, opacity: disabled ? 0.5 : 1 });
  return { input, btn, th: 'text-left font-normal px-4 py-2 text-xs whitespace-nowrap' };
}
export function Btn({ c, primary, disabled, onClick, children, title }) {
  const s = useStyles(c);
  return <button type="button" data-tip={title} disabled={disabled} onClick={onClick} className="focusable text-xs px-3 py-1.5 rounded-md whitespace-nowrap" style={s.btn(primary, disabled)}>{children}</button>;
}
export const resultChip = (c, last) => (!last ? <ToneChip c={c} tone="none">not used yet</ToneChip>
  : last.status === 'SENT' ? <ToneChip c={c} tone="ok">OK · {fmtSince(last.sent_at)}</ToneChip>
  : <span data-tip={last.error || ''}><ToneChip c={c} tone="crit">FAILED · {fmtSince(last.sent_at)}</ToneChip></span>);
export const peopleOf = (d, emails) => emails.map((e) => (d.people || []).find((p) => p.email === e) || { email: e });
// who a rule / report reaches: people merged (no duplicates), spaces once
export function reach(d, groupIds) {
  const gs = d.groups.filter((g) => groupIds.includes(g.id));
  const emails = [...new Set(gs.flatMap((g) => g.emails))];
  const dests = [...new Set(gs.flatMap((g) => g.dest_ids))].map((id) => d.destinations.find((x) => x.id === id)).filter(Boolean);
  return { gs, emails, chat: dests.filter((x) => x.dtype === 'GCHAT' && x.active), hooks: dests.filter((x) => x.dtype === 'WEBHOOK' && x.active) };
}
// Recipient groups as cards you tick: name, the people as avatars, how many spaces.
export function GroupPicker({ c, d, value, onChange, min = 210 }) {
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))` }}>{d.groups.map((g) => { const on = value.includes(g.id); return (
      <button key={g.id} type="button" role="checkbox" aria-checked={on} onClick={() => onChange(on ? value.filter((x) => x !== g.id) : [...value, g.id])}
        className="focusable text-left rounded-xl p-3 flex flex-col gap-2" style={{ backgroundColor: on ? hexToRgba(c.signal, 0.07) : c.surface, border: `1px solid ${on ? hexToRgba(c.signal, 0.6) : c.hairline}`, transition: 'all var(--dur-2) var(--ease-out)' }}>
        <span className="flex items-center justify-between gap-2"><span className="text-[13px] font-medium truncate" style={{ color: c.textPrimary }}>{g.name}</span>
          <span aria-hidden="true" className="inline-flex items-center justify-center rounded-full shrink-0" style={{ width: 16, height: 16, border: `1.5px solid ${on ? c.signal : c.hairline}`, backgroundColor: on ? c.signal : 'transparent', color: c.onSignal }}>{on && <CheckIcon size={10} strokeWidth={3.2} />}</span></span>
        <span className="flex items-center gap-2 text-[11px]" style={{ color: c.textTertiary }}>{g.emails.length ? <AvatarStack c={c} people={peopleOf(d, g.emails)} size={18} max={3} /> : null}{g.emails.length} people · {g.dest_ids.length} space{g.dest_ids.length === 1 ? '' : 's'}</span>
      </button>); })}</div>);
}
