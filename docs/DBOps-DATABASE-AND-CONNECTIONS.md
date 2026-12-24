# DBOps Database Configuration, Connection Modes & Schema Reference

This guide documents **every database connection mode, OS/database prerequisite, user account, password profile, privilege/grant set, and Hub metadata schema object** required by the live DBOps platform.

> **Scope:** Applies to the full working Hub + Agent + Database deployment (static GitHub Pages Demo Mode uses mock payloads and requires no database).

---

## 1. Connection Modes Architecture

DBOps uses **six active connection paths** (plus two planned multi-engine/AI paths) so that **read**, **write**, **local OS**, **agentless cloud**, and **metadata** traffic remain strictly separated:

```mermaid
flowchart TB
  Hub["Hub Server (Node.js)"]
  Migrate["dbops_migrate.sh (oracle OS user)"]
  Agent["Host Agent (Python 3, oracle OS user)"]
  MetaPDB[("Hub Metadata PDB (DBOPS_PDB)")]
  TargetLocal[("Monitored Oracle Host (CDB / PDB / Non-CDB)")]
  ATP[("OCI Autonomous DB (ATP)")]

  Hub -->|"Mode 1: oracledb Thin Pool (DBOPS_APP)"| MetaPDB
  Migrate -->|"Mode 2: Bequeath SYSDBA -> DBOPS_ADMIN"| MetaPDB
  Agent <-->|"Mode 6: HTTPS Telemetry + 25s Long-Poll"| Hub
  Agent -->|"Mode 3: Local Bequeath (/ as sysdba)"| TargetLocal
  Agent -->|"Mode 4: Localhost (*_MON / *_OPS)"| TargetLocal
  Hub -->|"Mode 5: Thick Mode TLS Wallet (DBOPS_ATP_MON)"| ATP
```

### Summary of Connection Modes

| Mode | Path | Driver / Protocol | Auth / Identity | Purpose |
|---|---|---|---|---|
| **1. Hub → Metadata PDB** | Node.js Hub → `DBOPS_PDB` | `oracledb` **Thin** (`poolMin: 1, poolMax: 5`) | `DBOPS_APP` (`DBOPS_USER` / `DBOPS_PASSWORD`) | All Hub reads/writes, rollups, alerts, audit, sessions |
| **2. Migrator → Metadata PDB** | `dbops_migrate.sh` → `DBOPS_PDB` | `sqlplus -S -L "/ as sysdba"` (bequeath) | `SYS` unlocks `DBOPS_ADMIN` for run only | Ordered schema migrations (`021`–`060`) & `DBOPS_SCHEMA_VERSION` |
| **3. Agent → Local Target (SYSDBA)** | `oracle` OS user → local SID | `sqlplus -S -L "/ as sysdba"` via `oraenv` | OS `dba` group (no password) | OPEN & MOUNTED reads, provisioning, Data Guard fixed views, alert log / ORA ignore write, start/stop |
| **4. Agent → Local Target (App)** | `oracle` OS user → `localhost` / `127.0.0.1` | Python `oracledb` / `sqlplus` (refuses non-local `--dsn`) | `*_MON` (read) & `*_OPS` (action) via `db_creds/<SID>.json` | Live tab reads (`read_*.py`), telemetry, and cataloged WRITE actions |
| **5. Hub → OCI ATP (Agentless)** | Node.js / `atp_tools.py` → ATP | **Thick** mode (`cwallet.sso`, Instant Client) | `DBOPS_ATP_MON` (sealed in `_atp/creds/<id>.json`) | `SELECT`-only ATP packs, 5-min sampler, nightly sweep, `DBMS_CLOUD.LIST_OBJECTS` |
| **6. Agent ↔ Hub Control** | Host Agent ↔ Hub REST API | HTTPS/REST + 25s long-poll | `agent_credential` (SHA-256 hashed in `AGT_CREDENTIALS`) | Telemetry push & `READ`/`WRITE` job dispatch |
| **7. AI Ops (Roadmap v4.0)** | AI Service → `DBOPS_PDB` | Read-only pool | `DBOPS_AI_RO` (planned) | Read-only context for AskDev AI root-cause analysis |
| **8. MySQL Fleet (Roadmap v5.0)** | Collector / Agent → MySQL 8.x | MySQL protocol | Dedicated least-priv monitor user (planned) | Non-PDB multi-instance InnoDB, replication, threads, binlogs |

