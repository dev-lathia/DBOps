// features/database/InstanceControl.jsx — Batch 81 (feature plan 6.6): the database start / stop buttons.
//   InstanceLadder        DOWN · STARTED · MOUNTED · OPEN — where the instance is, lit up to its stop
//   InstanceControlCard   the ladder + the next step(s) + Shut down, at the top of the Instance tab and the standby Status tab
//   InstanceDialog        reads the instance live (GET /api/databases/:id/instance), then: the step, the shutdown mode (live
//                         refusals: NORMAL with sessions, TRANSACTIONAL with transactions, ABORT for admins), planned downtime
//                         (manage.maintenance), PROD typed name, the exact command — POST, then follows the job to its result.
// The hub checks everything again (server/lib/instanceControl.js) and the agent checks the state once more on the box.
import { useEffect, useRef, useState } from 'react';
import { ArrowUpCircle, Ban, Clock, Hourglass, Power, PowerOff, Zap } from 'lucide-react';
import { api } from '../../lib/api';
import { hexToRgba } from '../../design/tokens';
import { Modal, EnvChip } from '../../design/components/core';
import { Check, ChoiceTiles, NumberStepper, PickChips } from '../../design/components/forms';
import { Heartbeat, WaitBand } from '../../design/components/motion';
import { StepList, fromBackend } from '../../design/components/StepList';
import { PLAN_MAX, PLAN_MIN, PLAN_PRESETS, command, fromTelemetry, isStandby, jobResult, labelOf, modeRefusal, phaseOf, stepRefusal, steps as stepsOf } from '../../lib/instanceSteps';

const STOPS = [['down', 'Down', 'not running'], ['nomount', 'Started', 'NOMOUNT'], ['mounted', 'Mounted', 'MOUNT'], ['open', 'Open', 'OPEN']];
const STEP_ICON = { start: Power, mount: ArrowUpCircle, open: ArrowUpCircle, open_read_only: ArrowUpCircle, shutdown: PowerOff };
const btn = (c, tone, on = true) => ({ backgroundColor: !on ? c.raised : tone === 'crit' ? c.crit : tone === 'ghost-crit' ? 'transparent' : c.signal,
  color: !on ? c.textTertiary : tone === 'crit' ? '#FFFFFF' : tone === 'ghost-crit' ? c.crit : c.onSignal, border: `1px solid ${!on ? c.hairline : tone === 'ghost-crit' ? hexToRgba(c.crit, 0.55) : 'transparent'}` });

// ---------------------------------------------------------------------------------------------------------------- ladder
export function InstanceLadder({ c, phase, standby }) {
  const at = STOPS.findIndex((s) => s[0] === phase); const tone = phase === 'down' ? c.crit : phase === 'open' ? c.ok : c.warn;
  const fill = at <= 0 ? 0 : (at / (STOPS.length - 1)) * 100;
  return (
    <div className="relative pt-1" role="img" aria-label={'Instance is ' + (at >= 0 ? STOPS[at][1] : 'in an unknown state')}>
      <div className="absolute left-[12.5%] right-[12.5%] top-[13px] h-[3px] rounded-full" style={{ backgroundColor: c.raised }}>
        <div className="h-full rounded-full" style={{ width: fill + '%', backgroundColor: tone, transition: 'width var(--dur-3) var(--ease-out)' }} />
      </div>
      <div className="relative grid grid-cols-4">
        {STOPS.map(([k, label, sub], i) => {
          const lit = at >= 0 && i <= at; const cur = i === at;
          return (
            <div key={k} className="flex flex-col items-center gap-1.5 min-w-0">
              <span className="relative inline-flex items-center justify-center rounded-full" style={{ width: 20, height: 20, backgroundColor: lit ? tone : c.surface, border: `2px solid ${lit ? tone : c.hairline}`,
                boxShadow: cur ? `0 0 0 5px ${hexToRgba(tone, 0.16)}` : 'none', transition: 'all var(--dur-2) var(--ease-out)' }}>
                {cur && <span className="rounded-full" style={{ width: 6, height: 6, backgroundColor: c.surface }} />}
              </span>
              <span className="text-[12px] font-medium truncate max-w-full" style={{ color: cur ? c.textPrimary : lit ? c.textSecondary : c.textTertiary }}>{label}{cur && k === 'mounted' && standby ? ' · standby' : ''}</span>
              <span className="text-[10px] mono truncate max-w-full" style={{ color: c.textTertiary }}>{sub}</span>
            </div>);
        })}
      </div>
    </div>);
}

