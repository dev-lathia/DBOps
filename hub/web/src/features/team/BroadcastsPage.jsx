// features/team/BroadcastsPage.jsx — Batch 80 (feature plan §13.3, §13.4): Broadcasts — everything you sent or received, searchable.
//   Received · Sent · Templates. A message opened from the bell or the banner is scrolled to and highlighted.
//   Templates: everyone sees them (the composer offers them); admins (manage.settings) add, change and delete.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FileText, Megaphone, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { hexToRgba } from '../../design/tokens';
import { Modal } from '../../design/components/core';
import { Check, Segmented, TextArea } from '../../design/components/forms';
import { Heartbeat } from '../../design/components/motion';
import { useToast } from '../../design/components/toast';
import { api } from '../../lib/api';
import { mentionsIn } from '../../lib/broadcastText';
import { BroadcastCard, LevelTag, MessageText } from './TeamParts';

const FOCUS_KEY = 'dbops.broadcast.focus';
export function focusBroadcast(id) { if (!id) return; try { sessionStorage.setItem(FOCUS_KEY, String(id)); } catch (_e) { /* ignore */ } }

function TemplateForm({ c, open, t, onClose, onSaved }) {
  const toast = useToast();
  const [v, setV] = useState({}); const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setV(t ? { ...t } : { name: '', body: '', rcpt_spec: '', level: 'INFO', reply_needed: false, gchat: false, sort_no: 100 }); }, [open, t]);
  const set = (k) => (x) => setV((o) => ({ ...o, [k]: x }));
  const ok = String(v.name || '').trim() && String(v.body || '').trim();
  async function save() {
    setBusy(true);
    try { const r = await api('/api/broadcasts/templates' + (t ? '/' + t.id : ''), { method: t ? 'PUT' : 'POST', body: JSON.stringify(v) }); toast.ok('Template saved'); onSaved(r.templates); onClose(); }
    catch (e) { toast.err(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal c={c} open={open} onClose={onClose} title={t ? 'Edit template · ' + t.name : 'New template'} width={600}>
      <div className="p-5 flex flex-col gap-4">
        <label className="flex flex-col gap-1"><span className="text-[11px] font-medium" style={{ color: c.textSecondary }}>Name</span>
          <input value={v.name || ''} onChange={(e) => set('name')(e.target.value.slice(0, 60))} placeholder="e.g. Change window" className="focusable h-9 px-3 rounded-lg text-[13px] outline-none"
            style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }} /></label>
        <TextArea c={c} label="Text" value={v.body || ''} onChange={set('body')} max={2000} minRows={3} hint="Write <placeholders> for what changes each time — the sender fills them in." />
        <label className="flex flex-col gap-1"><span className="text-[11px] font-medium" style={{ color: c.textSecondary }}>Who gets it (optional)</span>
          <input value={v.rcpt_spec || ''} onChange={(e) => set('rcpt_spec')(e.target.value.slice(0, 300))} placeholder="@all or @prod-dbas — the sender can still change it" className="focusable h-9 px-3 rounded-lg text-[13px] mono outline-none"
            style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }} />
          <span className="text-[11px]" style={{ color: c.textTertiary }}>{mentionsIn(v.rcpt_spec).length ? 'Fills in: ' + mentionsIn(v.rcpt_spec).map((x) => '@' + x).join(' ') : 'Leave empty to let the sender choose.'}</span></label>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 pt-3" style={{ borderTop: `1px solid ${c.hairline}` }}>
          <Segmented c={c} size="sm" value={v.level || 'INFO'} onChange={set('level')} ariaLabel="Level" options={[['INFO', 'Info'], ['IMPORTANT', 'Important']]} />
          <Check c={c} checked={!!v.reply_needed} onChange={set('reply_needed')} label="Reply needed" />
          <Check c={c} checked={!!v.gchat} onChange={set('gchat')} label="Also to Google Chat" />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="focusable h-9 px-4 rounded-lg text-[13px]" style={{ color: c.textSecondary, backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>Cancel</button>
          <button type="button" disabled={!ok || busy} onClick={save} className="focusable h-9 px-4 rounded-lg text-[13px] font-semibold" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: ok && !busy ? 1 : 0.5 }}>{busy ? 'Saving…' : 'Save template'}</button>
        </div>
      </div>
    </Modal>);
}

