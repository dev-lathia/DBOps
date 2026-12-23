// A sample fleet for the report tests and the preview renders (references/email-previews). Invented names; no real data.
const H = 3600000, D = 24 * H;
export function sampleFacts(now) {
  const at = (ms) => new Date(now.getTime() - ms).toISOString();
  const dbs = [
    ['APPDB1', 'PROD', 'db-srv-01', 1], ['APPDB2', 'PROD', 'db-srv-01', 1], ['APPDB3', 'PROD', 'db-srv-03', 3], ['ORDERS', 'PROD', 'db-srv-03', 3], ['PAYDB', 'PROD', 'db-srv-04', 4],
    ['HRDB', 'PROD', 'db-srv-04', 4], ['REPORTS', 'PROD', 'db-srv-05', 5], ['APPDB3_SBY', 'PROD', 'dr-srv-03', 6], ['CRMDB', 'PROD', 'db-srv-05', 5], ['LEDGER', 'PROD', 'db-srv-02', 2],
    ['APPDB6', 'TEST', 'test-srv-01', 7], ['ORDERS_T', 'TEST', 'test-srv-01', 7], ['PAY_T', 'TEST', 'test-srv-02', 8], ['QA1', 'TEST', 'test-srv-02', 8],
    ['DEVDB1', 'DEV', 'dev-srv-01', 9], ['DEVDB2', 'DEV', 'dev-srv-01', 9], ['SANDBOX', 'RND', 'rnd-srv-01', 10],
  ].map(([name, env, host, sid], i) => ({ id: 10 + i, name, env, host, server_id: sid, status: 'OPEN' }));
  const id = (n) => dbs.find((d) => d.name === n).id;
  const A = (o) => ({ alert_class: 'A', reopen_count: 0, entity_type: 'DATABASE', ack_by: null, planned: null, maintenance: null, resolved_at: null, ...o });
  const alerts = [
    A({ id: 501, kind: 'tablespace', sev: 'crit', entity_id: id('APPDB3'), source: 'APPDB3', host: 'db-srv-03', env: 'PROD', msg: 'Tablespace USERS is 97.2% full', first_seen: at(5 * H) }),
    A({ id: 502, kind: 'backup_stale', sev: 'warn', entity_id: id('PAYDB'), source: 'PAYDB', host: 'db-srv-04', env: 'PROD', msg: 'Last successful database backup was 31 h ago', first_seen: at(7 * H), ack_by: 'Asha' }),
    A({ id: 503, kind: 'fra', sev: 'warn', entity_id: id('ORDERS_T'), source: 'ORDERS_T', host: 'test-srv-01', env: 'TEST', msg: 'Fast Recovery Area is 88.4% full (177 of 200 GB)', first_seen: at(26 * H) }),
    A({ id: 504, kind: 'outage_review', sev: 'warn', alert_class: 'B', entity_id: id('REPORTS'), source: 'REPORTS', host: 'db-srv-05', env: 'PROD', msg: 'REPORTS was down 03:02–03:19 (17 min), not planned', first_seen: at(4.5 * H) }),
    A({ id: 505, kind: 'db_down', sev: 'crit', entity_id: id('REPORTS'), source: 'REPORTS', host: 'db-srv-05', env: 'PROD', msg: 'Database is DOWN', first_seen: at(5.0 * H), resolved_at: at(4.72 * H) }),
    A({ id: 506, kind: 'db_down', sev: 'crit', entity_id: id('HRDB'), source: 'HRDB', host: 'db-srv-04', env: 'PROD', msg: 'Database is DOWN', first_seen: at(9 * H), resolved_at: at(8.4 * H), planned: { reason: 'October PSU patch' } }),
    A({ id: 507, kind: 'cpu', sev: 'warn', entity_type: 'SERVER', entity_id: 5, source: 'db-srv-05', host: 'db-srv-05', env: 'PROD', msg: 'CPU at 93%', first_seen: at(14 * H), resolved_at: at(13.2 * H) }),
    A({ id: 508, kind: 'cpu', sev: 'warn', entity_type: 'SERVER', entity_id: 5, source: 'db-srv-05', host: 'db-srv-05', env: 'PROD', msg: 'CPU at 91%', first_seen: at(2.2 * D), resolved_at: at(2.1 * D), reopen_count: 3 }),
    A({ id: 509, kind: 'redo_switch', sev: 'warn', entity_id: id('ORDERS'), source: 'ORDERS', host: 'db-srv-03', env: 'PROD', msg: 'Redo logs switch every 4 min on average (360 in 24 h)', first_seen: at(3 * D), resolved_at: at(2.8 * D), reopen_count: 2 }),
    A({ id: 510, kind: 'db_down', sev: 'crit', entity_id: id('DEVDB2'), source: 'DEVDB2', host: 'dev-srv-01', env: 'DEV', msg: 'Database is DOWN', first_seen: at(4 * D), resolved_at: at(4 * D - 2.5 * H) }),
    A({ id: 511, kind: 'db_down', sev: 'crit', entity_id: id('APPDB3'), source: 'APPDB3', host: 'db-srv-03', env: 'PROD', msg: 'Database is DOWN', first_seen: at(5 * D), resolved_at: at(5 * D - 0.4 * H) }),
    A({ id: 512, kind: 'tablespace', sev: 'warn', entity_id: id('LEDGER'), source: 'LEDGER', host: 'db-srv-02', env: 'PROD', msg: 'Tablespace LEDGER_DATA is 86% full', first_seen: at(6 * D), resolved_at: at(5.5 * D) }),
    A({ id: 513, kind: 'backup_failed', sev: 'crit', entity_id: id('CRMDB'), source: 'CRMDB', host: 'db-srv-05', env: 'PROD', msg: 'Latest RMAN job (DB INCR) failed 2 h ago', first_seen: at(1.5 * D), resolved_at: at(1.2 * D) }),
    A({ id: 514, kind: 'disk', sev: 'warn', entity_type: 'SERVER', entity_id: 7, source: 'test-srv-01', host: 'test-srv-01', env: 'TEST', msg: 'Filesystem /u01 is 86% full', first_seen: at(9 * D), resolved_at: at(8.5 * D) }),
    A({ id: 515, kind: 'db_down', sev: 'crit', entity_id: id('PAY_T'), source: 'PAY_T', host: 'test-srv-02', env: 'TEST', msg: 'Database is DOWN', first_seen: at(10 * D), resolved_at: at(10 * D - 1 * H) }),
    A({ id: 516, kind: 'cpu', sev: 'warn', entity_type: 'SERVER', entity_id: 4, source: 'db-srv-04', host: 'db-srv-04', env: 'PROD', msg: 'CPU at 90%', first_seen: at(11 * D), resolved_at: at(11 * D - 2 * H) }),
    A({ id: 517, kind: 'mem', sev: 'warn', entity_type: 'SERVER', entity_id: 4, source: 'db-srv-04', host: 'db-srv-04', env: 'PROD', msg: 'Memory at 94%', first_seen: at(12 * D), resolved_at: at(12 * D - 3 * H) }),
    A({ id: 518, kind: 'archbackup_stale', sev: 'warn', entity_id: id('LEDGER'), source: 'LEDGER', host: 'db-srv-02', env: 'PROD', msg: 'Last successful archivelog backup was 9 h ago', first_seen: at(13 * D), resolved_at: at(13 * D - 5 * H) }),
  ];
  const ts = (name, tsn, used, size, g, days) => ({ database_id: id(name), tablespace_name: tsn, used_pct: used, size_mb: size, growth_pct_per_day: g, predicted_full_date: days == null ? null : new Date(now.getTime() + days * D).toISOString() });
  return {
    databases: dbs,
    servers: [{ id: 1, hostname: 'db-srv-01', env: 'PROD', status: 'ONLINE' }, { id: 5, hostname: 'db-srv-05', env: 'PROD', status: 'ONLINE' }, { id: 8, hostname: 'test-srv-02', env: 'TEST', status: 'OFFLINE' }],
    alerts,
    tablespaces: [ts('APPDB3', 'USERS', 97.2, 512000, 0.6, 4), ts('ORDERS', 'ORD_DATA', 81, 2048000, 0.45, 19), ts('LEDGER', 'LEDGER_DATA', 76, 1024000, 0.31, 26), ts('PAYDB', 'PAY_IDX', 62, 307200, 0.4, 61),
      ts('CRMDB', 'CRM_DATA', 55, 716800, 0.2, 80), ts('REPORTS', 'RPT_DATA', 40, 4096000, 0.12, null), ts('APPDB1', 'USERS', 30, 204800, 0.05, null)],
    accounts: [{ databaseId: id('HRDB'), dbName: 'HRDB', env: 'PROD', username: 'DBOPS_MON', accountStatus: 'OPEN', inUse: true, daysLeft: 6 }, { databaseId: id('QA1'), dbName: 'QA1', env: 'TEST', username: 'DBOPS_MON', accountStatus: 'EXPIRED(GRACE)', inUse: true, daysLeft: 0 }],
    rman: [{ db_id: id('PAYDB'), name: 'PAYDB', env: 'PROD', db_age_h: 31, role: 'PRIMARY' }, { db_id: id('APPDB1'), name: 'APPDB1', env: 'PROD', db_age_h: 9, role: 'PRIMARY' }],
    rmanJobs: [{ db_id: id('APPDB1'), status: 'COMPLETED', count: 28 }, { db_id: id('PAYDB'), status: 'COMPLETED', count: 20 }, { db_id: id('CRMDB'), status: 'FAILED', count: 2 }, { db_id: id('CRMDB'), status: 'COMPLETED', count: 25 },
      { db_id: id('LEDGER'), status: 'COMPLETED WITH WARNINGS', count: 1 }, { db_id: id('ORDERS'), status: 'COMPLETED', count: 30 }],
    transitions: [{ entity_type: 'DATABASE', entity_id: id('REPORTS'), name: 'REPORTS', from: 'OPEN', to: 'DOWN', at: at(5 * H) }, { entity_type: 'DATABASE', entity_id: id('REPORTS'), name: 'REPORTS', from: 'DOWN', to: 'OPEN', at: at(4.72 * H) },
      { entity_type: 'DG_ROLE', entity_id: id('APPDB3_SBY'), name: 'APPDB3_SBY', from: 'PHYSICAL STANDBY', to: 'PRIMARY', at: at(3 * D) }],
    registry: [{ at: at(2 * D), action: 'database_added', label: 'CRMDB', by: 'Asha' }],
    planned: [{ reason: 'Quarterly PSU patch', status: 'CONFIRMED', scope: 'LEDGER', env: 'PROD', start: new Date(now.getTime() + 14 * H).toISOString(), end: new Date(now.getTime() + 16 * H).toISOString() },
      { reason: 'Storage move (date not agreed)', status: 'TENTATIVE', scope: 'test-srv-01', env: 'TEST', start: new Date(now.getTime() + 12 * H).toISOString(), end: new Date(now.getTime() + 13 * H).toISOString() }],
  };
}
