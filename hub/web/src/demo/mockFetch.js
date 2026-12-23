// Comprehensive, stateful static demo API interceptor for GitHub Pages / offline UI previews.
// Activated when VITE_DEMO=1 or ?demo=1 is present.

export const DEMO_SCENARIOS = [
  { id: 'mixed', label: 'Mixed Fleet', desc: 'Healthy PROD + Standby, TEST warnings, and 1 DOWN R&D DB' },
  { id: 'healthy', label: 'All Clear', desc: 'Every database & server online with zero active alerts' },
  { id: 'incident', label: 'Critical Incident', desc: 'PROD tablespace critical, Data Guard lag, and DOWN instance' },
  { id: 'atp_spike', label: 'ATP Auto-Scale', desc: 'OCI ATP burst to 10 ECPUs with queued sessions & backups' },
];

export function getDemoEngine() {
  try { return sessionStorage.getItem('dbops_demo_engine') || 'oracle'; } catch { return 'oracle'; }
}

export function setDemoEngine(eng) {
  try { sessionStorage.setItem('dbops_demo_engine', eng); } catch { /* ignore */ }
}

export function getDemoScenario() {
  try { return sessionStorage.getItem('dbops_demo_scenario') || 'mixed'; } catch { return 'mixed'; }
}

export function setDemoScenario(id) {
  try { sessionStorage.setItem('dbops_demo_scenario', id); } catch { /* ignore */ }
}

const DEMO_USER = {
  id: 1,
  username: 'demo.dba',
  displayName: 'Demo DBA',
  email: 'demo@example.com',
  roles: ['DBA_ADMIN'],
  perms: [
    'view.dashboard', 'view.dashboards', 'view.details', 'view.databases', 'view.servers',
    'view.alerts', 'view.audit', 'view.reports', 'view.admin',
    'ack.alerts', 'manage.settings', 'manage.users', 'run.actions',
  ],
  envs: ['PROD', 'TEST', 'DEV', 'RND'],
};

const NOW_MS = Date.now();
const isoAgo = (mins) => new Date(NOW_MS - mins * 60000).toISOString();
const fmtTs = (mins) => new Date(NOW_MS - mins * 60000).toISOString().replace('T', ' ').slice(0, 19);

const REG_SERVERS = [
  {
    id: 1, hostname: 'ora-prod-01.example.com', ip: '10.0.10.11', os: 'Oracle Linux 8.9',
    environment: 'PROD', connectionMethod: 'agent', agentStatus: 'ACTIVE', setupDone: true,
    agent: { status: 'ONLINE', reported_version: '1.32.0', last_seen: isoAgo(1) },
    databases: [
      {
        id: 10, name: 'PRODDB1', dbType: 'CDB', cdbMode: 'CDB', role: 'PRIMARY', version: '19.22.0.0.0',
        sid: 'PRODDB1', environment: 'PROD',
        pdbs: [{ id: 101, name: 'CORE_PDB' }, { id: 102, name: 'REPORT_PDB' }, { id: 103, name: 'BILLING_PDB' }],
      },
    ],
  },
  {
    id: 2, hostname: 'ora-prod-02.example.com', ip: '10.0.10.12', os: 'Oracle Linux 8.9',
    environment: 'PROD', connectionMethod: 'agent', agentStatus: 'ACTIVE', setupDone: true,
    agent: { status: 'ONLINE', reported_version: '1.32.0', last_seen: isoAgo(1) },
    databases: [
      { id: 11, name: 'PRODDB1_DR', dbType: 'CDB', cdbMode: 'CDB', role: 'PHYSICAL STANDBY', version: '19.22.0.0.0', sid: 'PRODDB1_DR', environment: 'PROD', pdbs: [] },
    ],
  },
  {
    id: 3, hostname: 'ora-test-01.example.com', ip: '10.0.20.11', os: 'Oracle Linux 9.2',
    environment: 'TEST', connectionMethod: 'agent', agentStatus: 'ACTIVE', setupDone: true,
    agent: { status: 'ONLINE', reported_version: '1.32.0', last_seen: isoAgo(2) },
    databases: [
      { id: 12, name: 'TESTDB26', dbType: 'CDB', cdbMode: 'CDB', role: 'PRIMARY', version: '26.1.0.0.0', sid: 'TESTDB26', environment: 'TEST', pdbs: [{ id: 104, name: 'APP_PDB' }, { id: 105, name: 'QA_PDB' }] },
    ],
  },
  {
    id: 4, hostname: 'ora-dev-01.example.com', ip: '10.0.30.11', os: 'Oracle Linux 9.2',
    environment: 'DEV', connectionMethod: 'agent', agentStatus: 'ACTIVE', setupDone: true,
    agent: { status: 'ONLINE', reported_version: '1.32.0', last_seen: isoAgo(1) },
    databases: [
      { id: 13, name: 'DEVDB1', dbType: 'CDB', cdbMode: 'CDB', role: 'PRIMARY', version: '19.22.0.0.0', sid: 'DEVDB1', environment: 'DEV', pdbs: [{ id: 106, name: 'DEV_PDB' }, { id: 107, name: 'SANDBOX_PDB' }] },
    ],
  },
  {
    id: 5, hostname: 'ora-rnd-01.example.com', ip: '10.0.40.11', os: 'Oracle Linux 9.2',
    environment: 'RND', connectionMethod: 'agent', agentStatus: 'ACTIVE', setupDone: true,
    agent: { status: 'ONLINE', reported_version: '1.32.0', last_seen: isoAgo(3) },
    databases: [
      { id: 14, name: 'RNDDB26', dbType: 'CDB', cdbMode: 'CDB', role: 'PRIMARY', version: '26.1.0.0.0', sid: 'RNDDB26', environment: 'RND', pdbs: [{ id: 108, name: 'LAB_PDB' }] },
      { id: 15, name: 'RNDDB19', dbType: 'NONCDB', cdbMode: 'NONCDB', role: 'PRIMARY', version: '19.21.0.0.0', sid: 'RNDDB19', environment: 'RND', pdbs: [] },
    ],
  },
  {
    id: 6, hostname: 'OCI Autonomous', ip: 'cloud.oracle.com', os: 'OCI Autonomous',
    environment: 'PROD', connectionMethod: 'hub_direct', agentStatus: 'ACTIVE', setupDone: true,
    agent: null,
    databases: [
      { id: 20, name: 'ATP_ANALYTICS', dbType: 'ATP', cdbMode: 'NONCDB', role: 'AUTONOMOUS', version: '23ai', sid: 'ATP_ANALYTICS', environment: 'PROD', pdbs: [] },
    ],
  },
];

function createMysqlState() {
  const servers = [
    { id: 70, hostname: 'mysql-prod-01.example.com', ip: '10.0.50.11', os: 'Ubuntu 24.04 LTS', environment: 'PROD', status: 'ok', agent: 'VERIFIED', cpu: 41, mem: 68, disk_root: 38, disk_u01: 62, cpu_pct: 41, mem_pct: 68, load_1m: 1.85, disk_max: 62, uptime_sec: 2592000, updated_at: isoAgo(1) },
    { id: 71, hostname: 'mysql-prod-02.example.com', ip: '10.0.50.12', os: 'Ubuntu 24.04 LTS', environment: 'PROD', status: 'warn', agent: 'VERIFIED', cpu: 58, mem: 74, disk_root: 42, disk_u01: 71, cpu_pct: 58, mem_pct: 74, load_1m: 2.60, disk_max: 71, uptime_sec: 2592000, updated_at: isoAgo(1) },
    { id: 72, hostname: 'mysql-test-01.example.com', ip: '10.0.51.11', os: 'Ubuntu 24.04 LTS', environment: 'TEST', status: 'ok', agent: 'VERIFIED', cpu: 24, mem: 52, disk_root: 30, disk_u01: 48, cpu_pct: 24, mem_pct: 52, load_1m: 0.90, disk_max: 48, uptime_sec: 1209600, updated_at: isoAgo(2) },
    { id: 73, hostname: 'mysql-dev-01.example.com', ip: '10.0.52.11', os: 'Ubuntu 24.04 LTS', environment: 'DEV', status: 'ok', agent: 'VERIFIED', cpu: 19, mem: 44, disk_root: 28, disk_u01: 39, cpu_pct: 19, mem_pct: 44, load_1m: 0.65, disk_max: 39, uptime_sec: 604800, updated_at: isoAgo(2) },
  ];
  const databases = [
    { id: 30, name: 'MYSQL_ORDERS', db_unique_name: 'MYSQL_ORDERS', server_id: 70, host: 'mysql-prod-01.example.com', hostname: 'mysql-prod-01.example.com', env: 'PROD', environment: 'PROD', db_type: 'MYSQL', engine: 'MYSQL', cdb: false, pdbs: 0, role: 'PRIMARY', version: '8.4.3', instance_status: 'OPEN', open_mode: 'READ WRITE', status: 'ok', size_gb: 380.4, uptime: '30d 00h', sessions_active: 38, sessions_total: 128, fra_pct: 0, dg_lag_sec: 0, pdb_list: [] },
    { id: 31, name: 'MYSQL_ORDERS_REPLICA', db_unique_name: 'MYSQL_ORDERS_REPLICA', server_id: 71, host: 'mysql-prod-02.example.com', hostname: 'mysql-prod-02.example.com', env: 'PROD', environment: 'PROD', db_type: 'MYSQL', engine: 'MYSQL', cdb: false, pdbs: 0, role: 'REPLICA', version: '8.4.3', instance_status: 'OPEN', open_mode: 'READ ONLY', status: 'warn', size_gb: 380.4, uptime: '30d 00h', sessions_active: 14, sessions_total: 42, fra_pct: 0, dg_lag_sec: 12, pdb_list: [] },
    { id: 32, name: 'MYSQL_BILLING', db_unique_name: 'MYSQL_BILLING', server_id: 70, host: 'mysql-prod-01.example.com', hostname: 'mysql-prod-01.example.com', env: 'PROD', environment: 'PROD', db_type: 'MYSQL', engine: 'MYSQL', cdb: false, pdbs: 0, role: 'PRIMARY', version: '8.4.3', instance_status: 'OPEN', open_mode: 'READ WRITE', status: 'ok', size_gb: 215.0, uptime: '30d 00h', sessions_active: 22, sessions_total: 64, fra_pct: 0, dg_lag_sec: 0, pdb_list: [] },
    { id: 33, name: 'MYSQL_QA', db_unique_name: 'MYSQL_QA', server_id: 72, host: 'mysql-test-01.example.com', hostname: 'mysql-test-01.example.com', env: 'TEST', environment: 'TEST', db_type: 'MYSQL', engine: 'MYSQL', cdb: false, pdbs: 0, role: 'PRIMARY', version: '8.4.3', instance_status: 'OPEN', open_mode: 'READ WRITE', status: 'ok', size_gb: 94.2, uptime: '14d 00h', sessions_active: 8, sessions_total: 24, fra_pct: 0, dg_lag_sec: null, pdb_list: [] },
    { id: 34, name: 'MYSQL_DEV', db_unique_name: 'MYSQL_DEV', server_id: 73, host: 'mysql-dev-01.example.com', hostname: 'mysql-dev-01.example.com', env: 'DEV', environment: 'DEV', db_type: 'MYSQL', engine: 'MYSQL', cdb: false, pdbs: 0, role: 'PRIMARY', version: '8.4.3', instance_status: 'OPEN', open_mode: 'READ WRITE', status: 'ok', size_gb: 42.6, uptime: '7d 00h', sessions_active: 4, sessions_total: 12, fra_pct: 0, dg_lag_sec: null, pdb_list: [] },
  ];
  const alerts = [
    { id: 601, kind: 'mysql_repl_lag', sev: 'warn', severity: 'WARNING', status: 'OPEN', env: 'PROD', target_type: 'DATABASE', target_id: 31, db_id: 31, source: 'MYSQL_ORDERS_REPLICA', host: 'mysql-prod-02.example.com', msg: 'Replica lag 12 s behind MYSQL_ORDERS (batch LOAD DATA).', since: isoAgo(6), first_seen: isoAgo(6), last_seen: isoAgo(1), ack_by: null },
  ];
  return { servers, databases, alerts, broadcasts: [], maintenance: [], jobs: {}, nextJobId: 2000 };
}

