// features/team/Composer.jsx — Batch 80 (feature plan §13.2): "Tell the team".
//   * One box: who gets it is written in the text with @ (suggestions as you type: everyone, groups, people; ↑ ↓ Enter / Tab, Esc).
//     The @names are coloured in the box itself (a mirror under a transparent textarea), unknown ones in red.
//   * The page you are on is attached ("Sent from PRODCDB › Backups"), and can be taken off.
//   * Templates fill the text, the level, "reply needed" and Google Chat in one click; everything stays editable.
//   * A live line says who it reaches (avatars + "Reaches 7 people · 1 Chat space") before you send. Ctrl+Enter sends.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AtSign, FileText, Globe, Link2, MessageSquare, Send, Users, X } from 'lucide-react';
import { hexToRgba } from '../../design/tokens';
import { Modal } from '../../design/components/core';
import { AvatarStack, Check, Segmented } from '../../design/components/forms';
import { useToast } from '../../design/components/toast';
import { api } from '../../lib/api';
import { insertMention, mentionAt, reachOf, suggestions, textParts, withoutMentions } from '../../lib/broadcastText';

const BOX = 'block w-full px-3.5 py-3 text-[14px] leading-[22px] whitespace-pre-wrap';   // the mirror and the textarea share it exactly

function MentionBox({ c, value, onChange, dir, onSubmit, autoFocus }) {
  const ta = useRef(null); const mirror = useRef(null);
  const [at, setAt] = useState(null); const [hi, setHi] = useState(0); const [focus, setFocus] = useState(false);
  const list = useMemo(() => (at ? suggestions(at.query, dir) : []), [at, dir]);
  const known = useMemo(() => { const r = reachOf(value, dir); return new Set(r.targets.map((t) => t.token)); }, [value, dir]);
  useLayoutEffect(() => {   // grow with the text (4–12 lines)
    const el = ta.current; if (!el) return; el.style.height = 'auto'; el.style.height = Math.min(Math.max(el.scrollHeight, 22 * 4 + 24), 22 * 12 + 24) + 'px';
    if (mirror.current) mirror.current.style.height = el.style.height;
  }, [value]);
  const sync = () => { const el = ta.current; if (!el) return; setAt(mentionAt(el.value, el.selectionStart)); setHi(0); if (mirror.current) mirror.current.scrollTop = el.scrollTop; };
  const pick = (s) => { const r = insertMention(value, at, s.token); onChange(r.text); setAt(null); requestAnimationFrame(() => { const el = ta.current; if (el) { el.focus(); el.setSelectionRange(r.caret, r.caret); } }); };
  const onKey = (e) => {
    if (at && list.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => (h + 1) % list.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => (h - 1 + list.length) % list.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(list[hi]); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAt(null); return; }
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSubmit && onSubmit(); }
  };
  const Icon = (t) => (t === 'all' ? Globe : t === 'group' ? Users : AtSign);
  return (
    <div className="relative">
      <div className="relative rounded-xl" style={{ backgroundColor: c.raised, border: `1px solid ${focus ? hexToRgba(c.signal, 0.7) : c.hairline}`, boxShadow: focus ? `0 0 0 3px ${hexToRgba(c.signal, 0.12)}` : 'none',
        transition: 'border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out)' }}>
        <div ref={mirror} aria-hidden="true" className={BOX + ' absolute inset-0 overflow-hidden pointer-events-none'} style={{ color: c.textPrimary, overflowWrap: 'break-word' }}>
          {textParts(value).map((p, i) => (p.mention
            ? <span key={i} className="rounded" style={{ color: known.has(p.mention) ? c.signal : c.crit, backgroundColor: hexToRgba(known.has(p.mention) ? c.signal : c.crit, 0.12), boxShadow: `0 0 0 1px ${hexToRgba(known.has(p.mention) ? c.signal : c.crit, 0.12)}` }}>{p.text}</span>
            : <span key={i}>{p.text}</span>))}{'​'}
        </div>
        <textarea ref={ta} value={value} autoFocus={autoFocus} rows={4} spellCheck aria-label="Message — use @ for who gets it" aria-autocomplete="list" aria-expanded={!!(at && list.length)}
          placeholder="Write the message. Type @ to say who gets it: a person, a group, or @all."
          onChange={(e) => { onChange(e.target.value.slice(0, 2000)); requestAnimationFrame(sync); }} onKeyDown={onKey} onKeyUp={(e) => { if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) sync(); }}
          onClick={sync} onScroll={() => { if (mirror.current && ta.current) mirror.current.scrollTop = ta.current.scrollTop; }}
          onFocus={() => setFocus(true)} onBlur={() => { setFocus(false); setTimeout(() => setAt(null), 150); }}
          className={BOX + ' relative resize-none bg-transparent outline-none'} style={{ color: 'transparent', caretColor: c.signal, overflowWrap: 'break-word' }} />
      </div>
      {at && list.length > 0 && (
        <ul role="listbox" aria-label="Who gets it" className="absolute left-3 right-3 z-20 mt-1.5 rounded-xl overflow-hidden pop-in" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadowPop }}>
          {list.map((s, i) => { const I = Icon(s.type); return (
            <li key={s.type + s.token} role="option" aria-selected={i === hi}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); pick(s); }} onMouseEnter={() => setHi(i)}
                className="w-full flex items-center gap-3 px-3.5 py-2 text-left" style={{ backgroundColor: i === hi ? hexToRgba(c.signal, 0.1) : 'transparent' }}>
                <span className="h-7 w-7 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: hexToRgba(s.type === 'all' ? c.warn : c.signal, 0.12), color: s.type === 'all' ? c.warn : c.signal }}><I size={14} /></span>
                <span className="flex-1 min-w-0"><span className="block text-[13px] font-medium truncate" style={{ color: c.textPrimary }}>{s.type === 'user' ? s.label : s.label}</span>
                  <span className="block text-[11px] mono truncate" style={{ color: c.textTertiary }}>@{s.token} · {s.sub}</span></span>
                {i === hi && <kbd className="k">Enter</kbd>}
              </button>
            </li>); })}
        </ul>)}
    </div>);
}