function Templates({ c, canEdit }) {
  const toast = useToast();
  const [list, setList] = useState(null); const [edit, setEdit] = useState(undefined); const [del, setDel] = useState(null);
  useEffect(() => { api('/api/broadcasts/templates').then((r) => setList(r.templates || [])).catch((e) => toast.err(e.message)); }, [toast]);
  async function remove(t) {
    if (del !== t.id) { setDel(t.id); return; }
    try { const r = await api('/api/broadcasts/templates/' + t.id, { method: 'DELETE' }); setList(r.templates); toast.ok('Template deleted'); } catch (e) { toast.err(e.message); } finally { setDel(null); }
  }
  if (!list) return <div className="py-10 flex justify-center"><Heartbeat size={26} label="Reading the templates" /></div>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-xs" style={{ color: c.textTertiary }}>A template fills the text, who gets it, the level and Google Chat in one click; the sender can change everything before sending.</p>
        {canEdit && <button type="button" onClick={() => setEdit(null)} className="focusable inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-[13px] font-medium" style={{ backgroundColor: c.signal, color: c.onSignal }}><Plus size={14} /> New template</button>}
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
        {list.map((t) => (
          <article key={t.id} className="rounded-xl p-4 flex flex-col gap-2.5" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
            <header className="flex items-center gap-2 min-w-0">
              <FileText size={14} style={{ color: t.level === 'IMPORTANT' ? c.warn : c.textTertiary, flexShrink: 0 }} />
              <h3 className="text-[13px] font-semibold flex-1 min-w-0 truncate" style={{ color: c.textPrimary }}>{t.name}</h3><LevelTag c={c} level={t.level} />
            </header>
            <MessageText c={c} text={(t.rcpt_spec ? t.rcpt_spec + ' ' : '') + t.body} />
            <p className="text-[11px]" style={{ color: c.textTertiary }}>{[t.reply_needed && 'reply needed', t.gchat && 'also to Google Chat', t.updated_by && 'by ' + t.updated_by].filter(Boolean).join(' · ') || ' '}</p>
            {canEdit && (
              <div className="flex items-center gap-2 pt-2 mt-auto" style={{ borderTop: `1px solid ${c.hairline}` }}>
                <button type="button" onClick={() => setEdit(t)} className="focusable inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px]" style={{ color: c.textSecondary }}><Pencil size={13} /> Edit</button>
                <button type="button" onClick={() => remove(t)} onBlur={() => setDel(null)} className="focusable inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] ml-auto"
                  style={{ color: c.crit, backgroundColor: del === t.id ? hexToRgba(c.crit, 0.12) : 'transparent' }}><Trash2 size={13} /> {del === t.id ? 'Click again to delete' : 'Delete'}</button>
              </div>)}
          </article>))}
      </div>
      {!list.length && <p className="text-sm text-center py-8" style={{ color: c.textTertiary }}>No templates.</p>}
      <TemplateForm c={c} open={edit !== undefined} t={edit} onClose={() => setEdit(undefined)} onSaved={setList} />
    </div>);
}

