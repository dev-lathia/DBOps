// features/database/tabs/OraIgnoreDialog.jsx — Batch 78b (feature plan D13): the ORA ignore-list editor. One pop-up, the same from every
// database's Alert log tab ("ORA ignore list"); nothing loads until it is opened.
//   * This database | All databases. "This database" lists its rules by role; "All databases" shows each rule and where it is
//     ("8 of 10 · missing on APPDB4, APPDB7").
//   * Changes are only collected here (marked new / changed / removed, each can be undone). Apply asks WHERE: the database the pop-up was
//     opened from is ticked, the others show what the changes would do to them, with shortcuts (All PROD …) and "Make the same as …".
//   * Applying writes each chosen database's OWN table through its agent, one after another; each gets its own result. PROD needs the
//     PRODUCTION acknowledgement and the typed word. The table stays the source of truth: DBOps' copy refreshes from what the agent read back.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Circle, CircleSlash, Copy, Pencil, Plus, Trash2, Undo2, XCircle } from 'lucide-react';
import { Heartbeat } from '../../../design/components/motion';
import { EnvChip, Field, LiveErr, LiveSpinner, Modal, ProdAck, ToneChip } from '../../../design/components/core';
import { Check, Segmented } from '../../../design/components/forms';
import { hexToRgba } from '../../../design/tokens';
import { api } from '../../../lib/api';
import { ago } from '../../../lib/format';
import { ROLES, ROLE_WORDS, applyChanges, cleanNote, diffToMatch, dropChange, prodWord, pushChange, readCode, ruleKey, rowState, sortRules, summarize } from '../../../lib/oraIgnore';

const STATE_TONE = { added: 'ok', changed: 'warn', removed: 'crit' };
const STATE_WORD = { added: 'NEW', changed: 'CHANGED', removed: 'REMOVED' };

function inputStyle(c) { return { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }; }
function IconBtn({ c, title, onClick, children, tone }) {
  return <button type="button" data-tip={title} aria-label={title} onClick={onClick} className="focusable p-1.5 rounded-md transition-colors duration-150"
    style={{ color: tone === 'crit' ? c.crit : c.textTertiary }}>{children}</button>;
}

// ---- one rule row (This database) ----
function RuleRow({ c, rule, state, canEdit, onToggle, onNote, onDelete, onUndo }) {
  const [edit, setEdit] = useState(false); const [note, setNote] = useState(rule.info || '');
  useEffect(() => { if (!edit) setNote(rule.info || ''); }, [rule.info, edit]);
  const gone = state === 'removed'; const mark = STATE_TONE[state];
  const save = () => { setEdit(false); const n = cleanNote(note); if ((n || null) !== (rule.info || null)) onNote(n); };
  return (
    <div className="flex items-center gap-3 px-3 py-2 rounded-lg" style={{ backgroundColor: mark ? hexToRgba(c[mark], 0.06) : 'transparent', boxShadow: mark ? `inset 2px 0 0 ${c[mark]}` : 'none' }}>
      <button type="button" disabled={!canEdit || gone} onClick={onToggle} data-tip={rule.enabled ? 'On: matching lines are ignored. Click to turn off.' : 'Off: kept in the table, not applied. Click to turn on.'} aria-label={rule.enabled ? 'On: matching lines are ignored. Click to turn off.' : 'Off: kept in the table, not applied. Click to turn on.'}
        className="focusable relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors duration-150" style={{ backgroundColor: rule.enabled && !gone ? c.signal : c.hairline, opacity: canEdit ? 1 : 0.6 }}>
        <span className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all duration-150" style={{ left: rule.enabled ? 18 : 2 }} /></button>
      <span className="mono text-[13px] w-[104px] shrink-0" style={{ color: gone ? c.textTertiary : c.textPrimary, textDecoration: gone ? 'line-through' : 'none' }}>{rule.code}</span>
      <div className="flex-1 min-w-0">
        {edit ? <input autoFocus value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setEdit(false); setNote(rule.info || ''); } }}
          placeholder="Why it is ignored" className="text-xs px-2 py-1 rounded-md w-full" style={inputStyle(c)} />
          : <span className="text-xs truncate block" style={{ color: rule.info ? c.textSecondary : c.textTertiary, textDecoration: gone ? 'line-through' : 'none' }} data-tip={rule.info || ''} data-tip-cut="1">{rule.info || (rule.enabled ? 'no note' : 'off — kept, not applied')}</span>}
      </div>
      {mark && <ToneChip c={c} tone={mark}>{STATE_WORD[state]}</ToneChip>}
      {canEdit && (state === 'same' || state === 'changed' || state === 'added'
        ? <span className="flex items-center">{!edit && <IconBtn c={c} title="Edit the note" onClick={() => setEdit(true)}><Pencil size={14} /></IconBtn>}
            <IconBtn c={c} title="Remove this rule" onClick={onDelete} tone="crit"><Trash2 size={14} /></IconBtn>
            {state !== 'same' && <IconBtn c={c} title="Undo" onClick={onUndo}><Undo2 size={14} /></IconBtn>}</span>
        : <IconBtn c={c} title="Undo" onClick={onUndo}><Undo2 size={14} /></IconBtn>)}
    </div>);
}