---

## 2. Database & Host Configuration Requirements

### 2.1 Hub Metadata Database (`DBOPS_PDB`)
- **Engine:** Oracle Database **19c or 26ai** Pluggable Database (Standard Edition 2 compatible — **no** Diagnostics, Tuning, or Partitioning packs required).
- **Connection String (`DBOPS_CONN`):** `host:port/service_name` (e.g., `127.0.0.1:1521/dbops`).
- **Hub Environment Variables (`.env` / `dbops_env.sh`, mode `0600`):**
  - `DBOPS_USER=DBOPS_APP`
  - `DBOPS_PASSWORD=<secret>`
  - `DBOPS_CONN=<host>:<port>/<service>`
  - `DBOPS_SECRET_KEY=<random-hex>` (seals ATP credentials)
  - `ORACLE_BASE` / `ORACLE_HOME` + `DBOPS_ATP_PREFER=thick` (required only if monitoring OCI ATP via Thick mode wallet)
- **Schema Owner DDL Privileges (`DBOPS_ADMIN`):** Needs `CREATE TABLE`, `CREATE VIEW`, `CREATE PROCEDURE`, `CREATE JOB`, `CREATE SEQUENCE`, and `CREATE MATERIALIZED VIEW` inside `DBOPS_PDB` during migrations.
- **Background Maintenance Job:** Migration `044` creates `DBMS_SCHEDULER` job **`DBOPS_MAINT_HOURLY`** (runs hourly for metric roll-ups `1H`/`1D` and retention pruning).

### 2.2 Monitored On-Premises Oracle Hosts
- **OS User:** Both Hub and Host Agent run as **`oracle`** (never `root`).
- **Oracle Environment:** Every monitored SID must have a valid entry in `/etc/oratab` (or `/var/opt/oracle/oratab`) so `_orasys.py` can resolve `ORACLE_HOME` via `oraenv`.
- **Database State for Provisioning:** Creating `*_MON` / `*_OPS` accounts requires the target to be **`PRIMARY` and `OPEN READ WRITE`**. Standby or `MOUNTED` databases are registered as *registered-only* and monitored via Mode 3 (local SYSDBA bequeath).
- **Credential File Security:** Agent directory must be `0700` and all credential files (`agent_credential`, `db_credential.json`, `db_write_credential.json`, `db_creds/<SID>.json`) must be `0600` owned by `oracle` (the agent refuses looser permissions).

### 2.3 OCI Autonomous Database (ATP)
- **Instant Client:** Hub host must have Oracle Instant Client / `ORACLE_HOME` configured for **Thick mode** (`DBOPS_ATP_PREFER=thick`).
- **Wallet:** Auto-login wallet (`cwallet.sso` + `ewallet.pem` + `tnsnames.ora`) stored under `_atp/wallets/<id>/` (`0700`). DBOps reads certificate/README expiry and alerts at **60 / 30 / 7 days**.
- **TNS Service:** **`<db>_low`** is recommended (and defaulted for new ATP registrations) so monitoring never consumes application CPU or concurrency slots.

---

## 3. Users, Profiles & Grants

### 3.1 Hub Metadata PDB (`DBOPS_PDB`) Accounts