export function BroadcastsPage({ c, team, canEdit, onNavigate, onCompose }) {
  const [tab, setTab] = useState('received'); const [q, setQ] = useState(''); const [hist, setHist] = useState(null); const [focus, setFocus] = useState(null);
  const load = useCallback(() => api('/api/broadcasts/history?q=' + encodeURIComponent(q)).then(setHist).catch(() => setHist({ items: [], ready: true })), [q]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, q, team.received, team.sent]);
  useEffect(() => {   // opened from the bell / the banner: show that message
    let id = null; try { id = Number(sessionStorage.getItem(FOCUS_KEY)) || null; sessionStorage.removeItem(FOCUS_KEY); } catch (_e) { /* ignore */ }
    if (id) { setFocus(id); setTab('received'); setTimeout(() => { const el = document.getElementById('bc-' + id); if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 300); }
  }, []);
  const items = useMemo(() => ((hist && hist.items) || []).filter((x) => x.box === (tab === 'sent' ? 'sent' : 'received')), [hist, tab]);
  const nRec = ((hist && hist.items) || []).filter((x) => x.box === 'received').length; const nSent = ((hist && hist.items) || []).length - nRec;
  const openView = (v) => onNavigate && onNavigate(v.id);
  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-2xl px-5 py-4 flex flex-wrap items-center gap-x-8 gap-y-3" style={{ background: `linear-gradient(120deg, ${hexToRgba(c.signal, 0.10)}, ${hexToRgba(c.signal, 0.02)} 60%)`, border: `1px solid ${hexToRgba(c.signal, 0.25)}` }}>
        <div className="flex items-center gap-3 min-w-0">
          <span className="inline-flex items-center justify-center rounded-xl shrink-0" style={{ width: 40, height: 40, backgroundColor: hexToRgba(c.signal, 0.16), color: c.signal }}><Megaphone size={20} /></span>
          <div className="min-w-0"><p className="text-[15px] font-semibold" style={{ color: c.textPrimary }}>Broadcasts</p>
            <p className="text-xs" style={{ color: c.textSecondary }}>Messages to the team, from the page they are about. In the bell for 7 days, here for good.</p></div>
        </div>
        <div className="flex items-center gap-6 ml-auto">
          {[[team.unseen || 0, 'waiting for you', team.unseen ? c.warn : c.textSecondary], [nRec, 'received', c.textPrimary], [nSent, 'sent', c.textPrimary]].map(([n, l, col]) => (
            <div key={l}><p className="mono text-[22px] leading-6 font-semibold" style={{ color: col }}>{n}</p><p className="text-[11px]" style={{ color: c.textTertiary }}>{l}</p></div>))}
          <button type="button" onClick={onCompose} className="focusable inline-flex items-center gap-2 h-10 px-4 rounded-xl text-[13px] font-semibold" style={{ backgroundColor: c.signal, color: c.onSignal }}><Megaphone size={15} /> Tell the team</button>
        </div>
      </div>
      {team.ready === false && <p className="text-xs px-1" style={{ color: c.warn }}>Team broadcasts are stored from migration 056 on. Until it is applied, nothing can be sent.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Segmented c={c} value={tab} onChange={setTab} ariaLabel="Broadcasts" options={[['received', 'Received' + (nRec ? ' · ' + nRec : '')], ['sent', 'Sent' + (nSent ? ' · ' + nSent : '')], ['templates', 'Templates']]} />
        {tab !== 'templates' && (
          <label className="flex items-center gap-2 h-9 px-3 rounded-lg ml-auto w-full sm:w-[320px] focus-within:ring-2" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, '--tw-ring-color': hexToRgba(c.signal, 0.35) }}>
            <Search size={14} style={{ color: c.textTertiary }} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find words, a person, a page…" aria-label="Find in broadcasts" className="flex-1 min-w-0 bg-transparent outline-none text-[13px]" style={{ color: c.textPrimary }} />
          </label>)}
      </div>
      {tab === 'templates' ? <Templates c={c} canEdit={canEdit} /> : !hist ? <div className="py-12 flex justify-center"><Heartbeat size={26} label="Reading the broadcasts" /></div> : (
        <div className="flex flex-col gap-3 max-w-[860px]">
          {items.map((b) => (
            <div key={b.box + b.id} id={'bc-' + b.id} className="rounded-xl" style={{ boxShadow: focus === b.id ? `0 0 0 2px ${hexToRgba(c.signal, 0.6)}` : 'none', transition: 'box-shadow var(--dur-2) var(--ease-out)' }}>
              <BroadcastCard c={c} b={b} me={team.me} box={b.box} onSeen={async (id) => { await team.seen(id); await load(); }} onReply={async (id, t) => { await team.reply(id, t); await load(); }} onOpenView={openView} />
            </div>))}
          {!items.length && <p className="text-sm text-center py-12" style={{ color: c.textTertiary }}>{q ? 'Nothing matches.' : tab === 'sent' ? 'You have not sent a broadcast yet.' : 'No messages yet.'}</p>}
        </div>)}
    </div>);
}
