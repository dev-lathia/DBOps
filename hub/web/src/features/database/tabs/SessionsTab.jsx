// features/database/tabs/SessionsTab.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../../design/components/motion';
import { useToast } from '../../../design/components/toast';
import { useState } from 'react';
import { actionSummary, runAction } from '../../../lib/api';
import { CountUp, LiveEmpty, LiveErr, LiveSpinner, Modal, TabSearch, WarnNote } from '../../../design/components/core';
import { fmtDateTime, fmtDur, fmtNum } from '../../../lib/format';
import { CheckCircle2, List, Share2, XCircle } from 'lucide-react';
import { CAT_HUES, hexToRgba } from '../../../design/tokens';
import { SectionCard, SqlCell } from '../../../design/components/card';
import { MindMap } from '../../../design/components/MindMap';
import { DataTable } from '../../../design/components/DataTable';
import { allParentIds } from '../../maps/relations';

// ===========================================================================
// Batch 28 — session details + KILL (the named action `kill_session`: RBAC + audit like every action). One modal for the list row AND the map node.
// It shows who / what SQL / how long / who it blocks BEFORE the kill. PROD asks for the SID to be typed (extra confirmation, per policy).
// ===========================================================================
export function SessionActionModal({ c, s, tree, canKill, env, dbId, dbName, onClose, onDone }) {
  const toast = useToast();
  const [typed, setTyped] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  // who blocks it / whom it blocks, from the blocking tree
  let blockedBy = null; const blocks = [];
  (function walk(list, parent) { (list || []).forEach((n) => { if (n.sid === s.sid) { blockedBy = parent; (function all(x) { (x.blocked || []).forEach((k) => { blocks.push(k.sid); all(k); }); })(n); } walk(n.blocked, n.sid); }); })(tree, null);
  if (blockedBy == null && s.blocking_session) blockedBy = s.blocking_session;
  const prod = String(env || '').toUpperCase() === 'PROD';
  const okTyped = !prod || typed.trim() === String(s.sid);
  const secs = s.elapsed_sec != null ? s.elapsed_sec : s.last_call_et;
  async function kill() {
    setBusy(true); setErr('');
    try {
      const j = await runAction({ database_id: dbId, action_name: 'kill_session', parameters: { sid: Number(s.sid), serial: Number(s.serial) } }, 60000);
      if (!j.finished) { setErr('Still running on the server — check the audit log for the result.'); setBusy(false); return; }
      if (j.status === 'COMPLETED') { toast.ok(`Session ${s.sid},${s.serial} killed on ${dbName}.`); onDone && onDone(); onClose(); return; }
      setErr(actionSummary(j) || 'The kill did not complete.');
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  const row = (l, v) => (<div className="flex items-baseline gap-3 py-1.5" style={{ borderTop: `1px solid ${c.hairline}` }}><span className="text-xs shrink-0" style={{ color: c.textTertiary, width: 92 }}>{l}</span><span className="text-sm mono min-w-0 break-words">{v}</span></div>);
  return (
    <Modal open onClose={busy ? () => {} : onClose} title={canKill ? 'Kill session?' : 'Session details'} c={c} width={640}>
      <div className="p-5 flex flex-col gap-3">
        <div>
          {row('Session', `${s.sid},${s.serial}`)}{row('User', (s.username || '—') + (s.machine ? ' @ ' + s.machine : ''))}{row('Program', s.program || '—')}
          {row('Running', secs != null ? fmtDur(secs) : '—')}{row(s.on_cpu ? 'Doing' : 'Waiting on', s.on_cpu ? 'ON CPU' + (s.last_wait_event ? ' (last wait: ' + s.last_wait_event + ')' : '') : (actOf(s) || '—') + (s.wait_class ? ' · ' + s.wait_class : '') + (s.wait_sec != null ? ' · ' + fmtDur(s.wait_sec) : ''))}
          {row('Blocked by', blockedBy ? 'SID ' + blockedBy : 'nobody')}
          {row('Blocking', blocks.length ? `${blocks.length} session${blocks.length === 1 ? '' : 's'} (SID ${blocks.slice(0, 8).join(', ')}${blocks.length > 8 ? ' …' : ''})` : 'nobody')}
        </div>
        <div><p className="text-xs mb-1" style={{ color: c.textTertiary }}>SQL</p><pre className="text-xs mono whitespace-pre-wrap p-3 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, maxHeight: 180, overflow: 'auto' }}>{s.sql_text || '(no SQL text — idle or not in the cache)'}</pre></div>
        {canKill && blocks.length > 0 && <p className="text-xs" style={{ color: c.warn }}>Killing it releases the {blocks.length} session{blocks.length === 1 ? '' : 's'} waiting behind it; its own transaction is rolled back.</p>}
        {canKill && blocks.length === 0 && <p className="text-xs" style={{ color: c.textTertiary }}>The session's open transaction is rolled back. This is audited like every action.</p>}
        {canKill && prod && (<label className="text-xs flex flex-col gap-1" style={{ color: c.crit }}>This is a PROD database — type the SID ({s.sid}) to confirm
          <input value={typed} onChange={(e) => setTyped(e.target.value)} className="text-sm px-3 py-1.5 rounded-md mono" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }} aria-label="Type the SID to confirm" /></label>)}
        {err && <p className="text-xs" style={{ color: c.crit }}>{err}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={onClose} disabled={busy} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ color: c.textSecondary }}>{canKill ? 'Cancel' : 'Close'}</button>
          {canKill && <button onClick={kill} disabled={busy || !okTyped} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.crit, color: '#fff', opacity: busy || !okTyped ? 0.5 : 1 }}><XCircle size={12} />{busy ? 'Killing…' : `Kill session ${s.sid},${s.serial}`}</button>}
        </div>
      </div>
    </Modal>
  );
}
// What a session is doing NOW. Agents >= 1.20.0 send `activity` ('ON CPU' unless STATE = WAITING);
// older agents only send `event`, which is the LAST wait and can be stale, so it is shown as-is.
export const actOf = (x) => (x ? (x.activity != null ? x.activity : x.event) : null);
export function ActivityCell({ c, x }) {
  const a = actOf(x);
  if (!a) return <span style={{ color: c.textTertiary }}>—</span>;
  if (x.on_cpu) return (<span className="inline-flex items-center gap-1.5" data-tip={x.last_wait_event ? 'On CPU. Last wait: ' + x.last_wait_event : 'On CPU'}><span className="inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: CAT_HUES(c)[0] }} /><span style={{ color: c.textPrimary }}>ON CPU</span>{x.wait_sec != null && <span className="mono" style={{ color: c.textTertiary }}>{fmtDur(x.wait_sec)}</span>}</span>);
  return (<span data-tip={x.wait_class ? 'Wait class: ' + x.wait_class : ''}>{a}{x.wait_class && <span style={{ color: c.textTertiary }}> · {x.wait_class}</span>}{x.wait_sec != null && <span className="mono" style={{ color: c.textTertiary }}> · {fmtDur(x.wait_sec)}</span>}</span>);
}
// ---- Sessions: a live activity header — counters that tick, active/inactive split, and what active sessions are doing ----
// Source: summary.activity (agent >= 1.20.0) counts EVERY active user session by ON CPU / wait class, with Idle-class
// waits left out of the bar. Older agents: grouped from the listed sessions' event (may count CPU work as a wait).
export function SessionActivity({ c, sm, active, blocked }) {
  const hues = CAT_HUES(c);
  let top, idle = 0, exact = Array.isArray(sm.activity);
  if (exact) { top = sm.activity.filter((m) => m.class !== 'Idle').map((m) => [m.class, Number(m.sessions) || 0]); idle = Number(sm.idle_wait) || 0; }
  else { const ev = {}; for (const a of active || []) { const k = actOf(a) || 'ON CPU'; ev[k] = (ev[k] || 0) + 1; } top = Object.entries(ev); }
  top.sort((a, b) => (a[0] === 'ON CPU' ? -1 : b[0] === 'ON CPU' ? 1 : b[1] - a[1]));
  const parts = top.slice(0, 5).map(([k, n], i) => ({ k, n, color: hues[i] })); const rest = top.slice(5).reduce((x, [, n]) => x + n, 0); if (rest) parts.push({ k: 'other', n: rest, color: c.hairline });
  const busy = top.reduce((x, [, n]) => x + n, 0);
  const tot = Number(sm.total) || 0, act = Number(sm.active) || 0;
  const counters = [['User sessions', sm.total, null], ['Active', sm.active, 'live'], ['Inactive', sm.inactive, null], ['Background', sm.background, null], ['Blocked', blocked, blocked > 0 ? 'crit' : null]];
  return (
    <div className="rounded-xl fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${blocked > 0 ? hexToRgba(c.crit, 0.4) : c.hairline}`, boxShadow: c.shadow }}>
      <div className="grid grid-cols-5">{counters.map(([l, v, k], i) => (
        <div key={l} className="px-5 py-4" style={{ borderLeft: i ? `1px solid ${c.hairline}` : 'none' }}>
          <div className="flex items-center gap-1.5"><span className="eyebrow" style={{ color: c.textTertiary }}>{l}</span>{k === 'live' && <span className="breathe inline-block rounded-full" style={{ width: 6, height: 6, backgroundColor: c.signal }} />}</div>
          <p className="text-[26px] leading-tight mono font-medium mt-1" style={{ color: k === 'crit' ? c.crit : c.textPrimary }}>{v == null ? '—' : <CountUp value={v} />}</p>
        </div>))}</div>
      <div className="grid grid-cols-2 gap-6 px-5 py-4" style={{ borderTop: `1px solid ${c.hairline}` }}>
        <div>
          <div className="flex items-center justify-between text-[11px] mb-1.5"><span className="eyebrow" style={{ color: c.textTertiary }}>Active share</span><span className="mono" style={{ color: c.textSecondary }}>{tot ? fmtNum((act / tot) * 100, 0) : 0}% active</span></div>
          <div className="flex h-2 rounded-full overflow-hidden" style={{ backgroundColor: c.raised }}><span style={{ width: (tot ? (act / tot) * 100 : 0) + '%', backgroundColor: c.signal, transition: 'width 600ms cubic-bezier(.2,.8,.2,1)' }} /></div>
        </div>
        <div>
          <div className="flex items-center justify-between text-[11px] mb-1.5"><span className="eyebrow" style={{ color: c.textTertiary }} data-tip={exact ? 'All ACTIVE user sessions: ON CPU, or the wait class they are waiting in now (V$SESSION.STATE / WAIT_CLASS). Idle-class waits are not counted.' : 'Older agent: grouped by the last wait event of the listed sessions.'}>{exact ? 'Active sessions: on CPU or waiting on' : 'Active sessions are waiting on'}</span><span className="mono" style={{ color: c.textSecondary }}>{exact ? busy : (active || []).length}{idle > 0 && <span style={{ color: c.textTertiary }}> · +{idle} idle wait</span>}</span></div>
          {parts.length ? (<>
            <div className="flex gap-[2px] h-2 rounded-full overflow-hidden">{parts.map((p) => <span key={p.k} data-tip={`${p.k} · ${p.n}`} style={{ flexGrow: p.n, flexBasis: 0, backgroundColor: p.color }} />)}</div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2">{parts.map((p) => <span key={p.k} className="inline-flex items-center gap-1.5 text-[11px] min-w-0" style={{ color: c.textSecondary }}><span className="inline-block rounded-sm shrink-0" style={{ width: 7, height: 7, backgroundColor: p.color }} /><span className="truncate" style={{ maxWidth: 180 }} data-tip={p.k} data-tip-cut="1">{p.k}</span><span className="mono" style={{ color: c.textTertiary }}>{p.n}</span></span>)}</div>
          </>) : <p className="text-xs" style={{ color: c.textTertiary }}>No active user sessions right now.</p>}
        </div>
      </div>
    </div>
  );
}
// ===========================================================================
// SESSIONS — summary, blocking tree, active + long-running (SQL via the click menu),
// undo / temp / PGA per session. Kill is offered from the Active / Long-running rows and from the blocking-map node (details modal).
// ===========================================================================
export function BlockNode({ c, n, depth }) {
  return (
    <>
      <tr style={{ borderTop: `1px solid ${c.hairline}` }}>
        <td className="py-2 mono" style={{ paddingLeft: 16 + depth * 24, paddingRight: 20 }}><span className="inline-flex items-center gap-2">{depth > 0 && <span aria-hidden="true" style={{ width: 12, height: 16, marginTop: -12, borderLeft: `2px solid ${hexToRgba(c.crit, 0.45)}`, borderBottom: `2px solid ${hexToRgba(c.crit, 0.45)}`, borderBottomLeftRadius: 5 }} />}<span className="inline-block rounded-full" style={{ width: 7, height: 7, backgroundColor: depth === 0 ? c.crit : c.warn, boxShadow: depth === 0 ? `0 0 0 3px ${hexToRgba(c.crit, 0.18)}` : 'none' }} /><span style={{ color: depth === 0 ? c.crit : c.textPrimary }}>{n.sid},{n.serial}</span></span></td>
        <td className="px-5 py-2">{n.username || '—'}</td>
        <td className="px-5 py-2" style={{ color: c.textSecondary }}>{n.program || '—'}</td>
        <td className="px-5 py-2 text-xs" style={{ color: c.textSecondary }}>{depth === 0 ? (n.status === 'ACTIVE' ? 'ROOT BLOCKER' : 'ROOT BLOCKER (idle in txn)') : (actOf(n) || '—')}</td>
        <td className="px-5 py-2 mono text-xs" style={{ color: c.textSecondary }}>{fmtDur(n.seconds_in_wait)}</td>
        <td className="px-5 py-2"><SqlCell sql={n.sql_text} c={c} /></td>
      </tr>
      {(n.blocked || []).map((k) => <BlockNode key={k.sid} c={c} n={k} depth={depth + 1} />)}
    </>
  );
}
export function countTree(list) { return (list || []).reduce((a, n) => a + 1 + countTree(n.blocked), 0); }
export function SessionsTabLive({ c, data, loading, error, onRefresh, dbId, dbName, env, canRun, pdbId }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(null);                  // 28: the session whose details / kill modal is open
  const [showMap, setShowMap] = useState(false);          // 27A: the blocking-session map lives in THIS tab (list <-> map), not in a shared view
  if (loading && !data) return <LiveSpinner c={c} label="Reading the sessions…" />;
  if (error && !data) return <LiveErr c={c} msg={error} />;
  if (!data) return <LiveEmpty c={c} title="No session data" subtitle="Nothing returned by the agent yet." />;
  const sm = data.summary || {}; const ql = q.toLowerCase();
  const hit = (x) => !ql || [x.sid, x.username, x.machine, x.program, x.sql_id, x.event, x.activity, x.wait_class, x.sql_text].some((v) => String(v == null ? '' : v).toLowerCase().includes(ql));
  const act = (data.active || []).filter(hit), lr = (data.longRunning || []).filter(hit);
  const tree = data.blockingTree || []; const blocked = Math.max(countTree(tree) - tree.length, 0);
  const th = 'text-left font-normal px-5 py-2 text-xs';
  const canKill = !!canRun && !pdbId;                    // kill_session runs at the CDB / non-CDB level; PDB sessions are viewed here, killed from the CDB
  const full = (x) => Object.assign({}, x, ((data.active || []).concat(data.longRunning || [])).find((a) => a.sid === x.sid && (x.serial == null || a.serial === x.serial)) || {});
  // Batch 83: the row's right-click items (the same modal as the row's button: details only, or Kill…)
  const sessMenu = (x) => [{ id: 'details', label: 'Show details and SQL', icon: 'open', run: () => setSel({ ...full(x), _view: true }) },
    { id: 'kill', label: 'Kill session ' + x.sid + (x.serial != null ? ',' + x.serial : '') + '…', icon: 'power', risky: true, show: canKill, run: () => setSel(full(x)) }];
  const sessBtn = (x) => (<td className="px-5 py-2.5"><button onClick={() => setSel(full(x))} className="focusable flex items-center gap-1 text-[11px] px-2 py-0.5 rounded" style={{ color: canKill ? c.crit : c.textSecondary, backgroundColor: canKill ? hexToRgba(c.crit, 0.1) : c.raised }}>{canKill ? <><XCircle size={11} />Kill…</> : 'Details'}</button></td>);
  return (
    <div className="flex flex-col gap-5">
      {sel && <SessionActionModal c={c} s={sel} tree={tree} canKill={canKill && !sel._view} env={env} dbId={dbId} dbName={dbName} onClose={() => setSel(null)} onDone={onRefresh} />}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex-1 min-w-[320px]"><SessionActivity c={c} sm={sm} active={data.active || []} blocked={blocked} /></div>
      </div>
      <TabSearch c={c} value={q} onChange={setQ} placeholder="Filter sessions (SID, user, SQL…)" right={<button onClick={onRefresh} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button>} />
      <WarnNote c={c} list={data.warnings} />

      {tree.length > 0 && showMap ? (
        <SectionCard c={c} title={`Blocking session tree — ${tree.length} root blocker${tree.length > 1 ? 's' : ''}, ${blocked} blocked`}
          action={<button onClick={() => setShowMap(false)} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><List size={12} />Show list</button>}>
          <div className="p-4">
            <p className="text-[11px] mb-2" style={{ color: c.textTertiary }}>Click a node to expand or collapse it. The ⋯ button on a node opens its details{canKill ? ' — and Kill' : ''}.</p>
            {(() => { const root = buildBlockingMap(tree); return <MindMap key={'blk-' + countTree(tree)} root={root} c={c} defaultExpanded={allParentIds(root)} onNodeAct={(n) => n.sess && setSel(full(n.sess))} />; })()}
          </div>
        </SectionCard>
      ) : tree.length > 0 ? (
        <SectionCard c={c} title={`Blocking sessions — ${tree.length} root blocker${tree.length > 1 ? 's' : ''}, ${blocked} blocked`}
          action={<button onClick={() => setShowMap(true)} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.14), color: c.crit }}><Share2 size={12} />View as map</button>}>
          <table className="w-full text-sm"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['SID,Serial', 'User', 'Program', 'Role / wait event', 'Waiting', 'SQL'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{tree.map((n) => <BlockNode key={n.sid} c={c} n={n} depth={0} />)}</tbody></table>
        </SectionCard>
      ) : (<div className="flex items-center gap-2.5 px-4 py-3 rounded-xl text-xs" style={{ backgroundColor: hexToRgba(c.ok, 0.07), border: `1px solid ${hexToRgba(c.ok, 0.25)}`, color: c.textSecondary }}><CheckCircle2 size={15} style={{ color: c.ok }} />No blocking sessions right now — nobody is waiting on another session's lock.</div>)}

      <SectionCard c={c} source="Read live by the agent (read_sessions): V$SESSION, USER sessions with STATUS = ACTIVE, longest-running first, max 100. Now = ON CPU unless STATE = WAITING (then the wait event and class); the time is the current wait, or time on CPU since the last wait. SQL text: V$SQL." title={`Active sessions (${act.length})`}>
        {act.length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>{q ? 'No active session matches.' : 'No active user sessions.'}</p> : (
          <DataTable c={c} rows={act} rowMenu={sessMenu} rowKey={(x) => x.sid + '-' + x.serial} cols={[
            { key: 'sid', label: 'SID,Serial', type: 'num' }, { key: 'username', label: 'User' }, { key: 'osuser', label: 'OS user' }, { key: 'machine', label: 'Machine' }, { key: 'login_at', label: 'Login' }, { key: 'program', label: 'Program' },
            { key: 'elapsed_sec', label: 'Running', type: 'num' }, { key: 'activity', label: 'Now' }, { key: 'blocking_session', label: 'Blocked by', type: 'num' }, { key: 'sql_text', label: 'SQL' }, { key: '_act', label: '' }]}
            renderRow={(x) => (<tr key={x.sid + '-' + x.serial} style={{ borderTop: `1px solid ${c.hairline}` }}>
              <td className="px-5 py-2.5 mono">{x.sid},{x.serial}</td><td className="px-5 py-2.5">{x.username}</td>
              <td className="px-5 py-2.5" style={{ color: c.textSecondary }}>{x.osuser || '—'}</td><td className="px-5 py-2.5 mono" style={{ color: c.textSecondary }}>{x.machine || '—'}</td><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{x.login_at ? fmtDateTime(x.login_at) : '—'}</td><td className="px-5 py-2.5" style={{ color: c.textSecondary }}>{x.program}</td>
              <td className="px-5 py-2.5 mono text-xs">{fmtDur(x.elapsed_sec)}</td><td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary }}><ActivityCell c={c} x={x} /></td>
              <td className="px-5 py-2.5 mono" style={{ color: x.blocking_session ? c.crit : c.textTertiary }}>{x.blocking_session || '—'}</td>
              <td className="px-5 py-2.5"><SqlCell sql={x.sql_text} c={c} /></td>{sessBtn(x)}</tr>)} />)}
      </SectionCard>

      <SectionCard c={c} source="V$SESSION: ACTIVE user sessions whose current call has run ≥ 60 s (LAST_CALL_ET), max 30." title={`Long-running statements — over 1 min (${lr.length})`}>
        {lr.length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>None.</p> : (
          <DataTable c={c} rows={lr} rowMenu={sessMenu} rowKey={(x) => x.sid + '-' + x.serial} cols={[
            { key: 'sid', label: 'SID,Serial', type: 'num' }, { key: 'sql_id', label: 'SQL ID' }, { key: 'username', label: 'User' }, { key: 'elapsed_sec', label: 'Elapsed', type: 'num' },
            { key: 'activity', label: 'Now' }, { key: 'sql_text', label: 'SQL' }, { key: '_act', label: '' }]}
            renderRow={(x) => (<tr key={x.sid + '-' + x.serial} style={{ borderTop: `1px solid ${c.hairline}` }}>
              <td className="px-5 py-2.5 mono">{x.sid},{x.serial}</td><td className="px-5 py-2.5 mono">{x.sql_id}</td><td className="px-5 py-2.5">{x.username}</td>
              <td className="px-5 py-2.5 mono" style={{ color: x.elapsed_sec > 180 ? c.warn : c.textSecondary }}>{fmtDur(x.elapsed_sec)}</td>
              <td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary }}><ActivityCell c={c} x={x} /></td>
              <td className="px-5 py-2.5"><SqlCell sql={x.sql_text} c={c} /></td>{sessBtn(x)}</tr>)} />)}
      </SectionCard>

      <div className="grid grid-cols-3 gap-4">
        <SectionCard c={c} title="Undo by session">
          {(data.undo || []).length === 0 ? <p className="p-4 text-xs" style={{ color: c.textTertiary }}>No open transactions.</p> : (
            <table className="w-full text-xs"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['SID', 'User', 'Undo MB', 'Records'].map((h) => <th key={h} className="text-left font-normal px-4 py-2">{h}</th>)}</tr></thead>
              <tbody>{data.undo.map((u) => (<tr key={u.sid} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-1.5 mono">{u.sid},{u.serial}</td><td className="px-4 py-1.5">{u.username}</td><td className="px-4 py-1.5 mono">{fmtNum(u.undo_mb, 2)}</td><td className="px-4 py-1.5 mono" style={{ color: c.textSecondary }}>{fmtNum(u.undo_records, 0)}</td></tr>))}</tbody></table>)}
        </SectionCard>
        <SectionCard c={c} title="Temp by session">
          {(data.temp || []).length === 0 ? <p className="p-4 text-xs" style={{ color: c.textTertiary }}>No temp usage.</p> : (
            <table className="w-full text-xs"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['SID', 'User', 'Tablespace', 'Temp MB'].map((h) => <th key={h} className="text-left font-normal px-4 py-2">{h}</th>)}</tr></thead>
              <tbody>{data.temp.map((u, i) => (<tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-1.5 mono">{u.sid},{u.serial}</td><td className="px-4 py-1.5">{u.username}</td><td className="px-4 py-1.5 mono" style={{ color: c.textSecondary }}>{u.tablespace}</td><td className="px-4 py-1.5 mono">{fmtNum(u.temp_mb, 2)}</td></tr>))}</tbody></table>)}
        </SectionCard>
        <SectionCard c={c} title="PGA by session">
          {(data.pga || []).length === 0 ? <p className="p-4 text-xs" style={{ color: c.textTertiary }}>No data.</p> : (
            <table className="w-full text-xs"><thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['SID', 'User', 'OS pid', 'Used / alloc MB'].map((h) => <th key={h} className="text-left font-normal px-4 py-2">{h}</th>)}</tr></thead>
              <tbody>{data.pga.map((u) => (<tr key={u.sid} style={{ borderTop: `1px solid ${c.hairline}` }}><td className="px-4 py-1.5 mono">{u.sid},{u.serial}</td><td className="px-4 py-1.5">{u.username}</td><td className="px-4 py-1.5 mono" style={{ color: c.textSecondary }}>{u.os_pid}</td><td className="px-4 py-1.5 mono">{fmtNum(u.pga_used_mb)} / {fmtNum(u.pga_alloc_mb)}</td></tr>))}</tbody></table>)}
        </SectionCard>
      </div>
    </div>
  );
}
// ===========================================================================
// MAP view (expandable tree): database structure, or the blocking chains
// ===========================================================================
export function buildBlockingMap(tree) {
  function conv(n) { return { id: 'blk-' + n.sid, label: 'SID ' + n.sid + ' · ' + (n.username || '—'), sublabel: (actOf(n) && !(n.blocked || []).length ? actOf(n) : (n.program || '')), status: 'crit', act: true, actLabel: 'Session details', sess: n, children: (n.blocked || []).map(conv) }; }
  return { id: 'blk-root', label: 'Blocking chains', sublabel: tree.length + ' root blocker' + (tree.length === 1 ? '' : 's'), children: tree.map(conv) };
}