| Account | Role & Purpose | Privileges & Notes |
|---|---|---|
| **`DBOPS_ADMIN`** | Schema owner (owns all tables, views, procedures, and `DBOPS_MAINT_HOURLY`) | **No `CREATE SESSION` and `EXPIRED` / `NO AUTHENTICATION` in normal operation.** `dbops_migrate.sh` grants `CREATE SESSION` + a random stdin password only during a migration run and revokes/expires both on exit. |
| **`DBOPS_APP`** | Hub application connection pool (`hub/server/db/pool.js`) | `CREATE SESSION`; explicit object grants (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, `EXECUTE`) on `DBOPS_ADMIN` objects; column-level `UPDATE (KEEP_DAYS, IS_ACTIVE, UPDATED_AT)` on `CFG_RETENTION` and `UPDATE (ATP_AUTOSCALE)` on `REG_DATABASES`. *(Do not grant broad roles like `EXP_FULL_DATABASE`.)* |
| **`DBOPS_EXP`** *(optional)* | Data Pump exports of `DBOPS_PDB` | `DATAPUMP_EXP_FULL_DATABASE` (isolated from `DBOPS_APP`). |
| **`dbops-scheduler`** | Internal application identity (`SEC_USERS` disabled row) | Cannot sign in interactively; used by the Hub for automated non-PROD password rotation and daily Data Guard group refresh (logged in `ACT_RUN_LOG`). |

---

### 3.2 Monitored On-Premises Oracle Accounts (`agent/scripts/_accounts.py`)

DBOps **always separates read (`*_MON`) and action (`*_OPS`) accounts** and probes whether a CDB accepts common (`C##`) DDL before choosing the mode:

| Target Topology | Read Account | Action Account | Password Profile | Scope & Behavior |
|---|---|---|---|---|
| **CDB (Common Users Supported)** | `C##DBOPS_MON` | `C##DBOPS_OPS` | `C##DBOPS_SVC` | Created in CDB root with `CONTAINER=ALL` (`COMMON = YES`); `pdb_grants` step repairs per-PDB grants on 26ai if needed. |
| **CDB (Refuses Common Users)** | `DBOPS_PDB_MON` | `DBOPS_PDB_OPS` | `DBOPS_PDB_SVC` | Created locally **inside each `OPEN READ WRITE` PDB** with a shared password (`db_creds/<SID>.json`). Root has no DBOps user (uses SYSDBA bequeath). |
| **Non-CDB** | `DBOPS_DB_MON` | `DBOPS_DB_OPS` | `DBOPS_DB_SVC` | Local user and profile in the non-CDB database. |
| **Legacy (pre-agent 1.21.0)** | `C##DBOPS_RO` / `DBOPS_RO` | `C##DBOPS_WR` / `DBOPS_WR` | `C##DBOPS_LEGACY` / `DBOPS_LEGACY` | Migrated to `*_LEGACY` (`UNLIMITED` limits) by `migrate_db_accounts.py`, then retired by `retire_legacy_accounts.py`. |

> **Ownership Guard:** DBOps **never** modifies or drops a same-named account that does not carry one of `OUR_PROFILES` (`C##DBOPS_SVC`, `DBOPS_PDB_SVC`, `DBOPS_DB_SVC`, `C##DBOPS_LEGACY`, `DBOPS_LEGACY`).

#### Password Profile (`PROFILE_LIMITS`)
```sql
PASSWORD_LIFE_TIME 180
PASSWORD_GRACE_TIME 14
FAILED_LOGIN_ATTEMPTS 10
PASSWORD_LOCK_TIME 1/24
PASSWORD_REUSE_MAX 5
PASSWORD_REUSE_TIME 365
```
- Passwords are **28 random alphanumeric characters** generated locally on the agent (no `PASSWORD_VERIFY_FUNCTION`, avoiding `ORA-28004`/`ORA-02376` across PDBs).
- **Rotation (`CFG_CREDENTIAL_POLICY`):** Rotates at **150 days** (warns 14 days before 180-day expiry). `RND` / `DEV` / `TEST` rotate automatically; `PROD` requires explicit UI approval.

