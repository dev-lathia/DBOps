// features/admin/AdminRunbooksPage.jsx — Batch 79 (feature plan 1.7 #3, 10.2): Admin › Runbooks.
// Left: every alert kind, grouped like the notification categories, with what exists for it (the team's runbook, DBOps' starter,
// how many fixes people wrote). Right: the chosen kind — one runbook for every environment and optional ones per environment
// (PROD wins for PROD alerts), an editor with a live preview that reads the marks exactly like the hub, the fixes people wrote
// ("Use as the runbook" turns one into a draft), and the history of every save. Everyone may read; admins (manage.settings) write.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Eye, History, Lightbulb, PenLine, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { LiveErr, LiveSpinner } from '../../design/components/core';
import { SectionCard } from '../../design/components/card';
import { Segmented, TextArea } from '../../design/components/forms';
import { useToast } from '../../design/components/toast';
import { hexToRgba } from '../../design/tokens';
import { ago, fmtSince } from '../../lib/format';
import { runbookBlocks, textLooksSecret } from '../../lib/runbookText';
import { FixCards, RunbookView } from '../alerts/Knowledge';

const MARKS = [['# ', 'Heading'], ['1. ', 'Step'], ['$ ', 'Command'], ['! ', 'Caution']];
const envKey = (e) => e || 'ALL';

