// config/constants.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Timeouts, thresholds, name patterns and fixed lists. One place to read them.

// ---- one database's telemetry record -> CUR_*/MET_* (batch 12) ----------------------------------------
// A record may be a FULL snapshot (open instance) or a DOWN/UNREACHABLE report (no tablespaces, `error` set).
// Both are stored: a down database is a state to show, never a gap. New columns come from migration 020;
// if it has not been applied yet the MERGE falls back to the old column set (telemetry never stops).
export const DOWNISH = new Set(['DOWN', 'UNREACHABLE', 'LISTENER_DOWN', 'STARTING']);
// ===========================================================================
// ===== PHASE 3 — job-poll/write-action channel =============================
// Reuses the EXACT Phase 1/2 auth pattern: sha256hex(credential) -> AGT_CREDENTIALS
// lookup -> safeHexEqual -> hard identity binding (cred row's server_id == claimed)
// -> REG_SERVERS existence check. No new auth mechanism.
// ===========================================================================
export const POLL_CEILING_MS = 25000;   // long-poll ceiling (firewall-timeout avoidance, §6.2)
export const POLL_POLL_MS    = 1000;    // how often the wait loop re-checks the DB
export const JOB_TIMEOUT_S   = 240;     // hub-side sweep: DISPATCHED/RUNNING past this -> TIMED_OUT.
                                 // Must exceed the agent's own per-job timeout (60s) + result POST,
                                 // otherwise a slow-but-successful job is marked TIMED_OUT first
                                 // and its result is then rejected as 'already terminal'.