#### Read Account (`*_MON`) Exact Grants — 68 Named `SYS` Views
Granted **only** what `read_*.py` and collectors select — **no `SELECT ANY DICTIONARY` and no `SELECT ANY TABLE`**:
- **System privileges:** `CREATE SESSION` (plus `SET CONTAINER` in Common mode, `CONTAINER=ALL`).
- **Instance & Identity (8):** `SYS.V_$INSTANCE`, `SYS.V_$DATABASE`, `SYS.V_$PARAMETER`, `SYS.V_$PDBS`, `SYS.V_$CONTAINERS`, `SYS.V_$DATAFILE`, `SYS.V_$TEMPFILE`, `SYS.V_$CONTROLFILE`
- **Sessions, SQL & Memory (15):** `SYS.V_$SESSION`, `SYS.V_$SQL`, `SYS.V_$SQLAREA`, `SYS.V_$SESSION_LONGOPS`, `SYS.V_$TRANSACTION`, `SYS.V_$PROCESS`, `SYS.V_$OPEN_CURSOR`, `SYS.V_$SORT_SEGMENT`, `SYS.V_$SORT_USAGE`, `SYS.V_$LOCK`, `SYS.V_$LOCKED_OBJECT`, `SYS.V_$PGASTAT`, `SYS.V_$SGAINFO`, `SYS.V_$SYSSTAT`, `SYS.V_$OSSTAT`
- **Redo, Archive, FRA & RMAN (12):** `SYS.V_$LOG`, `SYS.V_$LOGFILE`, `SYS.V_$LOG_HISTORY`, `SYS.V_$ARCHIVED_LOG`, `SYS.V_$ARCHIVE_DEST`, `SYS.V_$ARCHIVE_DEST_STATUS`, `SYS.V_$RECOVERY_FILE_DEST`, `SYS.V_$RECOVERY_AREA_USAGE`, `SYS.V_$FLASHBACK_DATABASE_LOG`, `SYS.V_$RMAN_BACKUP_JOB_DETAILS`, `SYS.V_$BACKUP_SET`, `SYS.V_$BACKUP_DATAFILE` *(plus `SYS.V_$RMAN_CONFIGURATION` via migration `027b`)*
- **Data Guard (5):** `SYS.V_$DATAGUARD_STATS`, `SYS.V_$DATAGUARD_STATUS`, `SYS.V_$MANAGED_STANDBY`, `SYS.V_$STANDBY_LOG`, `SYS.V_$ARCHIVE_GAP`
- **Data Dictionary (28):** `SYS.DBA_USERS`, `SYS.DBA_OBJECTS`, `SYS.DBA_SEGMENTS`, `SYS.DBA_EXTENTS`, `SYS.DBA_DATA_FILES`, `SYS.DBA_TEMP_FILES`, `SYS.DBA_TEMP_FREE_SPACE`, `SYS.DBA_FREE_SPACE`, `SYS.DBA_TABLESPACES`, `SYS.DBA_INDEXES`, `SYS.DBA_IND_COLUMNS`, `SYS.DBA_TABLES`, `SYS.DBA_TAB_PARTITIONS`, `SYS.DBA_LOBS`, `SYS.DBA_CONSTRAINTS`, `SYS.DBA_DEPENDENCIES`, `SYS.DBA_TRIGGERS`, `SYS.DBA_MVIEWS`, `SYS.DBA_SYNONYMS`, `SYS.DBA_SEQUENCES`, `SYS.DBA_RECYCLEBIN`, `SYS.DBA_DB_LINKS`, `SYS.DBA_PROFILES`, `SYS.DBA_SCHEDULER_JOBS`, `SYS.DBA_ROLE_PRIVS`, `SYS.DBA_SYS_PRIVS`, `SYS.DBA_TAB_PRIVS`, `SYS.DBA_DIRECTORIES`

#### Action Account (`*_OPS`) Exact Grants
- **System privileges:** `CREATE SESSION`, `ALTER SYSTEM` (plus `SET CONTAINER` in Common mode, `CONTAINER=ALL`).
- **Object privileges:** `SELECT` on `SYS.V_$SESSION` and `SYS.V_$PROCESS`.
- Used only for cataloged WRITE actions (e.g., `kill_session`, `switch_logfile`, `archive_current`, `checkpoint_database`, redo group/member management, `set_fra_size`, `purge_archivelogs`), all RBAC-checked, audited, and PROD-approved.

---

### 3.3 OCI Autonomous Database (`DBOPS_ATP_MON`)

