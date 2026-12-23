// Lightweight static demo interceptor for GitHub Pages / offline UI previews.
// Activated when VITE_DEMO=1 or ?demo=1 is present.

const DEMO_USER = {
  id: 1,
  username: 'demo.dba',
  displayName: 'Demo DBA',
  email: 'demo@example.com',
  roles: ['DBA_ADMIN'],
  perms: [
    'view.dashboard', 'view.databases', 'view.servers', 'view.alerts',
    'view.audit', 'view.reports', 'view.admin', 'action.ack_alert',
  ],
  envs: ['PROD', 'TEST', 'DEV', 'RND'],
};

const NOW = new Date().toISOString();

const DEMO_SERVERS = [
  { id: 1, hostname: 'ora-prod-01.example.com', ip: '10.0.10.11', env: 'PROD', os: 'Oracle Linux 8.9', cpu_pct: 34, mem_pct: 62, status: 'ONLINE', agent_version: '1.32.0', last_seen: NOW },
  { id: 2, hostname: 'ora-prod-02.example.com', ip: '10.0.10.12', env: 'PROD', os: 'Oracle Linux 8.9', cpu_pct: 28, mem_pct: 58, status: 'ONLINE', agent_version: '1.32.0', last_seen: NOW },
  { id: 3, hostname: 'ora-test-01.example.com', ip: '10.0.20.11', env: 'TEST', os: 'Oracle Linux 9.2', cpu_pct: 19, mem_pct: 44, status: 'ONLINE', agent_version: '1.32.0', last_seen: NOW },
  { id: 4, hostname: 'ora-dev-01.example.com', ip: '10.0.30.11', env: 'DEV', os: 'Oracle Linux 9.2', cpu_pct: 41, mem_pct: 51, status: 'ONLINE', agent_version: '1.32.0', last_seen: NOW },
];

const DEMO_DATABASES = [
  { id: 10, name: 'PRODDB1', db_unique_name: 'PRODDB1_PRIM', env: 'PROD', server_id: 1, hostname: 'ora-prod-01.example.com', engine: 'ORACLE', db_type: 'CDB', version: '19.22.0.0.0', role: 'PRIMARY', open_mode: 'READ WRITE', status: 'UP', total_gb: 1420, used_gb: 980, cpu_pct: 31, active_sessions: 42 },
  { id: 11, name: 'PRODDB1_DR', db_unique_name: 'PRODDB1_STBY', env: 'PROD', server_id: 2, hostname: 'ora-prod-02.example.com', engine: 'ORACLE', db_type: 'CDB', version: '19.22.0.0.0', role: 'PHYSICAL STANDBY', open_mode: 'MOUNTED', status: 'UP', total_gb: 1420, used_gb: 980, cpu_pct: 12, active_sessions: 4 },
  { id: 12, name: 'TESTDB26', db_unique_name: 'TESTDB26', env: 'TEST', server_id: 3, hostname: 'ora-test-01.example.com', engine: 'ORACLE', db_type: 'CDB', version: '26.1.0.0.0', role: 'PRIMARY', open_mode: 'READ WRITE', status: 'UP', total_gb: 480, used_gb: 215, cpu_pct: 16, active_sessions: 11 },
  { id: 13, name: 'DEVDB1', db_unique_name: 'DEVDB1', env: 'DEV', server_id: 4, hostname: 'ora-dev-01.example.com', engine: 'ORACLE', db_type: 'CDB', version: '19.22.0.0.0', role: 'PRIMARY', open_mode: 'READ WRITE', status: 'UP', total_gb: 320, used_gb: 148, cpu_pct: 22, active_sessions: 9 },
  { id: 20, name: 'ATP_ANALYTICS', db_unique_name: 'ATP_ANALYTICS', env: 'PROD', server_id: null, hostname: 'OCI Autonomous', engine: 'ORACLE_ATP', db_type: 'ATP', version: '23ai', role: 'AUTONOMOUS', open_mode: 'READ WRITE', status: 'UP', total_gb: 1024, used_gb: 412, cpu_pct: 38, active_sessions: 18 },
];

