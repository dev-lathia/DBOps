import { useState } from 'react';
import {
  Activity, ArrowRight, CheckCircle2, Clock, Code2, Cpu, Database, Download,
  FileCode2, Folder, FolderOpen, GitMerge, HardDrive, Layers, Play, Save,
  Server, Terminal, Upload, X,
} from 'lucide-react';

export function useDemoTheme() {
  let pref = 'dark';
  try { pref = localStorage.getItem('dbops_theme_override') || 'light'; } catch {}
  const light = pref === 'light' || (pref === 'system' && typeof window !== 'undefined' && !window.matchMedia('(prefers-color-scheme: dark)').matches);
  return light
    ? {
        light: true, bg: '#FFFFFF', surface: '#F6F7F5', raised: '#ECEEE9', border: '#D7DBD2',
        text: '#14181E', sub: '#4E5761', muted: '#737D87', accent: '#3F7D00',
        accentBg: 'rgba(63, 125, 0, 0.10)', accentBorder: 'rgba(63, 125, 0, 0.30)',
        ok: '#0D9488', warn: '#D97706', codeBg: '#161B22', codeText: '#B8F24A',
      }
    : {
        light: false, bg: '#11161C', surface: '#161C24', raised: 'rgba(255,255,255,0.05)', border: 'rgba(255,255,255,0.10)',
        text: '#ECEFF2', sub: '#A3ABB4', muted: '#6B747E', accent: '#B8F24A',
        accentBg: 'rgba(184, 242, 74, 0.12)', accentBorder: 'rgba(184, 242, 74, 0.35)',
        ok: '#2DD4BF', warn: '#F5B53D', codeBg: '#0B0E13', codeText: '#B8F24A',
      };
}

const TABS = [
  { id: 'perf', label: 'Performance', icon: Activity },
  { id: 'fleet', label: 'Fleet Rollup', icon: Layers },
  { id: 'files', label: 'Server Files & Editor', icon: FolderOpen },
  { id: 'sql', label: 'SQL Console', icon: Terminal },
  { id: 'scripts', label: 'Scripts & Crontab', icon: Clock },
  { id: 'etl', label: 'ETL & GoldenGate', icon: GitMerge },
];

const SAMPLE_FILES = {
  '/opt/dbops/scripts/rman_daily.sh': "#!/usr/bin/env bash\n# Nightly RMAN incremental backup\nexport ORACLE_SID=PRODDB1\nrman target / <<EOF\nBACKUP INCREMENTAL LEVEL 1 DATABASE PLUS ARCHIVELOG DELETE INPUT;\nEOF",
  '/opt/dbops/scripts/purge_arch.sh': "#!/usr/bin/env bash\n# Prune applied archivelogs older than 48h\nfind /u01/app/oracle/fast_recovery_area -name '*.arc' -mtime +2 -delete\necho 'Archive cleanup complete.'",
  '/etc/my.cnf': "[mysqld]\ndatadir=/var/lib/mysql\ninnodb_buffer_pool_size=24G\nmax_connections=1000\nbinlog_format=ROW\nsync_binlog=1",
};

const CRON_INIT = [
  { id: 1, expr: '0 2 * * *', host: 'ora-prod-01', script: '/opt/dbops/scripts/rman_daily.sh', last: 'OK · 14m', enabled: true },
  { id: 2, expr: '*/15 * * * *', host: 'ora-prod-01', script: '/opt/dbops/scripts/check_dg_lag.py', last: 'OK · 2s', enabled: true },
  { id: 3, expr: '0 4 * * 0', host: 'mysql-prod-01', script: '/opt/dbops/scripts/mysql_xtrabackup.sh', last: 'OK · 8m', enabled: true },
];

