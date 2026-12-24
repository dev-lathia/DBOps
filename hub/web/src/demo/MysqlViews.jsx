import { SectionCard } from '../design/components/card';
import { KpiTile, ToneChip } from '../design/components/core';

export function MysqlTabView({ c, db, tab }) {
  const isRep = db.role === 'REPLICA';

  if (tab === 'health') {
    return (
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiTile c={c} label="InnoDB Buffer Hit" value="99.4%" sub="24 GB pool allocated" tone="ok" />
          <KpiTile c={c} label="Threads Running" value={isRep ? '14' : '38'} sub={`of ${isRep ? 42 : 128} connected`} />
          <KpiTile c={c} label="Slow Queries / hr" value="3" sub="long_query_time = 1.0s" tone="warn" />
          <KpiTile c={c} label="GTID / Binlog" value="ON" sub="binlog_format = ROW" tone="ok" />
        </div>
        <SectionCard c={c} title={`InnoDB Engine Health · ${db.name}`}>
          <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="flex justify-between py-1.5" style={{ borderBottom: `1px solid ${c.hairline}` }}><span style={{ color: c.textTertiary }}>Buffer Pool Dirty Pages</span><span className="mono">4.2%</span></div>
            <div className="flex justify-between py-1.5" style={{ borderBottom: `1px solid ${c.hairline}` }}><span style={{ color: c.textTertiary }}>InnoDB Row Lock Waits</span><span className="mono">0 / sec</span></div>
            <div className="flex justify-between py-1.5" style={{ borderBottom: `1px solid ${c.hairline}` }}><span style={{ color: c.textTertiary }}>Redo Log Capacity</span><span className="mono">2.0 GB (innodb_redo_log_capacity)</span></div>
            <div className="flex justify-between py-1.5" style={{ borderBottom: `1px solid ${c.hairline}` }}><span style={{ color: c.textTertiary }}>Deadlocks (24h)</span><span className="mono">0</span></div>
          </div>
        </SectionCard>
      </div>
    );
  }

  if (tab === 'tablespaces') {
    const schemas = [
      ['orders_db', 'InnoDB', '42', '245.0 GB', '68%'],
      ['billing_db', 'InnoDB', '28', '112.4 GB', '52%'],
      ['analytics_tmp', 'InnoDB', '14', '23.0 GB', '31%'],
    ];
    return (
      <SectionCard c={c} title={`Schemas & InnoDB Storage · ${db.name}`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left px-5 py-2.5">Schema</th><th className="text-left px-5 py-2.5">Engine</th><th className="text-left px-5 py-2.5">Tables</th><th className="text-left px-5 py-2.5">Data + Index</th><th className="text-left px-5 py-2.5">Disk Share</th></tr></thead>
            <tbody>
              {schemas.map((s) => (
                <tr key={s[0]} style={{ borderTop: `1px solid ${c.hairline}` }}>
                  <td className="px-5 py-2.5 mono font-medium">{s[0]}</td>
                  <td className="px-5 py-2.5 text-xs">{s[1]}</td>
                  <td className="px-5 py-2.5 mono text-xs">{s[2]}</td>
                  <td className="px-5 py-2.5 mono text-xs">{s[3]}</td>
                  <td className="px-5 py-2.5 mono text-xs">{s[4]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
    );
  }

  if (tab === 'sessions') {
    const threads = [
      ['4812', 'app_orders@10.0.50.21', 'orders_db', 'Query', '1', 'Sending data', 'SELECT id, total FROM orders WHERE status = ?'],
      ['4819', 'report_ro@10.0.50.44', 'billing_db', 'Query', '0', 'executing', 'SELECT SUM(amount) FROM invoices GROUP BY month'],
      ['4825', 'repl@10.0.50.12', '—', 'Binlog Dump GTID', '259200', 'Master has sent all binlog to slave', '—'],
    ];
    return (
      <SectionCard c={c} title="Active Threads (SHOW FULL PROCESSLIST)">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left px-4 py-2.5">Id</th><th className="text-left px-4 py-2.5">User @ Host</th><th className="text-left px-4 py-2.5">db</th><th className="text-left px-4 py-2.5">Command</th><th className="text-left px-4 py-2.5">Time (s)</th><th className="text-left px-4 py-2.5">State</th><th className="text-left px-4 py-2.5">Info</th></tr></thead>
            <tbody>
              {threads.map((r) => (
                <tr key={r[0]} style={{ borderTop: `1px solid ${c.hairline}` }}>
                  <td className="px-4 py-2 mono">{r[0]}</td>
                  <td className="px-4 py-2 mono">{r[1]}</td>
                  <td className="px-4 py-2 mono">{r[2]}</td>
                  <td className="px-4 py-2">{r[3]}</td>
                  <td className="px-4 py-2 mono">{r[4]}</td>
                  <td className="px-4 py-2" style={{ color: c.textSecondary }}>{r[5]}</td>
                  <td className="px-4 py-2 mono" style={{ color: c.textTertiary }}>{r[6]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
    );
  }

  if (tab === 'replication') {
    return (
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiTile c={c} label="Replication Role" value={db.role || 'PRIMARY'} sub="GTID_MODE = ON" tone="ok" />
          <KpiTile c={c} label="Seconds Behind Source" value={isRep ? '12 s' : '0 s'} sub={isRep ? 'Batch LOAD DATA active' : 'In sync'} tone={isRep ? 'warn' : 'ok'} />
          <KpiTile c={c} label="Replica_IO_Running" value="Yes" sub="mysql-bin.000412" tone="ok" />
          <KpiTile c={c} label="Replica_SQL_Running" value="Yes" sub="4 parallel workers" tone="ok" />
        </div>
        <SectionCard c={c} title="Replication Topology (SHOW REPLICA STATUS)">
          <div className="p-5 flex flex-col gap-2 text-xs mono">
            <div className="flex justify-between py-1.5" style={{ borderBottom: `1px solid ${c.hairline}` }}><span>Source Host</span><span>mysql-prod-01.example.com:3306</span></div>
            <div className="flex justify-between py-1.5" style={{ borderBottom: `1px solid ${c.hairline}` }}><span>Replica Host</span><span>mysql-prod-02.example.com:3306</span></div>
            <div className="flex justify-between py-1.5"><span>Executed_Gtid_Set</span><span>8f2a1b4c-0011-11ef-9a21-0242ac120002:1-4829104</span></div>
          </div>
        </SectionCard>
      </div>
    );
  }

  if (tab === 'binlogs') {
    const logs = [
      ['mysql-bin.000412', '1,024 MB', 'ROW', 'Current'],
      ['mysql-bin.000411', '1,024 MB', 'ROW', 'Synced to replica'],
      ['mysql-bin.000410', '1,024 MB', 'ROW', 'Synced to replica'],
    ];
    return (
      <SectionCard c={c} title="Binary Logs (SHOW BINARY LOGS)">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left px-5 py-2.5">Log_name</th><th className="text-left px-5 py-2.5">File_size</th><th className="text-left px-5 py-2.5">Format</th><th className="text-left px-5 py-2.5">Status</th></tr></thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l[0]} style={{ borderTop: `1px solid ${c.hairline}` }}>
                  <td className="px-5 py-2.5 mono">{l[0]}</td>
                  <td className="px-5 py-2.5 mono">{l[1]}</td>
                  <td className="px-5 py-2.5 mono">{l[2]}</td>
                  <td className="px-5 py-2.5"><ToneChip c={c} tone="ok">{l[3]}</ToneChip></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
    );
  }

  if (tab === 'users') {
    const accts = [
      ["'app_orders'@'10.0.50.%'", 'caching_sha2_password', 'SELECT, INSERT, UPDATE, DELETE ON orders_db.*'],
      ["'report_ro'@'10.0.50.%'", 'caching_sha2_password', 'SELECT ON *.*'],
      ["'repl'@'10.0.50.12'", 'caching_sha2_password', 'REPLICATION SLAVE'],
    ];
    return (
      <SectionCard c={c} title="MySQL Accounts & Grants (mysql.user)">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left px-5 py-2.5">Account</th><th className="text-left px-5 py-2.5">Auth Plugin</th><th className="text-left px-5 py-2.5">Grants</th></tr></thead>
            <tbody>
              {accts.map((u) => (
                <tr key={u[0]} style={{ borderTop: `1px solid ${c.hairline}` }}>
                  <td className="px-5 py-2.5 mono font-medium">{u[0]}</td>
                  <td className="px-5 py-2.5 mono">{u[1]}</td>
                  <td className="px-5 py-2.5 mono" style={{ color: c.textSecondary }}>{u[2]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
    );
  }

  if (tab === 'backups') {
    const jobs = [
      ['Percona XtraBackup (Full)', 'COMPLETED', 'Today 02:00', '18m 12s', '192.4 GB'],
      ['Percona XtraBackup (Incr)', 'COMPLETED', 'Yesterday 14:00', '3m 40s', '14.8 GB'],
      ['mysqldump (Schema DDL)', 'COMPLETED', 'Yesterday 04:00', '0m 22s', '48 MB'],
    ];
    return (
      <SectionCard c={c} title="MySQL Backups (XtraBackup & mysqldump)">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left px-5 py-2.5">Tool / Type</th><th className="text-left px-5 py-2.5">Status</th><th className="text-left px-5 py-2.5">Started</th><th className="text-left px-5 py-2.5">Duration</th><th className="text-left px-5 py-2.5">Size</th></tr></thead>
            <tbody>
              {jobs.map((j, i) => (
                <tr key={i} style={{ borderTop: `1px solid ${c.hairline}` }}>
                  <td className="px-5 py-2.5 font-medium">{j[0]}</td>
                  <td className="px-5 py-2.5"><ToneChip c={c} tone="ok">{j[1]}</ToneChip></td>
                  <td className="px-5 py-2.5 mono">{j[2]}</td>
                  <td className="px-5 py-2.5 mono">{j[3]}</td>
                  <td className="px-5 py-2.5 mono">{j[4]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
    );
  }

  if (tab === 'parameters') {
    const vars = [
      ['innodb_buffer_pool_size', '24G', '24 GB InnoDB cache'],
      ['max_connections', '1000', 'Global connection limit'],
      ['binlog_format', 'ROW', 'Row-based binary logging'],
      ['sync_binlog', '1', 'ACID durability on commit'],
      ['slow_query_log', 'ON', 'Capturing queries > 1.0s'],
    ];
    return (
      <SectionCard c={c} title="MySQL Global Variables (SHOW GLOBAL VARIABLES · /etc/my.cnf)">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="eyebrow" style={{ color: c.textTertiary }}><th className="text-left px-5 py-2.5">Variable</th><th className="text-left px-5 py-2.5">Value</th><th className="text-left px-5 py-2.5">Notes</th></tr></thead>
            <tbody>
              {vars.map((v) => (
                <tr key={v[0]} style={{ borderTop: `1px solid ${c.hairline}` }}>
                  <td className="px-5 py-2.5 mono font-medium">{v[0]}</td>
                  <td className="px-5 py-2.5 mono" style={{ color: c.signal }}>{v[1]}</td>
                  <td className="px-5 py-2.5" style={{ color: c.textSecondary }}>{v[2]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
    );
  }

  return null;
}
