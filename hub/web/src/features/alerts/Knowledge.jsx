// features/alerts/Knowledge.jsx — Batch 79 (feature plan 1.7 #3, 10.2): what DBOps knows about an alert kind.
//   RunbookView   the runbook as a checklist: numbered steps on a rail, commands in a dark block with Copy, cautions, who wrote it
//   FixCards      "Last time" — what fixed this kind of alert before (the same database / server first), with the script
//   FixForm       "What fixed it?" — a few words + an optional script, kept for the next person
//   ForecastBar   the runway of a forecast alert: how full now, and how many days are left at this pace
// Used by the alert panel (AlertsPage) and Admin › Runbooks (the live preview).
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, BookOpen, Check, Copy, Lightbulb, Sparkles, Terminal, TrendingUp } from 'lucide-react';
import { hexToRgba } from '../../design/tokens';
import { TextArea } from '../../design/components/forms';
import { ago, fmtSince } from '../../lib/format';

const codeBg = (c) => (c.mode === 'light' ? '#14181D' : '#07090B');
const codeInk = '#DCE3EA';

// A command block with one Copy button (copies every line). Copy works on http too (falls back to a hidden textarea).
export function CodeLines({ c, lines, label }) {
  const [copied, setCopied] = useState(false); const t = useRef(null);
  useEffect(() => () => { if (t.current) clearTimeout(t.current); }, []);
  const text = (lines || []).join('\n');
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); }
    catch (_) { const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (_e) { /* ignore */ } document.body.removeChild(ta); }
    setCopied(true); if (t.current) clearTimeout(t.current); t.current = setTimeout(() => setCopied(false), 1600);
  };
  return (
    <div className="kb-code relative rounded-lg mt-2 overflow-hidden" style={{ backgroundColor: codeBg(c), border: `1px solid ${hexToRgba('#FFFFFF', 0.06)}` }}>
      <div className="flex items-center justify-between px-3 pt-1.5">
        <span className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[.08em]" style={{ color: '#7C8590' }}><Terminal size={11} />{label || 'command'}</span>
        <button type="button" onClick={copy} className="focusable inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium"
          aria-label={copied ? 'Copied' : 'Copy the command'} style={{ color: copied ? '#B8F24A' : '#9BA3AE', backgroundColor: copied ? hexToRgba('#B8F24A', 0.12) : 'transparent', transition: 'all var(--dur-1) var(--ease-out)' }}>
          {copied ? <Check size={12} strokeWidth={2.6} /> : <Copy size={12} />}{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <pre className="mono text-[12px] leading-[18px] px-3 pb-3 pt-1" style={{ color: codeInk, margin: 0 }}>{(lines || []).map((l, i) => (
        <div key={i} className="flex gap-2"><span aria-hidden="true" className="shrink-0" style={{ color: '#B8F24A', opacity: 0.7 }}>$</span><span className="min-w-0 whitespace-pre-wrap" style={{ overflowWrap: 'anywhere' }}>{l}</span></div>))}</pre>
    </div>);
}

// The badge that says whose words these are.
function Source({ c, rb }) {
  if (rb.starter) return (
    <span className="inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded-full" style={{ color: c.textSecondary, backgroundColor: c.raised, border: `1px dashed ${c.hairline}` }}
      data-tip="DBOps' generic first steps. Your team can replace them in Admin › Runbooks."><Sparkles size={11} />DBOps starter · not yet checked by your team</span>);
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded-full" style={{ color: c.signal, backgroundColor: hexToRgba(c.signal, 0.1), border: `1px solid ${hexToRgba(c.signal, 0.35)}` }}>
      <BookOpen size={11} />Team runbook{rb.for_env || rb.environment ? ' · ' + (rb.for_env || rb.environment) : ' · every environment'}
      {rb.updated_by ? <span style={{ color: c.textTertiary }}>· {rb.updated_by}{rb.updated_at ? ', ' + ago(rb.updated_at) : ''}</span> : null}</span>);
}

