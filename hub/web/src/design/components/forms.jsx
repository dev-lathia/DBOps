// design/components/forms.jsx — Batch 76 rev 2: the form controls of the Quiet Signal kit. Every new screen uses these instead of the
// browser's own checkbox / select / textarea, so DBOps looks and behaves the same everywhere (design doc §8.6).
//
//   Check            a checkbox: rounded square, lime when on, the tick draws itself; label + optional description
//   Segmented        one choice out of a few (2–5): a sliding lime-edged thumb
//   ChoiceChips      several choices: pills with an optional icon; "Any" pill when nothing is chosen means "all"
//   SeverityLadder   lowest severity to send: three steps, the dots show which severities are included
//   OptionTiles      several choices with a sentence each (channels): tiles with icon, title, one line
//   ChoiceTiles      ONE choice with a sentence each (shutdown mode): radio tiles; a tile can be refused with its reason; tone crit (Batch 81)
//   NumberStepper    a small whole number with − / + and optional presets
//   RecipientInput   email addresses as chips, like Gmail: type / paste, suggestions from DBOps users, invalid ones marked
//   Avatar, AvatarStack  initials in an identity hue (never status colours)
//   TimeField        a time of day (24 h): hours and minutes you can type, − / + in 15-minute steps, preset times (Batch 77)
//   PickChips        one choice out of many: pills in a radio group, optionally cleared by a second click (Batch 79)
//   TextArea         multi-line text that grows with it; mono for scripts; counter near the limit; Ctrl+Enter submits (Batch 79)
//   Select           the drop-down (Batch 82): a drop-in for the browser select — <option> children, onChange(e) with e.target.value; list in a layer
//
// Keyboard: everything is reachable with Tab; Space/Enter toggles; arrows move inside Segmented / SeverityLadder.
// Motion: 120–240 ms, off with reduced motion (globalStyle handles that).
import { Children, Fragment, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check as CheckIcon, ChevronDown, Minus, Plus, X } from 'lucide-react';
import { CAT_HUES, hexToRgba } from '../tokens';
import { isEmail, splitAddresses } from '../../lib/addresses';

// ---------------------------------------------------------------------------------------------------------------- Check
export function Check({ c, checked, onChange, label, description, disabled, tone, indeterminate, size = 16, className = '', ariaLabel, grow = false }) {
  const on = !!checked || !!indeterminate;
  const col = tone === 'crit' ? c.crit : c.signal; const ink = tone === 'crit' ? '#fff' : c.onSignal;
  const box = (
    <span aria-hidden="true" className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size, borderRadius: 5, marginTop: label ? 1 : 0, backgroundColor: on ? col : 'transparent',
        border: `1.5px solid ${on ? col : c.textTertiary}`, transition: 'background-color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out)' }}>
      {indeterminate ? <Minus size={size - 5} strokeWidth={3} color={ink} />
        : <svg width={size - 4} height={size - 4} viewBox="0 0 12 12" fill="none"><path d="M2.2 6.3 4.8 8.8 9.8 3.4" stroke={ink} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
          style={{ strokeDasharray: 12, strokeDashoffset: checked ? 0 : 12, transition: 'stroke-dashoffset 200ms var(--ease-out) 40ms' }} /></svg>}
    </span>);
  return (
    <label className={'chk group inline-flex items-start gap-2.5 select-none ' + className} style={{ cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1 }}>
      <input type="checkbox" className="sr-only" checked={!!checked} disabled={disabled} aria-label={ariaLabel} onChange={(e) => onChange && onChange(e.target.checked)}
        ref={(el) => { if (el) el.indeterminate = !!indeterminate; }} />
      {box}
      {(label || description) && <span className={grow ? 'min-w-0 flex-1' : 'min-w-0'}><span className="block text-[13px] leading-5" style={{ color: c.textPrimary }}>{label}</span>
        {description && <span className="block text-[11px] leading-4 mt-0.5" style={{ color: c.textTertiary }}>{description}</span>}</span>}
    </label>);
}

// ---------------------------------------------------------------------------------------------------------------- Segmented
// options: [[value, label, { icon, title }]]
export function Segmented({ c, value, onChange, options, size = 'md', ariaLabel, full }) {
  const ref = useRef(null); const [thumb, setThumb] = useState(null);
  const idx = Math.max(0, options.findIndex((o) => o[0] === value));
  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current && ref.current.querySelectorAll('[role=radio]')[idx];
      if (el) setThumb((t) => (t && t.left === el.offsetLeft && t.width === el.offsetWidth ? t : { left: el.offsetLeft, width: el.offsetWidth }));
    };
    measure();
    // Batch 78b: measure again when the group's size changes (a late web font or stylesheet, a pop-up opening) so the thumb never sits off its option
    if (typeof ResizeObserver === 'undefined' || !ref.current) return undefined;
    const ro = new ResizeObserver(measure); ro.observe(ref.current);
    return () => ro.disconnect();
  }, [idx, options.length, value]);
  const key = (e) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return;
    e.preventDefault(); const n = (idx + d + options.length) % options.length; onChange(options[n][0]);
    const el = ref.current.querySelectorAll('[role=radio]')[n]; if (el) el.focus();
  };
  const pad = size === 'sm' ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs';
  return (
    <div ref={ref} role="radiogroup" aria-label={ariaLabel} onKeyDown={key} className={'relative inline-flex p-0.5 rounded-lg' + (full ? ' w-full' : '')}
      style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
      {thumb && <span aria-hidden="true" className="absolute top-0.5 bottom-0.5 rounded-md"
        style={{ left: thumb.left, width: thumb.width, backgroundColor: c.surface, boxShadow: `0 0 0 1px ${hexToRgba(c.signal, 0.55)}, 0 1px 2px rgba(0,0,0,.18)`, transition: 'left var(--dur-2) var(--ease-out), width var(--dur-2) var(--ease-out)' }} />}
      {options.map(([v, label, o = {}], i) => {
        const Icon = o.icon; const sel = i === idx;
        return (<button key={String(v)} type="button" role="radio" aria-checked={sel} tabIndex={sel ? 0 : -1} data-tip={o.title} onClick={() => onChange(v)}
          className={'focusable relative z-[1] inline-flex items-center justify-center gap-1.5 rounded-md whitespace-nowrap font-medium ' + pad + (full ? ' flex-1' : '')}
          style={{ color: sel ? c.textPrimary : c.textSecondary }}>{Icon && <Icon size={13} strokeWidth={2} />}{label}</button>);
      })}
    </div>);
}

