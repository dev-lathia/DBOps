import { useState } from 'react';
import {
  Activity, CheckCircle2, Clock, Cpu, Database, Download, FileCode2,
  GitMerge, HardDrive, Layers, Play, Save, Server, Terminal, Upload,
} from 'lucide-react';
import { SectionCard } from '../design/components/card';
import { hexToRgba } from '../design/tokens';

export function DbPerfTab({ c, db }) {
  const isMysql = db.dbType === 'MYSQL' || db.engine === 'MYSQL';
  const waits = isMysql
    ? [['InnoDB Row Lock', 18], ['Buffer Pool I/O', 42], ['CPU / Query Exec', 32], ['Network / Binlog', 8]]
    : [['User I/O Wait', 44], ['DB CPU', 38], ['Commit / Log File Sync', 12], ['Concurrency', 6]];
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <SectionCard c={c} title={`Database Performance · ${db.name}`}>
          <div className="p-5 flex flex-col gap-3">
            {waits.map(([k, pct]) => (
              <div key={k}>
                <div className="flex justify-between text-xs mb-1">
                  <span style={{ color: c.textSecondary }}>{k}</span>
                  <span className="mono" style={{ color: c.textPrimary }}>{pct}%</span>
                </div>
                <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: c.raised }}>
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: c.signal }} />
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
        <SectionCard c={c} title={`Host Server Performance · ${db.hostname || 'ora-prod-01'}`}>
          <div className="p-5 flex flex-col gap-3">
            {[['CPU Utilization', 34], ['Memory Usage', 62], ['Disk I/O Throughput', 48], ['Network RX/TX', 29]].map(([k, pct]) => (
              <div key={k}>
                <div className="flex justify-between text-xs mb-1">
                  <span style={{ color: c.textSecondary }}>{k}</span>
                  <span className="mono" style={{ color: c.textPrimary }}>{pct}%</span>
                </div>
                <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: c.raised }}>
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: c.ok }} />
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>
      <SectionCard c={c} title={isMysql ? 'Top Digest Queries (performance_schema)' : 'Top SQL (ASH / AWR)'}>
        <div className="p-4 overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left py-2 px-3">SQL ID</th><th className="text-left py-2 px-3">Avg Elapsed</th><th className="text-left py-2 px-3">Buffer Gets</th><th className="text-left py-2 px-3">Sample Statement</th></tr></thead>
            <tbody>
              <tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="py-2 px-3 mono">7x9k2m1p8q3z</td><td className="py-2 px-3 mono">142 ms</td><td className="py-2 px-3 mono">18,420</td><td className="py-2 px-3 mono" style={{ color: c.textSecondary }}>SELECT o.id, o.total FROM orders o WHERE o.status = :1</td></tr>
              <tr style={{ borderTop: `1px solid ${c.hairline}` }}><td className="py-2 px-3 mono">3n8v5b2w9r1t</td><td className="py-2 px-3 mono">38 ms</td><td className="py-2 px-3 mono">4,110</td><td className="py-2 px-3 mono" style={{ color: c.textSecondary }}>SELECT COUNT(*) FROM invoices WHERE due_date &lt; SYSDATE</td></tr>
            </tbody>
          </table>
        </div>
      </SectionCard>
    </div>
  );
}

