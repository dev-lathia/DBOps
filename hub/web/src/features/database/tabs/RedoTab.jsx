// features/database/tabs/RedoTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { prefersReducedMotion } from '../../../design/tokens';
import { RefreshMark } from '../../../design/components/motion';
import { CAT_HUES, hexToRgba } from '../../../design/tokens';
import { Fragment, useEffect, useState } from 'react';
import { fmtNum } from '../../../lib/format';
import { ChevronRight } from 'lucide-react';
import { useToast } from '../../../design/components/toast';
import { actionSummary, runAction } from '../../../lib/api';
import { Field, KpiTile, LiveEmpty, LiveErr, LiveSpinner, Modal, ProdAck, WarnNote } from '../../../design/components/core';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { SectionCard } from '../../../design/components/card';
import { HeatStrip } from '../../../design/components/charts';
import { RedoStepList, parseJobOut } from '../../../design/components/StepList';
import { MapHeaderButton, StaticMapModal, redoLayoutTree } from '../../maps/relations';
import { FindingList, hourCells } from '../shared';
import { Check, Select } from '../../../design/components/forms';
import { chartData } from '../../../design/components/contextMenu';   // Batch 83: right-click a chart -> Copy the data as CSV

export function RedoSlots({ c, groups }) {
  const byThread = {}; (groups || []).forEach((g) => { (byThread[g.thread] = byThread[g.thread] || []).push(g); });
  const sand = CAT_HUES(c)[3];
  const threads = Object.keys(byThread).sort((a, b) => a - b);
  if (!threads.length) return null;
  return (
    <div className="px-5 pt-4 pb-3 flex flex-col gap-3" style={{ borderBottom: `1px solid ${c.hairline}` }}>
      {threads.map((th) => { const list = [...byThread[th]].sort((a, b) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0)); return (
        <div key={th} className="flex items-center gap-3">
          {threads.length > 1 && <span className="eyebrow shrink-0" style={{ color: c.textTertiary, width: 64 }}>Thread {th}</span>}
          <div className="flex items-stretch gap-2 flex-wrap">{list.map((g, i) => { const cur = g.status === 'CURRENT', act = g.status === 'ACTIVE'; const bad = g.archived === 'NO' && g.status === 'INACTIVE';
            const bg = cur ? c.signal : act ? hexToRgba(sand, 0.18) : c.raised; const ink = cur ? c.onSignal : c.textPrimary;
            return (<Fragment key={g.group}>
              <div className={'rounded-xl px-3.5 py-2.5 min-w-[92px]' + (cur ? ' breathe-ring' : '')} data-tip={`Group ${g.group} · seq ${g.sequence} · ${g.status} · archived ${g.archived}`} style={{ backgroundColor: bg, border: `1px solid ${bad ? c.crit : cur ? c.signal : act ? hexToRgba(sand, 0.6) : c.hairline}`, color: ink }}>
                <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-semibold tracking-wider" style={{ opacity: 0.8 }}>G{g.group}</span><span className="text-[10px] font-semibold tracking-wider" style={{ color: cur ? ink : act ? sand : bad ? c.crit : c.textTertiary }}>{g.status}</span></div>
                <div className="mono text-[15px] font-medium mt-0.5">#{g.sequence}</div>
                <div className="text-[10px] mono" style={{ opacity: 0.7 }}>{fmtNum(g.size_mb, 0)} MB · {(g.files || []).length}×</div>
              </div>
              {i < list.length - 1 && <span className="self-center" style={{ color: c.textTertiary }}><ChevronRight size={14} /></span>}
            </Fragment>); })}</div>
        </div>); })}
      <p className="text-[11px]" style={{ color: c.textTertiary }}>Writing order, oldest → newest. Lime = being written now · sand = still needed for recovery · rose border = inactive but not archived.</p>
    </div>
  );
}
// One dialog for every redo/archive action. Low-risk: form -> Run. Structural: form -> PREVIEW (dry run, nothing changes)
// -> type the database name -> Apply. The hub enforces RBAC and env scope; the agent re-validates; PROD adds an acknowledgement.
export function RedoActionModal({ c, open, onClose, spec, dbId, dbName, env, onDone }) {
  const toast = useToast();
  const [vals, setVals] = useState({}); const [phase, setPhase] = useState('form'); const [res, setRes] = useState(null); const [err, setErr] = useState(''); const [typed, setTyped] = useState(''); const [ack, setAck] = useState(false);
  useEffect(() => { if (open) { setAck(false); const v = {}; (spec.fields || []).forEach((f) => { v[f.key] = f.default != null ? f.default : (f.type === 'bool' ? false : ''); }); setVals(v); setPhase('form'); setRes(null); setErr(''); setTyped(''); } }, [open, spec.action]);   // eslint-disable-line react-hooks/exhaustive-deps
  const isProd = String(env || '').toUpperCase() === 'PROD';
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  function buildParams(dry) {
    const p = {};
    (spec.fields || []).forEach((f) => {
      const v = vals[f.key];
      if (f.type === 'int') { if (v !== '' && v != null) p[f.key] = Number(v); }
      else if (f.type === 'bool') p[f.key] = !!v;
      else if (v !== '' && v != null) p[f.key] = String(v).trim();
    });
    if (spec.structural) p.dry_run = dry;
    return p;
  }
  function validate() {
    for (const f of spec.fields || []) {
      const v = vals[f.key];
      if (f.type === 'int') {
        if (v === '' || v == null) { if (f.required !== false) return `${f.label} is required`; continue; }
        const n = Number(v);
        if (!Number.isInteger(n) || n < (f.min || 1) || (f.max && n > f.max)) return `${f.label} must be a whole number${f.max ? ` between ${f.min || 1} and ${f.max}` : ' of at least ' + (f.min || 1)}`;
      }
    }
    return '';
  }
  async function go(dry) {
    const bad = validate(); if (bad) { setErr(bad); return; }
    setErr(''); setPhase(dry ? 'previewing' : 'running');
    try {
      const j = await runAction({ database_id: dbId, action_name: spec.action, parameters: buildParams(dry) }, spec.timeoutMs || 120000);
      const out = parseJobOut(j);
      if (!j.finished) { setRes({ steps: [{ name: 'status', status: 'warn', detail: 'Still running on the server — the result is in the audit log when it finishes.' }], ok: false, plan: [] }); setPhase('done'); return; }
      const r = out || { ok: j.status === 'COMPLETED', steps: [{ name: j.status, status: j.status === 'COMPLETED' ? 'ok' : 'error', detail: actionSummary(j) }], plan: [] };
      setRes(r);
      if (dry) setPhase('preview');
      else { setPhase('done'); if (r.ok) toast.ok(`${spec.title}: done on ${dbName}.`); else toast.err(`${spec.title}: ${(r.steps.filter((s) => s.status === 'error').pop() || {}).detail || 'failed'}`); if (onDone) onDone(); }
    } catch (e) { setErr(e.message); setPhase('form'); }
  }
  const busy = phase === 'previewing' || phase === 'running';
  const mayApply = phase === 'preview' && res && res.ok && typed.trim().toUpperCase() === String(dbName).toUpperCase() && (!isProd || ack);
  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={spec.title} c={c} width={560}>
      <div className="p-5 flex flex-col gap-4">
        {isProd && (phase === 'form' || phase === 'previewing' || phase === 'running') && !spec.structural && <ProdAck c={c} checked={ack} onChange={setAck} what={spec.title.toLowerCase() + ' on ' + dbName} />}
        {isProd && spec.structural && phase !== 'done' && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.1), color: c.crit }}>{dbName} is a PRODUCTION database — the preview changes nothing; applying asks for an extra confirmation.</div>}
        {spec.intro && <p className="text-xs" style={{ color: c.textSecondary, whiteSpace: 'pre-wrap' }}>{spec.intro}</p>}
        {(phase === 'form' || phase === 'previewing' || phase === 'running') && (spec.fields || []).length > 0 && (
          <div className="grid grid-cols-2 gap-3">{spec.fields.map((f) => (
            <Field key={f.key} c={c} label={f.label + (f.required === false ? '' : ' *')} hint={f.hint}>
              {f.type === 'bool'
                ? <Check c={c} checked={!!vals[f.key]} onChange={(v) => setVals({ ...vals, [f.key]: v })} label={f.checkLabel || 'Yes'} />
                : f.type === 'select'
                  ? <Select value={vals[f.key] || ''} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} className="focusable text-sm px-3 py-1.5 rounded-md w-full" style={inp}>{(f.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
                  : <input value={vals[f.key] == null ? '' : vals[f.key]} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} placeholder={f.placeholder || ''} className="text-sm px-3 py-1.5 rounded-md w-full mono" style={inp} />}
            </Field>))}</div>)}
        {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit, wordBreak: 'break-word' }}>{err}</div>}
        {res && (phase === 'preview' || phase === 'done') && (<div className="rounded-md p-3" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}` }}>
          <p className="text-[11px] font-semibold tracking-wide mb-2" style={{ color: c.textTertiary }}>{phase === 'preview' ? 'PREVIEW — NOTHING HAS BEEN CHANGED' : (res.ok ? 'RESULT' : 'FAILED')}</p>
          <RedoStepList c={c} steps={res.steps} />
          {(res.plan || []).length > 0 && <pre className="mono text-[11px] mt-3 p-2 rounded" style={{ backgroundColor: c.void, color: c.textSecondary, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{res.plan.join('\n')}</pre>}
        </div>)}
        {phase === 'preview' && res && res.ok && !res.noop && isProd && <ProdAck c={c} checked={ack} onChange={setAck} what={spec.title.toLowerCase() + ' on ' + dbName} />}
        {phase === 'preview' && res && res.ok && !res.noop && (
          <Field c={c} label={`Type ${dbName} to apply`} hint="This runs the statements above for real. It is recorded in the audit log.">
            <input value={typed} onChange={(e) => setTyped(e.target.value)} className="text-sm px-3 py-1.5 rounded-md w-full mono" style={inp} autoFocus />
          </Field>)}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>{phase === 'done' ? 'Close' : 'Cancel'}</button>
          {phase === 'preview' && <button onClick={() => { setPhase('form'); setRes(null); setTyped(''); }} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textSecondary }}>Back</button>}
          {(phase === 'form' || phase === 'previewing') && <button onClick={() => go(!!spec.structural)} disabled={busy || (isProd && !spec.structural && !ack)} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy || (isProd && !spec.structural && !ack) ? 0.5 : 1 }}>{busy ? 'Working…' : (spec.structural ? 'Preview (dry run)' : (spec.runLabel || 'Run'))}</button>}
          {phase === 'running' && <button disabled className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: 0.6 }}>Working…</button>}
          {phase === 'preview' && res && res.ok && !res.noop && <button onClick={() => go(false)} disabled={!mayApply} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: spec.danger ? c.crit : c.signal, color: c.onSignal, opacity: mayApply ? 1 : 0.4 }}>{spec.applyLabel || 'Apply'}</button>}
        </div>
      </div>
    </Modal>
  );
}
export const REDO_ACTION_SPECS = {
  switch: { action: 'switch_logfile', title: 'Switch log file', runLabel: 'Switch now', intro: 'Closes the CURRENT online redo log and starts the next one (ALTER SYSTEM SWITCH LOGFILE). Safe at any time; the result shows which group became CURRENT.' },
  archive: { action: 'archive_current', title: 'Archive current log', runLabel: 'Archive now', intro: 'ALTER SYSTEM ARCHIVE LOG CURRENT — switches and waits until the closed log is archived. Useful before a backup or to push the latest redo to the standby.' },
  checkpoint: { action: 'checkpoint_database', title: 'Checkpoint', runLabel: 'Checkpoint now', intro: 'ALTER SYSTEM CHECKPOINT — writes dirty buffers to disk so ACTIVE redo groups become INACTIVE (needed before a group can be dropped or reused). Brief I/O burst.' },
  addGroup: (d) => ({ action: 'add_redo_group', title: 'Add redo log group', structural: true, applyLabel: 'Add group', timeoutMs: 180000,
    intro: `Adds one group to this instance's thread. ${d && d.omf ? 'OMF is in use — Oracle chooses the file names.' : 'New files are created next to the existing members' + (d && d.dirs && d.dirs.length ? ' (' + d.dirs.join(', ') + ')' : '') + '.'} The preview shows the exact statement.`,
    fields: [{ key: 'size_mb', label: 'Size (MB)', type: 'int', min: 16, max: 102400, default: d && d.size ? d.size : 200, hint: 'Match the existing groups unless you are resizing.' },
             { key: 'members', label: 'Members', type: 'int', min: 1, max: 8, required: false, default: d && d.members ? d.members : '', hint: 'Copies of each group (multiplexing). Empty = same as the largest group.' }] }),
  addMember: (g, d) => ({ action: 'add_redo_member', title: `Add a member to group ${g}`, structural: true, applyLabel: 'Add member', timeoutMs: 180000,
    intro: d && d.omf ? 'OMF is in use — Oracle chooses the location.' : 'Mirrors the group into another directory (ideally another disk). The directory must already exist and be writable by the oracle user.',
    fields: [{ key: 'group', label: 'Group', type: 'int', min: 1, default: g }, ...(d && d.omf ? [] : [{ key: 'dir', label: 'Directory', type: 'text', required: true, placeholder: '/u03/oradata/redo', hint: 'Absolute path, e.g. a second disk.' }])] }),
  dropGroup: (g) => ({ action: 'drop_redo_group', title: `Drop redo group ${g}`, structural: true, danger: true, applyLabel: 'Drop group', timeoutMs: 180000,
    intro: 'Only an INACTIVE, archived group can be dropped, and at least 2 groups must remain. Without OMF the files stay on disk (they are listed in the result) — DBOps never deletes OS files.',
    fields: [{ key: 'group', label: 'Group', type: 'int', min: 1, default: g }] }),
  fra: (cur) => ({ action: 'set_fra_size', title: 'Set Fast Recovery Area size', structural: true, applyLabel: 'Set size', timeoutMs: 120000,
    intro: 'ALTER SYSTEM SET db_recovery_file_dest_size. Refused when below what the FRA already uses.',
    fields: [{ key: 'size_gb', label: 'New limit (GB)', type: 'int', min: 1, default: cur ? Math.ceil(cur) : '' }] }),
  purge: { action: 'purge_archivelogs', title: 'Purge archived logs', structural: true, danger: true, applyLabel: 'Purge now', timeoutMs: 260000,
    intro: 'Deletes archived redo logs older than the chosen age through RMAN (never rm). The preview counts exactly which logs qualify. With a standby, the RMAN deletion policy must be standby-aware or this refuses.',
    fields: [{ key: 'keep_hours', label: 'Keep the last (hours)', type: 'int', min: 1, default: 24, hint: 'Logs completed before this are candidates.' },
             { key: 'require_backup', label: 'Safety', type: 'bool', default: true, checkLabel: 'Only delete logs already backed up at least once' }] },
};
export function SwitchChart({ c, rows, unit }) {
  const data = (rows || []).map((r) => ({ h: String(r.hour).slice(11, 16), v: Number(unit === 'mb' ? r.mb : r.switches) || 0 }));
  if (!data.length) return <p className="p-5 text-xs" style={{ color: c.textTertiary }}>No log switches in the last 24 hours.</p>;
  return (<div style={{ height: 150 }} className="px-3 pt-3" {...chartData(null, data)}><ResponsiveContainer width="100%" height="100%"><BarChart data={data} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
    <XAxis dataKey="h" tick={{ fontSize: 10, fill: c.textTertiary }} axisLine={false} tickLine={false} interval="preserveStartEnd" /><YAxis tick={{ fontSize: 10, fill: c.textTertiary }} axisLine={false} tickLine={false} allowDecimals={false} />
    <Tooltip cursor={{ fill: hexToRgba(c.signal, 0.08) }} contentStyle={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, fontSize: 11, color: c.textPrimary }} />
    <Bar dataKey="v" name={unit === 'mb' ? 'MB' : 'switches'} fill={c.signal} radius={[3, 3, 0, 0]} isAnimationActive={!prefersReducedMotion()} /></BarChart></ResponsiveContainer></div>);
}
export const PillBtn = ({ c, onClick, children, disabled, tone, title }) => (
  <button onClick={onClick} disabled={disabled} data-tip={title} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: tone === 'danger' ? hexToRgba(c.crit, 0.12) : c.raised, border: `1px solid ${tone === 'danger' ? hexToRgba(c.crit, 0.4) : c.hairline}`, color: tone === 'danger' ? c.crit : c.textPrimary, opacity: disabled ? 0.45 : 1, cursor: disabled ? 'not-allowed' : 'pointer' }}>{children}</button>);