function createScenarioState(scenario) {
  if (getDemoEngine() === 'mysql') return createMysqlState();
  const isHealthy = scenario === 'healthy';
  const isIncident = scenario === 'incident';
  const isAtp = scenario === 'atp_spike';

  const servers = [
    { id: 1, hostname: 'ora-prod-01.example.com', ip: '10.0.10.11', os: 'Oracle Linux 8.9', environment: 'PROD', status: isIncident ? 'warn' : 'ok', agent: 'VERIFIED', cpu: isIncident ? 82 : 34, mem: 62, disk_root: 42, disk_u01: isIncident ? 94 : 68, cpu_pct: isIncident ? 82 : 34, mem_pct: 62, load_1m: 1.42, disk_max: isIncident ? 94 : 68, uptime_sec: 3888000, updated_at: isoAgo(1) },
    { id: 2, hostname: 'ora-prod-02.example.com', ip: '10.0.10.12', os: 'Oracle Linux 8.9', environment: 'PROD', status: isIncident ? 'warn' : 'ok', agent: 'VERIFIED', cpu: 18, mem: 54, disk_root: 38, disk_u01: 64, cpu_pct: 18, mem_pct: 54, load_1m: 0.71, disk_max: 64, uptime_sec: 3888000, updated_at: isoAgo(1) },
    { id: 3, hostname: 'ora-test-01.example.com', ip: '10.0.20.11', os: 'Oracle Linux 9.2', environment: 'TEST', status: isHealthy ? 'ok' : 'warn', agent: 'VERIFIED', cpu: 48, mem: 76, disk_root: 51, disk_u01: isHealthy ? 61 : 86, cpu_pct: 48, mem_pct: 76, load_1m: 2.15, disk_max: isHealthy ? 61 : 86, uptime_sec: 1296000, updated_at: isoAgo(2) },
    { id: 4, hostname: 'ora-dev-01.example.com', ip: '10.0.30.11', os: 'Oracle Linux 9.2', environment: 'DEV', status: 'ok', agent: 'VERIFIED', cpu: 22, mem: 49, disk_root: 31, disk_u01: 52, cpu_pct: 22, mem_pct: 49, load_1m: 0.88, disk_max: 52, uptime_sec: 864000, updated_at: isoAgo(1) },
    { id: 5, hostname: 'ora-rnd-01.example.com', ip: '10.0.40.11', os: 'Oracle Linux 9.2', environment: 'RND', status: isHealthy || isAtp || isMysql ? 'ok' : 'warn', agent: 'VERIFIED', cpu: 44, mem: 68, disk_root: 45, disk_u01: 74, cpu_pct: 44, mem_pct: 68, load_1m: 1.95, disk_max: 74, uptime_sec: 432000, updated_at: isoAgo(3) },
    ...(isMysql ? [{ id: 7, hostname: 'mysql-prod-01.example.com', ip: '10.0.50.11', os: 'Ubuntu 24.04 LTS', environment: 'PROD', status: 'warn', agent: 'VERIFIED', cpu: 52, mem: 71, disk_root: 41, disk_u01: 66, cpu_pct: 52, mem_pct: 71, load_1m: 2.30, disk_max: 66, uptime_sec: 1728000, updated_at: isoAgo(1) }] : []),
  ];

  const databases = [
    {
      id: 10, name: 'PRODDB1', db_unique_name: 'PRODDB1_PRIM', server_id: 1, host: 'ora-prod-01.example.com', hostname: 'ora-prod-01.example.com',
      env: 'PROD', environment: 'PROD', db_type: 'LOCAL', cdb: true, pdbs: 3, role: 'PRIMARY', version: '19.22.0.0.0',
      instance_status: 'OPEN', open_mode: 'READ WRITE', status: isIncident ? 'crit' : 'ok', size_gb: 1420.5, uptime: '45d 12h', sessions_active: isIncident ? 96 : 42, sessions_total: 128, fra_pct: isIncident ? 91 : 41, dg_lag_sec: isIncident ? 1080 : 0,
      pdb_list: [
        { name: 'CORE_PDB', open_mode: 'READ WRITE', restricted: 'NO', size_gb: 640, registered_id: 101 },
        { name: 'REPORT_PDB', open_mode: 'READ WRITE', restricted: 'NO', size_gb: 480, registered_id: 102 },
        { name: 'BILLING_PDB', open_mode: 'READ WRITE', restricted: 'NO', size_gb: 300.5, registered_id: 103 },
      ],
    },
    {
      id: 11, name: 'PRODDB1_DR', db_unique_name: 'PRODDB1_STBY', server_id: 2, host: 'ora-prod-02.example.com', hostname: 'ora-prod-02.example.com',
      env: 'PROD', environment: 'PROD', db_type: 'LOCAL', cdb: true, pdbs: 0, role: 'PHYSICAL STANDBY', version: '19.22.0.0.0',
      instance_status: 'MOUNTED', open_mode: 'MOUNTED', status: isIncident ? 'crit' : 'ok', size_gb: 1420.5, uptime: '45d 12h', sessions_active: 4, sessions_total: 18, fra_pct: 38, dg_lag_sec: isIncident ? 1080 : 2,
      pdb_list: [],
    },
    {
      id: 12, name: 'TESTDB26', db_unique_name: 'TESTDB26', server_id: 3, host: 'ora-test-01.example.com', hostname: 'ora-test-01.example.com',
      env: 'TEST', environment: 'TEST', db_type: 'LOCAL', cdb: true, pdbs: 2, role: 'PRIMARY', version: '26.1.0.0.0',
      instance_status: 'OPEN', open_mode: 'READ WRITE', status: isHealthy ? 'ok' : 'warn', size_gb: 485.2, uptime: '15d 04h', sessions_active: 14, sessions_total: 46, fra_pct: isHealthy ? 42 : 79, dg_lag_sec: null,
      pdb_list: [
        { name: 'APP_PDB', open_mode: 'READ WRITE', restricted: 'NO', size_gb: 310, registered_id: 104 },
        { name: 'QA_PDB', open_mode: isHealthy ? 'READ WRITE' : 'READ ONLY', restricted: isHealthy ? 'NO' : 'YES', size_gb: 175.2, registered_id: 105 },
      ],
    },
    {
      id: 13, name: 'DEVDB1', db_unique_name: 'DEVDB1', server_id: 4, host: 'ora-dev-01.example.com', hostname: 'ora-dev-01.example.com',
      env: 'DEV', environment: 'DEV', db_type: 'LOCAL', cdb: true, pdbs: 2, role: 'PRIMARY', version: '19.22.0.0.0',
      instance_status: 'OPEN', open_mode: 'READ WRITE', status: 'ok', size_gb: 312.0, uptime: '10d 08h', sessions_active: 9, sessions_total: 32, fra_pct: 29, dg_lag_sec: null,
      pdb_list: [
        { name: 'DEV_PDB', open_mode: 'READ WRITE', restricted: 'NO', size_gb: 210, registered_id: 106 },
        { name: 'SANDBOX_PDB', open_mode: 'READ WRITE', restricted: 'NO', size_gb: 102, registered_id: 107 },
      ],
    },
    {
      id: 14, name: 'RNDDB26', db_unique_name: 'RNDDB26', server_id: 5, host: 'ora-rnd-01.example.com', hostname: 'ora-rnd-01.example.com',
      env: 'RND', environment: 'RND', db_type: 'LOCAL', cdb: true, pdbs: 1, role: 'PRIMARY', version: '26.1.0.0.0',
      instance_status: isHealthy || isAtp ? 'OPEN' : 'DOWN', open_mode: isHealthy || isAtp ? 'READ WRITE' : 'MOUNTED', status: isHealthy || isAtp ? 'ok' : 'crit', size_gb: 180.0, uptime: isHealthy || isAtp ? '3d 06h' : '0m', sessions_active: isHealthy || isAtp ? 6 : 0, sessions_total: isHealthy || isAtp ? 18 : 0, fra_pct: 22, dg_lag_sec: null,
      pdb_list: [{ name: 'LAB_PDB', open_mode: isHealthy || isAtp ? 'READ WRITE' : 'MOUNTED', restricted: 'NO', size_gb: 180, registered_id: 108 }],
    },
    {
      id: 15, name: 'RNDDB19', db_unique_name: 'RNDDB19', server_id: 5, host: 'ora-rnd-01.example.com', hostname: 'ora-rnd-01.example.com',
      env: 'RND', environment: 'RND', db_type: 'LOCAL', cdb: false, pdbs: 0, role: 'PRIMARY', version: '19.21.0.0.0',
      instance_status: 'OPEN', open_mode: 'READ WRITE', status: 'ok', size_gb: 96.4, uptime: '5d 19h', sessions_active: 5, sessions_total: 16, fra_pct: 33, dg_lag_sec: null,
      pdb_list: [],
    },
    {
      id: 20, name: 'ATP_ANALYTICS', db_unique_name: 'ATP_ANALYTICS', server_id: 6, host: 'OCI Autonomous', hostname: 'OCI Autonomous',
      env: 'PROD', environment: 'PROD', db_type: 'ATP', cdb: false, pdbs: 0, role: 'AUTONOMOUS', version: '23ai',
      instance_status: 'OPEN', open_mode: 'READ WRITE', status: isAtp ? 'warn' : 'ok', size_gb: 412.8, uptime: '90d 00h', sessions_active: isAtp ? 64 : 19, sessions_total: isAtp ? 120 : 52, fra_pct: 0, dg_lag_sec: null,
      pdb_list: [],
    },
    ...(isMysql ? [
      { id: 30, name: 'MYSQL_ORDERS', db_unique_name: 'MYSQL_ORDERS', server_id: 7, host: 'mysql-prod-01.example.com', hostname: 'mysql-prod-01.example.com', env: 'PROD', environment: 'PROD', db_type: 'MYSQL', engine: 'MYSQL', cdb: false, pdbs: 0, role: 'PRIMARY', version: '8.4.3', instance_status: 'OPEN', open_mode: 'READ WRITE', status: 'ok', size_gb: 380.4, uptime: '20d 04h', sessions_active: 38, sessions_total: 128, fra_pct: 0, dg_lag_sec: 0, pdb_list: [] },
      { id: 31, name: 'MYSQL_ORDERS_REPLICA', db_unique_name: 'MYSQL_ORDERS_REPLICA', server_id: 7, host: 'mysql-prod-01.example.com', hostname: 'mysql-prod-01.example.com', env: 'PROD', environment: 'PROD', db_type: 'MYSQL', engine: 'MYSQL', cdb: false, pdbs: 0, role: 'REPLICA', version: '8.4.3', instance_status: 'OPEN', open_mode: 'READ ONLY', status: 'warn', size_gb: 380.4, uptime: '20d 04h', sessions_active: 14, sessions_total: 42, fra_pct: 0, dg_lag_sec: 12, pdb_list: [] },
    ] : []),
  ];

  const alerts = isHealthy
    ? []
    : isIncident
      ? [
          { id: 501, kind: 'db_down', sev: 'crit', severity: 'CRITICAL', status: 'OPEN', env: 'RND', target_type: 'DATABASE', target_id: 14, db_id: 14, source: 'RNDDB26', host: 'ora-rnd-01.example.com', msg: 'Instance RNDDB26 is DOWN (unexpected abort).', since: isoAgo(18), first_seen: isoAgo(18), last_seen: isoAgo(1), ack_by: null },
          { id: 504, kind: 'tablespace_pct', sev: 'crit', severity: 'CRITICAL', status: 'OPEN', env: 'PROD', target_type: 'DATABASE', target_id: 10, db_id: 10, source: 'PRODDB1', host: 'ora-prod-01.example.com', msg: 'Tablespace APP_DATA at 94% · projected full in 3 days.', since: isoAgo(25), first_seen: isoAgo(25), last_seen: isoAgo(1), ack_by: null },
          { id: 505, kind: 'dg_lag', sev: 'crit', severity: 'CRITICAL', status: 'OPEN', env: 'PROD', target_type: 'DATABASE', target_id: 11, db_id: 11, source: 'PRODDB1_DR', host: 'ora-prod-02.example.com', msg: 'Data Guard apply lag 18 min on PRODDB1_DR.', since: isoAgo(12), first_seen: isoAgo(12), last_seen: isoAgo(1), ack_by: null },
          { id: 502, kind: 'tablespace_pct', sev: 'warn', severity: 'WARNING', status: 'OPEN', env: 'TEST', target_type: 'DATABASE', target_id: 12, db_id: 12, source: 'TESTDB26', host: 'ora-test-01.example.com', msg: 'Tablespace USERS at 86% · projected full in ~12 days.', since: isoAgo(140), first_seen: isoAgo(140), last_seen: isoAgo(2), ack_by: null },
        ]
      : isMysql
        ? [
            { id: 507, kind: 'mysql_repl_lag', sev: 'warn', severity: 'WARNING', status: 'OPEN', env: 'PROD', target_type: 'DATABASE', target_id: 31, db_id: 31, source: 'MYSQL_ORDERS_REPLICA', host: 'mysql-prod-01.example.com', msg: 'MySQL replica lag 12 s behind MYSQL_ORDERS (DBOps 5.0 Preview).', since: isoAgo(6), first_seen: isoAgo(6), last_seen: isoAgo(1), ack_by: null },
          ]
      : isAtp
        ? [
            { id: 506, kind: 'atp_load', sev: 'warn', severity: 'WARNING', status: 'OPEN', env: 'PROD', target_type: 'DATABASE', target_id: 20, db_id: 20, source: 'ATP_ANALYTICS', host: 'OCI Autonomous', msg: 'Auto-scaling at 10/12 ECPUs with 6 queued sessions.', since: isoAgo(14), first_seen: isoAgo(14), last_seen: isoAgo(1), ack_by: null },
          ]
        : [
            { id: 501, kind: 'db_down', sev: 'crit', severity: 'CRITICAL', status: 'OPEN', env: 'RND', target_type: 'DATABASE', target_id: 14, db_id: 14, source: 'RNDDB26', host: 'ora-rnd-01.example.com', msg: 'Instance RNDDB26 stopped (clean shutdown).', since: isoAgo(18), first_seen: isoAgo(18), last_seen: isoAgo(3), ack_by: null },
            { id: 502, kind: 'tablespace_pct', sev: 'warn', severity: 'WARNING', status: 'OPEN', env: 'TEST', target_type: 'DATABASE', target_id: 12, db_id: 12, source: 'TESTDB26', host: 'ora-test-01.example.com', msg: 'Tablespace USERS at 86% · projected full in ~12 days.', since: isoAgo(140), first_seen: isoAgo(140), last_seen: isoAgo(2), ack_by: null },
            { id: 503, kind: 'fra_pct', sev: 'warn', severity: 'WARNING', status: 'OPEN', env: 'TEST', target_type: 'DATABASE', target_id: 12, db_id: 12, source: 'TESTDB26', host: 'ora-test-01.example.com', msg: 'FRA at 79% · approaching warning threshold (80%).', since: isoAgo(95), first_seen: isoAgo(95), last_seen: isoAgo(2), ack_by: null },
          ];

  return {
    servers,
    databases,
    alerts,
    broadcasts: [],
    maintenance: [],
    jobs: {},
    nextJobId: 1000,
  };
}