export function RoadmapPreviewModal({ open, onClose }) {
  const [tab, setTab] = useState('etl');
  const t = useDemoTheme();

  // Interactive states for preview workspaces
  const [envFilter, setEnvFilter] = useState('ALL');
  const [selFile, setSelFile] = useState('/opt/dbops/scripts/rman_daily.sh');
  const [fileText, setFileText] = useState(SAMPLE_FILES['/opt/dbops/scripts/rman_daily.sh']);
  const [fileMsg, setFileMsg] = useState('');
  const [sqlTarget, setSqlTarget] = useState('@PRODDB1 (Oracle 19c)');
  const [sqlQuery, setSqlQuery] = useState("SELECT tablespace_name, ROUND(used_percent, 1) AS used_pct\nFROM dba_tablespace_usage_metrics\nORDER BY used_percent DESC FETCH FIRST 4 ROWS ONLY;");
  const [sqlRows, setSqlRows] = useState([
    ['APP_DATA', '74.0%'], ['USERS', '61.0%'], ['SYSAUX', '48.2%'], ['SYSTEM', '39.5%'],
  ]);
  const [crons, setCrons] = useState(CRON_INIT);
  const [cronOut, setCronOut] = useState('');
  const [etlMode, setEtlMode] = useState('gg');
  const [streaming, setStreaming] = useState(true);

  if (!open) return null;

  const fleetRows = [
    { env: 'PROD', name: 'PRODDB1', engine: 'Oracle 19.22', sla: '100%', runway: '92d', lag: '0s' },
    { env: 'PROD', name: 'MYSQL_ORDERS', engine: 'MySQL 8.4.3', sla: '100%', runway: '140d', lag: '12s' },
    { env: 'TEST', name: 'TESTDB26', engine: 'Oracle 26.1', sla: '100%', runway: '12d (Warn)', lag: '—' },
    { env: 'DEV', name: 'DEVDB1', engine: 'Oracle 19.22', sla: '99.5%', runway: '230d', lag: '—' },
  ].filter((r) => envFilter === 'ALL' || r.env === envFilter);

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 120, background: 'rgba(0,0,0,0.58)', backdropFilter: 'blur(5px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: "'Geist', 'Inter', system-ui, sans-serif" }}>
      <style>{`
        @keyframes etlFlow { from { stroke-dashoffset: 24; } to { stroke-dashoffset: 0; } }
        .etl-flow { stroke-dasharray: 6 6; animation: etlFlow 0.8s linear infinite; }
        .etl-paused { stroke-dasharray: 6 6; animation: none; }
      `}</style>
      <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 920, borderRadius: 16, background: t.bg, border: `1px solid ${t.border}`, boxShadow: '0 24px 64px rgba(0,0,0,0.4)', color: t.text, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: `1px solid ${t.border}` }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 15, fontWeight: 600 }}>Upcoming Capabilities — Interactive Preview</span>
              <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 999, background: t.accentBg, color: t.accent, fontWeight: 600 }}>DBOps 3.8 – 5.0</span>
            </div>
            <div style={{ fontSize: 12, color: t.sub, marginTop: 2 }}>Interactive design previews for Performance, Fleet, Server Files, SQL Console, Scripts, and Live ETL</div>
          </div>
          <button type="button" onClick={onClose} style={{ background: 'transparent', border: 0, color: t.sub, cursor: 'pointer', padding: 4 }}><X size={16} /></button>
        </div>

        <div style={{ display: 'flex', gap: 6, padding: '10px 18px', borderBottom: `1px solid ${t.border}`, flexWrap: 'wrap', background: t.surface }}>
          {TABS.map((x) => {
            const Icon = x.icon;
            const on = tab === x.id;
            return (
              <button key={x.id} type="button" onClick={() => setTab(x.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 11px', borderRadius: 8, fontSize: 12, fontWeight: on ? 600 : 500, cursor: 'pointer', background: on ? t.accentBg : 'transparent', border: `1px solid ${on ? t.accentBorder : 'transparent'}`, color: on ? t.accent : t.sub }}>
                <Icon size={13} /> {x.label}
              </button>
            );
          })}
        </div>

        <div style={{ padding: 18, maxHeight: 440, overflowY: 'auto', fontSize: 13 }}>
          {tab === 'perf' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              <div style={{ padding: 14, borderRadius: 12, background: t.surface, border: `1px solid ${t.border}` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, marginBottom: 10 }}><Server size={14} style={{ color: t.accent }} /> Server Performance (`ora-prod-01`)</div>
                {[['CPU Utilization', 34], ['Memory Usage', 62], ['Disk I/O Throughput', 48], ['Network RX/TX', 29]].map(([k, pct]) => (
                  <div key={k} style={{ marginBottom: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 3 }}><span>{k}</span><span style={{ fontFamily: 'monospace' }}>{pct}%</span></div>
                    <div style={{ height: 6, borderRadius: 99, background: t.raised, overflow: 'hidden' }}><div style={{ width: `${pct}%`, height: '100%', background: t.accent, borderRadius: 99 }} /></div>
                  </div>
                ))}
              </div>
              <div style={{ padding: 14, borderRadius: 12, background: t.surface, border: `1px solid ${t.border}` }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, marginBottom: 10 }}><Cpu size={14} style={{ color: t.ok }} /> Database Performance (`PRODDB1` ASH/AWR)</div>
                {[['User I/O Wait', 44], ['DB CPU', 38], ['Commit / Log File Sync', 12], ['Concurrency', 6]].map(([k, pct]) => (
                  <div key={k} style={{ marginBottom: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 3 }}><span>{k}</span><span style={{ fontFamily: 'monospace' }}>{pct}%</span></div>
                    <div style={{ height: 6, borderRadius: 99, background: t.raised, overflow: 'hidden' }}><div style={{ width: `${pct}%`, height: '100%', background: t.ok, borderRadius: 99 }} /></div>
                  </div>
                ))}
                <div style={{ fontSize: 11, color: t.sub, marginTop: 8 }}>Top SQL: <span style={{ fontFamily: 'monospace', color: t.text }}>7x9k2m1p8q3z</span> · 142 ms avg · 99.4% Buffer Hit</div>
              </div>
            </div>
          )}

          {tab === 'fleet' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ fontWeight: 600 }}>Cross-Engine Fleet Rollup (Oracle + MySQL)</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  {['ALL', 'PROD', 'TEST', 'DEV'].map((e) => (
                    <button key={e} type="button" onClick={() => setEnvFilter(e)} style={{ padding: '4px 10px', borderRadius: 6, fontSize: 11, cursor: 'pointer', background: envFilter === e ? t.accentBg : t.surface, border: `1px solid ${envFilter === e ? t.accentBorder : t.border}`, color: envFilter === e ? t.accent : t.sub }}>{e}</button>
                  ))}
                </div>
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, background: t.surface, borderRadius: 10, overflow: 'hidden' }}>
                <thead><tr style={{ textAlign: 'left', color: t.muted, borderBottom: `1px solid ${t.border}` }}><th style={{ padding: '8px 12px' }}>Env</th><th style={{ padding: '8px 12px' }}>Database</th><th style={{ padding: '8px 12px' }}>Engine / RU</th><th style={{ padding: '8px 12px' }}>Backup SLA</th><th style={{ padding: '8px 12px' }}>Runway</th><th style={{ padding: '8px 12px' }}>Repl Lag</th></tr></thead>
                <tbody>
                  {fleetRows.map((r) => (
                    <tr key={r.name} style={{ borderTop: `1px solid ${t.border}` }}>
                      <td style={{ padding: '8px 12px', fontFamily: 'monospace' }}>{r.env}</td>
                      <td style={{ padding: '8px 12px', fontFamily: 'monospace', fontWeight: 600 }}>{r.name}</td>
                      <td style={{ padding: '8px 12px' }}>{r.engine}</td>
                      <td style={{ padding: '8px 12px', color: t.ok }}>{r.sla}</td>
                      <td style={{ padding: '8px 12px' }}>{r.runway}</td>
                      <td style={{ padding: '8px 12px', fontFamily: 'monospace' }}>{r.lag}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'files' && (
            <div style={{ display: 'grid', gridTemplateColumns: '240px 1fr', gap: 12 }}>
              <div style={{ padding: 10, borderRadius: 10, background: t.surface, border: `1px solid ${t.border}`, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ fontSize: 11, color: t.muted, marginBottom: 4 }}>ora-prod-01 · Scoped Root</div>
                {Object.keys(SAMPLE_FILES).map((path) => (
                  <button key={path} type="button" onClick={() => { setSelFile(path); setFileText(SAMPLE_FILES[path]); setFileMsg(''); }} style={{ textAlign: 'left', display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', borderRadius: 7, fontSize: 11, fontFamily: 'monospace', cursor: 'pointer', background: selFile === path ? t.accentBg : 'transparent', border: `1px solid ${selFile === path ? t.accentBorder : 'transparent'}`, color: selFile === path ? t.accent : t.text }}>
                    <FileCode2 size={13} style={{ flexShrink: 0 }} /> <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{path.split('/').pop()}</span>
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                  <span style={{ fontFamily: 'monospace', fontSize: 11.5, color: t.sub }}>{selFile}</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" onClick={() => setFileMsg('Saved with atomic backup (.bak) + audited.')} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', borderRadius: 7, fontSize: 11, fontWeight: 600, background: t.accentBg, border: `1px solid ${t.accentBorder}`, color: t.accent, cursor: 'pointer' }}><Save size={12} /> Save</button>
                    <button type="button" onClick={() => setFileMsg('SCP transfer queued to ora-prod-02.')} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', borderRadius: 7, fontSize: 11, background: t.surface, border: `1px solid ${t.border}`, color: t.text, cursor: 'pointer' }}><Upload size={12} /> SCP</button>
                    <button type="button" onClick={() => setFileMsg('Downloaded file locally.')} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', borderRadius: 7, fontSize: 11, background: t.surface, border: `1px solid ${t.border}`, color: t.text, cursor: 'pointer' }}><Download size={12} /> Download</button>
                  </div>
                </div>
                <textarea value={fileText} onChange={(e) => setFileText(e.target.value)} rows={8} style={{ width: '100%', padding: 10, borderRadius: 10, background: t.codeBg, color: t.codeText, border: `1px solid ${t.border}`, fontFamily: 'monospace', fontSize: 11.5, outline: 'none', resize: 'vertical' }} />
                {fileMsg && <div style={{ fontSize: 11.5, color: t.ok, display: 'flex', alignItems: 'center', gap: 5 }}><CheckCircle2 size={13} /> {fileMsg}</div>}
              </div>
            </div>
          )}

          {tab === 'sql' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  {['@PRODDB1 (Oracle 19c)', '@MYSQL_ORDERS (MySQL 8.4)'].map((tg) => (
                    <button key={tg} type="button" onClick={() => { setSqlTarget(tg); if (tg.includes('MySQL')) { setSqlQuery("SELECT table_schema, ROUND(SUM(data_length+index_length)/1024/1024/1024, 1) AS gb\nFROM information_schema.tables GROUP BY table_schema ORDER BY gb DESC LIMIT 4;"); setSqlRows([['orders_db', '245.0 GB'], ['billing_db', '112.4 GB'], ['mysql', '0.4 GB']]); } else { setSqlQuery("SELECT tablespace_name, ROUND(used_percent, 1) AS used_pct\nFROM dba_tablespace_usage_metrics ORDER BY used_percent DESC FETCH FIRST 4 ROWS ONLY;"); setSqlRows([['APP_DATA', '74.0%'], ['USERS', '61.0%'], ['SYSAUX', '48.2%'], ['SYSTEM', '39.5%']]); } }} style={{ padding: '4px 10px', borderRadius: 7, fontSize: 11.5, fontFamily: 'monospace', cursor: 'pointer', background: sqlTarget === tg ? t.accentBg : t.surface, border: `1px solid ${sqlTarget === tg ? t.accentBorder : t.border}`, color: sqlTarget === tg ? t.accent : t.sub }}>{tg}</button>
                  ))}
                </div>
                <button type="button" onClick={() => setSqlRows((r) => [...r])} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 12px', borderRadius: 8, background: t.accent, color: t.light ? '#fff' : '#0B0D10', border: 0, fontSize: 11.5, fontWeight: 600, cursor: 'pointer' }}><Play size={12} /> Run SELECT (Audited)</button>
              </div>
              <textarea value={sqlQuery} onChange={(e) => setSqlQuery(e.target.value)} rows={4} style={{ width: '100%', padding: 10, borderRadius: 10, background: t.codeBg, color: t.codeText, border: `1px solid ${t.border}`, fontFamily: 'monospace', fontSize: 12, outline: 'none' }} />
              <div style={{ borderRadius: 10, border: `1px solid ${t.border}`, background: t.surface, overflow: 'hidden' }}>
                <div style={{ padding: '6px 12px', fontSize: 11, color: t.muted, borderBottom: `1px solid ${t.border}` }}>Result ({sqlRows.length} rows · 38 ms · READ_ONLY lane)</div>
                {sqlRows.map((r, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 12px', fontSize: 12, fontFamily: 'monospace', borderTop: i ? `1px solid ${t.border}` : 'none' }}>
                    <span>{r[0]}</span><span style={{ color: t.accent }}>{r[1]}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'scripts' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {crons.map((cr) => (
                <div key={cr.id} style={{ padding: 12, borderRadius: 10, background: t.surface, border: `1px solid ${t.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ fontFamily: 'monospace', fontWeight: 600, fontSize: 12.5 }}>{cr.expr} · {cr.script}</div>
                    <div style={{ fontSize: 11, color: t.muted, marginTop: 2 }}>Host: {cr.host} · Last run: {cr.last}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" onClick={() => setCrons((cs) => cs.map((x) => x.id === cr.id ? { ...x, enabled: !x.enabled } : x))} style={{ padding: '4px 10px', borderRadius: 7, fontSize: 11, cursor: 'pointer', background: cr.enabled ? t.accentBg : t.raised, border: `1px solid ${cr.enabled ? t.accentBorder : t.border}`, color: cr.enabled ? t.accent : t.sub }}>{cr.enabled ? 'Enabled' : 'Paused'}</button>
                    <button type="button" onClick={() => setCronOut(`Executed ${cr.script} on ${cr.host} -> Exit 0 (0.8s)`)} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 10px', borderRadius: 7, fontSize: 11, cursor: 'pointer', background: t.bg, border: `1px solid ${t.border}`, color: t.text }}><Play size={11} /> Run now</button>
                  </div>
                </div>
              ))}
              {cronOut && <div style={{ padding: 10, borderRadius: 8, background: t.codeBg, color: t.codeText, fontFamily: 'monospace', fontSize: 11.5 }}>{cronOut}</div>}
            </div>
          )}

          {tab === 'etl' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" onClick={() => setEtlMode('gg')} style={{ padding: '5px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer', background: etlMode === 'gg' ? t.accentBg : t.surface, border: `1px solid ${etlMode === 'gg' ? t.accentBorder : t.border}`, color: etlMode === 'gg' ? t.accent : t.sub }}>Oracle GoldenGate (Live CDC)</button>
                  <button type="button" onClick={() => setEtlMode('pentaho')} style={{ padding: '5px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer', background: etlMode === 'pentaho' ? t.accentBg : t.surface, border: `1px solid ${etlMode === 'pentaho' ? t.accentBorder : t.border}`, color: etlMode === 'pentaho' ? t.accent : t.sub }}>Pentaho Data Integration (ETL)</button>
                </div>
                <button type="button" onClick={() => setStreaming((s) => !s)} style={{ padding: '5px 12px', borderRadius: 8, fontSize: 11.5, cursor: 'pointer', background: t.surface, border: `1px solid ${t.border}`, color: t.text }}>{streaming ? 'Pause Stream' : 'Resume Stream'}</button>
              </div>

              {/* Animated Visual Pipeline */}
              <div style={{ padding: 18, borderRadius: 12, background: t.surface, border: `1px solid ${t.border}` }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 60px 1fr 60px 1fr', alignItems: 'center', gap: 6 }}>
                  {(etlMode === 'gg'
                    ? [
                        { title: 'PRODDB1 (Source)', sub: 'ora-prod-01 · Redo Stream', stat: '14,200 tx/s', icon: Database },
                        { title: 'EXT_ORD → PMP_ORD', sub: 'GoldenGate Extract & Pump', stat: 'Trail: 128 MB/s', icon: GitMerge },
                        { title: 'REP_DW → ATP_ANALYTICS', sub: 'OCI Autonomous Target', stat: streaming ? 'Lag: 0.4 s · LIVE' : 'PAUSED', icon: HardDrive },
                      ]
                    : [
                        { title: 'MYSQL_ORDERS + PRODDB1', sub: 'OLTP Source Tables', stat: '480,000 rows', icon: Database },
                        { title: 'Pentaho: DW_NIGHTLY_LOAD', sub: 'Transform · Join · Dedupe', stat: streaming ? 'Running · 78%' : 'PAUSED', icon: Layers },
                        { title: 'REPORT_PDB / Warehouse', sub: 'Fact & Dim Tables', stat: '374k loaded', icon: Server },
                      ]
                  ).map((node, idx) => {
                    const Icon = node.icon;
                    return (
                      <>
                        {idx > 0 && (
                          <svg key={`arr-${idx}`} width="60" height="24" viewBox="0 0 60 24">
                            <line x1="2" y1="12" x2="50" y2="12" stroke={t.accent} strokeWidth="2.5" className={streaming ? 'etl-flow' : 'etl-paused'} />
                            <polygon points="48,7 58,12 48,17" fill={t.accent} />
                          </svg>
                        )}
                        <div key={node.title} style={{ padding: 12, borderRadius: 10, background: t.bg, border: `1px solid ${t.accentBorder}` }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}><Icon size={14} style={{ color: t.accent }} /> {node.title}</div>
                          <div style={{ fontSize: 11, color: t.sub, marginTop: 4 }}>{node.sub}</div>
                          <div style={{ fontSize: 11, fontFamily: 'monospace', color: t.ok, marginTop: 6 }}>{node.stat}</div>
                        </div>
                      </>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