// ---------------------------------------------------------------------------------------------------------------- ChoiceChips
// options: [[value, label, { icon, hint, dot }]]; value: array. anyLabel: shows an "Any" pill that is on when nothing is chosen.
export function ChoiceChips({ c, value = [], onChange, options, anyLabel, ariaLabel, wrap = true }) {
  const set = new Set(value);
  const flip = (v) => onChange(set.has(v) ? value.filter((x) => x !== v) : [...value, v]);
  const pill = (key, on, onClick, content, title) => (
    <button key={key} type="button" role="checkbox" aria-checked={on} data-tip={title} aria-label={title} onClick={onClick}
      className="focusable inline-flex items-center gap-1.5 rounded-full text-xs font-medium whitespace-nowrap"
      style={{ padding: '5px 11px 5px 9px', color: on ? c.textPrimary : c.textSecondary, backgroundColor: on ? hexToRgba(c.signal, 0.12) : 'transparent',
        border: `1px solid ${on ? hexToRgba(c.signal, 0.6) : c.hairline}`, transition: 'all var(--dur-1) var(--ease-out)' }}>
      <span aria-hidden="true" className="inline-flex items-center justify-center rounded-full overflow-hidden"
        style={{ width: on ? 14 : 0, height: 14, marginRight: on ? 0 : -6, backgroundColor: c.signal, color: c.onSignal, transition: 'width var(--dur-2) var(--ease-out), margin var(--dur-2) var(--ease-out)' }}>
        <CheckIcon size={10} strokeWidth={3.2} /></span>
      {content}
    </button>);
  return (
    <div role="group" aria-label={ariaLabel} className={'flex gap-1.5 ' + (wrap ? 'flex-wrap' : 'overflow-x-auto noscrollbar')}>
      {anyLabel && pill('__any', !value.length, () => onChange([]), <span>{anyLabel}</span>, 'Nothing chosen = all of them')}
      {options.map(([v, label, o = {}]) => {
        const Icon = o.icon;
        return pill(v, set.has(v), () => flip(v), <>
          {o.dot && <span aria-hidden="true" className="inline-block rounded-full" style={{ width: 7, height: 7, backgroundColor: o.dot }} />}
          {Icon && <Icon size={13} strokeWidth={2} style={{ color: set.has(v) ? c.textPrimary : c.textTertiary }} />}<span>{label}</span></>, o.hint);
      })}
    </div>);
}

// ---------------------------------------------------------------------------------------------------------------- SeverityLadder
// value: 'crit' | 'warn' | 'info' — the LOWEST severity that is sent. The dots show which severities are included.
const LADDER = [['crit', 'Critical only'], ['warn', 'Warning and up'], ['info', 'Everything']];
export function SeverityLadder({ c, value, onChange }) {
  const rank = { crit: 0, warn: 1, info: 2 }; const r = rank[value] ?? 0;
  const dots = [c.crit, c.warn, c.info];
  return (
    <div role="radiogroup" aria-label="Lowest severity to send" className="grid grid-cols-3 gap-1.5"
      onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); onChange(LADDER[Math.max(0, Math.min(2, r + d))][0]); } }}>
      {LADDER.map(([k, label], i) => {
        const sel = i === r; const incl = i <= r;
        return (<button key={k} type="button" role="radio" aria-checked={sel} tabIndex={sel ? 0 : -1} onClick={() => onChange(k)}
          className="focusable text-left rounded-lg px-3 py-2.5"
          style={{ backgroundColor: sel ? hexToRgba(c.signal, 0.08) : incl ? c.raised : 'transparent', border: `1px solid ${sel ? hexToRgba(c.signal, 0.6) : c.hairline}`, transition: 'all var(--dur-2) var(--ease-out)' }}>
          <span className="flex items-center gap-1 mb-1.5" aria-hidden="true">{dots.map((col, j) => (
            <span key={j} className="inline-block rounded-full" style={{ width: 8, height: 8, backgroundColor: j <= i ? col : 'transparent', border: `1.5px solid ${j <= i ? col : c.hairline}`, transition: 'all var(--dur-2) var(--ease-out)' }} />))}</span>
          <span className="block text-xs font-medium" style={{ color: incl ? c.textPrimary : c.textSecondary }}>{label}</span>
        </button>);
      })}
    </div>);
}