export const PENDING_TTL_S   = 300;     // a PENDING job nobody claimed in 5 min (no agent / agent down) -> TIMED_OUT
export const OFFLINE_AFTER_S = 90;      // no heartbeat for this long -> server marked OFFLINE (agent pushes every ~20s)
// Install-token (Add Server) validity window, in minutes. One constant drives BOTH the
// token's expiry at generation AND the abandonment sweep, so the UI copy and the backend
// can never drift. Env-overridable so dev can prove expiry in seconds (e.g. 1).
export const INSTALL_TOKEN_TTL_MIN = Math.max(1, parseInt(process.env.DBOPS_INSTALL_TOKEN_TTL_MIN || '30', 10) || 30);
// An abandoned Add-Server (PENDING, never completed) is removed this many minutes after its
// install token expires. Env-overridable for the same dev-proving reason.
export const ABANDON_AFTER_TTL_MIN = Math.max(1, parseInt(process.env.DBOPS_ABANDON_AFTER_TTL_MIN || String(INSTALL_TOKEN_TTL_MIN), 10) || INSTALL_TOKEN_TTL_MIN);
// ===========================================================================
// BATCH 18 — Notification & Events center. NOTIFICATIONS = discrete EVENTS (something happened);
// Alerts = active CONDITIONS (something is wrong right now) and stay derived from CUR_*.
// Emitting is best-effort and NEVER breaks the caller (the table may not exist before migration 025).
// ===========================================================================
export const NOTIF_SEV = ['info', 'ok', 'warn', 'crit'];
// ===========================================================================
// COLLECTOR SCHEDULE (Admin -> Collectors) + per-server agent configuration
// ===========================================================================
// Only collectors that really exist are listed as configurable. Changing a row takes effect on every
// agent at its next poll (<= ~25 s) — nothing to restart.
export const COLLECTOR_DEFS = {
  os: { label: 'OS metrics', desc: 'CPU, memory, swap, load, filesystems — also the agent heartbeat (always on)', min: 10, max: 300, lockedOn: true },
  db: { label: 'Database status & tablespaces', desc: 'Instance status, open mode, uptime and tablespace usage for each database on the server', min: 10, max: 3600, lockedOn: false },
};
export const SID_RE = /^[A-Za-z0-9_+#.$\-]{1,64}$/;
// Backup thresholds (batch 22) — fixed until the Settings overhaul makes them editable. Hours.
export const BK_DB_WARN_H = 36, BK_DB_CRIT_H = 72, BK_ARCH_WARN_H = 6, BK_ARCH_CRIT_H = 24, BK_FAIL_H = 48;
export const REDO_LOW = new Set(['switch_logfile', 'archive_current', 'checkpoint_database']);
export const REDO_STRUCTURAL = new Set(['add_redo_group', 'add_redo_member', 'drop_redo_group', 'set_fra_size', 'purge_archivelogs']);
export const REDO_ACTIONS = new Set([...REDO_LOW, ...REDO_STRUCTURAL]);
export const DB_AWARE_ACTIONS = new Set(['kill_session', 'dg_broker']);   // scripts that accept --dbsid / --dsn
export const SCHED_CACHE_MS = 15000;
export const DSN_RE = /^[A-Za-z0-9_.\-]+:\d{1,5}\/[A-Za-z0-9_.$#\-]+$/;
// ===========================================================================
// BATCH 2 — on-click reads routed THROUGH THE AGENT (design §4.1 / §6.2)
// ===========================================================================
// The hub never opens a connection into a monitored database. A UI read is a
// READ-lane job (read_sessions, read_objects, ...) that the agent on the owning
// server runs with its local read-only credential; the hub waits briefly for the
// result and returns it. Every read is a row in ACT_RUN_LOG (principle #3).
export const READ_KINDS = {
  sessions: 'read_sessions', objects: 'read_objects', users: 'read_users', profiles: 'read_profiles',   // batch 25.6 (R8)
  fragmentation: 'read_fragmentation', dataguard: 'read_dataguard', dggroup: 'read_dggroup', datafiles: 'read_datafiles',
  tablespaces: 'read_tablespaces', health: 'read_health', pdbs: 'read_pdbs',
  archivelog: 'read_archivelog', redo: 'read_redo',      // batch 20
  backups: 'read_backups',                                // batch 22
  logicalbackups: 'read_logical_backups', instance: 'read_instance', parameters: 'read_parameters',   // batch 24
  privileges: 'read_privileges',                          // batch 25.5 (who has what)
  alerthistory: 'read_alert_history', alerttail: 'tail_alert_log',   // batch 25 (alert log: the logged record + the live tail)
  downtime: 'read_downtime',                              // batch 26a (downtime history + heartbeat)
  relations: 'read_relations',                            // batch 29 (was 27B): the Map button — ring-1 neighbourhood of one entity
};
export const ROOT_ONLY_READS = new Set(['read_archivelog', 'read_redo', 'read_backups', 'read_instance', 'read_parameters', 'read_alert_history', 'tail_alert_log', 'read_dataguard']);   // instance-level: not for PDBs, not for ATP (Oracle manages both)
// batch 24: these run as LOCAL sysdba on the agent (they read V$ facts and the DBA's own log tables, whose owner differs per database),
// so they need the database's SID from the registry and cannot run against an ATP database.
export const BEQUEATH_READS = new Set(['read_logical_backups', 'read_instance', 'read_parameters', 'resolve_logtables', 'read_privileges', 'read_alert_history', 'tail_alert_log', 'read_downtime', 'read_dataguard', 'read_relations']);
// Batch 66 (restores the DEV hand-edit "ATP tab parity", refined): reads ALLOWED on an ATP database although they are instance-level or
// bequeath reads elsewhere. The hub runs them itself over the ATP connection (runReadAtp, SELECT-only) and they FAIL SOFT: a view or log table
// that does not exist / is not granted there returns {available:false} (a calm, greyed tab) instead of an error.
// Still blocked on ATP: archivelog / redo / Data Guard / alert-log tail (Oracle manages them; no file access).
export const ATP_SOFT_READS = new Set(['read_instance', 'read_parameters', 'read_privileges', 'read_downtime', 'read_alert_history', 'read_logical_backups', 'read_backups', 'resolve_logtables']);
// Batch 66: which read decides whether an ATP tab can work (the tab check greys out the others, with the reason).
export const ATP_TAB_READS = { privileges: 'read_privileges', instance: 'read_instance', parameters: 'read_parameters', alertlog: 'read_alert_history', downtime: 'read_downtime' };
export const ATP_TAB_CHECK_TTL_MS = 6 * 3600 * 1000;
// Batch 67 (versions in the app): the lowest schema (highest migration number recorded by dbops_migrate.sh) this hub needs, and the
// lowest agent version it still accepts. Older -> a clear warning on the About page and in the hub log (the hub keeps running).
export const MIN_SCHEMA = '060';   // Batch 86: MET_ATP_RAW / 1H / 1D, CUR_ATP_FINDINGS, CUR_ATP_SWEEP, REG_DATABASES.ATP_AUTOSCALE. 059 (Batch 85): CUR_ATP_ACCOUNT + read_atp_grants (the ATP account and wallet). 058 (Batch 84): the ATP area reads (read_atp_overview … checks). 057 (Batch 81): start / stop; 054 (Batch 78b): the ora_ignore_write action. 053 (Batch 78): alert-log events, stop hints, block corruption; 052: external notifications; 051: planned downtime; 050: alert workflow
export const MIN_AGENT_VERSION = '1.26.0';
export const READ_WAIT_MS  = 20000;   // how long the hub holds the UI request waiting for the agent
export const READ_CACHE_S  = 30;      // reuse a COMPLETED identical read newer than this. Non-fresh tab opens / DB-PDB switches re-show the
export const ENVIRONMENTS = ['RND', 'DEV', 'TEST', 'PROD'];   // Batch 30: TEST added (prerequisite for the environment sidebar)
// ---- Batch 28.3: DR-group composer (DR monitor v5 parity) ---------------------------------------------------------
// Composes the whole DR group for a primary: the primary's destinations are resolved to sibling
// registry databases by LIVE db_unique_name (CUR_DB_STATUS.db_unique_name), each sibling's live DG
// facts are read, and the result is one document: primary + standbys[] + recent_logs (each log marked
// APPLIED/RECVD/MISSING per standby from the standby's live received/applied seq). Roles come from the
// LIVE probe (CUR_DB_STATUS.db_role), not the registration-time REG role — if a switchover has happened
// the document reflects it and flags it. v5 thresholds: lag warn/crit 300/900 s, gap warn/crit 3/5 logs.
export const DG_GAP_WARN = 3, DG_GAP_CRIT = 5, DG_LAG_WARN_S = 300, DG_LAG_CRIT_S = 900;
export const DG_GROUP_CACHE_MS = 90 * 1000;   // serve the cached doc for up to 90s on non-fresh opens
// Per-server agent status for the registry/servers UI: version + heartbeat + update flag.

// ===========================================================================
// Batch 12 — fleet overview + derived alerts. Everything is computed from CUR_* (current state), so the
// landing page costs a handful of one-row-per-entity queries, never a history scan.
// ===========================================================================
export const TS_WARN = 85, TS_CRIT = 95;
export const STALE_FACTOR = 4;      // telemetry older than 4x its interval = "stale"
// Phase C1: REG_DB_CREDENTIAL_META upsert from the agent's hourly report. Only DBOps account names are accepted.
export const DBOPS_ACCT_RE = /^(C##)?DBOPS_[A-Z_]{2,20}$/;
export const ACCT_TS_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
// ===========================================================================
// Batch 14 — server onboarding: package installer, minimal Add Server, setup state, regenerate/revoke, host facts.
// States are DERIVED from the two tables that already hold the truth (tokens + credentials) — no extra status column:
//   WAITING  no credential yet (or revoked) AND a live unused token      EXPIRED  no credential, no live token
//   ONLINE   credential active + heartbeat verified                      OFFLINE  heartbeat lost      REVOKED  revoked, no token
// ===========================================================================
export const DEFAULT_AGENT_HOME = '/backup/dbops_agent';       // code constant by design: no DB value, no admin screen
export const TIER_MAP = { system: 'systemd_system', user: 'systemd_user', cron: 'cron_reboot', manual: 'manual' };
// ===========================================================================
// Batch 15 — Oracle ATP (wallet, agentless). The HUB connects (through atp.js -> the same Python collector/read scripts the
// agents use), and the result goes through the SAME ingestOneDb as a local agent's record: one definition of every fact,
// one ingest path. A cloud database hangs under ONE virtual server (connection_method = hub_direct) so the registry/tree
// structure is unchanged; that server never has an agent and is excluded from agent-health logic.
// ===========================================================================
export const CLOUD_SERVER = 'Oracle ATP (cloud)';
export const TYPE_LABEL = { CDB: 'CDB', PDB: 'PDB', NONCDB: 'Non-CDB' };
// Batch 31b (F-2c) — ATP Bucket BROWSER: list EVERY active bucket in one call; the browser groups the objects into backup sets.
// Same contract as readAtpBucket: SELECT-only (DBMS_CLOUD.LIST_OBJECTS via atp_tools.py), env-scoped, credential + URI read from
// CFG_ATP_BUCKETS here and never sent to the browser, ONE audit row per call (summary only), and the shared per-database busy lock —
// the buckets are listed one after another, never in parallel. No cooldown (a normal refresh must not 429).
// Paging is not needed: DBMS_CLOUD.LIST_OBJECTS lists the whole bucket from OCI on every call anyway, so an OFFSET loop would only
// re-list it N times. Instead the per-bucket cap is generous; a bucket bigger than the cap comes back with truncated=true.
export const BUCKET_ALL_MAX = 20000;   // per bucket (atp_tools.py clamps to its own BUCKET_MAX — raised to 20000 by this batch)
// Batch 31 (F-2b) — ATP "Resources" / "Analysis" packs. Same safety contract as the bucket view: SELECT-only (constants in atp_tools.py),
// MANUAL trigger, env-scoped, audited in ACT_RUN_LOG (summary only), and it shares the per-database busy lock + cooldown with the bucket view,
// so at most ONE read of any kind is in flight on a critical ATP database.
export const ATP_PACKS = new Set(['overview', 'compute', 'workload', 'storage', 'autonomous', 'checks']);   // Batch 84: one pack per ATP tab (were resources / analysis)
export const ATP_PACK_CACHE_MS = 60000;   // Batch 84: a light pack read is reused for a minute (tabs load it on open; the ATP is not asked twice)
export const PACK_COOLDOWN_MS = 5000;
export const ATP_SAMPLE_MS = 5 * 60 * 1000;   // Batch 86: the ATP sampler (each read returns the last hour of minutes, so a missed round fills itself)