// blocks: from the hub (runbook.blocks) or lib/runbookText runbookBlocks (live preview)
export function RunbookView({ c, rb, blocks, onEdit, editLabel = 'Edit in Admin › Runbooks', dense }) {
  if (!rb && !blocks) return null;
  const bl = blocks || rb.blocks || [];
  const steps = bl.filter((b) => b.type === 'step').length;
  return (
    <div className="flex flex-col gap-3">
      {rb && <div className="flex flex-wrap items-center gap-2">
        <Source c={c} rb={rb} />
        <span className="text-[11px]" style={{ color: c.textTertiary }}>{steps} step{steps === 1 ? '' : 's'}</span>
        {onEdit && <button type="button" onClick={onEdit} className="focusable text-[11px] underline ml-auto" style={{ color: c.signal }}>{rb.starter ? 'Write your team\'s runbook' : editLabel}</button>}
      </div>}
      {bl.length === 0 && <p className="text-xs" style={{ color: c.textTertiary }}>Nothing written yet.</p>}
      <ol className="kb-steps flex flex-col" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {bl.map((b, i) => {
          if (b.type === 'heading') return <li key={i} className={'text-[13px] font-semibold ' + (i ? 'mt-3' : '')} style={{ color: c.textPrimary }}>{b.text}</li>;
          if (b.type === 'text') return <li key={i} className="text-xs leading-5 my-1" style={{ color: c.textSecondary }}>{b.text}</li>;
          if (b.type === 'caution') return (
            <li key={i} className="flex gap-2 items-start rounded-lg px-3 py-2 my-1.5 text-xs leading-5" style={{ backgroundColor: hexToRgba(c.warn, 0.08), border: `1px solid ${hexToRgba(c.warn, 0.35)}`, color: c.textPrimary }}>
              <AlertTriangle size={14} className="shrink-0 mt-0.5" style={{ color: c.warn }} /><span>{b.text}</span></li>);
          if (b.type === 'code') return <li key={i}><CodeLines c={c} lines={b.lines} /></li>;
          const lastStep = !bl.slice(i + 1).some((x) => x.type === 'step');
          return (
            <li key={i} className="relative flex gap-3" style={{ paddingBottom: lastStep ? 0 : dense ? 10 : 14 }}>
              {!lastStep && <span aria-hidden="true" className="absolute" style={{ left: 11, top: 26, bottom: 2, width: 2, borderRadius: 1, background: `linear-gradient(${hexToRgba(c.signal, 0.45)}, ${hexToRgba(c.signal, 0.08)})` }} />}
              <span aria-hidden="true" className="kb-num relative z-[1] shrink-0 inline-flex items-center justify-center rounded-full mono text-[11px] font-bold"
                style={{ width: 24, height: 24, backgroundColor: hexToRgba(c.signal, 0.14), color: c.signal, border: `1px solid ${hexToRgba(c.signal, 0.5)}` }}>{b.n}</span>
              <div className="min-w-0 flex-1 pt-0.5">
                <p className="text-[13px] leading-5" style={{ color: c.textPrimary }}>{b.text}</p>
                {b.code && b.code.length > 0 && <CodeLines c={c} lines={b.code} />}
              </div>
            </li>);
        })}
      </ol>
    </div>);
}

// "Last time": fixes of this kind (the same target first)
export function FixCards({ c, fixes, own, onDraft }) {
  const list = fixes || [];
  if (!list.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {list.map((f) => (
        <div key={f.id} className="rounded-xl px-3.5 py-3" style={{ backgroundColor: own ? hexToRgba(c.ok, 0.06) : c.raised, border: `1px solid ${own ? hexToRgba(c.ok, 0.35) : c.hairline}` }}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]" style={{ color: c.textTertiary }}>
            <Lightbulb size={12} style={{ color: own ? c.ok : c.warn }} />
            <span style={{ color: c.textSecondary }}>{f.by || 'someone'}</span><span>·</span><span data-tip={fmtSince(f.at)}>{ago(f.at)}</span>
            {!own && <span className="px-1.5 py-0.5 rounded" style={{ backgroundColor: f.same_target ? hexToRgba(c.signal, 0.12) : 'transparent', color: f.same_target ? c.signal : c.textTertiary, border: f.same_target ? 'none' : `1px solid ${c.hairline}` }}>
              {f.same_target ? 'on this ' + (f.entity_type === 'SERVER' ? 'server' : f.entity_type === 'DATABASE' ? 'database' : 'target') : 'on ' + (f.source || 'another target') + (f.environment ? ' · ' + f.environment : '')}</span>}
            {onDraft && <button type="button" onClick={() => onDraft(f)} className="focusable underline ml-auto" style={{ color: c.signal }}>Use as the runbook</button>}
          </div>
          <p className="text-[13px] leading-5 mt-1.5" style={{ color: c.textPrimary }}>{f.text}</p>
          {f.alert_msg && !own && <p className="text-[11px] mt-0.5" style={{ color: c.textTertiary }}>That alert: {f.alert_msg}</p>}
          {f.script && <CodeLines c={c} lines={String(f.script).split('\n').map((l) => l.replace(/^\s*\$\s?/, ''))} label="script" />}
        </div>))}
    </div>);
}