const DEMO_PDBS = [
  { id: 101, cdb_id: 10, name: 'CORE_PDB', open_mode: 'READ WRITE', status: 'UP', size_gb: 640, used_gb: 490 },
  { id: 102, cdb_id: 10, name: 'REPORT_PDB', open_mode: 'READ WRITE', status: 'UP', size_gb: 340, used_gb: 210 },
  { id: 103, cdb_id: 12, name: 'APP_PDB', open_mode: 'READ WRITE', status: 'UP', size_gb: 220, used_gb: 112 },
  { id: 104, cdb_id: 13, name: 'DEV_PDB', open_mode: 'READ WRITE', status: 'UP', size_gb: 180, used_gb: 95 },
];

const DEMO_ALERTS = [
  { id: 501, kind: 'tablespace_pct', severity: 'WARN', status: 'OPEN', env: 'PROD', target_type: 'DATABASE', target_id: 10, target_name: 'PRODDB1 / CORE_PDB', title: 'Tablespace USERS at 84% capacity', detail: 'Projected full in 14 days at current growth rate.', first_seen: NOW, last_seen: NOW },
  { id: 502, kind: 'atp_load', severity: 'INFO', status: 'OPEN', env: 'PROD', target_type: 'DATABASE', target_id: 20, target_name: 'ATP_ANALYTICS', title: 'Auto-scaling active (4 → 6 ECPUs)', detail: 'Analytical batch workload triggered temporary CPU scaling.', first_seen: NOW, last_seen: NOW },
];

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function handleDemoApi(url, opts = {}) {
  const u = new URL(url, window.location.origin);
  const p = u.pathname;
  const method = (opts.method || 'GET').toUpperCase();

  if (p === '/api/health') return jsonRes({ ok: true, mode: 'demo', version: '3.7.0' });
  if (p === '/api/version') return jsonRes({ version: '3.7.0', name: 'Phase 3 — ATP & Demo', schema: '060', agent: '1.32.0' });

  if (p === '/api/auth/me') {
    const signedIn = sessionStorage.getItem('dbops_demo_auth') === '1';
    return signedIn ? jsonRes(DEMO_USER) : jsonRes({ error: 'Not signed in' }, 401);
  }
  if (p === '/api/auth/login' && method === 'POST') {
    sessionStorage.setItem('dbops_demo_auth', '1');
    return jsonRes(DEMO_USER);
  }
  if (p === '/api/auth/logout' && method === 'POST') {
    sessionStorage.removeItem('dbops_demo_auth');
    return jsonRes({ ok: true });
  }

  if (p === '/api/registry/tree' || p === '/api/registry') {
    return jsonRes({ servers: DEMO_SERVERS, databases: DEMO_DATABASES, pdbs: DEMO_PDBS, atp: DEMO_DATABASES.filter((d) => d.db_type === 'ATP') });
  }
  if (p === '/api/fleet/summary' || p === '/api/overview') {
    return jsonRes({ servers: DEMO_SERVERS, databases: DEMO_DATABASES, pdbs: DEMO_PDBS, alerts: DEMO_ALERTS });
  }
  if (p === '/api/alerts' || p.startsWith('/api/alerts/')) {
    return jsonRes({ alerts: DEMO_ALERTS, items: DEMO_ALERTS, total: DEMO_ALERTS.length });
  }
  if (p.startsWith('/api/broadcasts')) return jsonRes({ broadcasts: [], items: [], unread: 0 });
  if (p.startsWith('/api/maintenance')) return jsonRes({ windows: [], items: [] });
  if (p.startsWith('/api/audit')) return jsonRes({ events: [], items: [], total: 0 });
  if (p.startsWith('/api/servers')) return jsonRes({ servers: DEMO_SERVERS, items: DEMO_SERVERS });
  if (p.startsWith('/api/databases')) return jsonRes({ databases: DEMO_DATABASES, items: DEMO_DATABASES });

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
