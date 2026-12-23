// features/servers/ServerDetail.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { useEffect, useState } from 'react';
import { actionSummary, api, runAction } from '../../lib/api';
import { SectionCard } from '../../design/components/card';
import { Bar1, EmptyState, StatusDot } from '../../design/components/core';
import { hexToRgba } from '../../design/tokens';
import { fmtNum } from '../../lib/format';
import { DataTable } from '../../design/components/DataTable';
import { AddServerFlow, AgentBadge } from '../registry/RegistryPage';

export function RunScriptCard({ c, server }) {
  const [name, setName] = useState(''); const [args, setArgs] = useState(''); const [busy, setBusy] = useState(false); const [res, setRes] = useState(null);
  const inp = { backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary };
  async function run() {
    if (!name.trim()) return;
    setBusy(true); setRes(null);
    try {
      const params = { script_name: name.trim() }; if (args.trim()) params.args = args.trim();
      const j = await runAction({ server_id: server.id, action_name: 'execute_script', parameters: params });
      setRes({ ok: j.status === 'COMPLETED', head: actionSummary(j), out: j.output });
    } catch (e) { setRes({ ok: false, head: e.message }); }
    setBusy(false);
  }
  return (
    <SectionCard c={c} title="Run an approved script">
      <div className="p-5 flex flex-col gap-3">
        <p className="text-[11px]" style={{ color: c.textTertiary }}>Runs one script from the agent's local allow-list — anything else is rejected on the server. Every run is recorded in the audit log.</p>
        <div className="flex gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="script name, e.g. health_check.py" className="text-sm px-3 py-1.5 rounded-md flex-1 mono" style={inp} />
          <input value={args} onChange={(e) => setArgs(e.target.value)} placeholder="args (optional)" className="text-sm px-3 py-1.5 rounded-md flex-1 mono" style={inp} />
          <button onClick={run} disabled={busy || !name.trim()} className="focusable text-xs px-3 py-1.5 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal, opacity: busy || !name.trim() ? 0.6 : 1 }}>{busy ? 'Running…' : 'Run'}</button>
        </div>
        {res && (<div><p className="text-xs" style={{ color: res.ok ? c.ok : c.crit }}>{res.head}</p>{res.out && <pre className="text-xs mono whitespace-pre-wrap p-3 rounded-md mt-2" style={{ backgroundColor: c.raised, color: c.textSecondary, maxHeight: 260, overflow: 'auto' }}>{res.out}</pre>}</div>)}
      </div>
    </SectionCard>
  );
}
export function ServerDetail({ server, c, canRun = false, canAdmin = false, onRegistryChanged, onNavigate }) {
  const [flow, setFlow] = useState(null);
  const [cur, setCur] = useState(null);
  const isCloud = server.connectionMethod === 'hub_direct';
  useEffect(() => { if (!server.id) return; api('/api/cur/server?id=' + server.id).then((r) => setCur(r.server)).catch(() => setCur(null)); }, [server.id, server.hostname]);
  const live = cur || null;
  const dbs = server.databases || [];

  // ---- Cloud / ATP (hub-direct) server: no agent, no OS metrics, no script run ----
  if (isCloud) {
    return (
      <div className="flex flex-col gap-5">
        <div className="rounded-lg p-5 transition-colors duration-150" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}><div className="flex items-center gap-3"><StatusDot status={live ? live.status : 'unknown'} c={c} size={10} /><h1 className="text-xl font-medium mono">{server.hostname}</h1><span className="text-xs px-2 py-0.5 rounded mono" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{server.environment}</span><span className="text-[11px] px-2 py-0.5 rounded-full" style={{ backgroundColor: hexToRgba(c.signal, 0.13), color: c.signal }}>Cloud · hub-direct</span></div><p className="text-sm mt-1" style={{ color: c.textSecondary }}>OS: <span className="mono">{server.os || '—'}</span> · Access: <span className="mono">hub → wallet (mTLS)</span> · No agent, no OS access</p></div>
        <SectionCard c={c} title="Connection">
          <div className="p-5 grid grid-cols-4 gap-6">{[['Access', 'hub → ATP via wallet (no agent)'], ['OS', server.os], ['State', live ? live.status : '—'], ['Last collected', live && live.collected_at ? live.collected_at : '—']].map(([k, v]) => (<div key={k}><p className="text-xs" style={{ color: c.textTertiary }}>{k}</p><p className="text-sm mono mt-1" style={{ wordBreak: 'break-all' }}>{v || '—'}</p></div>))}</div>
        </SectionCard>
        {live && (live.cpu_pct != null || live.mem_used_pct != null) ? (
          <SectionCard c={c} title={"Resources (collected " + (live.collected_at || '') + ")"}><div className="p-5 grid grid-cols-3 gap-6">{[{ l: 'CPU', v: live.cpu_pct }, { l: 'Memory', v: live.mem_used_pct }].filter((m) => m.v != null).map((m) => (<div key={m.l}><div className="flex items-baseline justify-between"><p className="text-xs" style={{ color: c.textTertiary }}>{m.l}</p><p className="text-sm mono">{m.v}%</p></div><div className="mt-2"><Bar1 pct={m.v} c={c} /></div></div>))}</div></SectionCard>
        ) : null}
        <SectionCard c={c} title="Databases on this server">{dbs.length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>No databases registered.</p> : (<table className="w-full text-sm"><tbody>{dbs.map((db) => (<tr key={db.id} data-cm={'db-' + db.id} className="row-hover cursor-pointer transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => onNavigate && onNavigate('db-' + db.id)} data-tip={'Open ' + db.name + ' (host)'}><td className="px-5 py-2.5 mono">{db.name}{db.dbType === 'ATP' && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: hexToRgba(c.signal, 0.15), color: c.signal }}>ATP</span>}</td><td className="px-5 py-2.5" style={{ color: c.textSecondary }}>{db.atpAlias || db.version || '—'} · {db.atpUser ? 'user ' + db.atpUser : (db.cdbMode || '—')}</td><td className="px-5 py-2.5" style={{ color: c.textSecondary }}>{db.role || '—'}</td></tr>))}</tbody></table>)}</SectionCard>
        <div className="rounded-lg p-4 text-sm transition-colors duration-150" style={{ backgroundColor: hexToRgba(c.signal, 0.07), border: `1px solid ${hexToRgba(c.signal, 0.25)}` }}><p className="text-xs font-medium" style={{ color: c.signal }}>No host telemetry for cloud databases</p><p className="mt-1" style={{ color: c.textTertiary }}>ATP databases are connected through the wallet. DBOps collects database metrics — CPU, memory and storage are reported by the database itself, not by an agent.</p></div>
      </div>
    );
  }

  // ---- Normal (agent) server ----
  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-lg p-5 transition-colors duration-150" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}><div className="flex items-center gap-3"><StatusDot status={live ? live.status : 'unknown'} c={c} size={10} /><h1 className="text-xl font-medium mono">{server.hostname}</h1><span className="text-xs px-2 py-0.5 rounded mono" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{server.environment}</span><AgentBadge c={c} agent={server.agent} /></div><p className="text-sm mt-1" style={{ color: c.textSecondary }}>IP: <span className="mono">{server.ip || '—'}</span> · OS: <span className="mono">{server.os || '—'}</span> · OCI: <span className="mono">{server.isOci ? 'yes' : 'no'}</span></p></div>
      <SectionCard c={c} title="Agent" action={canAdmin && <div className="flex gap-2"><button onClick={() => setFlow({ existing: { id: server.id, hostname: server.hostname }, rekey: false })} className="focusable text-[11px] px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary }}>Install command</button><button onClick={() => setFlow({ existing: { id: server.id, hostname: server.hostname }, rekey: true })} className="focusable text-[11px] px-3 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.textSecondary }}>Re-key</button></div>}>
        <div className="p-5 grid grid-cols-4 gap-6">{[['State', server.agentStatus === 'VERIFIED' ? 'Online' : server.agentStatus === 'OFFLINE' ? 'Offline' : 'Waiting for agent'], ['Version', server.agent && server.agent.version], ['Install path (AGENT_HOME)', server.installPath], ['Persistence', server.persistenceTier && server.persistenceTier.replace('_', ' ')], ['Reported hostname', server.agentHostname], ['IP', server.ip], ['OS', server.os]].map(([k, v]) => (<div key={k}><p className="text-xs" style={{ color: c.textTertiary }}>{k}</p><p className="text-sm mono mt-1" style={{ wordBreak: 'break-all' }}>{v || '—'}</p></div>))}</div>
      </SectionCard>
      <AddServerFlow c={c} open={!!flow} existing={flow && flow.existing} rekey={flow && flow.rekey} onClose={() => { setFlow(null); if (onRegistryChanged) onRegistryChanged(); }} onChanged={onRegistryChanged} />
      {live ? (<>
        <SectionCard c={c} title={"Resources (collected " + (live.collected_at || '') + ")"}><div className="p-5 grid grid-cols-3 gap-6">{[{ l: 'CPU', v: live.cpu_pct }, { l: 'Memory', v: live.mem_used_pct }].map((m) => (<div key={m.l}><div className="flex items-baseline justify-between"><p className="text-xs" style={{ color: c.textTertiary }}>{m.l}</p><p className="text-sm mono">{m.v}%</p></div><div className="mt-2"><Bar1 pct={m.v} c={c} /></div></div>))}</div><div className="px-5 pb-5 flex gap-8 text-sm" style={{ color: c.textSecondary }}><span>Uptime: <span className="mono" style={{ color: c.textPrimary }}>{live.uptime || '—'}</span></span></div></SectionCard>
        <SectionCard c={c} title={'Filesystems' + (live.filesystems && live.filesystems.length ? ' (' + live.filesystems.length + ' mounted partitions)' : '')}>
          {live.filesystems && live.filesystems.length ? (
            <DataTable c={c} rows={live.filesystems} rowKey={(f) => f.mount} empty="No partitions match." cols={[
              { key: 'mount', label: 'Mount point' }, { key: 'device', label: 'Device' }, { key: 'fstype', label: 'Type' },
              { key: 'size_gb', label: 'Size GB', type: 'num' }, { key: 'used_gb', label: 'Used GB', type: 'num' }, { key: 'pct', label: 'Used %', type: 'num' }]}
              renderRow={(f) => (<tr className="row-hover" style={{ borderTop: `1px solid ${c.hairline}` }}>
                <td className="px-5 py-2.5 mono">{f.mount}</td><td className="px-5 py-2.5 mono text-xs" style={{ color: c.textTertiary }}>{f.device || '—'}</td>
                <td className="px-5 py-2.5 mono text-xs" style={{ color: c.textSecondary }}>{f.fstype || '—'}</td>
                <td className="px-5 py-2.5 text-right mono">{fmtNum(f.size_gb, 1)}</td><td className="px-5 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{fmtNum(f.used_gb, 1)}</td>
                <td className="px-5 py-2.5" style={{ width: 190 }}><div className="flex items-center gap-2"><span className="mono text-xs w-10 text-right">{f.pct}%</span><Bar1 pct={f.pct} c={c} /></div></td></tr>)} />
          ) : (
            <div className="p-5 flex flex-col gap-3">{[{ m: '/', pct: live.disk_root_pct }, { m: '/u01', pct: live.disk_u01_pct }].filter((d) => d.pct != null).map((d) => (<div key={d.m}><div className="flex items-baseline justify-between"><p className="text-xs mono" style={{ color: c.textSecondary }}>{d.m}</p><p className="text-xs mono">{d.pct}%</p></div><div className="mt-1.5"><Bar1 pct={d.pct} c={c} /></div></div>))}
              <p className="text-[11px]" style={{ color: c.textTertiary }}>This agent reports only / and /u01. Update the agent (1.7.0+) to list every partition.</p></div>
          )}
        </SectionCard>
      </>) : <EmptyState c={c} title="Telemetry not yet collected" subtitle="Run the collector to populate this server's live metrics." />}
      <SectionCard c={c} title="Databases on this server">{dbs.length === 0 ? <p className="p-5 text-sm" style={{ color: c.textTertiary }}>No databases registered.</p> : (<table className="w-full text-sm"><tbody>{dbs.map((db) => (<tr key={db.id} data-cm={'db-' + db.id} className="row-hover cursor-pointer transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => onNavigate && onNavigate('db-' + db.id)} data-tip={'Open ' + db.name + ' (host)'}><td className="px-5 py-2.5 mono">{db.name}</td><td className="px-5 py-2.5" style={{ color: c.textSecondary }}>{db.version || '—'} · {db.cdbMode || '—'}</td><td className="px-5 py-2.5" style={{ color: c.textSecondary }}>{db.role || '—'}</td></tr>))}</tbody></table>)}</SectionCard>
      {canRun && <RunScriptCard c={c} server={server} />}
    </div>
  );
}