// ---------------------------------------------------------------------------------------------------------------- OptionTiles
// options: [[value, title, { icon, line, warn }]]; value: array (multi) — tiles with a sentence each
export function OptionTiles({ c, value = [], onChange, options, ariaLabel, cols }) {
  const set = new Set(value);
  return (
    <div role="group" aria-label={ariaLabel} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols || options.length}, minmax(0, 1fr))` }}>
      {options.map(([v, title, o = {}]) => {
        const on = set.has(v); const Icon = o.icon;
        return (<button key={v} type="button" role="checkbox" aria-checked={on} onClick={() => onChange(on ? value.filter((x) => x !== v) : [...value, v])}
          className="focusable relative text-left rounded-xl p-3 flex flex-col gap-1.5"
          style={{ backgroundColor: on ? hexToRgba(c.signal, 0.07) : c.surface, border: `1px solid ${on ? hexToRgba(c.signal, 0.6) : c.hairline}`, transition: 'all var(--dur-2) var(--ease-out)' }}>
          <span className="flex items-center justify-between">
            <span className="inline-flex items-center justify-center rounded-lg" style={{ width: 28, height: 28, backgroundColor: on ? c.signal : c.raised, color: on ? c.onSignal : c.textSecondary, transition: 'all var(--dur-2) var(--ease-out)' }}>{Icon && <Icon size={15} strokeWidth={2} />}</span>
            <span aria-hidden="true" className="inline-flex items-center justify-center rounded-full" style={{ width: 16, height: 16, border: `1.5px solid ${on ? c.signal : c.hairline}`, backgroundColor: on ? c.signal : 'transparent', color: c.onSignal }}>{on && <CheckIcon size={10} strokeWidth={3.2} />}</span>
          </span>
          <span className="text-[13px] font-medium" style={{ color: c.textPrimary }}>{title}</span>
          {o.line && <span className="text-[11px] leading-4" style={{ color: o.warn && on ? c.warn : c.textTertiary }}>{o.line}</span>}
        </button>);
      })}
    </div>);
}

// ---------------------------------------------------------------------------------------------------------------- ChoiceTiles
// Batch 81: one choice out of a few, each with a sentence. options: [[value, title, { icon, line, tone: 'crit', badge, disabled, why }]]
// A refused tile stays visible (greyed, with `why` instead of its line) so the user sees the choice exists and why it is not offered now.
// Keyboard: a radiogroup — arrows move between the tiles that can be chosen.
export function ChoiceTiles({ c, value, onChange, options, ariaLabel, cols }) {
  const live = options.filter((o) => !(o[2] && o[2].disabled)).map((o) => o[0]);
  const key = (e) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0; if (!d || !live.length) return;
    e.preventDefault(); const i = live.indexOf(value); const n = live[((i < 0 ? 0 : i + d) + live.length) % live.length]; onChange(n);
    const el = e.currentTarget.querySelector(`[data-v="${n}"]`); if (el) el.focus();
  };
  return (
    <div role="radiogroup" aria-label={ariaLabel} onKeyDown={key} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols || options.length}, minmax(0, 1fr))` }}>
      {options.map(([v, title, o = {}]) => {
        const on = v === value && !o.disabled; const Icon = o.icon; const col = o.tone === 'crit' ? c.crit : c.signal; const ink = o.tone === 'crit' ? '#FFFFFF' : c.onSignal;
        return (<button key={v} data-v={v} type="button" role="radio" aria-checked={on} aria-disabled={!!o.disabled} tabIndex={on || (!value && v === live[0]) ? 0 : -1}
          onClick={() => { if (!o.disabled) onChange(v); }}
          className="focusable relative text-left rounded-xl p-3 flex flex-col gap-1.5"
          style={{ cursor: o.disabled ? 'not-allowed' : 'pointer', opacity: o.disabled ? 0.55 : 1, backgroundColor: on ? hexToRgba(col, 0.08) : c.surface,
            border: `1px solid ${on ? hexToRgba(col, 0.65) : o.tone === 'crit' ? hexToRgba(c.crit, 0.3) : c.hairline}`, boxShadow: on ? `0 0 0 3px ${hexToRgba(col, 0.10)}` : 'none', transition: 'all var(--dur-2) var(--ease-out)' }}>
          <span className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center justify-center rounded-lg shrink-0" style={{ width: 28, height: 28, backgroundColor: on ? col : o.tone === 'crit' ? hexToRgba(c.crit, 0.12) : c.raised, color: on ? ink : o.tone === 'crit' ? c.crit : c.textSecondary, transition: 'all var(--dur-2) var(--ease-out)' }}>{Icon && <Icon size={15} strokeWidth={2} />}</span>
            {o.badge && <span className="text-[10px] font-semibold tracking-wider uppercase px-1.5 py-0.5 rounded" style={{ color: o.tone === 'crit' ? c.crit : c.textTertiary, border: `1px solid ${o.tone === 'crit' ? hexToRgba(c.crit, 0.4) : c.hairline}` }}>{o.badge}</span>}
            <span aria-hidden="true" className="inline-flex items-center justify-center rounded-full shrink-0 ml-auto" style={{ width: 16, height: 16, border: `1.5px solid ${on ? col : c.hairline}` }}>
              <span className="rounded-full" style={{ width: 8, height: 8, backgroundColor: col, transform: on ? 'scale(1)' : 'scale(0)', transition: 'transform var(--dur-1) var(--ease-out)' }} /></span>
          </span>
          <span className="text-[13px] font-medium" style={{ color: c.textPrimary }}>{title}</span>
          {(o.disabled ? o.why : o.line) && <span className="text-[11px] leading-4" style={{ color: o.disabled ? c.warn : c.textTertiary }}>{o.disabled ? o.why : o.line}</span>}
        </button>);
      })}
    </div>);
}