// ---- add a rule ----
function AddRule({ c, onAdd }) {
  const [code, setCode] = useState(''); const [role, setRole] = useState('COMMON'); const [note, setNote] = useState(''); const [err, setErr] = useState(null);
  const add = () => { const r = readCode(code); if (r.error) { setErr(r.error); return; } onAdd({ op: 'set', code: r.code, role, enabled: true, info: cleanNote(note) }); setCode(''); setNote(''); setErr(null); };
  return (
    <div className="rounded-xl p-3 flex flex-col gap-2" style={{ backgroundColor: c.raised, border: `1px dashed ${c.hairline}` }}>
      <div className="flex flex-wrap items-center gap-2">
        <input value={code} onChange={(e) => { setCode(e.target.value); setErr(null); }} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="ORA-12008" aria-label="Error code"
          className="mono text-[13px] px-2.5 py-1.5 rounded-md w-[130px] uppercase" style={{ ...inputStyle(c), backgroundColor: c.surface }} />
        <Segmented c={c} size="sm" value={role} onChange={setRole} ariaLabel="Where the rule applies" options={ROLES.map((r) => [r, r, { title: ROLE_WORDS[r] }])} />
        <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="Why it is ignored (optional)" aria-label="Note"
          className="text-xs px-2.5 py-1.5 rounded-md flex-1 min-w-[160px]" style={{ ...inputStyle(c), backgroundColor: c.surface }} />
        <button type="button" onClick={add} className="focusable inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}><Plus size={14} />Add rule</button>
      </div>
      <p className="text-[11px]" style={{ color: err ? c.warn : c.textTertiary }}>{err || 'A line is ignored when it contains the code followed by a non-digit, so ORA-0 ignores ORA-0… lines only, not ORA-00600. COMMON applies everywhere; PRIMARY / STANDBY by the database\'s role.'}</p>
    </div>);
}

