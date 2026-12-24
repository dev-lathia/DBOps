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

DBOps is designed around a **multi-engine, three-tier hub-and-agent architecture** with strict security boundaries, engine-native isolation, and single-source-of-truth data consistency:

```mermaid
flowchart TB
  subgraph UI["Presentation Layer — React 18 · Vite · Tailwind"]
    Shell["Unified Ops Shell & Engine Switcher"]
    OracleUI["Oracle View (CDB/PDB · Data Guard · RMAN · ATP)"]
    MySQLUI["MySQL View (Multi-Instance · InnoDB · Repl · Binlog)"]
    CollabUI["AskDev AI & Team Broadcasts + Big Tools"]
    Shell --> OracleUI
    Shell --> MySQLUI
    Shell --> CollabUI
  end

  subgraph Hub["Control Plane — Node.js Hub"]
    API["REST API, RBAC & Env Scope"]
    Alerts["Alert Lifecycle, Runbooks & Forecasts"]
    Router["Dual-Lane Action Catalog (READ / WRITE)"]
    MetaDB[("Hub Metadata PDB")]
    API --> Alerts
    API --> Router
    API <--> MetaDB
  end

  subgraph Edge["Collection & Intelligence Layer"]
    Agent["Python 3 Host Agent (Long-Poll + Telemetry)"]
    ATPConn["Wallet Connector (Read-Only, Agentless)"]
    AISvc["AskDev AI Service (Read-Only Context)"]
  end

  subgraph Targets["Monitored Engines & Infrastructure"]
    OracleDB[("Oracle 19c / 26ai — CDB, PDB, Data Guard")]
    ATPDB[("OCI Autonomous DB (ATP)")]
    MySQLDB[("MySQL 8.x — Multi-Instance Fleet")]
    HostSys["Host OS · Files · Cron · ETL (GoldenGate / Pentaho)"]
  end

  UI -->|HTTPS / REST| API
  Router -->|Cataloged Jobs| Agent
  API -->|Direct Wallet| ATPConn
  API -.->|Context & RCA| AISvc
  Agent -->|SYSDBA / Least-Priv| OracleDB
  Agent -.->|InnoDB / Processlist / Repl| MySQLDB
  Agent -->|OS Metrics / Files / ETL| HostSys
  ATPConn -->|TLS Wallet| ATPDB
```

### Engine-Native Architecture Matrix

| Dimension | Oracle (19c / 26ai) | OCI Autonomous DB (ATP) | MySQL (8.x Fleet — Roadmap) |
|---|---|---|---|
| **Connection Path** | Python Host Agent (`sqlplus` / `oracledb`) | Agentless Hub-Direct TLS Wallet | Python Host Agent / Network Collector |
| **Topology Model** | `Environment → Server → CDB → PDBs` | Cloud Node → ATP Services (`_high/_medium/_low`) | `Environment → Host → Multi-Instance` (Non-PDB) |
| **Storage & Memory** | Tablespaces, FRA, SGA / PGA, UNDO | Storage Outlook, Auto-Scaling ECPU Timeline | InnoDB Buffer Pool, Redo/Binlog, Table Storage |
| **High Availability** | Data Guard (Primary / Standby, Switchover) | Autonomous Managed HA + Service Routing | Source / Replica Replication Lag, GTID, I/O & SQL Threads |
| **Backups & Recovery** | RMAN + Logical Backup Logs + Archivelog | OCI Object-Storage Bucket + Physical/Logical | Logical/Physical Backups + Binary Log Retention |
| **Diagnostics & Ops** | Sessions, Alert Log, ORA Ignore Editor, Start/Stop | 6 ATP Packs + Nightly Sweep + Grant Checker | Threads / Processlist, Global Variables, Slow Query Log |