export function RedoTab({ c, data, loading, error, onRefresh, onChanged, canRun, dbId, dbName, env }) {
  const [modal, setModal] = useState(null);      // 'switch' | 'checkpoint' | 'addGroup' | {kind:'addMember'|'dropGroup', group}
  const [layout, setLayout] = useState(false);   // 28: redo layout map
  if (loading && !data) return <LiveSpinner c={c} label="Reading the redo logs…" />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No redo data" subtitle="Nothing returned by the agent yet." />;
  const info = data.info || {}; const sw = data.switches || {}; const lay = data.layout || {}; const primary = info.role === 'PRIMARY'; const act = canRun && primary;
  const d = { omf: lay.omf, dirs: lay.member_dirs, size: lay.typical_size_mb, members: lay.typical_members };
  let spec = null;
  if (modal === 'switch' || modal === 'checkpoint') spec = REDO_ACTION_SPECS[modal];
  else if (modal === 'addGroup') spec = REDO_ACTION_SPECS.addGroup(d);
  else if (modal && modal.kind === 'addMember') spec = REDO_ACTION_SPECS.addMember(modal.group, d);
  else if (modal && modal.kind === 'dropGroup') spec = REDO_ACTION_SPECS.dropGroup(modal.group);
  const th = 'text-left font-normal px-4 py-2 text-xs';
  const stTone = (s) => (s === 'CURRENT' ? c.signal : s === 'ACTIVE' ? CAT_HUES(c)[3] : s === 'INACTIVE' ? c.textSecondary : c.textTertiary);
  const threadGroups = {}; (data.groups || []).forEach((g) => { threadGroups[g.thread] = (threadGroups[g.thread] || 0) + 1; });
  return (
    <div className="flex flex-col gap-4">
      <WarnNote c={c} list={data.warnings} />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{info.instance || '—'} · thread {info.thread == null ? '—' : info.thread} · {info.role || '—'} · {info.log_mode || '—'}</span>
        <div className="flex flex-wrap items-center gap-2 ml-auto">
          {act && <PillBtn c={c} onClick={() => setModal('switch')}>Switch log file</PillBtn>}
          {act && <PillBtn c={c} onClick={() => setModal('checkpoint')}>Checkpoint</PillBtn>}
          <button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button>
        </div>
      </div>
      {!canRun && <p className="text-[11px]" style={{ color: c.textTertiary }}>Your role can view this tab but not run actions.</p>}
      {canRun && !primary && <p className="text-[11px]" style={{ color: c.textTertiary }}>Structure changes run on the primary only — this database is {info.role || 'not a primary'}.</p>}
      <FindingList c={c} list={data.findings} />
      <div className="grid grid-cols-4 gap-4">
        <KpiTile c={c} label="Online groups" value={fmtNum((data.groups || []).length, 0)} sub={lay.typical_size_mb ? fmtNum(lay.typical_size_mb, 0) + ' MB each (largest)' : ''} />
        <KpiTile c={c} label="Switches, last 24 h" value={fmtNum(sw.last_24h, 0)} sub={'peak ' + fmtNum(sw.peak_per_hour, 0) + ' per hour'} />
        <KpiTile c={c} label="Avg interval" value={sw.avg_interval_min == null ? '—' : fmtNum(sw.avg_interval_min, 1) + ' min'} sub="aim for ~15–30 min" tone={sw.avg_interval_min != null && sw.avg_interval_min < 10 ? 'warn' : undefined} />
        <KpiTile c={c} label="Last switch" value={sw.last_switch ? String(sw.last_switch).slice(5, 16) : '—'} sub={lay.omf ? 'OMF layout' : (lay.member_dirs || []).length + ' member dir(s)'} />
      </div>
      <SectionCard c={c} title="Online redo log groups" action={<MapHeaderButton c={c} onClick={() => setLayout(true)} label="Layout map" />}>
        <RedoSlots c={c} groups={data.groups} />
        <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Group', 'Thread', 'Seq', 'Size', 'Status', 'Archived', 'Members'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{(data.groups || []).map((g) => (<tr key={g.group} style={{ borderTop: `1px solid ${c.hairline}`, verticalAlign: 'top' }}>
            <td className="px-4 py-2.5 mono">{g.group}</td><td className="px-4 py-2.5 mono">{g.thread}</td><td className="px-4 py-2.5 mono">{g.sequence}</td><td className="px-4 py-2.5 mono">{fmtNum(g.size_mb, 0)} MB</td>
            <td className="px-4 py-2.5"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: hexToRgba(stTone(g.status), 0.14), color: stTone(g.status) }}>{g.status}</span></td>
            <td className="px-4 py-2.5" style={{ color: g.archived === 'NO' && g.status === 'INACTIVE' ? c.crit : c.textSecondary }}>{g.archived}</td>
            <td className="px-4 py-2.5">{(g.files || []).map((f, k) => (<div key={k} className="mono text-[11px]" style={{ color: f.status && f.status !== 'STALE' ? c.crit : c.textSecondary, wordBreak: 'break-all' }}>{f.path}{f.in_fra ? ' · FRA' : ''}{f.status ? ' · ' + f.status : ''}</div>))}{(g.files || []).length === 0 && <span style={{ color: c.textTertiary }}>—</span>}</td></tr>))}
            {(data.groups || []).length === 0 && <tr><td colSpan={7} className="px-4 py-6 text-center text-xs" style={{ color: c.textTertiary }}>No online redo groups returned.</td></tr>}</tbody></table></div>
      </SectionCard>
      {layout && <StaticMapModal c={c} title="Redo log layout" root={redoLayoutTree(data)} note="Read-only. Threads → groups → member files, from this tab's own data. Red = INACTIVE but not archived, or a member with a problem." onClose={() => setLayout(false)} />}
      {(data.standby_groups || []).length > 0 && (
        <SectionCard c={c} title="Standby redo log groups">
          <div className="tbl-scroll"><table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['Group', 'Thread', 'Seq', 'Size', 'Status', 'Archived', 'Members'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.standby_groups.map((g) => (<tr key={g.group} style={{ borderTop: `1px solid ${c.hairline}`, verticalAlign: 'top' }}><td className="px-4 py-2.5 mono">{g.group}</td><td className="px-4 py-2.5 mono">{g.thread}</td><td className="px-4 py-2.5 mono">{g.sequence}</td><td className="px-4 py-2.5 mono">{fmtNum(g.size_mb, 0)} MB</td><td className="px-4 py-2.5">{g.status}</td><td className="px-4 py-2.5">{g.archived}</td>
              <td className="px-4 py-2.5">{(g.files || []).map((f, k) => <div key={k} className="mono text-[11px]" style={{ color: c.textSecondary, wordBreak: 'break-all' }}>{f.path}</div>)}</td></tr>))}</tbody></table></div>
        </SectionCard>)}
      <div className="grid grid-cols-2 gap-4">
        <SectionCard c={c} title="Log switches per hour (24 h)"><HeatStrip c={c} cells={hourCells(sw.per_hour, 'switches')} warnAt={4} unit="switches" emptyText="No log switches in the last 24 hours." /></SectionCard>
        <SectionCard c={c} title="Redo-related parameters">
          <div className="p-4 flex flex-col gap-1.5">{Object.keys(data.params || {}).length === 0 ? <p className="text-xs" style={{ color: c.textTertiary }}>Not readable.</p> : Object.entries(data.params).map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3 text-xs"><span className="mono" style={{ color: c.textTertiary }}>{k}</span><span className="mono text-right" style={{ wordBreak: 'break-all' }}>{v === '' || v == null ? '—' : v}</span></div>))}</div>
        </SectionCard>
      </div>
      {spec && <RedoActionModal c={c} open={!!modal} onClose={() => setModal(null)} spec={spec} dbId={dbId} dbName={dbName} env={env} onDone={onChanged} />}
    </div>
  );
}