// ---- This database ----
function ThisDatabase({ c, db, changes, canEdit, setChanges }) {
  if (!db) return <p className="text-xs" style={{ color: c.textTertiary }}>This database is not in the list (removed, or not in your environments).</p>;
  const base = db.rules || [];
  const added = changes.filter((x) => x.op === 'set' && !base.some((r) => ruleKey(r) === ruleKey(x))).map((x) => ({ state: 'added', rule: { code: x.code, role: x.role, enabled: x.enabled, info: x.info } }));
  const rows = [...base.map((r) => rowState(r, changes)), ...added];
  const set = (rule, patch) => setChanges((l) => pushChange(l, { op: 'set', code: rule.code, role: rule.role, enabled: rule.enabled, info: rule.info || null, ...patch }));
  return (
    <div className="flex flex-col gap-4">
      {!db.rules && <p className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.08), color: c.warn }}>DBOps has not read this database's list yet{db.read_error ? ' (' + db.read_error + ')' : ''}. The agent reads it every 10 minutes while the database is open.</p>}
      {ROLES.map((role) => {
        const rs = sortRules(rows.map((x) => ({ ...x.rule, _s: x.state }))).filter((r) => r.role === role);
        return (
          <section key={role}>
            <div className="flex items-baseline gap-2 mb-1.5 px-1"><h3 className="text-[11px] font-semibold tracking-[0.08em]" style={{ color: c.textSecondary }}>{role}</h3>
              <span className="text-[11px]" style={{ color: c.textTertiary }}>{ROLE_WORDS[role]} · {rs.filter((r) => r._s !== 'removed').length} rule{rs.length === 1 ? '' : 's'}</span></div>
            {rs.length === 0 ? <p className="text-[11px] px-3 py-1" style={{ color: c.textTertiary }}>None.</p>
              : <div className="flex flex-col gap-0.5">{rs.map((r) => (
                <RuleRow key={ruleKey(r)} c={c} rule={r} state={r._s} canEdit={canEdit && db.editable}
                  onToggle={() => set(r, { enabled: !r.enabled })} onNote={(n) => set(r, { info: n })}
                  onDelete={() => setChanges((l) => (r._s === 'added' ? dropChange(l, ruleKey(r)) : pushChange(l, { op: 'del', code: r.code, role: r.role })))}
                  onUndo={() => setChanges((l) => dropChange(l, ruleKey(r)))} />))}</div>}
          </section>);
      })}
      {canEdit && db.editable && <AddRule c={c} onAdd={(ch) => setChanges((l) => pushChange(l, ch))} />}
    </div>);
}

// ---- All databases (compare) ----
function Coverage({ c, have, total }) {
  const pct = total ? have / total : 0;
  return (<span className="inline-flex items-center gap-2 shrink-0"><span className="relative inline-block h-1.5 w-20 rounded-full overflow-hidden" style={{ backgroundColor: c.hairline }}>
    <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: Math.round(pct * 100) + '%', backgroundColor: pct === 1 ? c.signal : c.warn }} /></span>
    <span className="mono text-[11px]" style={{ color: c.textSecondary }}>{have}/{total}</span></span>);
}
function AllDatabases({ c, data, changes, canEdit, setChanges, setPreset }) {
  const [open, setOpen] = useState(null);
  const editable = new Set(data.databases.filter((d) => d.editable).map((d) => d.id));
  const pending = new Map(changes.map((x) => [ruleKey(x), x]));
  if (!data.compare.length) return <p className="text-xs" style={{ color: c.textTertiary }}>No database's list has been read yet.</p>;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-[11px] mb-1 px-1" style={{ color: c.textTertiary }}>{data.databases.filter((d) => d.rules).length} of {data.databases.length} databases read · standbys use their primary's list and are not counted separately</p>
      {data.compare.map((row) => {
        const k = ruleKey(row); const p = pending.get(k); const isOpen = open === k;
        const gaps = row.missing.filter((d) => editable.has(d.id)); const holders = row.have.filter((h) => editable.has(h.id));
        return (
          <div key={k} className="rounded-lg" style={{ backgroundColor: isOpen ? c.raised : 'transparent', boxShadow: p ? `inset 2px 0 0 ${c[p.op === 'del' ? 'crit' : p.enabled ? 'ok' : 'warn']}` : 'none' }}>
            <div className="flex items-center gap-3 px-3 py-2">
              <button type="button" onClick={() => setOpen(isOpen ? null : k)} className="focusable flex items-center gap-3 flex-1 min-w-0 text-left">
                <span className="mono text-[13px] w-[104px] shrink-0">{row.code}</span>
                <span className="text-[10px] font-semibold tracking-[0.08em] w-[64px] shrink-0" style={{ color: c.textTertiary }}>{row.role}</span>
                <Coverage c={c} have={row.have.length} total={row.total} />
                <span className="text-xs truncate" style={{ color: row.missing.length || row.off.length ? c.textSecondary : c.textTertiary }}>
                  {row.missing.length ? 'missing on ' + row.missing.slice(0, 4).map((d) => d.name).join(', ') + (row.missing.length > 4 ? ' +' + (row.missing.length - 4) : '') : 'on every database read'}
                  {row.off.length ? ' · off on ' + row.off.slice(0, 3).join(', ') + (row.off.length > 3 ? ' +' + (row.off.length - 3) : '') : ''}</span>
              </button>
              {p && <ToneChip c={c} tone={p.op === 'del' ? 'crit' : p.enabled ? 'ok' : 'warn'}>{p.op === 'del' ? 'REMOVE' : !p.enabled ? 'SET OFF' : row.missing.length ? 'ADD' : 'SET ON'}</ToneChip>}
              {canEdit && !p && gaps.length > 0 && <button type="button" onClick={() => { const src = row.have[0]; setChanges((l) => pushChange(l, { op: 'set', code: row.code, role: row.role, enabled: true, info: src ? src.info : null })); setPreset(gaps.map((d) => d.id)); }}
                className="focusable text-[11px] px-2 py-1 rounded-md whitespace-nowrap" style={{ color: c.textPrimary, border: `1px solid ${c.hairline}` }}>Add where missing</button>}
              {canEdit && !p && holders.length > 0 && <IconBtn c={c} title="Remove from the databases that have it" tone="crit" onClick={() => { setChanges((l) => pushChange(l, { op: 'del', code: row.code, role: row.role })); setPreset(holders.map((h) => h.id)); }}><Trash2 size={14} /></IconBtn>}
              {p && <IconBtn c={c} title="Undo" onClick={() => setChanges((l) => dropChange(l, k))}><Undo2 size={14} /></IconBtn>}
            </div>
            {isOpen && <div className="flex flex-wrap gap-1.5 px-3 pb-3">
              {row.have.map((h) => <span key={h.id} className="text-[11px] px-2 py-0.5 rounded-md" data-tip={h.info || ''} style={{ backgroundColor: hexToRgba(h.enabled ? c.ok : c.textTertiary, 0.12), color: h.enabled ? c.textPrimary : c.textTertiary }}>{h.name}{h.enabled ? '' : ' · off'}</span>)}
              {row.missing.map((d) => <span key={d.id} className="text-[11px] px-2 py-0.5 rounded-md" style={{ border: `1px dashed ${c.hairline}`, color: c.textTertiary }}>{d.name} · missing</span>)}
            </div>}
          </div>);
      })}
      {canEdit && <div className="mt-3"><AddRule c={c} onAdd={(ch) => setChanges((l) => pushChange(l, ch))} /></div>}
    </div>);
}