// ---------------------------------------------------------------------------------------------------------------- card
export function InstanceControlCard({ c, db, info, canRun, canMaint, isAdmin, onDone }) {
  const [dlg, setDlg] = useState(null);
  const s = fromTelemetry(info); const phase = phaseOf(s); const standby = isStandby(s);
  const next = stepsOf(s).filter((x) => x !== 'shutdown'); const canStop = stepsOf(s).includes('shutdown');
  const why = !canRun ? 'Your role cannot run actions (run.actions).' : !db.sid ? 'This database has no SID in the registry yet (Admin → Registry).' : null;
  const env = String(db.environment || '').toUpperCase();
  return (
    <div className="rounded-xl fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}`, boxShadow: c.shadow }}>
      <div className="px-5 pt-4 pb-1 flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <p className="eyebrow" style={{ color: c.textTertiary }}>Start / stop</p>
          <p className="text-sm mt-1" style={{ color: c.textSecondary }}>{phase === 'open' ? `${db.name} is open${s.open_mode ? ' ' + String(s.open_mode).toLowerCase() : ''}.` : phase === 'mounted' ? (standby ? `${db.name} is a mounted standby — its normal state while it applies redo.` : `${db.name} is mounted, not open.`) : phase === 'nomount' ? `${db.name} is started (NOMOUNT): the control files are not read yet.` : `${db.name} is not running.`}
            {env === 'PROD' && <span style={{ color: c.crit }}> Production: every step asks for the database name.</span>}</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {next.map((op) => { const I = STEP_ICON[op]; return (
            <button key={op} type="button" disabled={!!why} onClick={() => setDlg(op)} data-tip={why || command(op)} aria-label={why || command(op)} className="focusable inline-flex items-center gap-1.5 text-xs font-medium px-3.5 h-8 rounded-lg" style={btn(c, 'signal', !why)}><I size={14} />{labelOf(op)}</button>); })}
          {canStop && <button type="button" disabled={!!why} onClick={() => setDlg('shutdown')} data-tip={why || 'Choose how to shut down'} className="focusable inline-flex items-center gap-1.5 text-xs font-medium px-3.5 h-8 rounded-lg" style={btn(c, 'ghost-crit', !why)}><PowerOff size={14} />Shut down…</button>}
        </div>
      </div>
      <div className="px-5 pt-3 pb-4"><InstanceLadder c={c} phase={phase} standby={standby} /></div>
      {why && <p className="px-5 pb-4 -mt-1 text-[11px]" style={{ color: c.textTertiary }}>{why}</p>}
      <InstanceDialog c={c} open={!!dlg} op={dlg} db={db} canMaint={canMaint} isAdmin={isAdmin} onClose={() => setDlg(null)} onDone={onDone} />
    </div>);
}