// ---------------------------------------------------------------------------------------------------------------- NumberStepper
export function NumberStepper({ c, value, onChange, min = 0, max = 9999, step = 1, unit, presets, ariaLabel, width = 44 }) {
  const n = Number(value) || 0; const set = (x) => onChange(Math.max(min, Math.min(max, x)));
  const b = (d, Icon, label) => <button type="button" aria-label={label} disabled={d < 0 ? n <= min : n >= max} onClick={() => set(n + d * step)} className="focusable inline-flex items-center justify-center rounded-md" style={{ width: 24, height: 24, color: c.textSecondary }}><Icon size={13} /></button>;
  return (
    <span className="inline-flex items-center gap-2 flex-wrap">
      <span className="inline-flex items-center rounded-lg p-0.5" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
        {b(-1, Minus, 'Less')}
        <input aria-label={ariaLabel} value={String(value)} onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, ''))} onBlur={() => set(n)} className="bare bg-transparent text-center text-[13px] mono outline-none" style={{ width, color: c.textPrimary }} />
        {b(1, Plus, 'More')}
      </span>
      {unit && <span className="text-xs" style={{ color: c.textSecondary }}>{unit}</span>}
      {presets && <span className="inline-flex gap-1">{presets.map((p) => (
        <button key={p} type="button" onClick={() => set(p)} className="focusable text-[11px] mono px-2 py-0.5 rounded-full"
          style={{ color: n === p ? c.textPrimary : c.textTertiary, border: `1px solid ${n === p ? hexToRgba(c.signal, 0.6) : c.hairline}` }}>{p}</button>))}</span>}
    </span>);
}

// ---------------------------------------------------------------------------------------------------------------- TimeField
// value: 'HH:MM' (24 h). Type in either part, or − / + by `step` minutes (wraps round midnight); presets: ['07:00', '08:00'].
const pad2 = (n) => String(n).padStart(2, '0');
const shiftHM = (at, d) => { const [h, m] = String(at || '00:00').split(':').map(Number); const t = (((h * 60 + m + d) % 1440) + 1440) % 1440; return pad2(Math.floor(t / 60)) + ':' + pad2(t % 60); };
export function TimeField({ c, value = '08:00', onChange, step = 15, presets, ariaLabel = 'Time' }) {
  const [h, m] = String(value || '00:00').split(':');
  const part = (v, max, which) => (
    <input aria-label={ariaLabel + (which === 'h' ? ' hours' : ' minutes')} value={v} inputMode="numeric" maxLength={2}
      onChange={(e) => { const x = e.target.value.replace(/[^0-9]/g, '').slice(0, 2); onChange(which === 'h' ? x + ':' + m : h + ':' + x); }}
      onBlur={() => { const n = Math.min(max, Number(v) || 0); onChange(which === 'h' ? pad2(n) + ':' + pad2(Number(m) || 0) : pad2(Number(h) || 0) + ':' + pad2(n)); }}
      onKeyDown={(e) => { const d = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0; if (d) { e.preventDefault(); onChange(shiftHM(value, which === 'h' ? d * 60 : d * step)); } }}
      className="bare bg-transparent text-center text-[15px] mono font-semibold outline-none" style={{ width: 24, color: c.textPrimary }} />);
  const b = (d, Icon, label) => <button type="button" aria-label={label} onClick={() => onChange(shiftHM(value, d * step))} className="focusable inline-flex items-center justify-center rounded-md" style={{ width: 24, height: 26, color: c.textSecondary }}><Icon size={13} /></button>;
  return (
    <span className="inline-flex items-center gap-2 flex-wrap">
      <span role="group" aria-label={ariaLabel} className="inline-flex items-center rounded-lg p-0.5" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
        {b(-1, Minus, step + ' minutes earlier')}{part(h, 23, 'h')}<span className="mono font-semibold" style={{ color: c.textTertiary }}>:</span>{part(m, 59, 'm')}{b(1, Plus, step + ' minutes later')}
      </span>
      {presets && <span className="inline-flex gap-1">{presets.map((p) => (
        <button key={p} type="button" onClick={() => onChange(p)} className="focusable text-[11px] mono px-2 py-0.5 rounded-full"
          style={{ color: value === p ? c.textPrimary : c.textTertiary, border: `1px solid ${value === p ? hexToRgba(c.signal, 0.6) : c.hairline}` }}>{p}</button>))}</span>}
    </span>);
}

// ---------------------------------------------------------------------------------------------------------------- Avatar
const hash = (s) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h); };
export const initialsOf = (name, email) => {
  const src = (name || String(email || '').split('@')[0]).replace(/[._-]+/g, ' ').trim();
  const p = src.split(/\s+/).filter(Boolean); return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : (p[0] || '')[1] || '')).toUpperCase();
};
export function Avatar({ c, name, email, size = 22, ring }) {
  const hue = CAT_HUES(c)[hash(email || name) % 5];
  return <span aria-hidden="true" className="inline-flex items-center justify-center rounded-full shrink-0 font-semibold"
    style={{ width: size, height: size, fontSize: Math.round(size * 0.42), backgroundColor: hexToRgba(hue, 0.18), color: hue, boxShadow: ring ? `0 0 0 2px ${ring}` : 'none', letterSpacing: '-0.02em' }}>{initialsOf(name, email)}</span>;
}
export function AvatarStack({ c, people, max = 4, size = 22 }) {
  const shown = people.slice(0, max); const more = people.length - shown.length;
  return (<span className="inline-flex items-center" data-tip={people.map((p) => p.email).join('\n')}>
    {shown.map((p, i) => <span key={p.email} style={{ marginLeft: i ? -6 : 0 }}><Avatar c={c} name={p.name} email={p.email} size={size} ring={c.surface} /></span>)}
    {more > 0 && <span className="inline-flex items-center justify-center rounded-full mono text-[10px]" style={{ marginLeft: -6, width: size, height: size, backgroundColor: c.raised, color: c.textSecondary, boxShadow: `0 0 0 2px ${c.surface}` }}>+{more}</span>}
  </span>);
}