// ---- Where (targets, "make the same as", PROD) ----
function Where({ c, data, dbId, changes, mode, setMode, source, setSource, picked, setPicked, prod, setProd }) {
  const dbs = data.databases;
  const plan = (d) => (mode === 'same' ? (source ? diffToMatch(source.rules, d.rules || []) : []) : changes);
  const sel = dbs.filter((d) => picked.has(d.id));
  const word = prodWord(sel);
  const pick = (ids) => setPicked(new Set(ids.filter((id) => { const d = dbs.find((x) => x.id === id); return d && d.editable && (!source || d.id !== source.id); })));
  const envs = [...new Set(dbs.filter((d) => d.editable).map((d) => String(d.env || '').toUpperCase()))].filter(Boolean);
  const chip = (label, ids) => <button key={label} type="button" onClick={() => pick(ids)} className="focusable text-[11px] px-2.5 py-1 rounded-full" style={{ border: `1px solid ${c.hairline}`, color: c.textSecondary }}>{label}</button>;
  return (
    <div className="flex flex-col gap-4">
      <Segmented c={c} value={mode} onChange={(m) => { setMode(m); if (m === 'same' && !source) { const me = dbs.find((d) => d.id === dbId); if (me && me.rules) { setSource(me); setPicked((p) => { const n = new Set(p); n.delete(me.id); return n; }); } } }} ariaLabel="What to apply" options={[['mine', 'Apply my changes'], ['same', 'Make the same as…', { icon: Copy }]]} />
      {mode === 'same' && <div className="flex flex-col gap-1.5">
        <span className="text-xs" style={{ color: c.textSecondary }}>Copy the whole list of</span>
        <div className="flex flex-wrap gap-1.5">{dbs.filter((d) => d.rules).map((d) => (
          <button key={d.id} type="button" onClick={() => { setSource(d); setPicked((p) => { const n = new Set(p); n.delete(d.id); return n; }); }} className="focusable text-xs px-2.5 py-1 rounded-md"
            style={{ backgroundColor: source && source.id === d.id ? hexToRgba(c.signal, 0.16) : c.raised, border: `1px solid ${source && source.id === d.id ? c.signal : c.hairline}`, color: c.textPrimary }}>{d.name} <span style={{ color: c.textTertiary }}>· {d.rules.length}</span></button>))}</div>
      </div>}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs mr-1" style={{ color: c.textSecondary }}>Write into</span>
        {chip('This database', [dbId])}{envs.map((e) => chip('All ' + e, dbs.filter((d) => String(d.env || '').toUpperCase() === e).map((d) => d.id)))}
        {chip('Every database', dbs.map((d) => d.id))}{chip('None', [])}
      </div>
      <div className="flex flex-col gap-0.5 rounded-xl p-1" style={{ border: `1px solid ${c.hairline}` }}>
        {dbs.map((d) => {
          const ch = plan(d); const s = summarize(ch, d.rules || []); const isSrc = mode === 'same' && source && source.id === d.id;
          return (
            <div key={d.id} className="flex items-center gap-3 px-2.5 py-1.5 rounded-lg" style={{ backgroundColor: picked.has(d.id) ? hexToRgba(c.signal, 0.06) : 'transparent' }}>
              <Check c={c} checked={picked.has(d.id)} disabled={!d.editable || isSrc} onChange={(v) => setPicked((p) => { const n = new Set(p); if (v) n.add(d.id); else n.delete(d.id); return n; })} />
              <span className="text-[13px] w-[120px] truncate" style={{ color: d.editable ? c.textPrimary : c.textTertiary }}>{d.name}{d.id === dbId ? ' ·' : ''}{d.id === dbId && <span style={{ color: c.textTertiary }}> this one</span>}</span>
              <EnvChip c={c} env={d.env} />
              <span className="text-xs flex-1 truncate" style={{ color: !d.editable ? c.textTertiary : s.n ? c.textPrimary : c.textTertiary }}>
                {isSrc ? 'the source' : !d.editable ? d.why_not : mode === 'same' && !source ? 'choose the list to copy' : !d.rules ? 'not read yet: changes are applied as asked' : s.text}</span>
              <span className="mono text-[11px]" style={{ color: c.textTertiary }}>{d.rules ? d.rules.length + ' rules' : '—'}</span>
            </div>);
        })}
      </div>
      {word && <div className="flex flex-col gap-2">
        <ProdAck c={c} checked={prod.ack} onChange={(v) => setProd((p) => ({ ...p, ack: v }))} what={`changing the ignore list of ${sel.filter((d) => /^PROD/i.test(d.env || '')).map((d) => d.name).join(', ')}`} />
        <Field c={c} label={`Type ${word} to confirm`}><input value={prod.typed} onChange={(e) => setProd((p) => ({ ...p, typed: e.target.value }))} className="text-sm px-3 py-1.5 rounded-md w-full mono" style={inputStyle(c)} /></Field>
      </div>}
    </div>);
}