export function AdminRunbooksPage({ c, canEdit }) {
  const toast = useToast();
  const [list, setList] = useState(null); const [err, setErr] = useState('');
  const [kind, setKind] = useState(() => { try { const k = sessionStorage.getItem('dbops.runbook.kind'); if (k) sessionStorage.removeItem('dbops.runbook.kind'); return k || 'db_down'; } catch (_) { return 'db_down'; } });
  const [det, setDet] = useState(null); const [scope, setScope] = useState('ALL');
  const [title, setTitle] = useState(''); const [body, setBody] = useState(''); const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false); const [confirmDel, setConfirmDel] = useState(false); const [view, setView] = useState('edit'); const [oldText, setOldText] = useState(null);
  const [pending, setPending] = useState(null);   // a switch asked while there are unsaved changes: { kind } or { scope }

  const loadList = useCallback(() => api('/api/runbooks').then((d) => { setList(d); setErr(''); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { loadList(); }, [loadList]);
  const fill = useCallback((d, sc) => {
    const rb = (d.runbooks || []).find((r) => envKey(r.environment) === sc);
    setTitle(rb ? rb.title : (d.starter && sc === 'ALL' ? d.starter.title : d.label)); setBody(rb ? rb.body : ''); setDirty(false); setConfirmDel(false); setOldText(null);
  }, []);
  useEffect(() => {
    setDet(null);
    api('/api/runbooks/' + kind).then((d) => { setDet(d); const first = (d.runbooks || [])[0]; const sc = first ? envKey(first.environment) : 'ALL'; setScope(sc); fill(d, sc); }).catch((e) => toast.err(e.message));
  }, [kind]);   // eslint-disable-line react-hooks/exhaustive-deps

  const saved = det && (det.runbooks || []).find((r) => envKey(r.environment) === scope);
  const blocks = useMemo(() => runbookBlocks(body), [body]);
  const secret = useMemo(() => textLooksSecret(body) || textLooksSecret(title), [body, title]);
  const steps = blocks.filter((b) => b.type === 'step').length;
  const pick = (k) => { if (k === kind) return; if (dirty) { setPending({ kind: k }); return; } setKind(k); };
  const pickScope = (sc) => { if (sc === scope) return; if (dirty) { setPending({ scope: sc }); return; } setScope(sc); fill(det, sc); };
  const goPending = () => { const p0 = pending; setPending(null); setDirty(false); if (p0.kind) setKind(p0.kind); else { setScope(p0.scope); fill(det, p0.scope); } };
  const edit = (fn) => (v) => { fn(v); setDirty(true); };
  const insert = (mark) => { setBody((b) => (b && !b.endsWith('\n') ? b + '\n' : b) + mark); setDirty(true); };

  async function save() {
    setBusy(true);
    try {
      const r = await api('/api/runbooks', { method: 'PUT', body: JSON.stringify({ kind, environment: scope === 'ALL' ? null : scope, title, body }) });
      setDet(r.detail); fill(r.detail, scope); loadList(); toast.ok(r.result === 'created' ? 'Runbook created — alerts of this kind show it now' : 'Runbook saved (the old text is in the history)');
    } catch (e) { toast.err(e.message); } finally { setBusy(false); }
  }
  async function del() {
    if (!confirmDel) { setConfirmDel(true); return; }
    setBusy(true);
    try { const r = await api('/api/runbooks/' + kind + '/' + scope, { method: 'DELETE' }); setDet(r.detail); fill(r.detail, scope); loadList(); toast.ok('Runbook deleted (kept in the history)'); }
    catch (e) { toast.err(e.message); } finally { setBusy(false); setConfirmDel(false); }
  }

  if (!list && !err) return <LiveSpinner c={c} label="Reading the runbooks…" />;
  if (err && !list) return <LiveErr c={c} msg={err} />;
  const byKind = {}; for (const r of list.runbooks || []) (byKind[r.kind] = byKind[r.kind] || []).push(r);
  const starters = new Set(list.starters || []);
  const written = Object.keys(byKind).length; const total = (list.groups || []).reduce((n, g) => n + g.kinds.length, 0);
  const own = new Set(((det && det.runbooks) || []).map((r) => envKey(r.environment)));   // scopes that have a saved runbook get a dot
  const envOpts = [['ALL', own.has('ALL') ? 'Every environment •' : 'Every environment'], ...(list.environments || []).map((e) => [e, own.has(e) ? e + ' •' : e, { title: own.has(e) ? 'Has its own runbook' : 'Uses the general runbook' }])];

  return (
    <div className="flex flex-col gap-5">
      {/* the strip: how far the team is */}
      <div className="rb-hero rounded-2xl px-5 py-4 flex flex-wrap items-center gap-x-8 gap-y-3" style={{ background: `linear-gradient(120deg, ${hexToRgba(c.signal, 0.10)}, ${hexToRgba(c.signal, 0.02)} 60%)`, border: `1px solid ${hexToRgba(c.signal, 0.25)}` }}>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center justify-center rounded-xl" style={{ width: 40, height: 40, backgroundColor: hexToRgba(c.signal, 0.16), color: c.signal }}><BookOpen size={20} /></span>
          <div><p className="text-[15px] font-semibold" style={{ color: c.textPrimary }}>Runbooks</p>
            <p className="text-xs" style={{ color: c.textSecondary }}>What to do when an alert fires — shown on the alert, and its first steps in the email and the Chat message.</p></div>
        </div>
        <div className="flex items-center gap-6 ml-auto">
          {[[written, 'written by your team', c.signal], [Math.max(0, total - written), 'on the DBOps starter or empty', c.textSecondary], [Object.values(list.fixes || {}).reduce((n, f) => n + f.n, 0), 'fixes people wrote', c.warn]].map(([n, l, col]) => (
            <div key={l}><p className="mono text-[22px] leading-6 font-semibold" style={{ color: col }}>{n}</p><p className="text-[11px]" style={{ color: c.textTertiary }}>{l}</p></div>))}
        </div>
      </div>
      {list.ready === false && <p className="text-xs px-1" style={{ color: c.warn }}>Runbooks are stored from migration 055 on. Until it is applied, alerts show DBOps' starters and nothing can be saved.</p>}

      <div className="flex flex-wrap items-start gap-5">
        {/* kinds (stacks above the editor when the window is narrow) */}
        <div style={{ flex: '1 1 240px', maxWidth: 320, minWidth: 230 }}>
        <SectionCard c={c} title="Alert kinds">
          <div className="flex flex-col pb-2">
            {(list.groups || []).map((g) => (
              <div key={g.category}>
                <p className="eyebrow px-4 pt-3 pb-1" style={{ color: c.textTertiary }}>{g.label}</p>
                {g.kinds.map((k) => {
                  const mine = byKind[k.kind] || []; const sel = k.kind === kind; const fx = (list.fixes || {})[k.kind];
                  return (
                    <button key={k.kind} type="button" onClick={() => pick(k.kind)} aria-current={sel ? 'true' : undefined}
                      className="focusable w-full text-left flex items-center gap-2 px-4 py-1.5 text-[13px]"
                      style={{ backgroundColor: sel ? hexToRgba(c.signal, 0.1) : 'transparent', boxShadow: sel ? `inset 2px 0 0 ${c.signal}` : 'none', color: sel ? c.textPrimary : c.textSecondary }}>
                      <span className="flex-1 min-w-0 leading-snug py-0.5">{k.label}</span>
                      {fx && <span className="inline-flex items-center gap-0.5 mono text-[10px]" style={{ color: c.warn }} data-tip={`${fx.n} fix${fx.n === 1 ? '' : 'es'} written`}><Lightbulb size={10} />{fx.n}</span>}
                      {mine.length ? <span className="text-[10px] px-1.5 rounded-full" style={{ backgroundColor: hexToRgba(c.signal, 0.14), color: c.signal }} data-tip={mine.map((r) => r.environment || 'every environment').join(', ')}>team{mine.length > 1 ? ' · ' + mine.length : ''}</span>
                        : starters.has(k.kind) ? <span className="text-[10px] px-1.5 rounded-full" style={{ border: `1px dashed ${c.hairline}`, color: c.textTertiary }}>starter</span>
                        : <span className="text-[10px]" style={{ color: c.textTertiary }}>—</span>}
                    </button>);
                })}
              </div>))}
          </div>
        </SectionCard>
        </div>

        {/* the chosen kind */}
        <div className="flex flex-col gap-5 min-w-0" style={{ flex: '999 1 420px' }}>
          {!det ? <LiveSpinner c={c} label="Reading the runbook…" /> : (<>
            <SectionCard c={c} title={det.label}>
              <div className="p-5 flex flex-col gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  <Segmented c={c} size="sm" value={scope} onChange={pickScope} options={envOpts} ariaLabel="Which environments" />
                  <span className="text-[11px]" style={{ color: c.textTertiary }}>{scope === 'ALL' ? 'Used for every environment that has no runbook of its own.' : `Only for ${scope} alerts — wins over the general one.`}</span>
                </div>
                {pending && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs" style={{ backgroundColor: hexToRgba(c.warn, 0.08), border: `1px solid ${hexToRgba(c.warn, 0.4)}`, color: c.textPrimary }}>
                  <span>You have changes that are not saved.</span>
                  <button type="button" onClick={() => setPending(null)} className="focusable underline ml-auto" style={{ color: c.signal }}>Stay and keep them</button>
                  <button type="button" onClick={goPending} className="focusable underline" style={{ color: c.textSecondary }}>Discard and switch</button></div>}
                {saved && <p className="text-[11px]" style={{ color: c.textTertiary }}>Saved by {saved.updated_by || '—'} · {fmtSince(saved.updated_at)}</p>}
                {!saved && !canEdit && <p className="text-xs" style={{ color: c.textTertiary }}>{scope === 'ALL' && det.starter ? 'Your team has not written this one yet — alerts show DBOps\' starter (below).' : 'Nothing written for this scope.'}</p>}

                {canEdit ? (<>
                  <div className="flex flex-wrap items-center gap-2">
                    <Segmented c={c} size="sm" value={view} onChange={setView} ariaLabel="Edit or preview" options={[['edit', 'Write', { icon: PenLine }], ['split', 'Side by side'], ['preview', 'Preview', { icon: Eye }]]} />
                    {view !== 'preview' && <span className="flex items-center gap-1 ml-1">{MARKS.map(([m, l]) => (
                      <button key={m} type="button" onClick={() => insert(m)} className="focusable mono text-[11px] px-2 py-0.5 rounded-md" data-tip={'Add a line: ' + l} aria-label={'Add a line: ' + l}
                        style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textSecondary }}>{m.trim()} <span className="font-sans" style={{ color: c.textTertiary }}>{l}</span></button>))}</span>}
                    {!body.trim() && det.starter && <button type="button" onClick={() => { setTitle(det.starter.title); setBody(det.starter.body); setDirty(true); }} className="focusable inline-flex items-center gap-1.5 text-[11px] ml-auto" style={{ color: c.signal }}><Sparkles size={12} />Start from DBOps' starter</button>}
                  </div>
                  <div className="grid gap-4" style={{ gridTemplateColumns: view === 'split' ? 'repeat(auto-fit, minmax(300px, 1fr))' : 'minmax(0,1fr)' }}>
                    {view !== 'preview' && (
                      <div className="flex flex-col gap-2.5">
                        <label className="flex flex-col gap-1"><span className="text-[11px] font-medium" style={{ color: c.textSecondary }}>Title</span>
                          <input value={title} onChange={(e) => edit(setTitle)(e.target.value.slice(0, 120))} className="focusable text-[13px] px-3 py-2 rounded-lg outline-none" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }} /></label>
                        <TextArea c={c} label="Steps" value={body} onChange={edit(setBody)} max={8000} minRows={10} maxRows={26} invalid={secret}
                          placeholder={'# Disk full\n1. Find the biggest directories\n$ du -xh /u01 | sort -h | tail -20\n! Never delete inside $ORACLE_HOME\n2. Ask the system team to extend it'}
                          hint={secret ? 'This looks like a password, a key or a webhook address — write a placeholder such as <password>. DBOps will not save it.' : 'One line per step. "$ " lines are commands (with a Copy button) under the step above.'} onSubmit={canEdit && dirty && !secret ? save : undefined} />
                      </div>)}
                    {view !== 'edit' && (
                      <div className="rounded-xl p-4" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>
                        <p className="eyebrow mb-3" style={{ color: c.textTertiary }}>How the alert shows it</p>
                        <RunbookView c={c} rb={blocks.length ? { starter: false, environment: scope === 'ALL' ? null : scope, updated_by: null } : null} blocks={blocks} />
                      </div>)}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button type="button" disabled={busy || !dirty || !body.trim() || secret} onClick={save} className="focusable text-xs px-3.5 py-1.5 rounded-md font-medium"
                      style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy || !dirty || !body.trim() || secret ? 0.5 : 1 }}>{saved ? 'Save changes' : 'Save the runbook'}</button>
                    {dirty && <button type="button" onClick={() => fill(det, scope)} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textSecondary }}>Discard</button>}
                    <span className="text-[11px]" style={{ color: c.textTertiary }}>{steps} step{steps === 1 ? '' : 's'}{dirty ? ' · not saved' : ''}</span>
                    {saved && <button type="button" disabled={busy} onClick={del} className="focusable inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md ml-auto"
                      style={{ color: c.crit, border: `1px solid ${confirmDel ? c.crit : hexToRgba(c.crit, 0.35)}`, backgroundColor: confirmDel ? hexToRgba(c.crit, 0.1) : 'transparent' }}><Trash2 size={12} />{confirmDel ? 'Click again to delete' : 'Delete'}</button>}
                  </div>
                </>) : (saved ? <RunbookView c={c} rb={{ ...saved, starter: false }} blocks={runbookBlocks(saved.body)} /> : null)}
              </div>
            </SectionCard>

            {det.starter && (!canEdit || view === 'edit') && (
              <SectionCard c={c} title="DBOps' starter for this kind">
                <div className="p-5"><RunbookView c={c} rb={{ starter: true }} blocks={det.starter.blocks} dense /></div>
              </SectionCard>)}

            <SectionCard c={c} title={`What fixed it — ${(det.fixes || []).length ? (det.fixes || []).length + ' written' : 'nothing yet'}`}>
              <div className="p-5">
                {(det.fixes || []).length === 0 ? <p className="text-xs" style={{ color: c.textTertiary }}>When someone writes "What fixed it?" on an alert of this kind, it shows here — and on the next alert under "Last time".</p>
                  : <FixCards c={c} fixes={det.fixes.map((f) => ({ ...f, same_target: false }))} onDraft={canEdit ? (f) => { setBody(f.draft); setDirty(true); setView('split'); toast.ok('Draft from the fix — check it, then save'); } : null} />}
              </div>
            </SectionCard>

            <SectionCard c={c} title="History">
              <div className="p-5 flex flex-col gap-1.5">
                {(det.history || []).length === 0 ? <p className="text-xs" style={{ color: c.textTertiary }}>No saves yet.</p> : det.history.map((h) => (
                  <div key={h.id} className="flex flex-col">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <History size={12} style={{ color: c.textTertiary }} />
                      <span className="mono" style={{ color: c.textTertiary }} data-tip={fmtSince(h.changed_at)}>{ago(h.changed_at)}</span>
                      <span style={{ color: c.textSecondary }}>{h.changed_by || '—'}</span>
                      <span style={{ color: h.action === 'DELETE' ? c.crit : c.textPrimary }}>{h.action === 'DELETE' ? 'deleted' : 'saved'}</span>
                      <span className="text-[10px] px-1.5 rounded" style={{ backgroundColor: c.raised, color: c.textTertiary }}>{h.environment || 'every environment'}</span>
                      {h.body && <button type="button" onClick={() => setOldText(oldText && oldText.id === h.id ? null : h)} className="focusable underline text-[11px]" style={{ color: c.signal }}>{oldText && oldText.id === h.id ? 'Hide' : 'Show'}</button>}
                      {h.body && canEdit && <button type="button" onClick={() => { setScope(envKey(h.environment)); setTitle(h.title || det.label); setBody(h.body); setDirty(true); setView('split'); }} className="focusable inline-flex items-center gap-1 underline text-[11px]" style={{ color: c.textSecondary }}><RotateCcw size={11} />Put back in the editor</button>}
                    </div>
                    {oldText && oldText.id === h.id && <div className="mt-2 mb-1 ml-5 rounded-lg p-3" style={{ backgroundColor: c.raised }}><RunbookView c={c} blocks={runbookBlocks(h.body)} dense /></div>}
                  </div>))}
              </div>
            </SectionCard>
          </>)}
        </div>
      </div>
    </div>);
}