// ---------------------------------------------------------------------------------------------------------------- RecipientInput
// Email addresses as chips (Gmail / Linear style):
//  - type and press Enter, Tab, comma, semicolon or space → a chip; paste a whole list ("a@x.com, Name <b@y.com>; c@z.com") → all at once
//  - suggestions from `people` (DBOps users) as you type; ↑ ↓ to move, Enter to pick
//  - a wrong address stays as a rose chip (dashed) so it can be fixed: click it to edit
//  - Backspace in an empty box selects the last chip, a second Backspace removes it; a duplicate makes the existing chip flash
// value: array of addresses. people: [{ name, email }].
export { isEmail, splitAddresses };
export function RecipientInput({ c, value = [], onChange, people = [], placeholder = 'Type a name or an email address', max = 100 }) {
  const [text, setText] = useState(''); const [focus, setFocus] = useState(false); const [sel, setSel] = useState(-1); const [hi, setHi] = useState(0);
  const [flash, setFlash] = useState(null); const [note, setNote] = useState('');
  const inp = useRef(null); const listId = useId();
  const byEmail = useMemo(() => new Map(people.map((p) => [String(p.email).toLowerCase(), p])), [people]);
  const q = text.trim().toLowerCase();
  const sugg = useMemo(() => (!q ? [] : people.filter((p) => !value.includes(String(p.email).toLowerCase()) && (String(p.name || '').toLowerCase().includes(q) || String(p.email).toLowerCase().includes(q))).slice(0, 6)), [q, people, value]);
  useEffect(() => { setHi(0); }, [q]);
  useEffect(() => { if (!flash) return undefined; const t = setTimeout(() => setFlash(null), 1100); return () => clearTimeout(t); }, [flash]);
  useEffect(() => { if (!note) return undefined; const t = setTimeout(() => setNote(''), 4000); return () => clearTimeout(t); }, [note]);
  function add(list) {
    const next = [...value]; let dup = 0, added = 0, bad = 0;
    for (const a of list) { if (next.includes(a)) { dup++; setFlash(a); continue; } if (next.length >= max) break; next.push(a); added++; if (!isEmail(a)) bad++; }
    if (added) onChange(next);
    if (list.length > 1) setNote(`Added ${added}${dup ? ` · ${dup} already there` : ''}${bad ? ` · ${bad} to fix` : ''}`);
    setText(''); setSel(-1);
  }
  const commit = () => { const t = text.trim(); if (t) add(splitAddresses(t)); };
  function onKey(e) {
    if (sugg.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setHi((hi + (e.key === 'ArrowDown' ? 1 : -1) + sugg.length) % sugg.length); return; }
    if (e.key === 'Enter' || e.key === 'Tab' || e.key === ',' || e.key === ';' || (e.key === ' ' && text.includes('@'))) {
      if (!text.trim()) { if (e.key === 'Enter') e.preventDefault(); return; }
      e.preventDefault();
      if (sugg.length && (e.key === 'Enter' || e.key === 'Tab') && !isEmail(text.trim().toLowerCase())) add([String(sugg[hi].email).toLowerCase()]); else commit();
      return;
    }
    if (e.key === 'Backspace' && !text) { if (sel >= 0) { onChange(value.filter((_, i) => i !== sel)); setSel(-1); } else if (value.length) setSel(value.length - 1); return; }
    if (e.key === 'ArrowLeft' && !text && value.length) { setSel(sel < 0 ? value.length - 1 : Math.max(0, sel - 1)); return; }
    if (e.key === 'Escape') { setText(''); setSel(-1); }
    else if (sel >= 0) setSel(-1);
  }
  const edit = (i) => { const a = value[i]; onChange(value.filter((_, j) => j !== i)); setText(a); setTimeout(() => inp.current && inp.current.focus(), 0); };
  const wrong = value.filter((a) => !isEmail(a)).length; const known = value.filter((a) => byEmail.has(a)).length;
  return (
    <div>
      <div onClick={() => inp.current && inp.current.focus()} className="relative flex flex-wrap items-center gap-1.5 rounded-lg px-2 py-1.5 cursor-text"
        style={{ minHeight: 40, backgroundColor: c.raised, border: `1px solid ${focus ? c.signal : c.hairline}`, boxShadow: focus ? `0 0 0 3px ${hexToRgba(c.signal, 0.16)}` : 'none', transition: 'border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out)' }}>
        {value.map((a, i) => {
          const p = byEmail.get(a); const ok = isEmail(a); const isSel = sel === i;
          return (<span key={a} className={'inline-flex items-center gap-1.5 rounded-full max-w-full' + (flash === a ? ' env-flash' : '')}
            data-tip={ok ? (p ? `${p.name} <${a}>` : a) : 'Not a valid email address — click to fix'}
            style={{ padding: '2px 4px 2px 2px', backgroundColor: !ok ? hexToRgba(c.crit, 0.1) : isSel ? hexToRgba(c.signal, 0.16) : c.surface,
              border: `1px ${ok ? 'solid' : 'dashed'} ${!ok ? hexToRgba(c.crit, 0.6) : isSel ? c.signal : c.hairline}`, '--flash': c.signal, '--flash-bg': hexToRgba(c.signal, 0.2) }}>
            {ok ? <Avatar c={c} name={p && p.name} email={a} size={20} /> : <span className="inline-flex items-center justify-center rounded-full text-[11px] font-bold" style={{ width: 20, height: 20, color: c.crit }}>!</span>}
            <button type="button" onClick={(e) => { e.stopPropagation(); edit(i); }} className="focusable text-xs truncate text-left" style={{ color: ok ? c.textPrimary : c.crit, maxWidth: 260 }}>
              {p ? <>{p.name} <span style={{ color: c.textTertiary }}>{a}</span></> : a}</button>
            <button type="button" aria-label={'Remove ' + a} onClick={(e) => { e.stopPropagation(); onChange(value.filter((_, j) => j !== i)); }}
              className="focusable inline-flex items-center justify-center rounded-full" style={{ width: 16, height: 16, color: c.textTertiary }}><X size={11} strokeWidth={2.5} /></button>
          </span>);
        })}
        <input ref={inp} value={text} placeholder={value.length ? '' : placeholder} aria-label="Add email addresses" role="combobox" aria-expanded={focus && sugg.length > 0} aria-controls={listId}
          onChange={(e) => { const v = e.target.value; if (/[,;\n]/.test(v)) { add(splitAddresses(v)); return; } setText(v); }}
          onPaste={(e) => { const t = e.clipboardData.getData('text'); if (/[,;\n\s]/.test(t.trim()) || isEmail(t.trim())) { e.preventDefault(); add(splitAddresses(t)); } }}
          onKeyDown={onKey} onFocus={() => setFocus(true)} onBlur={() => { setFocus(false); setSel(-1); if (text.trim()) commit(); }}
          className="bare flex-1 bg-transparent text-xs outline-none py-1" style={{ minWidth: 160, color: c.textPrimary }} />
        {focus && sugg.length > 0 && (
          <div id={listId} role="listbox" className="pop-in absolute left-0 right-0 z-20 rounded-xl p-1" style={{ top: 'calc(100% + 6px)', backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadowPop }}>
            <p className="eyebrow px-2 pt-1.5 pb-1" style={{ color: c.textTertiary }}>DBOps users</p>
            {sugg.map((p, i) => (
              <button key={p.email} type="button" role="option" aria-selected={i === hi} onMouseDown={(e) => { e.preventDefault(); add([String(p.email).toLowerCase()]); }} onMouseEnter={() => setHi(i)}
                className="w-full flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left" style={{ backgroundColor: i === hi ? c.raised : 'transparent' }}>
                <Avatar c={c} name={p.name} email={p.email} size={26} />
                <span className="min-w-0"><span className="block text-xs font-medium truncate" style={{ color: c.textPrimary }}>{p.name}</span><span className="block text-[11px] mono truncate" style={{ color: c.textTertiary }}>{p.email}</span></span>
                {i === hi && <kbd className="k ml-auto">Enter</kbd>}
              </button>))}
          </div>)}
      </div>
      <div className="flex items-center justify-between gap-3 mt-1.5 text-[11px]" style={{ color: c.textTertiary }}>
        <span aria-live="polite">{note || (value.length ? <>{value.length} {value.length === 1 ? 'address' : 'addresses'}{known ? ` · ${known} DBOps user${known === 1 ? '' : 's'}` : ''}{wrong ? <span style={{ color: c.crit }}> · {wrong} to fix</span> : ''}</> : 'Paste a whole list — commas, semicolons or new lines all work.')}</span>
        {value.length > 1 && <button type="button" className="focusable hover:underline" onClick={() => { try { navigator.clipboard.writeText(value.join(', ')); setNote('Copied ' + value.length + ' addresses'); } catch (_) { /* ignore */ } }}>Copy all</button>}
      </div>
    </div>);
}