// ---- the run (a result per database) ----
const RUN_WORDS = { queued: 'Waiting its turn', waiting: 'Another write is running on this server — waiting', running: 'Writing…', same: 'Already the same — nothing to write' };
function RunView({ c, run }) {
  return (
    <div className="flex flex-col gap-1.5">
      {run.items.map((x) => {
        const icon = x.status === 'done' ? <CheckCircle2 size={16} color={c.ok} /> : x.status === 'failed' ? <XCircle size={16} color={c.crit} /> : x.status === 'same' ? <CircleSlash size={16} color={c.textTertiary} /> 
          : x.status === 'queued' ? <Circle size={16} color={c.textTertiary} /> : <Heartbeat size={13} label="Saving" style={{ width: 16, justifyContent: 'center' }} />;
        const text = x.status === 'done' ? `Saved: ${x.summary}${x.rules_after ? ' · ' + x.rules_after.length + ' rules now' : ''}${x.note ? ' · ' + x.note : ''}` : x.status === 'failed' ? x.error : RUN_WORDS[x.status] || x.status;
        return (<div key={x.id} className="flex items-center gap-3 px-3 py-2 rounded-lg" style={{ backgroundColor: x.status === 'failed' ? hexToRgba(c.crit, 0.07) : x.status === 'done' ? hexToRgba(c.ok, 0.06) : c.raised }}>
          <span className="w-4 flex justify-center">{icon}</span><span className="text-[13px] w-[120px] truncate">{x.name}</span><EnvChip c={c} env={x.env} />
          <span className="text-xs flex-1" style={{ color: x.status === 'failed' ? c.crit : c.textSecondary }}>{text}</span>
          {x.job_id && <span className="mono text-[10px]" style={{ color: c.textTertiary }}>job {x.job_id}</span>}</div>);
      })}
    </div>);
}