Created **by the DBA as `ADMIN`** using the generated PL/SQL script in **DBOps access…** (DBOps never asks for or stores `ADMIN` credentials and refuses `ADMIN` / built-in usernames):
- **Account & Profile:** `DBOPS_ATP_MON` / `DBOPS_ATP_SVC` (`PASSWORD_LIFE_TIME 180 PASSWORD_GRACE_TIME 14 FAILED_LOGIN_ATTEMPTS 10 PASSWORD_LOCK_TIME 1/24 SESSIONS_PER_USER 8`).
- **System Privileges:** `CREATE SESSION`, `SELECT ANY DICTIONARY` (where ATP permits).
- **49 Named Views across 9 Tab Groups (`hub/server/config/atpGrants.json`):**
  1. **Core (`overview`, `compute`, `workload`):** `V$INSTANCE`, `V$DATABASE`, `V$PDBS`, `V$PARAMETER`, `V$SESSION`, `V$RSRCPDBMETRIC`, `V$RSRCPDBMETRIC_HISTORY`, `V$RSRCMGRMETRIC`, `DBA_RSRC_PLAN_DIRECTIVES`, `DBA_HIST_SYSMETRIC_SUMMARY`, `V$SGA`, `V$PGASTAT`, `V$CLIENT_ERRORS`
  2. **Storage (`storage`):** `DBA_TABLESPACES`, `DBA_DATA_FILES`, `DBA_FREE_SPACE`, `DBA_TEMP_FILES`, `DBA_TEMP_FREE_SPACE`, `DBA_UNDO_EXTENTS`, `DBA_RECYCLEBIN`, `V$UNDOSTAT`, `V$TEMPSEG_USAGE`
  3. **Autonomous (`autonomous`):** `DBA_AUTO_INDEX_CONFIG`, `DBA_AUTO_INDEX_EXECUTIONS`, `DBA_AUTO_INDEX_IND_ACTIONS`, `DBA_AUTOTASK_CLIENT`, `DBA_OPTSTAT_OPERATIONS`
  4. **Checks (`checks`):** `DBA_SEQUENCES`, `DBA_TABLES`, `DBA_CONSTRAINTS`, `DBA_SEGMENTS`, `DBA_ADVISOR_FINDINGS`
  5. **Sessions (`sessions`):** `V$SESSION`, `V$PROCESS`, `V$SQL`, `V$TRANSACTION`
  6. **Objects (`objects`, `users`, `fragmentation`):** `DBA_OBJECTS`, `DBA_USERS`, `DBA_ROLE_PRIVS`, `DBA_INDEXES`, `DBA_TAB_STATISTICS`
  7. **Privileges (`privileges`):** `DBA_SYS_PRIVS`, `DBA_TAB_PRIVS`, `DBA_ROLES`
  8. **Instance (`instance`, `parameters`):** `V$OSSTAT`, `V$SGAINFO`, `V$SGA_DYNAMIC_COMPONENTS`, `V$SPPARAMETER`
  9. **Logs (`backups`, `alertlog`, `downtime`):** `DBA_TAB_COLUMNS`, `V$RMAN_BACKUP_JOB_DETAILS` *(plus `SELECT` on your registered logical backup/downtime log tables)*

---

## 4. Hub Metadata Schema (`DBOPS_ADMIN` Objects)

All Hub tables, views, procedures, and jobs live in **`DBOPS_ADMIN`** inside `DBOPS_PDB` and are managed exclusively via `database/dbops_migrate.sh` (`database/migrations/021`–`060`):

