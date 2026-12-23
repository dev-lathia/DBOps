# D5 — Architecture (today and target)

*DBOps product documentation · for developers and you · state: **DBOps 3.5.0** (end of Phase 1, Batches 67–73; updated 02-12-2026). Part A is what runs today; Part B is the target the phases build towards. Each phase end updates Part A to what was really built.*

---

## Part A — Today

### A.1 The pieces
```
 Browser (React / Vite SPA)            Hub (Node 20, one process)                        DBOps database (Oracle PDB)
 ───────────────────────────   HTTPS   ───────────────────────────────────   oracledb    ─────────────────────────────
 pages, tabs, maps  ─────────────────▶ routes/  →  services/  →  db/repositories/ ──────▶ DBOPS_ADMIN tables (39+)
                    ◀───────────────── (auth, permissions, env scope)        db/sql/       REG_* CUR_* MET_* ACT_* SEC_* NTF_* CFG_* ALR_*
                                          │  ▲                                              DBOPS_SCHEMA_VERSION, DBOPS_MAINT job
                         long-poll jobs   │  │ telemetry, job results
                                          ▼  │
                        Agent (Python, one per server, OS user oracle)        ATP (Autonomous DB)
                        ─────────────────────────────────────────────         ──────────────────
                        dbops_agent.py + scripts/ + scripts/sql/   ◀── hub runs the same read scripts with --atp over the wallet
                        sqlplus / as sysdba  → the server's databases           (no agent), SELECT-only; bucket via DBMS_CLOUD
```

| Piece | Code | Notes |
|---|---|---|
| **Web** | `web/src/`: `features/` (pages and tabs), `design/` (tokens, shared components), `hooks/`, `lib/` (pure helpers, unit-tested) | one bundle served by the hub (`web/dist`); real URLs (`lib/routes.js`) |
| **Hub** | `server/`: `index.js` (HTTP + route groups), `routes/` (one file per area), `services/` (rules), `db/repositories/` + `db/sql/` (every SQL statement in one catalogue), `agent.js` (facade kept for older imports) | DBOPS_APP connection pool; ATP through `atp.js` / `atp_tools.py` |
| **Agent** | `dbops_agent.py` + `scripts/_agent_*.py` (split modules), `scripts/read_*.py` (live reads), `scripts/sql/*.sql` (collector SQL), action scripts | self-updates from the hub's package (allow-listed files only) |
| **DBOps database** | `database/migrations/NNN_*.sql`, applied only by `database/dbops_migrate.sh` (records `DBOPS_SCHEMA_VERSION`) | retention and roll-ups by the `DBOPS_MAINT_HOURLY` job |
| **Version** | `version/VERSION.json` + `dbops-version.mjs` + `RELEASE-NOTES.json` | shown on **About**; the hub logs a check at start |

### A.2 How data flows
1. **Telemetry (stored):** each agent pushes server and database facts on a schedule (`/api/agent/telemetry`, `/api/agent/db-telemetry`); the hub writes `CUR_*` (current state) and `MET_*_RAW` (history); hourly / daily roll-ups by the maintenance job. ATP: the hub collects itself on the same cadence.
2. **Live reads (tabs):** the browser asks the hub; the hub queues a READ job; the agent long-polls (`/api/agent/poll-jobs`, up to 25 s), runs `read_*.py`, returns JSON (`/api/agent/job-result`). A completed identical read is reused for 30 s. Every read is a row in `ACT_RUN_LOG`.
3. **Actions:** same job channel, ACTION lane; permission + environment scope + audit; PROD approval where required.
4. **Alerts:** computed by the hub from stored data (`services/alerts.js`, lifecycle in `alertLifecycle.js`: open → resolved → re-opened) with admin-editable thresholds; shown in the bell / Alerts page.
5. **Agent update:** the hub compares the agent's reported `__version__` with its package; one click updates it.