// ---------------------------------------------------------------------------------------------------------------- PickChips
// Batch 79: ONE choice out of many (too many for Segmented): pills like ChoiceChips, but a radio group. value: one value or ''.
// options: [[value, label, { icon, hint, dot }]]; allowNone: clicking the chosen pill again clears it.
export function PickChips({ c, value, onChange, options, ariaLabel, allowNone = false, size = 'md' }) {
  const idx = options.findIndex((o) => o[0] === value);
  const key = (e) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0; if (!d) return;
    e.preventDefault(); const n = ((idx < 0 ? (d > 0 ? -1 : 0) : idx) + d + options.length) % options.length; onChange(options[n][0]);
    const el = e.currentTarget.querySelectorAll('[role=radio]')[n]; if (el) el.focus();
  };
  const pad = size === 'sm' ? '3px 10px' : '5px 12px';
  return (
    <div role="radiogroup" aria-label={ariaLabel} onKeyDown={key} className="flex flex-wrap gap-1.5">
      {options.map(([v, label, o = {}], i) => {
        const on = v === value; const Icon = o.icon;
        return (<button key={String(v)} type="button" role="radio" aria-checked={on} tabIndex={on || (idx < 0 && i === 0) ? 0 : -1} data-tip={o.hint}
          onClick={() => onChange(on && allowNone ? '' : v)}
          className={'focusable inline-flex items-center gap-1.5 rounded-full font-medium whitespace-nowrap ' + (size === 'sm' ? 'text-[11px]' : 'text-xs')}
          style={{ padding: pad, color: on ? c.textPrimary : c.textSecondary, backgroundColor: on ? hexToRgba(c.signal, 0.14) : 'transparent',
            border: `1px solid ${on ? hexToRgba(c.signal, 0.7) : c.hairline}`, boxShadow: on ? `0 0 0 3px ${hexToRgba(c.signal, 0.10)}` : 'none', transition: 'all var(--dur-1) var(--ease-out)' }}>
          {o.dot && <span aria-hidden="true" className="inline-block rounded-full" style={{ width: 7, height: 7, backgroundColor: o.dot }} />}
          {Icon && <Icon size={13} strokeWidth={2} style={{ color: on ? c.signal : c.textTertiary }} />}<span>{label}</span>
        </button>);
      })}
    </div>);
}

