// features/database/states.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
// Cards shown instead of live data: a mounted standby, or a database the view cannot read.
import { SectionCard } from '../../design/components/card';
import { StatusDot } from '../../design/components/core';

// ===========================================================================
// Batch 26c — calm states. A database that cannot answer a read for an EXPECTED reason (mounted standby, no monitoring credential on the host)
// shows a note + what to do, never a red per-tab error. A MOUNTED physical standby is a healthy, first-class state.
// ===========================================================================
export const MOUNTED_MATRIX = [
  { tab: 'Data Guard', ok: true, why: 'Fixed views (V$DATAGUARD_STATS, V$MANAGED_STANDBY, V$ARCHIVED_LOG) work while mounted — lags, gap and MRP are live.' },
  { tab: 'Instance', ok: true, why: 'V$INSTANCE / V$PARAMETER / V$SGA* are fixed views.' },
  { tab: 'Parameters', ok: true, why: 'V$PARAMETER is a fixed view.' },
  { tab: 'Health, Tablespaces, Objects, Users', ok: false, why: 'They read DBA_* dictionary views, which need an open database.' },
  { tab: 'Sessions', ok: false, why: 'The monitoring account cannot log in to a mounted database.' },
  { tab: 'Downtime, Alert-log history, Privileges, Backups log', ok: false, why: 'They read the DBA\'s log tables (user tables) — readable only when open.' },
  { tab: 'Archivelog, Redo', ok: false, why: 'Read through the monitoring account, which cannot log in while mounted.' },
];
export function StandbyMountedCard({ c, info }) {
  return (
    <div className="flex flex-col gap-5">
      <SectionCard c={c} title="Standby — MOUNTED (recovering)">
        <div className="p-5">
          <div className="flex items-center gap-3"><StatusDot status="ok" c={c} size={10} /><p className="text-sm">This physical standby is mounted and applying redo. That is its normal state — <span style={{ color: c.textPrimary }}>it should not be opened</span>.</p></div>
          <p className="text-xs mt-3" style={{ color: c.textTertiary }}>Live open-mode views are unavailable by design; the Data Guard tab shows lag, gap and managed recovery from fixed views. {info && info.uptime ? 'Up ' + info.uptime + '.' : ''}</p>
        </div>
      </SectionCard>
      <SectionCard c={c} title="What is available while mounted">
        <table className="w-full text-sm"><tbody>{MOUNTED_MATRIX.map((m) => (
          <tr key={m.tab} style={{ borderTop: `1px solid ${c.hairline}` }}>
            <td className="px-5 py-2.5" style={{ width: 28 }}><StatusDot status={m.ok ? 'ok' : 'unknown'} c={c} size={7} /></td>
            <td className="py-2.5 pr-4 mono text-xs" style={{ whiteSpace: 'nowrap', color: m.ok ? c.textPrimary : c.textSecondary }}>{m.tab}</td>
            <td className="py-2.5 pr-5 text-xs" style={{ color: c.textTertiary }}>{m.why}</td>
          </tr>))}</tbody></table>
      </SectionCard>
    </div>
  );
}
export function UnavailableCard({ c, u, tabLabel, onRetry }) {
  const gap = u && u.state === 'no_credential';
  return (
    <SectionCard c={c} title={gap ? 'Monitoring credential needed' : (tabLabel ? tabLabel + ' is not available right now' : 'Not available right now')} action={onRetry ? <button onClick={onRetry} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}>Retry</button> : null}>
      <div className="p-5 flex items-start gap-3"><StatusDot status={gap ? 'warn' : 'unknown'} c={c} size={9} /><div><p className="text-sm">{(u && u.message) || 'This view cannot be read right now.'}</p><p className="text-[11px] mt-1.5" style={{ color: c.textTertiary }}>{gap ? 'This is a configuration gap on the host, not a fault in the database.' : 'This is an expected state, not an error. It clears by itself when the database is open.'}</p></div></div>
    </SectionCard>
  );
}