### A.2b Added in Phase 1 (3.5.0, Batches 67–73)
| What | Where |
|---|---|
| **About & versions:** `/api/version`, About page, start-up check (`[version]` log line), `batch` notes between releases | `services/version.js`, `features/about/`, `version/` |
| **Thresholds & limits per environment:** global values + PROD / TEST / DEV / RND overrides; the alert checks use the database's environment | `config/alertThresholds.js` (`withEnvironments`), `CFG_THRESHOLD_ENV` (048) |
| **Data retention screen:** keep days / on-off per history table, sizes, last cleanup | `services/retention.js`, `config/retentionRules.js`, `CFG_RETENTION_SPACE_V` (048) |
| **Engine field:** `REG_DATABASES.ENGINE` (`ORACLE`; `MYSQL` later) | migration 048 |
| **Data Guard groups:** stored group (DBID + DB_NAME), members from `V$DATAGUARD_CONFIG`, role changes, daily refresh (as `dbops-scheduler`), switchover readiness | `services/dgGroups.js`, `lib/dgChecks.js`, `REG_DG_GROUPS` / `REG_DG_MEMBERS` / `MET_DG_ROLE_CHANGES` (049), agent `read_dataguard.py` 1.29.0 |
| **CDB without common users:** DBOps accounts in each PDB | agent `provision_database.py` 1.28.0 |
| **Keyboard shortcuts** (`?`, `G` then …, `R`) and **Live / "as of"** badges | `lib/shortcuts.js`, `DataAgeBadge` |
| **Design kit:** every DataTable has a row count, a column chooser and compact / comfortable rows (remembered per table in the browser) | `design/components/DataTable.jsx` |
| **Product docs:** `docs/` (D4, D5) | |

### A.3 Rules every new feature follows
- **One source of truth:** collected data is read only from the DBOps database; live views are labelled **Live**, stored ones **"as of <time>"**.
- **Read and write are separate** (accounts, job lanes, permissions).
- **SQL lives in catalogues** (`db/sql/` on the hub, `scripts/sql/` on the agent), never inline in new code.
- **No secret in code, URL, log or argv; no hard-coded install path** (paths come from the env or the file's own location).
- **Licence-free** on on-premises databases (no AWR / ASH / packs; ATP may).
- **Every batch:** `VERSION.json` manifest, tests where logic is added, docs updated.

---

## Part B — Target (what the phases add, and where it lives)

| Phase | Adds | Where it lives |
|---|---|---|
| 1 Foundations | **done (3.5.0)** — see A.2b. Carried over: one form layout for Admin pages and one chart style (with the page redesigns), the sidebar redesign (Phase 6, mock-ups in `references/`) | `features/about`, `design/`, `REG_DATABASES.ENGINE`, `CFG_*`, `REG_DG_GROUPS` (new), agent `provision_database.py` |
| 2 Alerts & notifications | alert kinds, acknowledge / assign / snooze, planned downtime, notifications (email, Google Chat, webhook), reports, runbooks, broadcasts | `ALR_*`, `NTF_*`, `CFG_MAINT_WINDOWS` (new), `services/notify/`, a delivery worker in the hub |
| 3 ATP | ATP Overview, stored ATP samples, auto-scaling timeline, jobs, audit, wallet expiry, dedicated account | `MET_ATP_*` (new), `atp_tools.py` packs → cards, `features/atp/` |
| 4 Performance | collectors with a cost table, Performance / SQL tabs (ASH only on ATP) | agent `scripts/sql/perf_*.sql`, `MET_PERF_*` |
| 5 Objects & daily ops | DDL / data viewer, history & notes, hygiene, scheduler jobs, "full in N days" | `features/database/tabs/*`, `REG_NOTES` |
| 6 Fleet & server page | sidebar redesign, Fleet (patches, compare, standards, map), server page, agent store-and-forward | `features/fleet`, `features/servers`, agent local queue |
| 7 Scripts & schedules | live output channel (SSE), script catalogue with instant change detection, schedules, log profiles | hub SSE endpoint, agent watcher (inotify), `SCR_*` |
| 8 Big tools | SQL console, file browser | hub + agent, read first |
| 9 The AI (DBOps 4) | AI service next to the hub, tools over DBOps data, the Dev page | a separate process (vLLM / local model), its own read-only account |
| 10–12 | mobile, housekeeping, release bundle + update script, installer | |
| Later | MySQL mode (DBOps 5), ETL | `ENGINE` column already in place |

**Table naming:** `REG_` registry · `CUR_` current state · `MET_` history · `ACT_` jobs & audit of actions · `SEC_` users · `NTF_` notifications · `CFG_` settings · `ALR_` alerts · `AGT_` agents · new areas get their own prefix (`SCR_`, `ATP_`…).