// ---------------------------------------------------------------------------------------------------------------- TextArea
// Batch 79: the kit's multi-line field — grows with its text (minRows..maxRows), a quiet counter near the limit, optional mono
// (scripts), a label and a hint; Ctrl/Cmd+Enter calls onSubmit. Same surface, border and focus ring as the other kit fields.
export function TextArea({ c, value, onChange, label, hint, placeholder, max, minRows = 2, maxRows = 12, mono = false, onSubmit, ariaLabel, autoFocus, invalid }) {
  const ref = useRef(null); const id = useId(); const [focus, setFocus] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 18;
    el.style.height = 'auto';
    el.style.height = Math.min(Math.max(el.scrollHeight, lh * minRows + 18), lh * maxRows + 18) + 'px';
  }, [value, minRows, maxRows]);
  const n = String(value || '').length; const near = max && n > max * 0.8;
  return (
    <div className="flex flex-col gap-1">
      {label && <label htmlFor={id} className="text-[11px] font-medium" style={{ color: c.textSecondary }}>{label}</label>}
      <div className="relative rounded-lg" style={{ backgroundColor: c.raised, border: `1px solid ${invalid ? c.crit : focus ? hexToRgba(c.signal, 0.7) : c.hairline}`,
        boxShadow: focus ? `0 0 0 3px ${hexToRgba(invalid ? c.crit : c.signal, 0.12)}` : 'none', transition: 'border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out)' }}>
        <textarea ref={ref} id={id} value={value} placeholder={placeholder} aria-label={ariaLabel || label} autoFocus={autoFocus} rows={minRows} spellCheck={!mono}
          onChange={(e) => onChange(max ? e.target.value.slice(0, max) : e.target.value)} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
          onKeyDown={(e) => { if (onSubmit && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSubmit(); } }}
          className={'block w-full resize-none bg-transparent outline-none px-3 py-2 ' + (mono ? 'mono text-[12px] leading-[18px]' : 'text-[13px] leading-[19px]')}
          style={{ color: c.textPrimary, caretColor: c.signal }} />
        {near && <span className="absolute right-2 bottom-1 mono text-[10px]" style={{ color: n >= max ? c.crit : c.textTertiary }}>{n}/{max}</span>}
      </div>
      {hint && <p className="text-[11px]" style={{ color: c.textTertiary }}>{hint}</p>}
    </div>);
}