let STATE = null;
function getState() {
  const sc = getDemoScenario();
  const eng = getDemoEngine();
  if (!STATE || STATE._sc !== sc || STATE._eng !== eng) {
    STATE = createScenarioState(sc);
    STATE._sc = sc;
    STATE._eng = eng;
  }
  return STATE;
}

const DEMO_TABLESPACES = [
  { db_id: 10, database_id: 10, database_name: 'PRODDB1', db_name: 'PRODDB1', pdb_name: 'CORE_PDB', ts_name: 'APP_DATA', tablespace_name: 'APP_DATA', kind: 'PERMANENT', contents: 'PERMANENT', used_pct: 74, pct_used: 74, pct_used_of_max: 74, pct_free: 26, used_gb: 370, allocated_gb: 420, max_gb: 500, free_gb: 130, autoextensible: 'YES', autoextensible_status: 'YES', status: 'ONLINE', growth_pct_per_day: 0.28, daily_growth_gb: 1.4, days_to_full: 92, history_days: 14, predicted_full_date: isoAgo(-92 * 1440), datafiles: [{ file_name: '+DATA/PRODDB1/core_app_data01.dbf', bytes_gb: 420, used_gb: 370, max_gb: 500, autoextensible: 'YES' }] },
  { db_id: 10, database_id: 10, database_name: 'PRODDB1', db_name: 'PRODDB1', pdb_name: 'REPORT_PDB', ts_name: 'USERS', tablespace_name: 'USERS', kind: 'PERMANENT', contents: 'PERMANENT', used_pct: 61, pct_used: 61, pct_used_of_max: 61, pct_free: 39, used_gb: 122, allocated_gb: 150, max_gb: 200, free_gb: 78, autoextensible: 'YES', autoextensible_status: 'YES', status: 'ONLINE', growth_pct_per_day: 0.30, daily_growth_gb: 0.6, days_to_full: 130, history_days: 14, predicted_full_date: isoAgo(-130 * 1440), datafiles: [{ file_name: '+DATA/PRODDB1/report_users01.dbf', bytes_gb: 150, used_gb: 122, max_gb: 200, autoextensible: 'YES' }] },
  { db_id: 11, database_id: 11, database_name: 'PRODDB1_DR', db_name: 'PRODDB1_DR', pdb_name: null, ts_name: 'APP_DATA', tablespace_name: 'APP_DATA', kind: 'PERMANENT', contents: 'PERMANENT', used_pct: 74, pct_used: 74, pct_used_of_max: 74, pct_free: 26, used_gb: 370, allocated_gb: 420, max_gb: 500, free_gb: 130, autoextensible: 'YES', autoextensible_status: 'YES', status: 'ONLINE', growth_pct_per_day: 0.28, daily_growth_gb: 1.4, days_to_full: 92, history_days: 14, predicted_full_date: isoAgo(-92 * 1440), datafiles: [{ file_name: '+DATA/PRODDB1_DR/app_data01.dbf', bytes_gb: 420, used_gb: 370, max_gb: 500, autoextensible: 'YES' }] },
  { db_id: 12, database_id: 12, database_name: 'TESTDB26', db_name: 'TESTDB26', pdb_name: 'APP_PDB', ts_name: 'USERS', tablespace_name: 'USERS', kind: 'PERMANENT', contents: 'PERMANENT', used_pct: 86, pct_used: 86, pct_used_of_max: 86, pct_free: 14, used_gb: 172, allocated_gb: 190, max_gb: 200, free_gb: 28, autoextensible: 'YES', autoextensible_status: 'YES', status: 'ONLINE', growth_pct_per_day: 1.15, daily_growth_gb: 2.3, days_to_full: 12, history_days: 14, predicted_full_date: isoAgo(-12 * 1440), datafiles: [{ file_name: '/u01/oradata/TESTDB26/users01.dbf', bytes_gb: 190, used_gb: 172, max_gb: 200, autoextensible: 'YES' }] },
  { db_id: 12, database_id: 12, database_name: 'TESTDB26', db_name: 'TESTDB26', pdb_name: 'QA_PDB', ts_name: 'QA_DATA', tablespace_name: 'QA_DATA', kind: 'PERMANENT', contents: 'PERMANENT', used_pct: 79, pct_used: 79, pct_used_of_max: 79, pct_free: 21, used_gb: 118, allocated_gb: 140, max_gb: 150, free_gb: 32, autoextensible: 'YES', autoextensible_status: 'YES', status: 'ONLINE', growth_pct_per_day: 0.73, daily_growth_gb: 1.1, days_to_full: 29, history_days: 14, predicted_full_date: isoAgo(-29 * 1440), datafiles: [{ file_name: '/u01/oradata/TESTDB26/qa_data01.dbf', bytes_gb: 140, used_gb: 118, max_gb: 150, autoextensible: 'YES' }] },
  { db_id: 13, database_id: 13, database_name: 'DEVDB1', db_name: 'DEVDB1', pdb_name: 'DEV_PDB', ts_name: 'DEV_DATA', tablespace_name: 'DEV_DATA', kind: 'PERMANENT', contents: 'PERMANENT', used_pct: 54, pct_used: 54, pct_used_of_max: 54, pct_free: 46, used_gb: 108, allocated_gb: 160, max_gb: 200, free_gb: 92, autoextensible: 'YES', autoextensible_status: 'YES', status: 'ONLINE', growth_pct_per_day: 0.20, daily_growth_gb: 0.4, days_to_full: 230, history_days: 14, predicted_full_date: isoAgo(-230 * 1440), datafiles: [{ file_name: '/u01/oradata/DEVDB1/dev_data01.dbf', bytes_gb: 160, used_gb: 108, max_gb: 200, autoextensible: 'YES' }] },
  { db_id: 14, database_id: 14, database_name: 'RNDDB26', db_name: 'RNDDB26', pdb_name: 'LAB_PDB', ts_name: 'LAB_DATA', tablespace_name: 'LAB_DATA', kind: 'PERMANENT', contents: 'PERMANENT', used_pct: 62, pct_used: 62, pct_used_of_max: 62, pct_free: 38, used_gb: 93, allocated_gb: 120, max_gb: 150, free_gb: 57, autoextensible: 'YES', autoextensible_status: 'YES', status: 'ONLINE', growth_pct_per_day: 0.35, daily_growth_gb: 0.5, days_to_full: 114, history_days: 14, predicted_full_date: isoAgo(-114 * 1440), datafiles: [{ file_name: '/u01/oradata/RNDDB26/lab_data01.dbf', bytes_gb: 120, used_gb: 93, max_gb: 150, autoextensible: 'YES' }] },
  { db_id: 15, database_id: 15, database_name: 'RNDDB19', db_name: 'RNDDB19', pdb_name: null, ts_name: 'USERS', tablespace_name: 'USERS', kind: 'PERMANENT', contents: 'PERMANENT', used_pct: 48, pct_used: 48, pct_used_of_max: 48, pct_free: 52, used_gb: 48, allocated_gb: 80, max_gb: 100, free_gb: 52, autoextensible: 'YES', autoextensible_status: 'YES', status: 'ONLINE', growth_pct_per_day: 0.20, daily_growth_gb: 0.2, days_to_full: 260, history_days: 14, predicted_full_date: isoAgo(-260 * 1440), datafiles: [{ file_name: '/u01/oradata/RNDDB19/users01.dbf', bytes_gb: 80, used_gb: 48, max_gb: 100, autoextensible: 'YES' }] },
  { db_id: 20, database_id: 20, database_name: 'ATP_ANALYTICS', db_name: 'ATP_ANALYTICS', pdb_name: null, ts_name: 'DATA', tablespace_name: 'DATA', kind: 'PERMANENT', contents: 'PERMANENT', used_pct: 40, pct_used: 40, pct_used_of_max: 40, pct_free: 60, used_gb: 412.8, allocated_gb: 512, max_gb: 1024, free_gb: 611.2, autoextensible: 'YES', autoextensible_status: 'YES', status: 'ONLINE', growth_pct_per_day: 0.27, daily_growth_gb: 2.8, days_to_full: 218, history_days: 14, predicted_full_date: isoAgo(-218 * 1440), datafiles: [{ file_name: '+DATA/ATP_ANALYTICS/data01.dbf', bytes_gb: 512, used_gb: 412.8, max_gb: 1024, autoextensible: 'YES' }] },
];