### Core Design Principles
1. **Single Source of Truth per Fact:** Every UI view (sidebar tree, KPI tile, header, tab, alert, and chart) reads from the same discovery and collection pipeline—preventing drift between summary cards and detail views.
2. **Dual-Lane Cataloged Action Security:** No arbitrary SQL or shell execution. All operations are pre-approved, versioned, parameterized entries in `ACT_CATALOG` / `action_catalog.json` separated into **READ** and **WRITE** lanes, with RBAC, environment-scope checks, and full before/after audit logging.
3. **Fail-Soft Version Handling (19c & 26ai):** On Oracle 26ai where read-only accounts cannot query `V$PDBS`/`CDB_PDBS`, CDB/PDB discovery flows through the agent's SYSDBA bequeath read path, and restricted views degrade gracefully to calm informational states rather than hard errors.
4. **Stale-While-Revalidate Caching:** Dashboard and detail views serve cached snapshots immediately on reopen while refreshing in the background (15-minute TTL, bypassed on manual refresh or after writes).
5. **Alert Lifecycle & Runbook Memory:** Alerts transition through open, acknowledged, snoozed, and auto-resolved states, paired with per-kind runbooks and "what fixed it" resolution memory.
6. **Multi-Engine Registry & Native Isolation:** The database registry tracks an explicit `engine` field with engine-native UI switching—keeping Oracle (CDB/PDB, Data Guard, Archivelog, Redo) and MySQL (non-PDB multi-instance, InnoDB Buffer Pool, Replication, Threads, Binlog) cleanly separated even across large fleets.
7. **Integrated AI & Team Collaboration:** Contextual diagnostics (**AskDev AI**) and **Team Broadcasts** share a unified launcher, while upcoming **Performance, Fleet Ops, SQL Console, Server Files, Scripts/Cron, and Real-Time ETL (GoldenGate/Pentaho)** modules plug directly into the same gated action catalog.

### Repository Layout

| Directory | Component | Description |
|---|---|---|
| [`hub/web/`](hub/web/) | Web Dashboard | React 18, Vite, Tailwind CSS, Recharts, and React Flow UI (plus static Demo Mode) |
| [`hub/server/`](hub/server/) | Hub API & Scheduler | Node.js backend, alert engine, notification dispatcher, and ATP collector |
| [`agent/`](agent/) | Host Agent | Python 3 agent (`dbops_agent.py`) and parameterized action scripts |
| [`database/`](database/) | Schema & Migrations | Ordered SQL migrations (`021`–`060`) and `dbops_migrate.sh` runner |
| [`docs/`](docs/) | Documentation | Security ([D4](docs/D4-security-and-accounts.md)), Architecture ([D5](docs/D5-architecture.md)), and Maintenance guides |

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

## Release History

DBOps began development on **January 29, 2026** (`v1.0.0`) and has grown through 60+ incremental batches to **`v3.7.0`** (**December 24, 2026**). See the full [CHANGELOG.md](CHANGELOG.md) for detailed release notes.

| Version | Date | Milestone |
| :--- | :--- | :--- |
| **`v3.7.0`** | 2026-12-24 | Universal public release, GitHub Pages Demo Mode, Multi-Engine (Oracle & MySQL) & AI preview |
| **`v3.6.0`** | 2026-12-12 | Alerts inbox, runbooks, maintenance windows, Email/Google Chat alerts, DB start/stop, broadcasts |
| **`v3.5.0`** | 2026-11-30 | About DBOps, per-environment thresholds & retention, Data Guard switchover readiness, shortcuts |
| **`v3.4.0`** | 2026-11-18 | Modular Python agent, React Flow topology maps, ATP Physical/Logical Backups & Bucket tab |
| **`v3.2.0 – v3.3.0`** | 2026-10-24 – 2026-11-05 | Modular hub/web split, URL routing, tab error boundaries, self-resolving alerts |
| **`v3.0.0 – v3.1.0`** | 2026-09-28 – 2026-10-12 | DBOps 3 visual overhaul, telemetry gauges, migration runner, 180-day credential rotation |
| **`v2.0.0 – v2.11.1`** | 2026-02-18 – 2026-09-10 | Security foundation, DB tabs, ATP wallet, notifications, backups, Data Guard, TEST env |
| **`v1.0.0`** | 2026-01-29 | Initial DBOps release: servers, databases, and core monitoring dashboard |

## Documentation

- [Database Configuration, Connection Modes & Schema](docs/DBOps-DATABASE-AND-CONNECTIONS.md)
- [Changelog & Release History](CHANGELOG.md)
- [Architecture Overview (D5)](docs/D5-architecture.md)
- [Security & Accounts (D4)](docs/D4-security-and-accounts.md)
- [Database Maintenance](docs/DBOps-DB-MAINTENANCE.md)
- [UI/UX Design Notes](docs/DBOps-UI-UX-DESIGN.md)