// ---------------------------------------------------------------------------------------------------------------- dialog
const MODES = [
  ['immediate', 'Immediate', { icon: Zap, line: 'Rolls back open work and disconnects everyone. The usual choice.' }],
  ['transactional', 'Transactional', { icon: Hourglass, line: 'Lets open transactions finish, then disconnects.' }],
  ['normal', 'Normal', { icon: Clock, line: 'Waits until every user has logged off.' }],
  ['abort', 'Abort', { icon: Ban, tone: 'crit', badge: 'Admin', line: 'Kills the instance at once. Instance recovery runs at the next start.' }],
];
const RESULT_STEP = { validate: 'Check the request', environment: 'Oracle environment on the server', precheck: 'Check the instance state', startup: 'Start' };
const fieldStyle = (c, bad) => ({ backgroundColor: c.raised, border: `1px solid ${bad ? hexToRgba(c.crit, 0.6) : c.hairline}`, color: c.textPrimary });
function Fact({ c, k, v, tone }) {
  return <span className="inline-flex items-baseline gap-1.5 px-2.5 h-7 rounded-md text-xs" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, lineHeight: '26px' }}><span style={{ color: c.textTertiary }}>{k}</span><span className="mono" style={{ color: tone || c.textPrimary }}>{v}</span></span>;
}
function Note({ c, tone, children }) {
  const col = tone === 'crit' ? c.crit : tone === 'warn' ? c.warn : c.info;
  return <div className="text-xs px-3 py-2.5 rounded-lg leading-5" style={{ backgroundColor: hexToRgba(col, 0.08), border: `1px solid ${hexToRgba(col, 0.35)}`, color: c.textPrimary }}>{children}</div>;
}

