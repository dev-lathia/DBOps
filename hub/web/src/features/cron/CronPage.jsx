// features/cron/CronPage.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../design/components/motion';
import { useCallback, useEffect, useState } from 'react';
import { actionSummary, api, runAction } from '../../lib/api';
import { copyText } from '../../lib/exportTables';
import { Chip, ConfirmDialog, EmptyState, Modal } from '../../design/components/core';
import { hexToRgba } from '../../design/tokens';
import { fmtNum } from '../../lib/format';
import { Copy, Download, FileText, Power, PowerOff, Trash2 } from 'lucide-react';
import { useToast } from '../../design/components/toast';
import { cronHuman, cronParse } from '../../lib/cron';
import { SectionCard } from '../../design/components/card';

// critical = backups / exports / DB availability jobs: toggling or removing them needs a harder confirm
export const CRIT_PATTERN = /rman|expdp|impdp|backup|restore|archivelog|dbavail|db_avail/i;
// The script behind a cron line: shown in a modal with a header (what/where/how big), the content, and buttons below.
export function CronScriptModal({ c, server, line, onClose }) {
  const [state, setState] = useState({ loading: true, err: '', data: null }); const [idx, setIdx] = useState(0); const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true; setState({ loading: true, err: '', data: null }); setIdx(0);
    if (line) api('/api/servers/' + server.id + '/cron/script?line=' + encodeURIComponent(line)).then((d) => live && setState({ loading: false, err: '', data: d })).catch((e) => live && setState({ loading: false, err: e.message, data: null }));
    return () => { live = false; };
  }, [line, server && server.id]);
  const files = (state.data && state.data.files) || []; const f = files[idx];
  async function copy() { if (f && (await copyText(f.content))) { setCopied(true); setTimeout(() => setCopied(false), 1200); } }
  function download() { if (!f) return; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([f.content], { type: 'text/plain' })); a.download = (f.path.split('/').pop() || 'script.txt'); document.body.appendChild(a); a.click(); a.remove(); }
  const btn = { backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` };
  return (
    <Modal open={!!line} onClose={onClose} title={'Script — ' + (server ? server.hostname : '')} c={c} width={820}>
      <div className="p-5 flex flex-col gap-3">
        <p className="mono text-xs px-3 py-2 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, wordBreak: 'break-all' }}>{line}</p>
        {state.loading && <p className="text-sm py-6 text-center" style={{ color: c.textTertiary }}>Reading the script through the agent…</p>}
        {state.err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{state.err}</div>}
        {state.data && files.length === 0 && <p className="text-sm py-4" style={{ color: c.textSecondary }}>This job does not run a readable script file{(state.data.skipped || []).length ? ' — ' : '.'}{(state.data.skipped || []).map((x) => x.token + ' (' + x.reason + ')').join('; ')}</p>}
        {files.length > 1 && <div className="flex gap-1 flex-wrap">{files.map((x, i) => <Chip key={x.path} c={c} active={i === idx} onClick={() => setIdx(i)}>{x.path.split('/').pop()}</Chip>)}</div>}
        {f && (<>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs" style={{ color: c.textTertiary }}>
            <span className="mono" style={{ color: c.textPrimary, wordBreak: 'break-all' }}>{f.path}</span><span>{fmtNum(f.size, 0)} bytes</span><span>{f.lines} lines</span><span>modified {f.mtime}</span>
            {f.redacted > 0 && <span style={{ color: c.warn }}>{f.redacted} secret value{f.redacted > 1 ? 's' : ''} masked</span>}
            {f.truncated && <span style={{ color: c.warn }}>showing first 200 KB only</span>}
          </div>
          <pre className="text-xs mono p-3 rounded-md" style={{ backgroundColor: c.void, color: c.textSecondary, maxHeight: 420, overflow: 'auto', whiteSpace: 'pre', border: `1px solid ${c.hairline}` }}>{f.content.split('\n').map((l, i) => <div key={i}><span style={{ color: c.textTertiary, display: 'inline-block', width: 36, textAlign: 'right', marginRight: 12, userSelect: 'none' }}>{i + 1}</span>{l}</div>)}</pre>
        </>)}
        {state.data && (state.data.skipped || []).length > 0 && files.length > 0 && <p className="text-[11px]" style={{ color: c.textTertiary }}>Not shown: {(state.data.skipped || []).map((x) => x.token + ' (' + x.reason + ')').join('; ')}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button onClick={copy} disabled={!f} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ ...btn, opacity: f ? 1 : 0.5 }}><Copy size={12} />{copied ? 'Copied' : 'Copy'}</button>
          <button onClick={download} disabled={!f} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md" style={{ ...btn, opacity: f ? 1 : 0.5 }}><Download size={12} />Download</button>
          <button onClick={onClose} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}>Close</button>
        </div>
      </div>
    </Modal>
  );
}
export function CronPage({ c, server, canManage, tick = 0 }) {
  const [entries, setEntries] = useState([]); const [loading, setLoading] = useState(true); const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false); const [confirm, setConfirm] = useState(null); const [line, setLine] = useState(''); const [viewLine, setViewLine] = useState(null); const toast = useToast();
  const isProd = !!server && server.environment === 'PROD';
  const writable = canManage;      // same functionality in every environment; PROD asks for an extra confirmation
  const load = useCallback(async () => {
    if (!server) return;
    setErr('');
    try { const d = await api('/api/servers/' + server.id + '/cron'); setEntries(d.entries || []); }
    catch (e) { setEntries([]); setErr(e.message); }
    setLoading(false);
  }, [server && server.id]);
  useEffect(() => { setLoading(true); load(); }, [load]);
  useEffect(() => { if (tick > 0) load(); }, [tick]);   // eslint-disable-line react-hooks/exhaustive-deps
  const say = (ok, msg) => (ok ? toast.ok(msg) : toast.err(msg));

  async function run(action, job) {
    setBusy(true);
    try {
      const j = await runAction({ server_id: server.id, action_name: action, parameters: { cron_line: job.target } });
      if (j.status === 'COMPLETED') {
        const word = action === 'toggle_cron_entry' ? (job.enabled ? 'disabled' : 'enabled') : action === 'remove_cron_entry' ? 'removed' : 'added';
        say(true, `${job.fields.join(' ')} → ${word}`);
        setConfirm(null); if (action === 'add_cron_entry') setLine('');
      } else say(false, actionSummary(j));
    } catch (e) { say(false, e.message); }
    setBusy(false);
    await load();                       // always re-read the real crontab, never assume
  }

  if (!server) return <EmptyState c={c} title="Unknown server" />;
  const parsed = entries.map(cronParse);
  const jobs = parsed.filter((x) => x.kind === 'job'); const others = parsed.filter((x) => x.kind === 'other');
  const on = jobs.filter((j) => j.enabled).length;
  const human = (j) => { try { return cronHuman(j.fields); } catch (_e) { return j.fields.join(' '); } };
  const draft = line.trim() ? cronParse({ line: line.trim(), enabled: true }) : null;
  const draftOk = draft && draft.kind === 'job';
  let draftHuman = ''; if (draftOk) draftHuman = human(draft);
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };

  return (
    <div className="flex flex-col gap-4">
      {isProd && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.warn, 0.12), color: c.warn }}>PRODUCTION server. If Jenkins also manages this crontab it may overwrite changes made here — every change asks for an extra confirmation.</div>}
      {err && <div className="text-xs px-3 py-2 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}>{err}</div>}
      <SectionCard c={c} title={`Crontab (${server.hostname}) — ${jobs.length} job${jobs.length === 1 ? '' : 's'} · ${on} on · ${jobs.length - on} off`}
        action={<button onClick={() => { setLoading(true); load(); }} className="focusable flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><RefreshMark size={12} />Refresh</button>}>
        {loading ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>Loading from the agent…</p> : jobs.length === 0 ? (
          <EmptyState c={c} title="No cron jobs" subtitle={err ? 'Could not read the crontab.' : 'This host has no crontab entries.'} />
        ) : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}>{['State', 'When', 'Schedule', 'Command', ...(canManage ? ['Script'] : []), ...(writable ? ['Toggle', 'Remove'] : [])].map((h) => <th key={h} className="text-left font-normal px-5 py-2 text-xs">{h}</th>)}</tr></thead>
            <tbody>{jobs.map((j, i) => { const crit = CRIT_PATTERN.test(j.cmd); return (
              <tr key={i} className="row-hover transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}`, opacity: j.enabled ? 1 : 0.55 }}>
                <td className="px-5 py-3 whitespace-nowrap">
                  <span className="text-xs mono px-1.5 py-0.5 rounded" style={{ backgroundColor: j.enabled ? hexToRgba(c.ok, 0.12) : hexToRgba(c.textTertiary, 0.15), color: j.enabled ? c.ok : c.textTertiary }}>{j.enabled ? 'on' : 'off'}</span>
                  {crit && <span className="ml-2 text-xs mono" style={{ color: c.warn }}>critical</span>}
                </td>
                <td className="px-5 py-3" style={{ minWidth: 200 }}>{human(j)}</td>
                <td className="px-5 py-3 mono text-xs whitespace-nowrap" style={{ color: c.textTertiary }}>{j.fields.join(' ')}</td>
                <td className="px-5 py-3 mono text-xs" style={{ color: j.enabled ? c.textSecondary : c.textTertiary, wordBreak: 'break-all' }}>{j.cmd}</td>
                {canManage && (<td className="px-5 py-3"><button onClick={() => setViewLine(j.target)} data-tip="View the script this job runs" aria-label="View script" className="focusable flex items-center p-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary, border: `1px solid ${c.hairline}` }}><FileText size={14} /></button></td>)}
                {writable && (<td className="px-5 py-3"><button onClick={() => setConfirm({ action: 'toggle_cron_entry', job: j, crit })} data-tip={j.enabled ? 'Disable this job' : 'Enable this job'} aria-label={j.enabled ? 'Disable' : 'Enable'} className="focusable flex items-center p-1.5 rounded-md" style={{ backgroundColor: hexToRgba(j.enabled ? c.crit : c.ok, 0.14), color: j.enabled ? c.crit : c.ok }}>{j.enabled ? <PowerOff size={14} /> : <Power size={14} />}</button></td>)}
                {writable && (<td className="px-5 py-3"><button onClick={() => setConfirm({ action: 'remove_cron_entry', job: j, crit })} data-tip="Remove this job" aria-label="Remove" className="focusable flex items-center p-1.5 rounded-md" style={{ backgroundColor: hexToRgba(c.crit, 0.12), color: c.crit }}><Trash2 size={14} /></button></td>)}
              </tr>); })}</tbody></table></div>
        )}
        {others.length > 0 && !loading && (<div className="px-5 py-3" style={{ borderTop: `1px solid ${c.hairline}` }}><p className="text-[11px] mb-1" style={{ color: c.textTertiary }}>Other lines (environment settings, not jobs)</p>{others.map((o, i) => <p key={i} className="mono text-xs" style={{ color: c.textTertiary }}>{o.raw}</p>)}</div>)}
      </SectionCard>

      {writable && (
        <SectionCard c={c} title="Add a cron entry">
          <div className="p-5 flex flex-col gap-2">
            <div className="flex gap-2">
              <input value={line} onChange={(e) => setLine(e.target.value)} placeholder="0 2 * * * /u01/scripts/cleanup.sh" className="text-sm px-3 py-1.5 rounded-md flex-1 mono" style={inp} />
              <button disabled={!draftOk || busy} onClick={() => setConfirm({ action: 'add_cron_entry', job: draft, crit: CRIT_PATTERN.test(draft.cmd) })} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: draftOk ? 1 : 0.5 }}>Add</button>
            </div>
            <p className="text-[11px]" style={{ color: draft ? (draftOk ? c.ok : c.crit) : c.textTertiary }}>{!draft ? 'Five schedule fields followed by the command, on one line.' : draftOk ? 'Runs: ' + draftHuman : 'Not a valid cron line — need five schedule fields (or an @macro) followed by a command.'}</p>
          </div>
        </SectionCard>
      )}

      <CronScriptModal c={c} server={server} line={viewLine} onClose={() => setViewLine(null)} />
      {confirm && (() => {
        const { action, job, crit } = confirm; const verb = action === 'toggle_cron_entry' ? (job.enabled ? 'DISABLE' : 'ENABLE') : action === 'remove_cron_entry' ? 'REMOVE' : 'ADD';
        return (<ConfirmDialog c={c} open busy={busy} prod={isProd ? server.hostname : null} danger={action !== 'add_cron_entry' || crit}
          title={crit ? '⚠ Critical job' : verb.charAt(0) + verb.slice(1).toLowerCase() + ' cron job'}
          confirmLabel={verb.charAt(0) + verb.slice(1).toLowerCase()}
          message={(crit ? '⚠ This looks like a backup / RMAN / export / restore job.\n\n' : '') + job.target + '\n\n' + (crit ? `Are you sure you want to ${verb} it?` : `${verb} this job?` + (action === 'toggle_cron_entry' ? `\nNew state: ${job.enabled ? 'OFF (paused)' : 'ON (will run)'}` : ''))}
          onConfirm={() => run(action, job)} onCancel={() => setConfirm(null)} />);
      })()}
    </div>
  );
}
