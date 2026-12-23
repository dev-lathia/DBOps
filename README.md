# DBOps — Database Operations Platform

DBOps is a unified operations and monitoring platform for Oracle databases (19c/26ai CDB/PDB), Oracle Autonomous Databases (ATP), and host servers.

## Architecture

- **Web UI (`hub/web/`)**: React + Vite + Tailwind CSS + Recharts dashboard.
- **Hub (`hub/server/`)**: Node.js API server (`oracledb`), scheduler, alert engine, notification dispatcher, and ATP wallet connector.
- **Agent (`agent/`)**: Python agent (`dbops_agent.py`) running on monitored database hosts for OS/DB telemetry and cataloged actions.
- **Database (`database/`)**: Ordered SQL migrations (`021`–`060`) and migration runner (`dbops_migrate.sh`).

## Quick Start

1. Copy `.env.example` to `.env` and fill in your Oracle metadata DB connection, secret key, and mail settings.
2. Apply database migrations in `database/migrations/` using `database/dbops_migrate.sh`.
3. Install and build the hub & web UI:
   ```bash
   cd hub/server && npm install
   cd ../web && npm install && npm run build
   cd ../server && node index.js
   ```
4. On each monitored Oracle host, configure `DBOPS_HUB` and run `agent/dbops_agent.py`.