// ---------------------------------------------------------------------------------------------------------------- Select
// Batch 82 (design-kit sweep): the kit's drop-down, replacing every browser select element. It is written as a drop-in: the same
// <option value>label</option> children, `value`, `onChange(e)` with e.target.value (a string, as the browser gives), `disabled`,
// `className` / `style` for the closed box, `aria-label`, `title` (shown as the designed tooltip). The open list is drawn in a layer
// on top (fixed position, flips up when there is no room below), with the chosen row ticked.
// Keyboard: Space / Enter / ↓ / ↑ open; ↑ ↓ Home End move; Enter picks; Esc / Tab close; typing jumps to the first row that starts with it.
const optText = (n) => (n == null || typeof n === 'boolean' ? '' : Array.isArray(n) ? n.map(optText).join('') : typeof n === 'object' ? optText(n.props && n.props.children) : String(n));
export function selectOptions(children) {   // -> [{ value, label, text, disabled, tip }]   (exported for the tests)
  const out = [];
  const walk = (ch) => Children.forEach(ch, (n) => {
    if (!isValidElement(n)) return;
    if (n.type === 'option') { const p = n.props || {}; const text = optText(p.children); out.push({ value: String(p.value != null ? p.value : text), label: p.children, text, disabled: !!p.disabled, tip: p.title || p['data-tip'] }); }
    else if (n.type === Fragment || n.type === 'optgroup') walk(n.props.children);
  });
  walk(children);
  return out;
}
export function Select({ value, onChange, children, disabled, className = '', style, title, id, name, c, 'aria-label': ariaLabel, 'aria-labelledby': labelledBy, 'data-tip': dataTip }) {
  const opts = selectOptions(children);
  const cur = Math.max(0, opts.findIndex((o) => o.value === String(value == null ? '' : value)));
  const [open, setOpen] = useState(false); const [act, setAct] = useState(cur); const [pos, setPos] = useState(null);
  const btn = useRef(null); const list = useRef(null); const typed = useRef({ s: '', t: 0 }); const lid = useId();
  const v = (k, fb) => (c && c[k]) || fb;
  const place = () => {
    const r = btn.current.getBoundingClientRect(); const h = Math.min(300, opts.length * 32 + 10); const below = window.innerHeight - r.bottom - 8;
    const up = below < h && r.top > below;
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 160) - 8)), width: Math.max(r.width, 160), top: up ? undefined : r.bottom + 4, bottom: up ? window.innerHeight - r.top + 4 : undefined, maxH: Math.max(120, Math.min(300, (up ? r.top : below) - 8)) });
  };
  const openList = () => { if (disabled || !opts.length) return; setAct(cur); place(); setOpen(true); };
  const close = (focus = true) => { setOpen(false); if (focus && btn.current) btn.current.focus(); };
  const pick = (i) => { const o = opts[i]; if (!o || o.disabled) return; close(); if (o.value !== String(value == null ? '' : value) && onChange) onChange({ target: { value: o.value, name }, currentTarget: { value: o.value, name } }); };
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!(list.current && list.current.contains(e.target)) && !(btn.current && btn.current.contains(e.target))) close(false); };
    const away = (e) => { if (!(list.current && list.current.contains(e.target))) close(false); };
    document.addEventListener('pointerdown', down, true); window.addEventListener('scroll', away, true); window.addEventListener('resize', away);
    return () => { document.removeEventListener('pointerdown', down, true); window.removeEventListener('scroll', away, true); window.removeEventListener('resize', away); };
  }, [open]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open && list.current) { const el = list.current.querySelector(`[data-i="${act}"]`); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); } }, [open, act]);
  const step = (from, d) => { let i = from; for (let k = 0; k < opts.length; k++) { i = (i + d + opts.length) % opts.length; if (!opts[i].disabled) return i; } return from; };
  const key = (e) => {
    if (disabled) return;
    if (!open) { if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); openList(); } return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') close(false);
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAct((a) => step(a, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAct((a) => step(a, -1)); }
    else if (e.key === 'Home') { e.preventDefault(); setAct(step(-1, 1)); }
    else if (e.key === 'End') { e.preventDefault(); setAct(step(opts.length, -1)); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(act); }
    else if (e.key.length === 1) {
      const t = typed.current; const now = Date.now(); t.s = (now - t.t < 700 ? t.s : '') + e.key.toLowerCase(); t.t = now;
      const i = opts.findIndex((o) => !o.disabled && o.text.toLowerCase().startsWith(t.s)); if (i >= 0) setAct(i);
    }
  };
  const shown = opts[cur];
  const host = typeof document !== 'undefined' ? ((btn.current && btn.current.closest('.app-root')) || document.querySelector('.app-root') || document.body) : null;
  return (
    <>
      <button ref={btn} type="button" id={id} disabled={disabled} onClick={() => (open ? close() : openList())} onKeyDown={key}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? lid : undefined} aria-label={ariaLabel} aria-labelledby={labelledBy}
        data-tip={dataTip || title || undefined}
        className={'kit-select inline-flex items-center justify-between gap-2 text-left whitespace-nowrap ' + (className || 'text-xs px-2.5 py-1.5 rounded-md')}
        style={{ backgroundColor: v('raised', 'var(--c-raised)'), border: `1px solid ${v('hairline', 'var(--c-hairline)')}`, color: v('textPrimary', 'var(--c-text-primary)'), cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.55 : 1, ...(style || {}),
          ...(open ? { borderColor: v('signal', 'var(--c-signal)') } : {}) }}>
        <span className="truncate min-w-0">{shown ? shown.label : ''}</span>
        <ChevronDown size={13} aria-hidden="true" style={{ flexShrink: 0, opacity: 0.7, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform var(--dur-1, 120ms) var(--ease-out, ease-out)' }} />
      </button>
      {open && pos && host && createPortal(
        <div ref={list} id={lid} role="listbox" aria-label={ariaLabel} tabIndex={-1} onKeyDown={key} className="kit-select-list pop-in"
          style={{ position: 'fixed', left: pos.left, top: pos.top, bottom: pos.bottom, minWidth: pos.width, maxWidth: 420, maxHeight: pos.maxH, overflowY: 'auto', zIndex: 9000, padding: 4, borderRadius: 10,
            backgroundColor: v('surface', 'var(--c-surface)'), border: `1px solid ${v('hairline', 'var(--c-hairline)')}`, boxShadow: v('shadowPop', 'var(--c-shadow-pop, 0 16px 32px -12px rgba(0,0,0,0.5))') }}>
          {opts.map((o, i) => {
            const on = i === cur; const hot = i === act;
            return (<div key={o.value + ':' + i} data-i={i} role="option" aria-selected={on} aria-disabled={o.disabled || undefined} data-tip={o.tip || undefined}
              onPointerEnter={() => !o.disabled && setAct(i)} onClick={() => pick(i)}
              className="flex items-center gap-2 rounded-md text-xs whitespace-nowrap"
              style={{ minHeight: 30, padding: '0 10px 0 8px', cursor: o.disabled ? 'not-allowed' : 'pointer', opacity: o.disabled ? 0.45 : 1,
                backgroundColor: hot ? v('raised', 'var(--c-raised)') : 'transparent', color: on ? v('textPrimary', 'var(--c-text-primary)') : v('textSecondary', 'var(--c-text-secondary)') }}>
              <span aria-hidden="true" className="inline-flex items-center justify-center shrink-0" style={{ width: 14, color: v('signal', 'var(--c-signal)') }}>{on && <CheckIcon size={13} strokeWidth={2.5} />}</span>
              <span className={on ? 'font-medium' : ''}>{o.label}</span>
            </div>);
          })}
        </div>, host)}
    </>);
}
