# DBOps — Database Operations & Server Monitoring Platform

**DBOps** is a unified, multi-engine operations, monitoring, and management platform—currently supporting **Oracle Databases (19c / 26ai CDB & PDB)**, **Oracle Autonomous Databases (ATP)**, and **host servers**, with **MySQL** support on the roadmap.

---

## Key Features

- **Database & PDB Management:** Health overview, tablespaces, active sessions, object browser & dependency maps (React Flow), users, privileges, profiles, parameters, and instance start/stop controls.
- **Data Guard & Backups:** Data Guard group monitoring, switchover readiness checks, archivelog/redo management, RMAN backup status, and OCI ATP object-storage bucket browser.
- **OCI Autonomous Database (ATP):** Direct wallet-based monitoring (no host agent required) with dedicated Compute, Workload, Storage, Autonomous, and Checks views plus auto-scaling history.
- **Alert Intelligence & Notifications:** Self-resolving alerts, runbooks, fix memory, planned downtime windows, ORA ignore-list editor, team broadcasts, and delivery via Email, Google Chat, or Webhooks.
- **Server & Cron Monitoring:** Host OS telemetry, filesystem monitoring, and cron job management via lightweight Python agents.
- **Security & Audit Trail:** Role-based access control, least-privilege DB accounts, encrypted credential storage, and full action/audit logging.

---

## Architecture

```mermaid
flowchart LR
  UI["Web UI (React + Vite + Tailwind)"] -->|HTTPS / REST| Hub["Hub Server (Node.js + oracledb)"]
  Hub -->|Metadata & History| MetaDB[("Hub Metadata PDB")]
  Hub -->|Wallet Connection| ATP[("OCI Autonomous DB")]
  Hub -->|Cataloged Actions & Polling| Agent["Host Agent (Python 3)"]
  Agent -->|SQL*Plus / Telemetry| TargetDB[("Target DB (Oracle / Future: MySQL)")]
```

| Directory | Component | Description |
|---|---|---|
| [`hub/web/`](hub/web/) | Web Dashboard | React 18, Vite, Tailwind CSS, Recharts, and React Flow UI |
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

## Live Demo & Screenshots

> **Want to showcase DBOps live?**
> - **Screenshots / Walkthrough GIF:** Add screenshots or a short screen recording to `docs/media/` and embed them here so visitors immediately see the dashboard, maps, and ATP views.
> - **Live Read-Only Demo:** Host a sandboxed read-only instance (e.g., behind a reverse proxy with a demo viewer account) and link it here.
> - **Static UI Preview:** Deploy the built frontend (`hub/web/dist`) with mock data on GitHub Pages or Vercel for instant interactive previews.

---

## Roadmap

- **Multi-Engine Support (MySQL):** Engine-aware architecture (`engine` field in the registry) designed to extend monitoring, backups, and operational workflows to **MySQL** alongside Oracle.
- **Upcoming Phases:** Performance analytics, expanded object/daily operations, fleet & server views, scripts & schedules, and AI-assisted operations.

---

## Documentation

- [Architecture Overview (D5)](docs/D5-architecture.md)
- [Security & Accounts (D4)](docs/D4-security-and-accounts.md)
- [Database Maintenance](docs/DBOps-DB-MAINTENANCE.md)
- [UI/UX Design Notes](docs/DBOps-UI-UX-DESIGN.md)