const DEMO_ARCH_POINTS = Array.from({ length: 24 }, (_, i) => ({
  t: isoAgo((23 - i) * 60),
  hour: new Date(NOW_MS - (23 - i) * 3600000).getHours(),
  fra_pct: 36 + Math.round(Math.sin(i / 3) * 6 + i * 0.2),
  switches: 4 + (i % 5),
  mb: 900 + (i % 4) * 320,
}));

const DEMO_BACKUP_JOBS = [
  { id: 1, session_key: 4812, type: 'DB FULL', input_type: 'DB FULL', status: 'COMPLETED', start: isoAgo(720), start_time: fmtTs(720), end_time: fmtTs(685), elapsed_s: 2100, elapsed_seconds: 2100, duration_sec: 2100, input_gb: 612.0, output_gb: 482.4, output_bytes: 517972017152, output_bytes_display: '482.4 GB', output_device_type: 'SBT_TAPE', device_type: 'SBT_TAPE', compression_ratio: 1.27 },
  { id: 2, session_key: 4815, type: 'ARCHIVELOG', input_type: 'ARCHIVELOG', status: 'COMPLETED', start: isoAgo(180), start_time: fmtTs(180), end_time: fmtTs(176), elapsed_s: 240, elapsed_seconds: 240, duration_sec: 240, input_gb: 18.4, output_gb: 14.2, output_bytes: 15247133900, output_bytes_display: '14.2 GB', output_device_type: 'DISK', device_type: 'DISK', compression_ratio: 1.30 },
  { id: 3, session_key: 4809, type: 'DB INCR', input_type: 'DB INCR', status: 'COMPLETED', start: isoAgo(1440), start_time: fmtTs(1440), end_time: fmtTs(1425), elapsed_s: 900, elapsed_seconds: 900, duration_sec: 900, input_gb: 52.1, output_gb: 38.7, output_bytes: 41553808588, output_bytes_display: '38.7 GB', output_device_type: 'DISK', device_type: 'DISK', compression_ratio: 1.35 },
  { id: 4, session_key: 4801, type: 'DB INCR', input_type: 'DB INCR', status: 'COMPLETED', start: isoAgo(2880), start_time: fmtTs(2880), end_time: fmtTs(2864), elapsed_s: 960, elapsed_seconds: 960, duration_sec: 960, input_gb: 49.0, output_gb: 36.4, output_bytes: 39084200000, output_bytes_display: '36.4 GB', output_device_type: 'DISK', device_type: 'DISK', compression_ratio: 1.35 },
];

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function parseBody(opts) {
  try { return opts && opts.body ? JSON.parse(opts.body) : {}; } catch { return {}; }
}

function dbById(id) {
  const st = getState();
  const num = Number(id);
  return st.databases.find((d) => d.id === num) || st.databases[0];
}