// ---- the pop-up ----
export function OraIgnoreDialog({ c, open, onClose, dbId, dbName, canEdit }) {
  const [st, setSt] = useState({ loading: true, data: null, error: null });
  const [view, setView] = useState('this'); const [changes, setChanges] = useState([]); const [step, setStep] = useState('edit');
  const [preset, setPreset] = useState(null); const [mode, setMode] = useState('mine'); const [source, setSource] = useState(null);
  const [picked, setPicked] = useState(new Set()); const [prod, setProd] = useState({ ack: false, typed: '' });
  const [run, setRun] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  const timer = useRef(null);
  const load = useCallback(async () => { setSt((s) => ({ ...s, loading: true, error: null })); try { setSt({ loading: false, data: await api('/api/ora-ignore'), error: null }); } catch (e) { setSt({ loading: false, data: null, error: e.message }); } }, []);
  useEffect(() => { if (open) { setView('this'); setChanges([]); setStep('edit'); setRun(null); setErr(null); load(); } return () => clearTimeout(timer.current); }, [open, load]);
  const data = st.data; const db = data && data.databases.find((d) => d.id === Number(dbId));
  // "Apply…": this database is ticked (plus any "All databases" shortcut). "Make the same as…": this database is the source (when its list
  // has been read) and the targets are left to the user, so nothing is overwritten by default.
  const toWhere = (m) => {
    const ids = new Set(preset || []); const same = m === 'same' && db && Array.isArray(db.rules);
    if (db && db.editable && !same && (!preset || view === 'this')) ids.add(db.id);
    if (same) ids.delete(db.id);
    setMode(m); setSource(same ? db : null); setPicked(ids); setProd({ ack: false, typed: '' }); setErr(null); setStep('where');
  };
  const targets = data ? data.databases.filter((d) => picked.has(d.id)) : [];
  const word = prodWord(targets);
  const ready = targets.length > 0 && (mode === 'mine' ? changes.length > 0 : !!source) && (!word || (prod.ack && prod.typed.trim().toUpperCase() === word.toUpperCase()));
  const poll = useCallback(async (id) => {
    try { const r = await api('/api/ora-ignore/apply/' + id); setRun(r); if (!r.finished) timer.current = setTimeout(() => poll(id), 1500); }
    catch (e) { setErr(e.message); }
  }, []);
  const apply = async () => {
    setBusy(true); setErr(null);
    try {
      const body = { database_ids: targets.map((d) => d.id), prod_confirm: word ? prod.typed.trim() : undefined, ...(mode === 'same' ? { source_id: source.id } : { changes }) };
      const r = await api('/api/ora-ignore/apply', { method: 'POST', body: JSON.stringify(body) });
      setRun(r); setStep('run'); if (!r.finished) timer.current = setTimeout(() => poll(r.id), 1200);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const finish = () => { setChanges([]); setPreset(null); setStep('edit'); setRun(null); load(); };
  const n = changes.length; const done = run && run.finished;
  const title = (<span className="flex items-baseline gap-2">ORA ignore list<span className="text-xs font-normal" style={{ color: c.textTertiary }}>{dbName}</span></span>);
  const btn = (label, onClick, primary, disabled) => <button type="button" onClick={onClick} disabled={disabled} className="focusable text-xs font-medium px-3.5 py-1.5 rounded-md"
    style={{ backgroundColor: primary ? c.signal : c.raised, color: primary ? c.onSignal : c.textSecondary, border: primary ? 'none' : `1px solid ${c.hairline}`, opacity: disabled ? 0.5 : 1 }}>{label}</button>;
  return (
    <Modal open={open} onClose={step === 'run' && !done ? () => {} : onClose} title={title} c={c} width={860}>
      <div className="px-5 pt-4 pb-3 flex flex-col gap-4">
        {st.loading && !data ? <LiveSpinner c={c} label="Reading the ignore list…" /> : st.error ? <LiveErr c={c} msg={st.error} /> : !data ? null : step === 'edit' ? (<>
          <div className="flex flex-wrap items-center gap-3">
            <Segmented c={c} value={view} onChange={setView} ariaLabel="Which databases" options={[['this', 'This database'], ['all', 'All databases']]} />
            {view === 'this' && db && <span className="text-[11px]" style={{ color: c.textTertiary }}>
              {db.own_table ? <>its own table <span className="mono">{db.own_table}</span>{db.read_at ? ' · read ' + ago(db.read_at) : ''}</> : db.why_not}</span>}
          </div>
          {view === 'this' && db && !db.editable && <p className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary }}>This database's list cannot be changed here: {db.why_not}. Use "All databases", or open that database.</p>}
          {view === 'this' ? <ThisDatabase c={c} db={db} changes={changes} canEdit={canEdit} setChanges={setChanges} />
            : <AllDatabases c={c} data={data} changes={changes} canEdit={canEdit} setChanges={setChanges} setPreset={setPreset} />}
        </>) : step === 'where' ? (
          <Where c={c} data={data} dbId={Number(dbId)} changes={changes} mode={mode} setMode={setMode} source={source} setSource={setSource} picked={picked} setPicked={setPicked} prod={prod} setProd={setProd} />
        ) : run ? <RunView c={c} run={run} /> : null}
        {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
      </div>
      <div className="flex items-center gap-2 px-5 py-3 sticky bottom-0" style={{ borderTop: `1px solid ${c.hairline}`, backgroundColor: c.surface }}>
        {step === 'edit' && (<>
          <span className="text-xs" style={{ color: n ? c.textPrimary : c.textTertiary }}>{!canEdit ? 'You can look; changing a list needs the run-actions permission.' : n ? `${n} change${n === 1 ? '' : 's'} not applied yet` : 'The tables stay the source of truth: nothing changes until you Apply.'}</span>
          <span className="ml-auto flex gap-2">{n > 0 && btn('Discard', () => { setChanges([]); setPreset(null); })}
            {canEdit && btn('Make the same as…', () => toWhere('same'))}
            {canEdit && btn(n ? 'Apply…' : 'Apply', () => toWhere('mine'), true, !n)}</span></>)}
        {step === 'where' && (<>
          <span className="text-xs" style={{ color: c.textSecondary }}>{targets.length ? `${targets.length} database${targets.length === 1 ? '' : 's'} chosen · written one after another` : 'Choose where to write'}</span>
          <span className="ml-auto flex gap-2">{btn('Back', () => setStep('edit'))}{btn(busy ? 'Starting…' : `Apply to ${targets.length || ''} database${targets.length === 1 ? '' : 's'}`.replace('  ', ' '), apply, true, !ready || busy)}</span></>)}
        {step === 'run' && (<>
          <span className="text-xs" style={{ color: c.textSecondary }}>{done ? `${run.items.filter((x) => x.status === 'done').length} written · ${run.items.filter((x) => x.status === 'failed').length} failed · ${run.items.filter((x) => x.status === 'same').length} already the same` : 'Writing each database\'s own table through its agent…'}</span>
          <span className="ml-auto">{btn('Done', finish, true, !done)}</span></>)}
      </div>
    </Modal>);
}