// The live "who it reaches" line.
function Reach({ c, r, text }) {
  if (r.unknown.length) return <p className="text-xs" style={{ color: c.crit }}>Nobody is called {r.unknown.map((t) => '@' + t).join(', ')} — pick a name from the list.</p>;
  if (!r.targets.length) return <p className="text-xs" style={{ color: c.textTertiary }}>{withoutMentions(text) ? 'Say who gets it: type @ and pick a person, a group, or @all.' : 'Nobody yet.'}</p>;
  return (
    <div className="flex items-center gap-3 min-w-0">
      {r.people.length > 0 && <AvatarStack c={c} people={r.people.map((n) => ({ name: n, email: n }))} max={6} size={24} />}
      <p className="text-xs min-w-0" style={{ color: c.textSecondary }}>
        <span className="font-semibold" style={{ color: r.people.length ? c.textPrimary : c.crit }}>Reaches {r.people.length} {r.people.length === 1 ? 'person' : 'people'}</span>
        {r.chat > 0 && <span> · {r.chat} Chat space{r.chat === 1 ? '' : 's'}</span>}
        <span style={{ color: c.textTertiary }}> — {r.targets.map((t) => (t.type === 'group' ? `${t.label} (${t.count})` : t.label)).join(', ')}</span>
      </p>
    </div>);
}