function handleDemoApi(url, opts = {}) {
  const st = getState();
  const u = new URL(url, window.location.origin);
  const p = u.pathname;
  const q = u.searchParams;
  const method = (opts.method || 'GET').toUpperCase();
  const body = parseBody(opts);

  if (p === '/api/health') return jsonRes({ ok: true, mode: 'demo', version: '3.7.0', scenario: st._sc });
  if (p === '/api/version') return jsonRes({ version: '3.7.0', name: 'Phase 3 — ATP', schema: '060', agent: '1.32.0', latest_batch: '86' });
  if (p === '/api/auth/me') {
    return sessionStorage.getItem('dbops_demo_auth') === '1'
      ? jsonRes(DEMO_USER)
      : jsonRes({ error: 'Not signed in' }, 401);
  }
  if (p === '/api/auth/login' && method === 'POST') {
    sessionStorage.setItem('dbops_demo_auth', '1');
    return jsonRes(DEMO_USER);
  }
  if (p === '/api/auth/logout' && method === 'POST') {
    sessionStorage.removeItem('dbops_demo_auth');
    return jsonRes({ ok: true });
  }

  // Registry & Overview
  if (p === '/api/registry/servers') {
    if (getDemoEngine() === 'mysql') {
      const mysqlReg = [
        { id: 70, hostname: 'mysql-prod-01.example.com', ip: '10.0.50.11', os: 'Ubuntu 24.04 LTS', environment: 'PROD', connectionMethod: 'agent', agentStatus: 'ACTIVE', setupDone: true, agent: { status: 'ONLINE', reported_version: '2.0.0-preview', last_seen: isoAgo(1) }, databases: [{ id: 30, name: 'MYSQL_ORDERS', dbType: 'MYSQL', engine: 'MYSQL', cdbMode: 'NONCDB', role: 'PRIMARY', version: '8.4.3', sid: 'MYSQL_ORDERS', environment: 'PROD', pdbs: [] }, { id: 32, name: 'MYSQL_BILLING', dbType: 'MYSQL', engine: 'MYSQL', cdbMode: 'NONCDB', role: 'PRIMARY', version: '8.4.3', sid: 'MYSQL_BILLING', environment: 'PROD', pdbs: [] }] },
        { id: 71, hostname: 'mysql-prod-02.example.com', ip: '10.0.50.12', os: 'Ubuntu 24.04 LTS', environment: 'PROD', connectionMethod: 'agent', agentStatus: 'ACTIVE', setupDone: true, agent: { status: 'ONLINE', reported_version: '2.0.0-preview', last_seen: isoAgo(1) }, databases: [{ id: 31, name: 'MYSQL_ORDERS_REPLICA', dbType: 'MYSQL', engine: 'MYSQL', cdbMode: 'NONCDB', role: 'REPLICA', version: '8.4.3', sid: 'MYSQL_ORDERS_REPLICA', environment: 'PROD', pdbs: [] }] },
        { id: 72, hostname: 'mysql-test-01.example.com', ip: '10.0.51.11', os: 'Ubuntu 24.04 LTS', environment: 'TEST', connectionMethod: 'agent', agentStatus: 'ACTIVE', setupDone: true, agent: { status: 'ONLINE', reported_version: '2.0.0-preview', last_seen: isoAgo(2) }, databases: [{ id: 33, name: 'MYSQL_QA', dbType: 'MYSQL', engine: 'MYSQL', cdbMode: 'NONCDB', role: 'PRIMARY', version: '8.4.3', sid: 'MYSQL_QA', environment: 'TEST', pdbs: [] }] },
        { id: 73, hostname: 'mysql-dev-01.example.com', ip: '10.0.52.11', os: 'Ubuntu 24.04 LTS', environment: 'DEV', connectionMethod: 'agent', agentStatus: 'ACTIVE', setupDone: true, agent: { status: 'ONLINE', reported_version: '2.0.0-preview', last_seen: isoAgo(2) }, databases: [{ id: 34, name: 'MYSQL_DEV', dbType: 'MYSQL', engine: 'MYSQL', cdbMode: 'NONCDB', role: 'PRIMARY', version: '8.4.3', sid: 'MYSQL_DEV', environment: 'DEV', pdbs: [] }] },
      ];
      return jsonRes({ servers: mysqlReg, latestAgentVersion: '2.0.0-preview' });
    }
    return jsonRes({ servers: REG_SERVERS, latestAgentVersion: '1.32.0' });
  }
  if (p === '/api/overview') {
    const total_gb = Math.round(st.databases.reduce((a, d) => a + d.size_gb, 0) * 10) / 10;
    const down = st.databases.filter((d) => d.instance_status === 'DOWN').length;
    const warn = st.databases.filter((d) => d.status === 'warn').length;
    const ok = st.databases.length - down - warn;
    const critAlerts = st.alerts.filter((a) => a.sev === 'crit' && a.status === 'OPEN').length;
    const warnAlerts = st.alerts.filter((a) => a.sev === 'warn' && a.status === 'OPEN').length;
    return jsonRes({
      generated_at: isoAgo(0),
      servers: st.servers,
      databases: st.databases,
      top_tablespaces: DEMO_TABLESPACES,
      alerts: st.alerts.filter((a) => a.status === 'OPEN' && !a.snoozed_until),
      recent_jobs: [{ id: 901, action_name: 'read_tablespaces', target_name: 'PRODDB1', status: 'COMPLETED', actor: 'scheduler', created_at: isoAgo(5) }],
      transitions: [],
      planned: st.maintenance,
      counts: {
        servers: { ok: st.servers.filter((x) => x.status === 'ok').length, warn: st.servers.filter((x) => x.status === 'warn').length, offline: 0 },
        databases: { ok, warn, down },
        alerts: { crit: critAlerts, warn: warnAlerts },
        total_db_gb: total_gb,
      },
    });
  }

  // Alerts + Stateful Alert Actions
  if (p === '/api/alerts') return jsonRes({ alerts: st.alerts, items: st.alerts, total: st.alerts.length });
  let m;
  if ((m = /^\/api\/alerts\/(\d+)$/.exec(p))) {
    const a = st.alerts.find((x) => String(x.id) === m[1]) || st.alerts[0] || {};
    return jsonRes({ alert: a, timeline: [{ at: a.first_seen || isoAgo(10), kind: 'opened', text: 'Alert opened' }], runbook: null });
  }
  if ((m = /^\/api\/alerts\/(\d+)\/(ack|unack|note|assign|snooze|unsnooze|close|fix)$/.exec(p)) && method === 'POST') {
    const a = st.alerts.find((x) => String(x.id) === m[1]);
    if (a) {
      if (m[2] === 'ack') { a.ack_by = DEMO_USER.username; a.ack_at = isoAgo(0); }
      if (m[2] === 'unack') { a.ack_by = null; }
      if (m[2] === 'assign') { a.assigned_to = body.to || DEMO_USER.username; }
      if (m[2] === 'snooze') { a.snoozed_until = isoAgo(-60); }
      if (m[2] === 'unsnooze') { a.snoozed_until = null; }
      if (m[2] === 'close') { a.status = 'CLOSED'; }
    }
    return jsonRes({ ok: true, alert: a });
  }

  // Database start/stop simulation & Cataloged actions
  if ((m = /^\/api\/databases\/(\d+)\/instance$/.exec(p)) && method === 'POST') {
    const d = st.databases.find((x) => String(x.id) === m[1]);
    if (d) {
      const mode = String(body.action || body.mode || '').toLowerCase();
      if (mode.includes('shut') || mode === 'stop') {
        d.instance_status = 'DOWN'; d.open_mode = 'MOUNTED'; d.status = 'crit'; d.sessions_active = 0;
      } else if (mode === 'mount') {
        d.instance_status = 'MOUNTED'; d.open_mode = 'MOUNTED'; d.status = 'warn';
      } else {
        d.instance_status = 'OPEN'; d.open_mode = mode.includes('read') ? 'READ ONLY' : 'READ WRITE'; d.status = 'ok'; d.sessions_active = 12;
      }
    }
    return jsonRes({ ok: true, job_id: ++st.nextJobId, status: 'COMPLETED', database: d });
  }
  if (p === '/api/actions/trigger' && method === 'POST') {
    const jid = ++st.nextJobId;
    st.jobs[jid] = { job_id: jid, status: 'COMPLETED', finished: true, output: `Demo action "${body.action || 'action'}" completed.` };
    return jsonRes({ ok: true, job_id: jid });
  }
  if (p === '/api/actions/job') {
    const jid = q.get('id');
    return jsonRes(st.jobs[jid] || { job_id: jid, status: 'COMPLETED', finished: true, output: 'Done.' });
  }

  // Current DB / Server / Tablespaces / PDBs
  if (p === '/api/cur/database' || p === '/api/cur/db') {
    const d = dbById(q.get('id') || q.get('database_id'));
    return jsonRes({ db: { ...d, cpu_pct: 31, mem_pct: 62, sga_gb: 32, pga_gb: 8 }, ...d });
  }
  if (p === '/api/cur/pdbs') return jsonRes({ pdbs: dbById(q.get('database_id')).pdb_list || [] });
  if (p === '/api/cur/tablespaces' || p === '/api/capacity/tablespaces') {
    const id = q.get('database_id');
    if (getDemoEngine() === 'mysql') {
      const mysqlTs = [
        { db_id: 30, database_id: 30, database_name: 'MYSQL_ORDERS', db_name: 'MYSQL_ORDERS', ts_name: 'orders_ibd', tablespace_name: 'orders_ibd', kind: 'INNODB', contents: 'INNODB', used_pct: 68, pct_used: 68, pct_used_of_max: 68, pct_free: 32, used_gb: 245, allocated_gb: 300, max_gb: 360, free_gb: 115, autoextensible: 'YES', autoextensible_status: 'YES', status: 'ONLINE', growth_pct_per_day: 0.42, daily_growth_gb: 1.5, days_to_full: 76, history_days: 14, predicted_full_date: isoAgo(-76 * 1440), datafiles: [{ file_name: '/var/lib/mysql/orders/orders.ibd', bytes_gb: 300, used_gb: 245, max_gb: 360, autoextensible: 'YES' }] },
        { db_id: 32, database_id: 32, database_name: 'MYSQL_BILLING', db_name: 'MYSQL_BILLING', ts_name: 'billing_ibd', tablespace_name: 'billing_ibd', kind: 'INNODB', contents: 'INNODB', used_pct: 52, pct_used: 52, pct_used_of_max: 52, pct_free: 48, used_gb: 112, allocated_gb: 150, max_gb: 215, free_gb: 103, autoextensible: 'YES', autoextensible_status: 'YES', status: 'ONLINE', growth_pct_per_day: 0.25, daily_growth_gb: 0.5, days_to_full: 206, history_days: 14, predicted_full_date: isoAgo(-206 * 1440), datafiles: [{ file_name: '/var/lib/mysql/billing/invoices.ibd', bytes_gb: 150, used_gb: 112, max_gb: 215, autoextensible: 'YES' }] },
      ];
      const rows = id ? mysqlTs.filter((t) => String(t.db_id) === String(id)) : mysqlTs;
      return jsonRes({ tablespaces: rows.length ? rows : mysqlTs });
    }
    const rows = id ? DEMO_TABLESPACES.filter((t) => String(t.db_id) === String(id)) : DEMO_TABLESPACES;
    return jsonRes({ tablespaces: rows.length ? rows : DEMO_TABLESPACES });
  }
  if (p === '/api/cur/arch-history') return jsonRes({ days: 7, points: DEMO_ARCH_POINTS, current: { fra_pct: 41 }, missing: false });
  if (p === '/api/cur/backup-history') return jsonRes({ days: 14, jobs: DEMO_BACKUP_JOBS, current: DEMO_BACKUP_JOBS[0], missing: false });
  if (p === '/api/cur/server') {
    const id = Number(q.get('id') || q.get('server_id') || 1);
    const s = st.servers.find((x) => x.id === id) || st.servers[0];
    const parts = [
      { mount: '/', total_gb: 80, used_gb: 34, avail_gb: 46, used_pct: 42 },
      { mount: '/u01', total_gb: 500, used_gb: Math.round(500 * (s.disk_max || 68) / 100), avail_gb: Math.round(500 * (100 - (s.disk_max || 68)) / 100), used_pct: s.disk_max || 68 },
      { mount: '/backup', total_gb: 1000, used_gb: 410, avail_gb: 590, used_pct: 41 },
    ];
    return jsonRes({
      server: { ...s, mem: s.mem_pct, collected_at: isoAgo(1), agent_status: 'VERIFIED', agent_version: '1.32.0', install_path: '/opt/dbops/agent', persistence: 'systemd (dbops-agent.service)', reported_hostname: s.hostname, uptime: '45d 00h', mem_total_gb: 64, mem_used_gb: Math.round(64 * (s.mem_pct / 100)), filesystems: parts },
      filesystems: parts,
    });
  }

  // Live DB tabs
  if (p === '/api/cur/live/health') {
    const d = dbById(q.get('database_id'));
    const h = {
      available: true, status: d.status, instance_status: d.instance_status, open_mode: d.open_mode, version: d.version, uptime: d.uptime,
      checks: {
        invalid_objects: { count: d.id === 10 ? 1 : 0, details: d.id === 10 ? [{ owner: 'APP_CORE', object_name: 'PKG_BILLING', object_type: 'PACKAGE BODY' }] : [] },
        unusable_indexes: { count: 0, details: [] },
        disabled_triggers: { count: 0, details: [] },
        failed_jobs: { count: 0, details: [] },
        disabled_constraints: { count: 0, details: [] },
        stale_stats: { count: 0, details: [] },
      },
      warnings: [],
    };
    return jsonRes({ health: h, ...h });
  }
  if (p === '/api/cur/live/tablespaces') {
    const id = q.get('database_id');
    const rows = DEMO_TABLESPACES.filter((t) => String(t.db_id) === String(id));
    return jsonRes({ tablespaces: { available: true, tablespaces: rows.length ? rows : DEMO_TABLESPACES.slice(0, 2), warnings: [] } });
  }
  if (p === '/api/cur/live/sessions') {
    const sess = [
      { sid: 142, serial: 4921, username: 'APP_SVC', osuser: 'appuser', machine: 'app-node-01', program: 'JDBC Thin Client', status: 'ACTIVE', type: 'USER', sql_id: '7x9k2m1p8q3z', event: 'db file sequential read', seconds_in_wait: 1, logon_time: fmtTs(120) },
      { sid: 218, serial: 1104, username: 'REPORT_RO', osuser: 'bi_svc', machine: 'bi-node-02', program: 'python@bi-node-02', status: 'ACTIVE', type: 'USER', sql_id: '3n8v5b2w9r1t', event: 'CPU + Wait for CPU', seconds_in_wait: 0, logon_time: fmtTs(45) },
      { sid: 305, serial: 8832, username: 'BATCH_ETL', osuser: 'etl', machine: 'etl-01', program: 'sqlplus@etl-01', status: 'INACTIVE', type: 'USER', sql_id: null, event: 'SQL*Net message from client', seconds_in_wait: 14, logon_time: fmtTs(300) },
    ];
    return jsonRes({ sessions: { available: true, summary: { total: 42, active: 12, inactive: 30, blocked: 0, background: 28 }, active: sess.filter((x) => x.status === 'ACTIVE'), sessions: sess } });
  }
  if (p === '/api/cur/live/dataguard' || p === '/api/cur/live/dggroup') {
    const lag = st._sc === 'incident' ? 1080 : 2;
    const dg = {
      available: true, configured: true, overall: lag > 60 ? 'crit' : 'ok',
      role: 'PRIMARY', protection_mode: 'MAXIMUM PERFORMANCE', sync_status: lag > 60 ? 'LAG' : 'SYNC',
      apply_lag_sec: lag, transport_lag_sec: 0, mrp_status: 'APPLYING_ON_STANDBY', switchover_ready: lag <= 60,
      primary: { id: 10, db_id: 10, name: 'PRODDB1', db_unique_name: 'PRODDB1_PRIM', role: 'PRIMARY', open_mode: 'READ WRITE', status: ['OK'], current_seq: 4821, host: 'ora-prod-01.example.com' },
      standbys: [{ id: 11, db_id: 11, name: 'PRODDB1_DR', db_unique_name: 'PRODDB1_STBY', role: 'PHYSICAL STANDBY', open_mode: 'MOUNTED', status: lag > 60 ? ['APPLY LAG'] : ['OK'], transport_lag_s: 0, apply_lag_s: lag, mrp_status: 'APPLYING_ON_STANDBY', host: 'ora-prod-02.example.com' }],
      recent_logs: [
        { sequence: 4821, thread: 1, applied: 'YES', first_time: fmtTs(25), next_time: fmtTs(8) },
        { sequence: 4820, thread: 1, applied: 'YES', first_time: fmtTs(55), next_time: fmtTs(25) },
      ],
      history: { daily: [{ day: isoAgo(1440), max_apply_lag_s: 4, episodes: 0 }, { day: isoAgo(0), max_apply_lag_s: lag, episodes: lag > 60 ? 2 : 0 }] },
      members: [
        { id: 10, name: 'PRODDB1', role: 'PRIMARY', open_mode: 'READ WRITE', status: 'ok', transport_lag_sec: 0, apply_lag_sec: 0 },
        { id: 11, name: 'PRODDB1_DR', role: 'PHYSICAL STANDBY', open_mode: 'MOUNTED', status: 'ok', transport_lag_sec: 0, apply_lag_sec: lag },
      ],
    };
    return jsonRes({ dggroup: dg, dataguard: dg, ...dg });
  }
  if (p === '/api/cur/live/objects') {
    return jsonRes({
      objects: {
        available: true,
        summary: [{ object_type: 'TABLE', valid: 412, invalid: 0 }, { object_type: 'INDEX', valid: 680, invalid: 0 }, { object_type: 'PACKAGE', valid: 94, invalid: 1 }],
        objects: [
          { owner: 'APP_CORE', object_name: 'ORDERS', object_type: 'TABLE', status: 'VALID', last_ddl_time: fmtTs(4320) },
          { owner: 'APP_CORE', object_name: 'INVOICES', object_type: 'TABLE', status: 'VALID', last_ddl_time: fmtTs(2880) },
          { owner: 'APP_CORE', object_name: 'PKG_BILLING', object_type: 'PACKAGE BODY', status: 'INVALID', last_ddl_time: fmtTs(90) },
        ],
      },
    });
  }
  if (p === '/api/cur/live/relations') {
    const d = dbById(q.get('database_id'));
    const mode = q.get('mode') || 'database';
    let focus = { id: `DB:${d.name}` };
    let nodes = [
      { id: `DB:${d.name}`, name: d.name, type: 'DATABASE', role: d.role, open_mode: d.open_mode },
      ...(d.pdb_list || []).map((pb) => ({ id: `PDB:${pb.name}`, name: pb.name, type: 'PDB', open_mode: pb.open_mode, gb: pb.size_gb })),
      { id: 'TS:APP_DATA', name: 'APP_DATA', type: 'TABLESPACE', gb: 370, contents: 'PERMANENT' },
      { id: 'TS:USERS', name: 'USERS', type: 'TABLESPACE', gb: 122, contents: 'PERMANENT' },
      { id: 'OBJ:APP_CORE.ORDERS', name: 'APP_CORE.ORDERS', type: 'TABLE', status: 'VALID' },
      { id: 'OBJ:APP_CORE.INVOICES', name: 'APP_CORE.INVOICES', type: 'TABLE', status: 'VALID' },
      { id: 'USER:APP_CORE', name: 'APP_CORE', type: 'USER', status: 'OPEN' },
      ...(d.id === 10 ? [{ id: 'DB:PRODDB1_DR', name: 'PRODDB1_DR', type: 'DATABASE', role: 'PHYSICAL STANDBY', open_mode: 'MOUNTED' }] : []),
    ];
    let edges = [
      ...(d.pdb_list || []).map((pb) => ({ kind: 'contains', from: `DB:${d.name}`, to: `PDB:${pb.name}` })),
      { kind: 'largest', from: `DB:${d.name}`, to: 'TS:APP_DATA' },
      { kind: 'largest', from: `DB:${d.name}`, to: 'TS:USERS' },
      { kind: 'holds', from: `DB:${d.name}`, to: 'USER:APP_CORE' },
      { kind: 'owns', from: 'USER:APP_CORE', to: 'OBJ:APP_CORE.ORDERS' },
      { kind: 'owns', from: 'USER:APP_CORE', to: 'OBJ:APP_CORE.INVOICES' },
      ...(d.id === 10 ? [{ kind: 'peer', from: `DB:${d.name}`, to: 'DB:PRODDB1_DR' }] : []),
    ];
    if (mode === 'object') {
      const obj = `${q.get('owner') || 'APP_CORE'}.${q.get('object') || 'ORDERS'}`;
      focus = { id: `OBJ:${obj}` };
      nodes = [
        { id: `OBJ:${obj}`, name: obj, type: 'TABLE', status: 'VALID' },
        { id: 'OBJ:APP_CORE.CUSTOMERS', name: 'APP_CORE.CUSTOMERS', type: 'TABLE', status: 'VALID' },
        { id: 'OBJ:APP_CORE.ORDER_ITEMS', name: 'APP_CORE.ORDER_ITEMS', type: 'TABLE', status: 'VALID' },
        { id: 'OBJ:APP_CORE.IDX_ORDERS_CUST', name: 'IDX_ORDERS_CUST', type: 'INDEX', columns: 'CUSTOMER_ID', status: 'VALID' },
        { id: 'OBJ:APP_CORE.TRG_ORDERS_AUD', name: 'TRG_ORDERS_AUD', type: 'TRIGGER', timing: 'AFTER', event: 'INSERT OR UPDATE', status: 'ENABLED' },
        { id: 'TS:APP_DATA', name: 'APP_DATA', type: 'TABLESPACE', gb: 370 },
      ];
      edges = [
        { kind: 'part_of', from: `OBJ:${obj}`, to: 'TS:APP_DATA' },
        { kind: 'fk_parent', from: `OBJ:${obj}`, to: 'OBJ:APP_CORE.CUSTOMERS' },
        { kind: 'fk_child', from: `OBJ:${obj}`, to: 'OBJ:APP_CORE.ORDER_ITEMS' },
        { kind: 'index', from: `OBJ:${obj}`, to: 'OBJ:APP_CORE.IDX_ORDERS_CUST' },
        { kind: 'trigger', from: `OBJ:${obj}`, to: 'OBJ:APP_CORE.TRG_ORDERS_AUD' },
      ];
    } else if (mode === 'tablespace') {
      const ts = q.get('tablespace') || 'APP_DATA';
      focus = { id: `TS:${ts}` };
      nodes = [
        { id: `TS:${ts}`, name: ts, type: 'TABLESPACE', gb: 370, contents: 'PERMANENT' },
        { id: 'OBJ:APP_CORE.ORDERS', name: 'APP_CORE.ORDERS', type: 'TABLE', gb: 142 },
        { id: 'OBJ:APP_CORE.ORDER_ITEMS', name: 'APP_CORE.ORDER_ITEMS', type: 'TABLE', gb: 198 },
        { id: 'USER:APP_CORE', name: 'APP_CORE', type: 'USER', status: 'OPEN' },
      ];
      edges = [
        { kind: 'largest', from: `TS:${ts}`, to: 'OBJ:APP_CORE.ORDER_ITEMS' },
        { kind: 'largest', from: `TS:${ts}`, to: 'OBJ:APP_CORE.ORDERS' },
        { kind: 'holds', from: `TS:${ts}`, to: 'USER:APP_CORE' },
      ];
    } else if (mode === 'principal') {
      const pr = q.get('principal') || 'APP_CORE';
      focus = { id: `USER:${pr}` };
      nodes = [
        { id: `USER:${pr}`, name: pr, type: 'USER', status: 'OPEN' },
        { id: 'ROLE:CONNECT', name: 'CONNECT', type: 'ROLE' },
        { id: 'ROLE:RESOURCE', name: 'RESOURCE', type: 'ROLE' },
        { id: 'OBJ:APP_CORE.ORDERS', name: 'APP_CORE.ORDERS', type: 'TABLE', gb: 142 },
        { id: 'TS:APP_DATA', name: 'APP_DATA', type: 'TABLESPACE', gb: 370 },
      ];
      edges = [
        { kind: 'has_role', from: `USER:${pr}`, to: 'ROLE:CONNECT' },
        { kind: 'has_role', from: `USER:${pr}`, to: 'ROLE:RESOURCE' },
        { kind: 'owns_largest', from: `USER:${pr}`, to: 'OBJ:APP_CORE.ORDERS' },
        { kind: 'storage', from: `USER:${pr}`, to: 'TS:APP_DATA' },
      ];
    }
    const r = { available: true, found: true, focus, nodes, edges };
    return jsonRes({ relations: r, ...r });
  }
  if (p === '/api/cur/live/backups') return jsonRes({ backups: { available: true, history: DEMO_BACKUP_JOBS, jobs: DEMO_BACKUP_JOBS, last_full: DEMO_BACKUP_JOBS[0], last_arch: DEMO_BACKUP_JOBS[1], total_rows: DEMO_BACKUP_JOBS.length } });
  if (p === '/api/cur/live/archivelog') {
    return jsonRes({
      archivelog: {
        available: true, db: { role: 'PRIMARY' }, archiving: true,
        fra: { size_gb: 200, used_gb: 82, used_pct: 41 },
        inventory: { count: 48, total_mb: 18420, oldest: fmtTs(720), newest: fmtTs(8), unbacked: 0 },
        rate: { logs_24h: 112, mb_24h: 24576, peak_per_hour: 9 },
        deletion_policy: 'APPLIED ON ALL STANDBY',
        destinations: [
          { dest_id: 1, status: 'VALID', target: 'PRIMARY', destination: 'USE_DB_RECOVERY_FILE_DEST' },
          { dest_id: 2, status: 'VALID', target: 'STANDBY', destination: 'PRODDB1_STBY' },
        ],
        per_hour: DEMO_ARCH_POINTS,
        recent: [{ thread: 1, sequence: 4821, first_time: fmtTs(45), next_time: fmtTs(8), mb: 240, backed_up: 'YES' }],
      },
    });
  }
  if (p === '/api/cur/live/redo') {
    return jsonRes({
      redo: {
        available: true, omf: true, size: 512, members: 2,
        groups: [
          { group: 1, thread: 1, size_mb: 512, members: 2, status: 'CURRENT', archived: 'NO', sequence: 4821 },
          { group: 2, thread: 1, size_mb: 512, members: 2, status: 'INACTIVE', archived: 'YES', sequence: 4820 },
          { group: 3, thread: 1, size_mb: 512, members: 2, status: 'INACTIVE', archived: 'YES', sequence: 4819 },
        ],
        per_hour: DEMO_ARCH_POINTS,
      },
    });
  }
  if (p === '/api/cur/live/instance') {
    return jsonRes({
      instance: {
        available: true, mode: 'ASMM', instance: { name: 'PRODDB1', host: 'ora-prod-01.example.com', version: '19.22.0.0.0', status: 'OPEN', startup_time: fmtTs(43200) },
        params: { sga_target: 34359738368, sga_max_size: 34359738368, pga_aggregate_target: 8589934592, pga_aggregate_limit: 17179869184, db_cache_size: 17179869184, shared_pool_size: 8589934592, large_pool_size: 536870912, log_buffer: 134217728 },
        sga_components: [{ name: 'Buffer Cache', gb: 16 }, { name: 'Shared Pool', gb: 8 }, { name: 'Large Pool', gb: 0.5 }, { name: 'Fixed / Redo', gb: 1.5 }],
      },
    });
  }
  if (p === '/api/cur/live/users') {
    return jsonRes({
      users: {
        available: true,
        users: [
          { username: 'APP_CORE', account_status: 'OPEN', oracle_maintained: 'N', default_tablespace: 'APP_DATA', profile: 'APP_PROFILE', expiry_date: isoAgo(-90 * 1440) },
          { username: 'REPORT_RO', account_status: 'OPEN', oracle_maintained: 'N', default_tablespace: 'USERS', profile: 'DEFAULT', expiry_date: isoAgo(-10 * 1440) },
          { username: 'BATCH_ETL', account_status: 'OPEN', oracle_maintained: 'N', default_tablespace: 'APP_DATA', profile: 'APP_PROFILE', expiry_date: null },
        ],
      },
    });
  }
  if (p === '/api/cur/live/profiles') {
    return jsonRes({
      profiles: {
        available: true,
        profiles: [
          { profile: 'DEFAULT', users_count: 1, limits: [{ resource: 'PASSWORD_LIFE_TIME', limit: '180' }, { resource: 'FAILED_LOGIN_ATTEMPTS', limit: '10' }] },
          { profile: 'APP_PROFILE', users_count: 2, limits: [{ resource: 'PASSWORD_LIFE_TIME', limit: 'UNLIMITED' }, { resource: 'SESSIONS_PER_USER', limit: 'UNLIMITED' }] },
        ],
      },
    });
  }
  if (p === '/api/cur/live/fragmentation') return jsonRes({ fragmentation: { available: true, tables: [{ owner: 'APP_CORE', table_name: 'ORDERS', size_mb: 14200, wasted_mb: 1850, pct_wasted: 13 }] } });
  if (p === '/api/cur/live/privileges') { const pv = { available: true, roles: [{ grantee: 'APP_CORE', granted_role: 'CONNECT' }, { grantee: 'APP_CORE', granted_role: 'RESOURCE' }], sys_privs: [] }; return jsonRes({ privileges: pv, ...pv }); }
  if (p === '/api/cur/live/parameters') {
    if (getDemoEngine() === 'mysql') {
      return jsonRes({
        parameters: {
          available: true, using_spfile: true, spfile: '/etc/my.cnf', truncated: false,
          params: [
            { name: 'innodb_buffer_pool_size', value: '24G', isdefault: 'FALSE', issys_modifiable: 'IMMEDIATE' },
            { name: 'max_connections', value: '1000', isdefault: 'FALSE', issys_modifiable: 'IMMEDIATE' },
            { name: 'binlog_format', value: 'ROW', isdefault: 'TRUE', issys_modifiable: 'IMMEDIATE' },
            { name: 'sync_binlog', value: '1', isdefault: 'TRUE', issys_modifiable: 'IMMEDIATE' },
          ],
        },
      });
    }
    return jsonRes({
      parameters: {
        available: true, using_spfile: true, spfile: '+DATA/PRODDB1/spfilePRODDB1.ora', truncated: false,
        params: [
          { name: 'sga_target', value: '32G', isdefault: 'FALSE', issys_modifiable: 'IMMEDIATE' },
          { name: 'pga_aggregate_target', value: '8G', isdefault: 'FALSE', issys_modifiable: 'IMMEDIATE' },
          { name: 'processes', value: '1500', isdefault: 'FALSE', issys_modifiable: 'FALSE' },
        ],
      },
    });
  }
  if (p === '/api/cur/live/alertlog') { const al = { available: true, lines: [{ ts: fmtTs(12), level: 'INFO', text: 'Thread 1 advanced to log sequence 4821 (LGWR switch)' }, { ts: fmtTs(64), level: 'INFO', text: 'Completed checkpoint up to RBA [0x12d5.2.10]' }] }; return jsonRes({ alertlog: al, ...al }); }
  if (p === '/api/cur/live/downtime') {
    const d = dbById(q.get('database_id'));
    const hist = [
      { sr_no: 1, events: d.instance_status === 'DOWN' ? 'SHUTDOWN ABORT' : 'NORMAL RESTART', startup_time: d.instance_status === 'DOWN' ? null : fmtTs(14400), shutdown_time: fmtTs(14408), downtime_min: 8, age_h: 240, open: d.instance_status === 'DOWN' },
      { sr_no: 2, events: 'PATCH WINDOW', startup_time: fmtTs(43200), shutdown_time: fmtTs(43215), downtime_min: 15, age_h: 720, open: false },
    ];
    const dt = {
      available: true,
      summary: { downtime_min_30d: 8, downtime_min_365d: 23, events_30d: 1, events_365d: 2, last_event_at: fmtTs(14400), total_rows: 2 },
      facts: { uptime_s: d.instance_status === 'DOWN' ? 0 : 864000, last_heartbeat: isoAgo(1) },
      history: hist,
      events: hist,
    };
    return jsonRes({ downtime: dt, ...dt });
  }
  if (/^\/api\/databases\/\d+\/alert-watch$/.test(p)) return jsonRes({ watching: true, ignore_count: 4, last_shutdown: 'NORMAL' });

  // ATP Area & History
  if (p === '/api/atp/databases') return jsonRes({ databases: st.databases.filter((d) => d.db_type === 'ATP') });
  if (p === '/api/atp/history' || p === '/api/atp/history/all' || p === '/api/atp/history/autoscale') {
    const peak = st._sc === 'atp_spike' ? 10.2 : 6.3;
    const pts = Array.from({ length: 24 }, (_, i) => ({
      ts: isoAgo((23 - i) * 60),
      cpu_base: 4, cpu_ceiling: 12,
      cpu_used: +(2.1 + Math.abs(Math.sin(i / 2.5)) * (peak - 2)).toFixed(2),
      active_sessions: st._sc === 'atp_spike' ? 42 + (i % 22) : 8 + (i % 14),
      queued_sessions: st._sc === 'atp_spike' && i > 18 ? 6 : 0,
      storage_used_gb: +(405 + i * 0.32).toFixed(1),
      storage_total_gb: 1024,
    }));
    return jsonRes({
      ok: true,
      summary: { sentence: `Auto-scaling active (4 → 12 ECPUs); peak ${peak} ECPUs during ETL window.`, base_ecpu: 4, max_ecpu: 12, peak_ecpu: peak },
      points: pts, samples: pts,
      autoscale: { enabled: true, base_ecpu: 4, max_ecpu: 12 },
      storage_days_to_full: 218,
    });
  }
  if (p === '/api/atp/buckets') return jsonRes({ databases: [{ id: 20, name: 'ATP_ANALYTICS' }], buckets: [{ label: 'bucket1', bucket_name: 'dbops-backups-1' }, { label: 'bucket2', bucket_name: 'dbops-backups-2' }] });
  if (p === '/api/atp/bucket-objects/all') {
    return jsonRes({
      buckets: [
        {
          label: 'bucket1', bucket_name: 'dbops-backups-1', ok: true,
          objects: [
            { name: 'EXPDP_ATP_20261223_01.dmp', bytes: 4294967296, time_created: isoAgo(360), etag: 'e1' },
            { name: 'EXPDP_ATP_20261223_02.dmp', bytes: 4120000000, time_created: isoAgo(355), etag: 'e2' },
            { name: 'EXPDP_ATP_20261223.log', bytes: 48200, time_created: isoAgo(350), etag: 'e3' },
          ],
        },
        { label: 'bucket2', bucket_name: 'dbops-backups-2', ok: true, objects: [] },
      ],
    });
  }
  if (p === '/api/atp/findings') return jsonRes({ findings: [{ id: 1, category: 'compute', severity: 'INFO', title: 'Auto-scaling active during 02:00 UTC ETL window', detail: 'Peak ECPUs observed within ceiling.' }] });
  if (p === '/api/atp/pack') {
    return jsonRes({
      ok: true, pack: q.get('pack') || 'overview', at: isoAgo(1),
      data: { ok: true, sections: [{ id: 'summary', title: 'Status summary', kind: 'auto', ok: true, rows: [{ metric: 'ECPU Allocation', value: '4 base → 12 max' }, { metric: 'Storage Used', value: '412.8 / 1024 GB (40%)' }, { metric: 'Active Sessions', value: '19' }] }] },
    });
  }

  // Broadcasts, Maintenance, Audit, Admin
  if (p === '/api/broadcasts' && method === 'POST') {
    const b = { id: Date.now(), body: body.body || '', kind: body.kind || 'info', from: DEMO_USER.username, created_at: isoAgo(0) };
    st.broadcasts.unshift(b);
    return jsonRes({ ok: true, broadcast: b });
  }
  if (p.startsWith('/api/broadcasts')) return jsonRes({ received: st.broadcasts, sent: st.broadcasts, broadcasts: st.broadcasts, items: st.broadcasts, unread: 0, templates: [], directory: { users: [DEMO_USER], groups: [] } });
  if (p === '/api/maintenance' && method === 'POST') {
    const w = { id: Date.now(), ...body };
    st.maintenance.push(w);
    return jsonRes({ ok: true, window: w });
  }
  if (p.startsWith('/api/maintenance')) return jsonRes({ windows: st.maintenance, items: st.maintenance, active: [] });
  if (p === '/api/audit/facets') return jsonRes({ actors: ['demo.dba', 'scheduler'], actions: ['read_tablespaces', 'ack_alert'], ips: ['10.0.10.11'] });
  if (p === '/api/audit/summary') return jsonRes({ total: 24, failed: 0, writes: 3, adminChanges: 2, actors: 2, changes: 5, loginOk: 12, loginFailed: 0, denied: 0, people: 2, eventsReady: true });
  if (p === '/api/audit/signins') return jsonRes({ byIp: [{ ip: '10.0.10.11', ok: 12, failed: 0, accounts: 0, lastAt: isoAgo(1) }], byUser: [{ username: 'demo.dba', ok: 12, failed: 0, lastAt: isoAgo(1) }], ready: true });
  if (p === '/api/audit/people') return jsonRes({ people: [{ actor: 'demo.dba', count: 14, failed: 0 }, { actor: 'scheduler', count: 10, failed: 0 }] });
  if (p === '/api/audit/sessions') return jsonRes({ sessions: [{ id: 1, username: 'demo.dba', role: 'DBA_ADMIN', scope: 'PROD, TEST, DEV, RND', ip: '10.0.10.11', created_at: isoAgo(30), last_seen: isoAgo(1), expires_at: isoAgo(-450) }] });
  if (p.startsWith('/api/audit')) {
    const entries = [
      { key: '1', id: 1, at: isoAgo(5), actor: 'scheduler', category: 'READ', action: 'read_tablespaces', targetType: 'DATABASE', targetId: 10, target: 'PRODDB1', ip: '10.0.10.11', durationMs: 142, version: 1, lane: 'READ', outcome: 'OK' },
      { key: '2', id: 2, at: isoAgo(18), actor: 'demo.dba', category: 'ALERT', action: 'ack_alert', targetType: 'DATABASE', targetId: 12, target: 'TESTDB26', ip: '10.0.10.11', durationMs: 28, version: 1, lane: 'WRITE', outcome: 'OK' },
    ];
    return jsonRes({ entries, events: entries, items: entries, total: entries.length, hasMore: false, next: null });
  }
  if (p.startsWith('/api/notifications')) return jsonRes({ items: [], notifications: [], unread: 0, lastSeen: 0 });
  if (p === '/api/runbooks') return jsonRes({ runbooks: [{ kind: 'tablespace_pct', title: 'Tablespace High Usage', body: '1. Check autoextend maxsize.\n2. Identify top segments.\n3. Add datafile if needed.' }] });
  if (p === '/api/admin/users') return jsonRes({ users: [DEMO_USER] });
  if (p === '/api/admin/alert-thresholds') return jsonRes({ settings: [], env_overrides: {} });
  if (p === '/api/admin/retention') return jsonRes({ rules: [] });
  if (p.startsWith('/api/admin/notify')) return jsonRes({ settings: {}, groups: [], destinations: [], rules: [], deliveries: [] });
  if (p === '/api/credentials') return jsonRes({ credentials: [] });

  return jsonRes({ ok: true, demo: true, items: [], rows: [] });
}

export function isDemoEnabled() {
  if (typeof window === 'undefined') return false;
  if (import.meta.env.VITE_DEMO === '1') return true;
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.get('demo') === '1') {
      sessionStorage.setItem('dbops_demo_auth', '1');
      return true;
    }
  } catch { /* ignore */ }
  return false;
}

export function installDemoFetch() {
  if (!isDemoEnabled() || window.__dbopsDemoInstalled) return;
  window.__dbopsDemoInstalled = true;
  const origFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.startsWith('/api/')) {
      return handleDemoApi(url, init);
    }
    return origFetch(input, init);
  };
}