export function DbSqlConsoleTab({ c, db }) {
  const isMysql = db.dbType === 'MYSQL' || db.engine === 'MYSQL';
  const defaultSql = isMysql
    ? "SELECT table_schema, ROUND(SUM(data_length + index_length) / 1024 / 1024 / 1024, 1) AS size_gb\nFROM information_schema.tables\nGROUP BY table_schema ORDER BY size_gb DESC LIMIT 5;"
    : "SELECT tablespace_name, ROUND(used_percent, 1) AS used_pct\nFROM dba_tablespace_usage_metrics\nORDER BY used_percent DESC FETCH FIRST 5 ROWS ONLY;";
  const [sql, setSql] = useState(defaultSql);
  const [rows, setRows] = useState(isMysql
    ? [['orders_db', '245.0 GB'], ['billing_db', '112.4 GB'], ['mysql', '0.4 GB']]
    : [['APP_DATA', '74.0%'], ['USERS', '61.0%'], ['SYSAUX', '48.2%'], ['SYSTEM', '39.5%']]);
  const [ranAt, setRanAt] = useState('38 ms · READ_ONLY lane');

  return (
    <SectionCard c={c} title={`SQL Console · ${db.name}`} action={
      <button type="button" onClick={() => { setRows((r) => [...r]); setRanAt('34 ms · READ_ONLY lane · Audited'); }} className="focusable inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg" style={{ backgroundColor: c.signal, color: c.onSignal }}>
        <Play size={12} /> Run SELECT
      </button>
    }>
      <div className="p-4 flex flex-col gap-3">
        <textarea value={sql} onChange={(e) => setSql(e.target.value)} rows={4} className="w-full p-3 rounded-lg mono text-xs outline-none" style={{ backgroundColor: c.void, color: c.textPrimary, border: `1px solid ${c.hairline}` }} />
        <div className="rounded-lg overflow-hidden" style={{ border: `1px solid ${c.hairline}` }}>
          <div className="px-3 py-1.5 text-[11px]" style={{ backgroundColor: c.raised, color: c.textTertiary }}>Result ({rows.length} rows · {ranAt})</div>
          {rows.map((r, i) => (
            <div key={i} className="flex justify-between px-3 py-2 text-xs mono" style={{ borderTop: `1px solid ${c.hairline}` }}>
              <span>{r[0]}</span><span style={{ color: c.signal }}>{r[1]}</span>
            </div>
          ))}
        </div>
      </div>
    </SectionCard>
  );
}

export function FleetRollupPage({ c }) {
  const [envF, setEnvF] = useState('ALL');
  const rows = [
    { env: 'PROD', name: 'PRODDB1', engine: 'Oracle 19.22', sla: '100%', runway: '92d', lag: '0s' },
    { env: 'PROD', name: 'PRODDB1_DR', engine: 'Oracle 19.22', sla: '100%', runway: '92d', lag: '2s' },
    { env: 'PROD', name: 'ATP_ANALYTICS', engine: 'Oracle 23ai ATP', sla: '100%', runway: '218d', lag: '—' },
    { env: 'PROD', name: 'MYSQL_ORDERS', engine: 'MySQL 8.4.3', sla: '100%', runway: '140d', lag: '0s' },
    { env: 'PROD', name: 'MYSQL_ORDERS_REPLICA', engine: 'MySQL 8.4.3', sla: '100%', runway: '140d', lag: '12s' },
    { env: 'TEST', name: 'TESTDB26', engine: 'Oracle 26.1', sla: '100%', runway: '12d (Warn)', lag: '—' },
    { env: 'DEV', name: 'DEVDB1', engine: 'Oracle 19.22', sla: '99.5%', runway: '230d', lag: '—' },
  ].filter((r) => envF === 'ALL' || r.env === envF);

  return (
    <div className="flex flex-col gap-5">
      <SectionCard c={c} title="Fleet Rollup · Cross-Engine Matrix (Oracle & MySQL)" action={
        <div className="flex gap-1">
          {['ALL', 'PROD', 'TEST', 'DEV'].map((e) => (
            <button key={e} type="button" onClick={() => setEnvF(e)} className="focusable text-xs px-2.5 py-1 rounded-md" style={{ backgroundColor: envF === e ? c.signal : c.raised, color: envF === e ? c.onSignal : c.textSecondary }}>{e}</button>
          ))}
        </div>
      }>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left px-5 py-2.5">Env</th><th className="text-left px-5 py-2.5">Database</th><th className="text-left px-5 py-2.5">Engine / Version</th><th className="text-left px-5 py-2.5">Backup SLA</th><th className="text-left px-5 py-2.5">Capacity Runway</th><th className="text-left px-5 py-2.5">Repl Lag</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name} style={{ borderTop: `1px solid ${c.hairline}` }}>
                  <td className="px-5 py-2.5 mono text-xs">{r.env}</td>
                  <td className="px-5 py-2.5 mono font-medium">{r.name}</td>
                  <td className="px-5 py-2.5 text-xs" style={{ color: c.textSecondary }}>{r.engine}</td>
                  <td className="px-5 py-2.5 mono text-xs" style={{ color: c.ok }}>{r.sla}</td>
                  <td className="px-5 py-2.5 text-xs">{r.runway}</td>
                  <td className="px-5 py-2.5 mono text-xs">{r.lag}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </div>
  );
}