export function Composer({ c, open, onClose, view, onSent, draft = '' }) {   // draft (Batch 83): the text to start from (Tell the team about this alert)
  const toast = useToast();
  const [dir, setDir] = useState(null); const [err, setErr] = useState('');
  const [text, setText] = useState(''); const [level, setLevel] = useState('INFO'); const [reply, setReply] = useState(false); const [chat, setChat] = useState(false);
  const [attach, setAttach] = useState(true); const [tpl, setTpl] = useState(null); const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return; setErr(''); setText(draft || ''); setLevel('INFO'); setReply(false); setChat(false); setAttach(true); setTpl(null);
    api('/api/broadcasts/directory').then(setDir).catch((e) => setErr(e.message));
  }, [open]);
  const r = useMemo(() => reachOf(text, dir), [text, dir]);
  useEffect(() => { if (!r.chat && chat) setChat(false); }, [r.chat, chat]);
  const canSend = !busy && dir && dir.ready !== false && withoutMentions(text) && r.targets.length && !r.unknown.length && (r.people.length || (chat && r.chat));
  function applyTemplate(t) {
    setTpl(t.id); setText((t.rcpt_spec ? t.rcpt_spec + ' ' : '') + t.body); setLevel(t.level); setReply(t.reply_needed); setChat(t.gchat);
  }
  async function send() {
    if (!canSend) return; setBusy(true);
    try {
      const res = await api('/api/broadcasts', { method: 'POST', body: JSON.stringify({ body: text, level, reply_needed: reply, gchat: chat, template_id: tpl, view: attach ? view : null }) });
      toast.ok(`Sent to ${res.reached} ${res.reached === 1 ? 'person' : 'people'}${res.chat && res.chat.sent ? ` and ${res.chat.sent} Chat space${res.chat.sent === 1 ? '' : 's'}` : ''}`);
      if (res.chat && res.chat.failed) toast.err('Google Chat: ' + res.chat.errors.join('; '));
      onSent && onSent(res); onClose();
    } catch (e) { toast.err(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal c={c} open={open} onClose={onClose} title="Tell the team" width={640}>
      <div className="p-5 flex flex-col gap-4">
        {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
        {dir && dir.ready === false && <p className="text-xs rounded-lg px-3 py-2" style={{ color: c.warn, backgroundColor: hexToRgba(c.warn, 0.08) }}>Team broadcasts need migration 056 on the DBOps database.</p>}
        {dir && dir.templates && dir.templates.length > 0 && (
          <div>
            <p className="eyebrow mb-2" style={{ color: c.textTertiary }}>Start from</p>
            <div className="flex flex-wrap gap-1.5">
              {dir.templates.map((t) => (
                <button key={t.id} type="button" onClick={() => applyTemplate(t)} aria-pressed={tpl === t.id}
                  className="focusable inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-[12px] font-medium"
                  style={{ color: tpl === t.id ? c.textPrimary : c.textSecondary, backgroundColor: tpl === t.id ? hexToRgba(c.signal, 0.14) : c.raised, border: `1px solid ${tpl === t.id ? hexToRgba(c.signal, 0.5) : c.hairline}` }}>
                  <FileText size={12} style={{ color: t.level === 'IMPORTANT' ? c.warn : c.textTertiary }} />{t.name}</button>))}
            </div>
          </div>)}
        <MentionBox c={c} value={text} onChange={(v) => { setText(v); }} dir={dir} onSubmit={send} autoFocus />
        <div className="rounded-xl px-3.5 py-2.5" style={{ backgroundColor: hexToRgba(c.signal, 0.04), border: `1px dashed ${c.hairline}` }}><Reach c={c} r={r} text={text} /></div>
        {view && (
          <div className="flex items-center gap-2 min-w-0">
            {attach ? (
              <span className="inline-flex items-center gap-2 min-w-0 h-8 pl-2.5 pr-1 rounded-lg text-[12px]" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
                <Link2 size={13} style={{ color: c.signal, flexShrink: 0 }} /><span style={{ color: c.textTertiary }}>Sent from</span>
                <span className="font-medium truncate" style={{ color: c.textPrimary }}>{view.label}</span>
                <button type="button" onClick={() => setAttach(false)} aria-label="Do not attach this page" className="focusable h-6 w-6 flex items-center justify-center rounded-md shrink-0" style={{ color: c.textTertiary }}><X size={13} /></button>
              </span>
            ) : <button type="button" onClick={() => setAttach(true)} className="focusable inline-flex items-center gap-1.5 text-[12px] underline" style={{ color: c.signal }}><Link2 size={13} /> Attach this page ({view.label})</button>}
          </div>)}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 pt-3" style={{ borderTop: `1px solid ${c.hairline}` }}>
          <Segmented c={c} size="sm" value={level} onChange={setLevel} ariaLabel="Level" options={[['INFO', 'Info'], ['IMPORTANT', 'Important']]} />
          <Check c={c} checked={reply} onChange={setReply} label="Reply needed" />
          <Check c={c} checked={chat} onChange={setChat} disabled={!r.chat} label={r.chat ? `Also to Google Chat (${r.chat})` : 'Also to Google Chat'} />
        </div>
        {level === 'IMPORTANT' && <p className="text-[11px] -mt-2" style={{ color: c.textTertiary }}>Important stays on top of everyone's screen until they click Seen{reply ? ' or reply' : ''}.</p>}
        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-[11px] inline-flex items-center gap-1.5" style={{ color: c.textTertiary }}><MessageSquare size={12} /> Leaves the bell after {dir ? dir.expire_days : 7} days; kept in Broadcasts. <kbd className="k">Ctrl</kbd><kbd className="k">Enter</kbd></span>
          <button type="button" onClick={send} disabled={!canSend} className="focusable inline-flex items-center gap-2 h-10 px-5 rounded-xl text-[13px] font-semibold"
            style={{ backgroundColor: c.signal, color: c.onSignal, opacity: canSend ? 1 : 0.45, boxShadow: canSend ? `0 6px 20px ${hexToRgba(c.signal, 0.25)}` : 'none', transition: 'opacity var(--dur-1) var(--ease-out)' }}>
            <Send size={15} /> {busy ? 'Sending…' : 'Send'}</button>
        </div>
      </div>
    </Modal>);
}