| Prefix / Group | Objects | Purpose |
|---|---|---|
| **Registry (`REG_*`)** | `REG_SERVERS`, `REG_DATABASES`, `REG_PDBS`, `REG_DB_CREDENTIAL_META`, `REG_DB_LOGTABLES`, `REG_DG_GROUPS`, `REG_DG_MEMBERS` | Server & DB inventory (`ENGINE` column), PDBs, credential metadata, log tables, Data Guard groups |
| **Current State (`CUR_*`)** | `CUR_SERVER_STATUS`, `CUR_DB_STATUS`, `CUR_PDB_STATUS`, `CUR_TABLESPACE_STATUS`, `CUR_SESSION_STATUS`, `CUR_FILESYSTEM_STATUS`, `CUR_ARCH_STATUS`, `CUR_RMAN_STATUS`, `CUR_ORA_IGNORE`, `CUR_ATP_ACCOUNT`, `CUR_ATP_FINDINGS`, `CUR_ATP_SWEEP` | Latest telemetry snapshot per server, database, PDB, tablespace, backup, ORA ignore list, and ATP access/checks |
| **Metrics & History (`MET_*`)** | `MET_SERVER_RAW`, `MET_SERVER_1H`, `MET_SERVER_1D`, `MET_DB_RAW`, `MET_DB_1H`, `MET_TABLESPACE_RAW`, `MET_TABLESPACE_1D`, `MET_TABLESPACE_DAILY_MV`, `MET_ARCH_RAW`, `MET_RMAN_JOBS`, `MET_STATUS_TRANSITIONS`, `MET_DG_ROLE_CHANGES`, `MET_ATP_RAW`, `MET_ATP_1H`, `MET_ATP_1D` | Raw time-series telemetry, hourly/daily roll-ups, Data Guard role transitions, and ATP auto-scaling history |
| **Actions & Agents (`ACT_*`, `AGT_*`)** | `ACT_CATALOG`, `ACT_RUN_LOG`, `AGT_CREDENTIALS`, `AGT_ENROLLMENT_TOKENS` | Allowlisted READ/WRITE action catalog, execution audit log, SHA-256 agent keys, one-time enrollment tokens |
| **Alerts & Maintenance (`ALR_*`, `MNT_*`)** | `ALR_ALERTS`, `ALR_EVENTS`, `ALR_RUNBOOKS`, `ALR_RUNBOOK_HIST`, `ALR_FIXES`, `MNT_WINDOWS` | Open/resolved alerts, status history, runbooks, fix memory, and planned downtime windows |
| **Notifications & Team (`NTF_*`, `TB_*`)** | `NTF_SETTINGS`, `NTF_DESTINATIONS`, `NTF_GROUPS`, `NTF_GROUP_MEMBERS`, `NTF_RULES`, `NTF_ALERT_STATE`, `NTF_DELIVERIES`, `NOTIFICATIONS`, `NOTIFICATION_STATE`, `TB_BROADCASTS`, `TB_RECIPIENTS`, `TB_TEMPLATES` | Email / Google Chat destinations, routing rules, delivery history, UI notifications, and `@mention` team broadcasts |
| **Security & Audit (`SEC_*`, `AUDIT_*`)** | `SEC_USERS`, `SEC_ROLES`, `SEC_USER_ROLES`, `SEC_USER_ENV_SCOPES`, `SEC_USER_TOKENS`, `SEC_CRED_ROTATIONS`, `AUDIT_EVENTS` | Users (`scrypt` hashes), RBAC roles, environment scopes, 8h server-side sessions, rotation approvals, security audit |
| **Config & Migrations (`CFG_*`, `DBOPS_*`)** | `CFG_ALERT_THRESHOLDS`, `CFG_THRESHOLD_ENV`, `CFG_COLLECTOR_SCHEDULE`, `CFG_CREDENTIAL_POLICY`, `CFG_RETENTION`, `CFG_ATP_BUCKETS`, `DBOPS_SCHEMA_VERSION`, `DBOPS_MAINT_STATE`, `DBOPS_MAINT_LOG` | Thresholds, retention rules, ATP buckets, migration checksum registry, maintenance job state/log |
| **Views, Procs & Jobs** | `MET_TABLESPACE_CAPACITY_V`, `CFG_RETENTION_SPACE_V`, `DBOPS_SPACE_V`, `DBOPS_JOBS_V`, `REG_REMOVE_SERVER`, `REG_REMOVE_DATABASE`, `DBOPS_MAINT_HOURLY` | Capacity/space/job reporting views, safe cascade-delete procedures, and hourly maintenance scheduler job |