export function InstanceDialog({ c, open, op: askOp, startMode = 'open', db, canMaint, isAdmin, onClose, onDone }) {
  const [live, setLive] = useState(null); const [err, setErr] = useState(''); const [reading, setReading] = useState(false);
  const [op, setOp] = useState(askOp); const [mode, setMode] = useState('immediate'); const [smode, setSmode] = useState(startMode);
  const [planned, setPlanned] = useState(false); const [minutes, setMinutes] = useState(60); const [reason, setReason] = useState('');
  const [abortOk, setAbortOk] = useState(false); const [typed, setTyped] = useState('');
  const [phase, setPhase] = useState('form'); const [sendErr, setSendErr] = useState(''); const [sent, setSent] = useState(null); const [job, setJob] = useState(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  async function read() {
    setReading(true); setErr('');
    try { const r = await api(`/api/databases/${db.id}/instance`); if (!alive.current) return; setLive(r); if (r.steps && r.steps.length && !r.steps.includes(askOp)) setOp(r.steps[0]); }
    catch (e) { if (alive.current) setErr(e.message); }
    if (alive.current) setReading(false);
  }
  useEffect(() => {
    if (!open) return;
    setLive(null); setOp(askOp); setMode('immediate'); setSmode(startMode); setPlanned(false); setMinutes(60); setReason(''); setAbortOk(false); setTyped('');
    setPhase('form'); setSendErr(''); setSent(null); setJob(null); read();
  }, [open, askOp]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function send() {
    setPhase('sending'); setSendErr('');
    const body = { op, ...(op === 'start' ? { mode: smode } : op === 'shutdown' ? { mode } : {}), ...(env === 'PROD' ? { confirm_name: typed.trim() } : {}),
      ...(op === 'shutdown' && mode === 'abort' ? { confirm_abort: abortOk } : {}), ...(op === 'shutdown' && planned ? { planned: { minutes: Number(minutes), reason: reason.trim() } } : {}) };
    try {
      const r = await api(`/api/databases/${db.id}/instance`, { method: 'POST', body: JSON.stringify(body) });
      setSent(r); setPhase('running');
      const end = Date.now() + 250000;
      while (alive.current && Date.now() < end) {
        await new Promise((res) => setTimeout(res, 1500));
        const j = await api('/api/actions/job?id=' + r.job_id).catch(() => null);
        if (j && j.finished) { if (alive.current) { setJob(j); setPhase('done'); } return; }
      }
      if (alive.current) { setJob({ status: 'PENDING', finished: false }); setPhase('done'); }
    } catch (e) { if (alive.current) { setSendErr(e.message); setPhase('form'); } }
  }
  const finish = () => { onClose(); if (phase === 'done' && onDone) onDone(); };

  const env = String(db.environment || '').toUpperCase();
  const s = (live && live.state) || null;
  const offered = (live && live.steps) || [];
  const refusedStep = s ? stepRefusal(op, s) : null;
  const refusedMode = op === 'shutdown' && s ? modeRefusal(mode, s, isAdmin) : null;
  const minOk = Number.isInteger(Number(minutes)) && Number(minutes) >= PLAN_MIN && Number(minutes) <= PLAN_MAX;
  const nameOk = env !== 'PROD' || typed.trim().toUpperCase() === String(db.name).toUpperCase();
  const ready = !!s && offered.includes(op) && !refusedStep && !refusedMode && nameOk && (op !== 'shutdown' || mode !== 'abort' || abortOk) && (!planned || (minOk && reason.length <= 200));
  const cmd = command(op, op === 'start' ? smode : mode);
  const danger = op === 'shutdown';
  const res = job ? jobResult(job.output) : null;
  const okRun = job && job.status === 'COMPLETED' && res && res.ok;
  const isForm = phase === 'form' || phase === 'sending';

  return (
    <Modal open={open} onClose={phase === 'sending' || phase === 'running' ? () => {} : finish} c={c} width={640}
      title={<span className="inline-flex items-center gap-2">{labelOf(op)} {db.name}<EnvChip c={c} env={db.environment} /></span>}>
      <div className="p-5 flex flex-col gap-4">
        {/* ---- live facts */}
        {reading && !live && <div className="flex items-center gap-3 py-6 justify-center"><Heartbeat size={22} label="Reading the instance" /><span className="text-sm" style={{ color: c.textSecondary }}>Asking the agent on {db.hostname || 'the server'} for the instance's state…</span></div>}
        {err && <Note c={c} tone="crit"><span className="font-medium">Could not read the instance.</span> {err} <button type="button" onClick={read} className="focusable underline ml-1" style={{ color: c.textPrimary }}>Try again</button></Note>}
        {s && isForm && (<>
          <div className="flex flex-wrap gap-2">
            <Fact c={c} k="State" v={s.status || 'DOWN'} tone={phaseOf(s) === 'down' ? c.crit : phaseOf(s) === 'open' ? c.ok : c.warn} />
            {s.open_mode && <Fact c={c} k="Open mode" v={s.open_mode} />}
            {s.role && <Fact c={c} k="Role" v={s.role} />}
            {s.sessions != null && <Fact c={c} k="Sessions" v={String(s.sessions)} tone={s.sessions > 0 ? c.warn : undefined} />}
            {s.transactions != null && <Fact c={c} k="Open transactions" v={String(s.transactions)} tone={s.transactions > 0 ? c.warn : undefined} />}
            {s.cdb && <Fact c={c} k="PDBs" v={String(s.pdbs ?? 0)} />}
            {s.version && <Fact c={c} k="Version" v={s.version} />}
          </div>
          {!offered.includes(askOp) && offered.length > 0 && <Note c={c} tone="warn">The instance is <span className="mono">{s.status || 'DOWN'}</span> now — the page was older. Choose from what this state offers.</Note>}
          {offered.length > 1 && (
            <div className="flex flex-col gap-1.5"><span className="text-[11px] font-medium" style={{ color: c.textTertiary }}>Step</span>
              <PickChips c={c} value={op} onChange={setOp} ariaLabel="Step" options={offered.map((o) => [o, labelOf(o), { icon: STEP_ICON[o] }])} /></div>)}
        </>)}

        {s && isForm && op === 'start' && (
          <div className="flex flex-col gap-1.5"><span className="text-[11px] font-medium" style={{ color: c.textTertiary }}>Start to</span>
            <PickChips c={c} value={smode} onChange={setSmode} ariaLabel="Start mode" options={[['open', 'Open', { hint: 'STARTUP' }], ['mount', 'Mount only', { hint: 'STARTUP MOUNT — e.g. a standby, or recovery work' }], ['nomount', 'No mount', { hint: 'STARTUP NOMOUNT — e.g. to restore a control file' }]]} />
          </div>)}

        {s && isForm && op === 'shutdown' && (<>
          <div className="flex flex-col gap-1.5"><span className="text-[11px] font-medium" style={{ color: c.textTertiary }}>How</span>
            <ChoiceTiles c={c} value={mode} onChange={(v) => { setMode(v); setAbortOk(false); }} ariaLabel="Shutdown mode" cols={2}
              options={MODES.map(([v, t, o]) => { const why = modeRefusal(v, s, isAdmin); return [v, t, { ...o, disabled: !!why, why }]; })} /></div>
          {mode === 'abort' && isAdmin && <div className="px-3 py-2.5 rounded-lg" style={{ backgroundColor: hexToRgba(c.crit, 0.07), border: `1px solid ${hexToRgba(c.crit, 0.4)}` }}>
            <Check c={c} tone="crit" checked={abortOk} onChange={setAbortOk} label="I understand ABORT is a crash: nothing is rolled back now, the next start runs instance recovery." description="Use it only when IMMEDIATE hangs. Everything else is safer." /></div>}
          {s.sessions > 0 && s.users && s.users.length > 0 && <p className="text-[11px] leading-4" style={{ color: c.textTertiary }}>Connected now: <span className="mono" style={{ color: c.textSecondary }}>{s.users.map((u) => `${u[0]} (${u[1]})`).join(', ')}</span>{s.sessions > s.users.reduce((a, u) => a + u[1], 0) ? ' …' : ''}</p>}
          {s.cdb && s.pdbs > 0 && <Note c={c}>This is a container database: its <b>{s.pdbs}</b> PDB{s.pdbs === 1 ? '' : 's'} close with it.</Note>}
          {/* planned downtime */}
          <div className="rounded-xl p-3.5 flex flex-col gap-3" style={{ backgroundColor: planned ? hexToRgba(c.signal, 0.05) : 'transparent', border: `1px solid ${planned ? hexToRgba(c.signal, 0.4) : c.hairline}`, transition: 'all var(--dur-2) var(--ease-out)' }}>
            <Check c={c} checked={planned} disabled={!canMaint} onChange={setPlanned} label="This is planned downtime"
              description={canMaint ? 'Opens a planned-downtime window: no outside alert while it is down, and it ends by itself when the database is back open.' : 'Needs the manage.maintenance permission — without it, the outage alerts as usual.'} />
            {planned && <div className="flex flex-col gap-3 pl-[26px]">
              <div className="flex items-center gap-3 flex-wrap"><span className="text-xs w-16" style={{ color: c.textSecondary }}>For</span>
                <NumberStepper c={c} value={minutes} onChange={setMinutes} min={PLAN_MIN} max={PLAN_MAX} step={15} unit="minutes" presets={PLAN_PRESETS} ariaLabel="Planned minutes" /></div>
              <div className="flex items-center gap-3"><span className="text-xs w-16 shrink-0" style={{ color: c.textSecondary }}>Reason</span>
                <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value.replace(/[\r\n\t]/g, ' '))} placeholder="e.g. Patch 19.25, OS reboot" className="focusable flex-1 min-w-0 text-[13px] px-3 h-8 rounded-lg outline-none" style={fieldStyle(c)} /></div>
              {!minOk && <p className="text-[11px]" style={{ color: c.crit }}>Choose {PLAN_MIN} minutes to 24 hours.</p>}
            </div>}
          </div>
        </>)}

        {s && isForm && refusedStep && <Note c={c} tone="warn">{refusedStep}</Note>}

        {/* ---- command + PROD name */}
        {s && isForm && (<>
          <div className="rounded-lg px-3.5 py-3" style={{ backgroundColor: c.void, border: `1px solid ${c.hairline}` }}>
            <p className="text-[10px] font-semibold tracking-widest uppercase" style={{ color: c.textTertiary }}>Runs on {db.hostname || 'the server'} as oracle · sqlplus / as sysdba</p>
            <p className="mono text-[13px] mt-1.5" style={{ color: danger ? c.crit : c.textPrimary }}>{cmd};</p>
            <p className="text-[11px] mt-1.5" style={{ color: c.textTertiary }}>Through the agent, one write at a time on this server. Recorded in the audit log.</p>
          </div>
          {env === 'PROD' && <label className="flex flex-col gap-1.5"><span className="text-xs" style={{ color: c.crit }}><b>PRODUCTION.</b> Type <span className="mono">{db.name}</span> to confirm.</span>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} className="focusable mono text-[13px] px-3 h-8 rounded-lg outline-none" style={fieldStyle(c, typed && !nameOk)} /></label>}
        </>)}
        {sendErr && <Note c={c} tone="crit">{sendErr}</Note>}

        {/* ---- running / result */}
        {phase === 'running' && sent && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3"><Heartbeat size={20} label="Running" /><span className="text-sm">Running <span className="mono">{sent.command}</span> on {db.hostname || 'the server'}…</span></div>
            <WaitBand c={c} busy title={`${sent.command} · ${db.name}`} detail="A shutdown waits for sessions to end; a start reads the control files and opens the datafiles. Up to about four minutes." />
            {sent.window_until && <p className="text-[11px]" style={{ color: c.textTertiary }}>Planned-downtime window open until {new Date(sent.window_until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.</p>}
          </div>)}
        {phase === 'done' && job && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3 px-3.5 py-3 rounded-xl" style={{ backgroundColor: hexToRgba(okRun ? c.ok : job.finished ? c.crit : c.warn, 0.08), border: `1px solid ${hexToRgba(okRun ? c.ok : job.finished ? c.crit : c.warn, 0.4)}` }}>
              <span style={{ color: okRun ? c.ok : job.finished ? c.crit : c.warn }}>{okRun ? <Power size={20} /> : <Ban size={20} />}</span>
              <div className="min-w-0"><p className="text-sm font-medium">{okRun ? (res.noop ? 'Nothing to do — it was already there.' : `Done: ${db.name} is ${(res.after && res.after.status) || res.instance_status || 'changed'}.`) : job.finished ? `${sent ? sent.command : 'The step'} did not finish.` : 'Still running on the server.'}</p>
                <p className="text-[11px] mt-0.5" style={{ color: c.textTertiary }}>{okRun ? (sent && sent.window_until ? 'The planned-downtime window stays until the database is back open.' : 'The page updates with the next status read.') : job.finished ? (sent && sent.window_id ? 'Its planned-downtime window was ended again: the database is still up.' : 'Nothing was changed by DBOps beyond what the steps show.') : 'The result lands in the audit log; this page updates by itself.'}</p></div>
            </div>
            {res && res.steps && <StepList c={c} steps={fromBackend(res.steps).map((x) => ({ ...x, label: RESULT_STEP[x.key] || labelOf(x.key) }))} />}
          </div>)}

        {/* ---- buttons */}
        <div className="flex justify-end gap-2 pt-1">
          {phase === 'done'
            ? <button type="button" onClick={finish} className="focusable text-xs font-medium px-4 h-8 rounded-lg" style={btn(c, 'signal')}>Close</button>
            : (<>
              <button type="button" onClick={finish} disabled={phase !== 'form'} className="focusable text-xs px-3.5 h-8 rounded-lg" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textSecondary }}>Cancel</button>
              <button type="button" onClick={send} disabled={!ready || phase !== 'form'} className="focusable inline-flex items-center gap-1.5 text-xs font-medium px-4 h-8 rounded-lg" style={btn(c, danger ? 'crit' : 'signal', ready && phase === 'form')}>
                {(() => { const I = STEP_ICON[op] || Power; return <I size={14} />; })()}{phase === 'form' ? `${labelOf(op)} ${db.name}` : 'Sending…'}</button>
            </>)}
        </div>
      </div>
    </Modal>);
}