// "What fixed it?"
export function FixForm({ c, onSave, busy, resolved, compact }) {
  const [text, setText] = useState(''); const [script, setScript] = useState(''); const [withScript, setWithScript] = useState(false);
  const ok = text.trim().length >= 3;
  const save = async () => { if (!ok || busy) return; const done = await onSave({ text: text.trim(), script: withScript ? script : '' }); if (done !== false) { setText(''); setScript(''); setWithScript(false); } };
  return (
    <div className="kb-fixform rounded-xl p-3.5 flex flex-col gap-2.5" style={{ backgroundColor: hexToRgba(c.signal, 0.04), border: `1px solid ${hexToRgba(c.signal, 0.28)}` }}>
      <div className="flex items-start gap-2.5">
        <span className="inline-flex items-center justify-center rounded-lg shrink-0" style={{ width: 28, height: 28, backgroundColor: hexToRgba(c.signal, 0.14), color: c.signal }}><Lightbulb size={15} /></span>
        <div><p className="text-[13px] font-medium" style={{ color: c.textPrimary }}>What fixed it?</p>
          <p className="text-[11px] leading-4" style={{ color: c.textTertiary }}>{resolved ? 'It is resolved — teach DBOps for next time.' : 'Kept with this kind of alert.'} The next person sees it under "Last time".</p></div>
      </div>
      <TextArea c={c} value={text} onChange={setText} placeholder="e.g. Extended /u01 by 50 GB with the storage team" max={1000} minRows={compact ? 1 : 2} maxRows={6} ariaLabel="What fixed it" onSubmit={save} />
      {withScript
        ? <TextArea c={c} value={script} onChange={setScript} mono placeholder={'ALTER TABLESPACE users ADD DATAFILE SIZE 10G;'} max={4000} minRows={2} maxRows={10} ariaLabel="Script" hint="Commands only — never a password or a key (placeholders like <password> are fine)." onSubmit={save} />
        : <button type="button" onClick={() => setWithScript(true)} className="focusable self-start inline-flex items-center gap-1.5 text-[11px]" style={{ color: c.textSecondary }}><Terminal size={12} />Add the script you ran</button>}
      <div className="flex items-center gap-2">
        <button type="button" disabled={!ok || busy} onClick={save} className="focusable text-xs px-3 py-1.5 rounded-md font-medium"
          style={{ backgroundColor: c.signal, color: c.onSignal, opacity: !ok || busy ? 0.5 : 1 }}>Save the fix</button>
        <span className="text-[10px]" style={{ color: c.textTertiary }}>Ctrl + Enter</span>
      </div>
    </div>);
}

// The runway of a forecast alert (a.forecast from the hub: { what, target, days, slope, now_pct, basis }).
export function ForecastBar({ c, f, sev, wide }) {
  if (!f) return null;
  const col = sev === 'crit' ? c.crit : c.warn;
  const pct = Math.max(0, Math.min(100, Number(f.now_pct) || 0));
  return (
    <span className="kb-forecast inline-flex items-center gap-2 text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: hexToRgba(col, 0.1), color: col }}
      data-tip={`Now ${f.now_pct}% · +${f.slope}% a day · ${f.basis}`}>
      <TrendingUp size={11} />
      <span aria-hidden="true" className="relative inline-block rounded-full overflow-hidden" style={{ width: wide ? 120 : 54, height: 5, backgroundColor: hexToRgba(col, 0.18) }}>
        <span className="absolute left-0 top-0 bottom-0 rounded-full" style={{ width: pct + '%', background: `linear-gradient(90deg, ${hexToRgba(col, 0.55)}, ${col})` }} />
      </span>
      full in ~{f.days < 1 ? '<1' : Math.round(f.days)} day{Math.round(f.days) === 1 ? '' : 's'}
    </span>);
}