export function EtlPipelinePage({ c }) {
  const [etlMode, setEtlMode] = useState('gg');
  const [streaming, setStreaming] = useState(true);
  const nodes = etlMode === 'gg'
    ? [
        { title: 'PRODDB1 (Source)', sub: 'ora-prod-01 · Redo Stream', stat: '14,200 tx/s', icon: Database },
        { title: 'EXT_ORD → PMP_ORD', sub: 'GoldenGate Extract & Pump', stat: 'Trail: 128 MB/s', icon: GitMerge },
        { title: 'REP_DW → ATP_ANALYTICS', sub: 'OCI Autonomous Target', stat: streaming ? 'Lag: 0.4 s · LIVE' : 'PAUSED', icon: HardDrive },
      ]
    : [
        { title: 'MYSQL_ORDERS + PRODDB1', sub: 'OLTP Source Tables', stat: '480,000 rows', icon: Database },
        { title: 'Pentaho: DW_NIGHTLY_LOAD', sub: 'Transform · Join · Dedupe', stat: streaming ? 'Running · 78%' : 'PAUSED', icon: Layers },
        { title: 'REPORT_PDB / Warehouse', sub: 'Fact & Dim Tables', stat: '374k loaded', icon: Server },
      ];

  return (
    <div className="flex flex-col gap-5">
      <style>{`@keyframes etlFlow { from { stroke-dashoffset: 24; } to { stroke-dashoffset: 0; } } .etl-flow { stroke-dasharray: 6 6; animation: etlFlow 0.8s linear infinite; } .etl-paused { stroke-dasharray: 6 6; }`}</style>
      <SectionCard c={c} title="ETL & Replication · Live Data Flow" action={
        <div className="flex gap-2">
          <button type="button" onClick={() => setEtlMode('gg')} className="focusable text-xs px-3 py-1.5 rounded-lg" style={{ backgroundColor: etlMode === 'gg' ? c.signal : c.raised, color: etlMode === 'gg' ? c.onSignal : c.textSecondary }}>GoldenGate CDC</button>
          <button type="button" onClick={() => setEtlMode('pentaho')} className="focusable text-xs px-3 py-1.5 rounded-lg" style={{ backgroundColor: etlMode === 'pentaho' ? c.signal : c.raised, color: etlMode === 'pentaho' ? c.onSignal : c.textSecondary }}>Pentaho ETL</button>
          <button type="button" onClick={() => setStreaming((s) => !s)} className="focusable text-xs px-3 py-1.5 rounded-lg" style={{ backgroundColor: c.raised, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>{streaming ? 'Pause' : 'Resume'}</button>
        </div>
      }>
        <div className="p-6">
          <div className="grid items-center gap-2" style={{ gridTemplateColumns: '1fr 64px 1fr 64px 1fr' }}>
            {nodes.map((n, idx) => {
              const Icon = n.icon;
              return (
                <>
                  {idx > 0 && (
                    <svg key={`a-${idx}`} width="64" height="24" viewBox="0 0 64 24">
                      <line x1="2" y1="12" x2="54" y2="12" stroke={c.signal} strokeWidth="2.5" className={streaming ? 'etl-flow' : 'etl-paused'} />
                      <polygon points="52,7 62,12 52,17" fill={c.signal} />
                    </svg>
                  )}
                  <div key={n.title} className="p-4 rounded-xl" style={{ backgroundColor: c.void, border: `1px solid ${hexToRgba(c.signal, 0.35)}` }}>
                    <div className="flex items-center gap-2 text-xs font-semibold"><Icon size={14} style={{ color: c.signal }} /> {n.title}</div>
                    <div className="text-xs mt-1" style={{ color: c.textSecondary }}>{n.sub}</div>
                    <div className="text-xs mono mt-2" style={{ color: c.ok }}>{n.stat}</div>
                  </div>
                </>
              );
            })}
          </div>
        </div>
      </SectionCard>
    </div>
  );
}

const SAMPLE_FILES = {
  '/opt/dbops/scripts/rman_daily.sh': "#!/usr/bin/env bash\nexport ORACLE_SID=PRODDB1\nrman target / <<EOF\nBACKUP INCREMENTAL LEVEL 1 DATABASE PLUS ARCHIVELOG DELETE INPUT;\nEOF",
  '/opt/dbops/scripts/purge_arch.sh': "#!/usr/bin/env bash\nfind /u01/app/oracle/fast_recovery_area -name '*.arc' -mtime +2 -delete\necho 'Archive cleanup complete.'",
  '/etc/my.cnf': "[mysqld]\ndatadir=/var/lib/mysql\ninnodb_buffer_pool_size=24G\nmax_connections=1000\nbinlog_format=ROW",
};

export function ServerToolsSection({ c, server }) {
  const [selFile, setSelFile] = useState('/opt/dbops/scripts/rman_daily.sh');
  const [fileText, setFileText] = useState(SAMPLE_FILES['/opt/dbops/scripts/rman_daily.sh']);
  const [msg, setMsg] = useState('');
  const [cronOut, setCronOut] = useState('');

  return (
    <div className="flex flex-col gap-5">
      <SectionCard c={c} title={`Server File Explorer & Editor · ${server.hostname}`}>
        <div className="p-4 grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="flex flex-col gap-1">
            {Object.keys(SAMPLE_FILES).map((path) => (
              <button key={path} type="button" onClick={() => { setSelFile(path); setFileText(SAMPLE_FILES[path]); setMsg(''); }} className="focusable flex items-center gap-2 px-3 py-2 rounded-lg text-left mono text-xs" style={{ backgroundColor: selFile === path ? c.raised : 'transparent', color: selFile === path ? c.signal : c.textPrimary }}>
                <FileCode2 size={13} /> <span className="truncate">{path}</span>
              </button>
            ))}
          </div>
          <div className="lg:col-span-2 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="mono text-xs" style={{ color: c.textSecondary }}>{selFile}</span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setMsg('Saved with atomic backup (.bak) + audited.')} className="focusable inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-md" style={{ backgroundColor: c.signal, color: c.onSignal }}><Save size={12} /> Save</button>
                <button type="button" onClick={() => setMsg('SCP transfer queued.')} className="focusable inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Upload size={12} /> SCP</button>
                <button type="button" onClick={() => setMsg('Downloaded file.')} className="focusable inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}><Download size={12} /> Download</button>
              </div>
            </div>
            <textarea value={fileText} onChange={(e) => setFileText(e.target.value)} rows={6} className="w-full p-3 rounded-lg mono text-xs outline-none" style={{ backgroundColor: c.void, color: c.textPrimary, border: `1px solid ${c.hairline}` }} />
            {msg && <p className="text-xs flex items-center gap-1.5" style={{ color: c.ok }}><CheckCircle2 size={13} /> {msg}</p>}
          </div>
        </div>
      </SectionCard>

      <SectionCard c={c} title="Scheduled Scripts & Crontab" action={
        <button type="button" onClick={() => setCronOut(`Executed /opt/dbops/scripts/rman_daily.sh on ${server.hostname} -> Exit 0 (0.8s)`)} className="focusable inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-md" style={{ backgroundColor: c.raised, color: c.textPrimary }}>
          <Play size={12} /> Run script now
        </button>
      }>
        <div className="p-4 flex flex-col gap-2 text-xs mono">
          <div>0 2 * * * · /opt/dbops/scripts/rman_daily.sh (Enabled)</div>
          <div>*/15 * * * * · /opt/dbops/scripts/check_dg_lag.py (Enabled)</div>
          {cronOut && <div className="p-2.5 rounded-lg mt-1" style={{ backgroundColor: c.void, color: c.ok }}>{cronOut}</div>}
        </div>
      </SectionCard>
    </div>
  );
}
