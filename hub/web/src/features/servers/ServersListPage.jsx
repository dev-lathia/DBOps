// features/servers/ServersListPage.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { Bar1, DataAgeBadge, StatusDot } from '../../design/components/core';
import { SectionCard } from '../../design/components/card';
import { DataTable } from '../../design/components/DataTable';

export function ServersListPage({ c, servers, fleet, onNavigate }) {
  const live = {}; ((fleet && fleet.data && fleet.data.servers) || []).forEach((x) => { live[x.id] = x; });
  const diskOf = (x) => (x ? (x.disk_max != null ? x.disk_max : Math.max(x.disk_root == null ? -1 : x.disk_root, x.disk_u01 == null ? -1 : x.disk_u01)) : null);
  const rows = servers.map((s) => { const x = live[s.id]; const d = diskOf(x); return { ...s, _st: x ? (x.agent === 'OFFLINE' ? 'offline' : x.status) : 'unknown', _cpu: x ? x.cpu : null, _mem: x ? x.mem : null, _disk: d != null && d >= 0 ? d : null, _dbs: (s.databases || []).map((d2) => d2.name).join(', ') }; });
  const meter = (v) => (v == null ? <span style={{ color: c.textTertiary }}>—</span> : <div className="flex items-center gap-2"><span className="mono text-xs w-9">{v}%</span><Bar1 pct={v} c={c} /></div>);
  return (
    <SectionCard c={c} title={`All servers (${servers.length})`} action={fleet && fleet.data && fleet.data.generated_at ? <DataAgeBadge c={c} live={false} at={fleet.data.generated_at} /> : null}>
      <DataTable c={c} rows={rows} rowKey={(s) => s.id} cols={[
        { key: '_st', label: 'State' }, { key: 'hostname', label: 'Hostname' }, { key: 'ip', label: 'IP' }, { key: 'os', label: 'OS' }, { key: 'environment', label: 'Env' },
        { key: '_oci', label: 'OCI', get: (s) => (s.isOci ? 'yes' : 'no') }, { key: '_cpu', label: 'CPU', type: 'num' }, { key: '_mem', label: 'Mem', type: 'num' },
        { key: '_dbs', label: 'Databases' }]}
        renderRow={(s) => (
          <tr data-cm={`srv-${s.id}`} className="row-hover cursor-pointer transition-colors duration-150" style={{ borderTop: `1px solid ${c.hairline}` }} onClick={() => onNavigate(`srv-${s.id}`)}>
            <td className="px-5 py-3"><StatusDot status={s._st} c={c} /></td>
            <td className="px-5 py-3 mono">{s.hostname}</td>
            <td className="px-5 py-3 mono" style={{ color: c.textSecondary }}>{s.ip || '—'}</td>
            <td className="px-5 py-3" style={{ color: c.textSecondary }}>{s.os || '—'}</td>
            <td className="px-5 py-3"><span className="text-xs mono px-2 py-0.5 rounded" style={{ backgroundColor: c.raised, color: c.textSecondary }}>{s.environment}</span></td>
            <td className="px-5 py-3" style={{ color: c.textTertiary }}>{s.isOci ? 'yes' : 'no'}</td>
            <td className="px-5 py-3" style={{ width: 120 }}>{meter(s._cpu)}</td>
            <td className="px-5 py-3" style={{ width: 120 }}>{meter(s._mem)}</td>
            
            <td className="px-5 py-3 mono" style={{ color: c.textSecondary }}>{s._dbs || '—'}</td>
          </tr>)} />
    </SectionCard>
  );
}
