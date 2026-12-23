# DBOps — Multi-Engine Database Operations & Server Monitoring Platform

**DBOps** is a unified, multi-engine operations, monitoring, and management platform—currently supporting **Oracle Databases (19c / 26ai CDB & PDB)**, **Oracle Autonomous Databases (ATP)**, and **host servers**, with **MySQL** support and AI-assisted operations on the roadmap.

> **Live Static UI Demo:** [`https://dev-lathia.github.io/DBOps/`](https://dev-lathia.github.io/DBOps/) *(Click **Launch Interactive Demo** on the sign-in screen to explore the full `v3.7.0` UI with sample data—no database required.)*

---

## Key Capabilities

- **Database & PDB Management:** Health overview, tablespaces, active sessions, object browser & dependency maps (React Flow), users, privileges, profiles, parameters, and instance start/stop controls.
- **Data Guard & Backups:** Data Guard group monitoring, switchover readiness checks, archivelog/redo management, RMAN backup status, and OCI ATP object-storage bucket browser.
- **OCI Autonomous Database (ATP):** Direct wallet-based monitoring (no host agent required) with dedicated Compute, Workload, Storage, Autonomous, and Checks views plus auto-scaling history.
- **Alert Intelligence & Notifications:** Self-resolving alerts, runbooks, fix memory, planned downtime windows, ORA ignore-list editor, team broadcasts, and delivery via Email, Google Chat, or Webhooks.
- **Server & Cron Monitoring:** Host OS telemetry, filesystem monitoring, and cron job management via lightweight Python agents.
- **Security & Audit Trail:** Role-based access control, least-privilege DB accounts, encrypted credential storage, and full action/audit logging.

---

## Architecture & Engineering Design

DBOps is designed around a **three-tier hub-and-agent architecture** with strict security boundaries and data consistency guarantees:

```mermaid
flowchart LR
  UI["Web UI - React, Vite, Tailwind"] -->|HTTPS / REST| Hub["Hub Server - Node.js + oracledb"]
  Hub -->|Metadata, Rollups, Audit| MetaDB[("Hub Metadata PDB")]
  Hub -->|Wallet Connection - Read-Only| ATP[("OCI Autonomous DB")]
  Hub -->|Cataloged Actions & Polling| Agent["Host Agent - Python 3"]
  Agent -->|Least-Priv / SYSDBA Read| TargetDB[("Target DB - Oracle / Future: MySQL")]
  Hub -.->|Roadmap: DBOps 4.0| AI["AI Service - Ask Dev"]
```

### Core Design Principles
1. **Single Source of Truth per Fact:** Every UI view (sidebar tree, KPI tile, header, tab, alert, and chart) reads from the same discovery and collection pipeline—preventing drift between summary cards and detail views.
2. **Dual-Lane Cataloged Action Security:** No arbitrary SQL or shell execution. All operations are pre-approved, versioned, parameterized entries in `ACT_CATALOG` / `action_catalog.json` separated into **READ** and **WRITE** lanes, with RBAC, environment-scope checks, and full before/after audit logging.
3. **Fail-Soft Version Handling (19c & 26ai):** On Oracle 26ai where read-only accounts cannot query `V$PDBS`/`CDB_PDBS`, CDB/PDB discovery flows through the agent's SYSDBA bequeath read path, and restricted views degrade gracefully to calm informational states rather than hard errors.
4. **Stale-While-Revalidate Caching:** Dashboard and detail views serve cached snapshots immediately on reopen while refreshing in the background (15-minute TTL, bypassed on manual refresh or after writes).
5. **Alert Lifecycle & Runbook Memory:** Alerts transition through open, acknowledged, snoozed, and auto-resolved states, paired with per-kind runbooks and "what fixed it" resolution memory.
6. **Multi-Engine Registry:** The database registry tracks an explicit `engine` field so future engines (such as MySQL) plug into the same monitoring, alerting, and UI shell.

### Repository Layout

| Directory | Component | Description |
|---|---|---|
| [`hub/web/`](hub/web/) | Web Dashboard | React 18, Vite, Tailwind CSS, Recharts, and React Flow UI (plus static Demo Mode) |
| [`hub/server/`](hub/server/) | Hub API & Scheduler | Node.js backend, alert engine, notification dispatcher, and ATP collector |
| [`agent/`](agent/) | Host Agent | Python 3 agent (`dbops_agent.py`) and parameterized action scripts |
| [`database/`](database/) | Schema & Migrations | Ordered SQL migrations (`021`–`060`) and `dbops_migrate.sh` runner |
| [`docs/`](docs/) | Documentation | Security ([D4](docs/D4-security-and-accounts.md)), Architecture ([D5](docs/D5-architecture.md)), and Maintenance guides |

---

## Quick Start

### 1. Prerequisites
- **Node.js** 18+ (tested on v20+)
- **Python** 3.10+
- **Oracle Database** (19c or 26ai) for the Hub metadata PDB and monitored targets
- **Oracle Instant Client** (optional, required for thick mode / ATP wallet connections)

### 2. Configure Environment
```bash
cp .env.example .env
```
Edit `.env` with your Hub metadata PDB connection (`DBOPS_USER`, `DBOPS_PASSWORD`, `DBOPS_CONN`), a random `DBOPS_SECRET_KEY`, and mail/URL settings.

### 3. Initialize the Database
Run the ordered migrations in [`database/migrations/`](database/migrations/) against your DBOps metadata PDB using [`database/dbops_migrate.sh`](database/dbops_migrate.sh).

### 4. Build & Start the Hub + Web UI
```bash
cd hub/server
npm install

cd ../web
npm install
npm run build

cd ../server
node index.js
```
The dashboard is served on `http://localhost:8091` (or your configured `PORT`).

### 5. Start the Host Agent (on monitored Oracle servers)
```bash
export DBOPS_HUB="http://<your-hub-host>:8091"
python3 agent/dbops_agent.py --hub "$DBOPS_HUB"
```

---

## Roadmap & Future Scope

- **DBOps 3.8 – 3.12 (Near-Term Phases):**
  - **Performance:** Deep SQL/wait-event diagnostics and capacity forecasting.
  - **Objects & Daily Ops:** Table data browser (read-only, row-capped), `DBMS_METADATA` DDL generation, and dedicated DB Profiles view.
  - **Fleet & Server Views:** Fleet-wide rollups, maintenance-window & patch/RU tracking.
  - **Scripts & Schedules / Big Tools:** Allowlisted parameterized script runner, scoped file explorer, and gated SQL console with full audit trails.
- **DBOps 4.0 — AI Operations Assistant:** Integrated AI assistant for root-cause analysis, anomaly correlation, and guided remediation.
- **DBOps 5.0 — Multi-Engine (MySQL):** Extending the registry, collectors, backups, and dashboard tabs to monitor and manage **MySQL** alongside Oracle.

---

## Documentation

- [Architecture Overview (D5)](docs/D5-architecture.md)
- [Security & Accounts (D4)](docs/D4-security-and-accounts.md)
- [Database Maintenance](docs/DBOps-DB-MAINTENANCE.md)
- [UI/UX Design Notes](docs/DBOps-UI-UX-DESIGN.md)
