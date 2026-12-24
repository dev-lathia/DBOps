# Changelog

All notable changes to **DBOps** are documented in this file.

The format follows [Semantic Versioning](https://semver.org/):
- **MAJOR** (`X.0.0`): New platform generation or major architectural milestone
- **MINOR** (`0.Y.0`): Feature release
- **PATCH** (`0.0.Z`): Fixes, polish, and incremental improvements

> **Project Timeline:** Development began on **January 29, 2026** (`v1.0.0`) and has evolved continuously across 60+ incremental batches through **December 24, 2026** (`v3.7.0`) — spanning **329 days** of active engineering.

---

## [3.7.0] — 2026-12-24

### Added
- **Universal Public Release & GitHub Pages Demo Mode**: Full static interactive preview at [dev-lathia.github.io/DBOps](https://dev-lathia.github.io/DBOps/) preserving all UI animations, modals, charts, and workflows without requiring a live database backend.
- **Multi-Engine Preview (Oracle & MySQL)**: Engine switcher and native MySQL observability tabs (InnoDB Buffer Pool & Metrics, Replication Status, Threads & Processlist, Global Variables, Binlog & Slow Query views) tailored to non-PDB multi-instance deployments.
- **AskDev AI & Team Collaboration**: Unified floating action launcher combining **Tell the Team** broadcasts and **AskDev AI** contextual diagnostics.
- **Upcoming Capabilities Preview**: Interactive previews for Fleet Ops, Server & DB Performance, Web SQL Console, Server File Explorer & Editor, Scripts & Schedules (`crontab`), and Real-Time ETL / GoldenGate / Pentaho pipeline visualization.
- **Universal Configuration**: Sanitized environment templates (`.env.example`) and generic configuration defaults for portable self-hosting.

---

## [3.6.0] — 2026-12-12

### Added
- **Alerts Inbox & Ownership**: Assignable alert owners, notes, snooze controls, status history, and one-click **"I'm on it"** team acknowledgement.
- **Alert Runbooks & Forecasting**: Per-alert runbooks (*"what fixed it last time"*) and capacity fill-up forecasts.
- **Planned Downtime & Maintenance Windows**: One-time and recurring maintenance windows per database or server; alerts triggered inside a window are marked `in maintenance` without paging.
- **External Alert Routing**: Email and Google Chat notifications per environment, plus automated daily and weekly health digests.
- **Alert Log Grouping & ORA Ignore Editor**: Grouped alert-log events with an admin editor for ignored `ORA-` error codes.
- **Team Broadcasts**: Share any page with `@mentions`, read receipts, and threaded replies.
- **Database Start / Stop Controls**: Read live database state first, preview the exact command, and execute start/stop operations from DBOps.
- **Brand & UX Polish**: New DBOps brand identity, logo, favicons, custom designed tooltips/dropdowns, reachability pre-checks, and contextual right-click menus (`Shift + Right-Click` for browser menu; `Shift + F10` via keyboard).

---

## [3.5.0] — 2026-11-30

### Added
- **About DBOps & Agent Version Tracking**: In-app version history in plain language and agent update indicators (`must update` / `update available`).
- **Environment-Scoped Thresholds & Retention**: Separate alert thresholds and limits per environment (e.g., `PROD` stricter than `DEV`), plus a dedicated Data Retention settings screen.
- **Data Guard Group Memory & Switchover Readiness**: Automatic remembrance of Data Guard topologies reported by Oracle, role-change history, and per-standby *"ready to switch over?"* checks.
- **Keyboard Shortcuts & Freshness Indicators**: Press `?` anywhere to view all shortcuts; every view displays `Live` or `"as of"` timestamps.
- **Enhanced Data Tables & PDB Account Fallback**: Row counts, column picker, compact row mode, and automatic per-PDB DBOps account provisioning when a CDB refuses common users.
- **Architecture & Security Docs**: Added `D4-security-and-accounts.md` and `D5-architecture.md`.

---

## [3.4.0] — 2026-11-18

### Added
- **Modular Python Agent**: Restructured agent into clean modules with externalized SQL files.
- **Interactive Topology Maps (React Flow)**: Visual relation maps showing constraints, triggers, and sequences.
- **ATP Tab Parity & Backups**: Unified tab layout for Autonomous Transaction Processing (with unavailable tabs gracefully disabled), Physical and Logical ATP Backups with object-storage bucket verification, and a per-database Bucket tab.
- **Session Visibility**: Added `OS User` and `Login` columns to the Sessions view and live status accuracy on the backup summary card.

---

## [3.3.0] — 2026-11-05

### Added
- **Self-Healing Alert Lifecycle**: Alerts automatically resolve when conditions clear and re-open if regressions occur.
- **Configurable Alert Thresholds**: Admin UI for tuning warning and critical thresholds.

---

## [3.2.0] — 2026-10-24

### Changed
- **Modular Codebase Restructure**: Split both the React frontend (`web`) and Node.js backend (`hub`) into focused feature modules with no breaking UI changes.
- **URL-Driven Routing**: Real bookmarkable URLs with full browser `Back` / `Forward` support.

### Fixed
- **Tab Error Boundaries**: A single failing database tab no longer blanks out the entire dashboard.
- **Hub Stability**: Resolved two backend crash conditions under concurrent collector updates.

---

## [3.1.0] — 2026-10-12

### Added
- **Database Migration Runner & Roll-ups**: Automated schema migrations, data retention policies, and metric roll-up jobs.
- **Credential Lifecycle & Security**: Private credential storage, approved account naming policies, 180-day password expiration tracking, and rotation workflows (with `PROD` approval gates).

### Fixed
- **Metric Accuracy**: Corrected calculations for session states, segment fragmentation, UNDO utilization, recycle bin usage, and Data Guard staleness.

---

## [3.0.0] — 2026-09-28

### Added
- **DBOps 3 Visual Overhaul**: Containerized hierarchical left navigation (`Environment → Server → CDB → PDBs`).
- **Telemetry Visualizations**: Redesigned dashboard with KPI bars, capacity gauges, ring charts, and activity timelines.
- **Sessions & Downtime Visuals**: Graphical session breakdowns and downtime timeline visualizations.

---

## [2.11.1] — 2026-09-10

### Added
- **Structured Version Tracking**: Introduced `hub/version/VERSION.json` and release-note tooling (`RELEASE-NOTES.json`) to standardize batch deployments.

---

## [2.11.0] — 2026-09-02

### Added
- **ATP Bucket Browser**: Groups dump files into backup sets and validates completeness.
- **ATP Resources & Analysis Tabs**: Dedicated resource utilization and analysis views for Autonomous databases.
- **TEST Environment Support**: Added full environment isolation for `TEST` alongside `PROD` and `DEV`.

---

## [2.10.0] — 2026-08-12

### Added
- **Onboarding & Connection UX**: Test connection before saving, drag-and-drop wallet upload zone, and paginated Objects browser.

### Fixed
- **Data Integrity**: Hardened database identity resolution and Servers list synchronization.

---

## [2.9.0] — 2026-07-24

### Added
- **Downtime Tab**: Tracks database startup and shutdown events via trigger history.
- **Data Guard Tab**: Dedicated primary/standby monitoring with graceful handling of mounted standby databases.

---

## [2.8.0] — 2026-07-06

### Added
- **Instance & Parameters**: SGA/PGA memory breakdown and database parameter inspector.
- **Privileges Matrix**: Clear visibility into user roles and system/object privileges.
- **Alert Log**: Historical log browser and live tail stream.
- **Logical Backups & Admin Audit**: Backup log table integration and administrative audit viewer.

---

## [2.7.0] — 2026-06-15

### Added
- **Archivelog, Redo & Backups**: Interactive Archivelog and Redo tabs with management actions, FRA health, RMAN backup health, and a dedicated Backups tab.
- **Server Lifecycle**: Added ability to cleanly remove a decommissioned server.

---

## [2.6.0] — 2026-05-28

### Added
- **Notifications & Events Centre**: Centralized event feed and notification drawer.
- **Audit Trail**: Complete user and admin action audit trail with dedicated viewer.

---

## [2.5.0] — 2026-05-11

### Added
- **Agentless Oracle ATP**: Wallet-based read-only monitoring for Oracle Autonomous Transaction Processing without installing an OS agent.

### Fixed
- **PDB Read Path & Caching**: Fixed PDB query routing and added short-lived response caching for faster dashboard loads.

---

## [2.4.0] — 2026-04-22

### Fixed
- **Collector & Discovery**: Consolidated PDB discovery to a single authoritative source and resolved collector edge cases.

---

## [2.3.0] — 2026-04-06

### Added
- **User Invitations**: Email-based user onboarding with mandatory first-login password setup.
- **Database Onboarding**: Collector registration and automated database discovery workflow.

---

## [2.2.0] — 2026-03-19

### Added
- **Rebuilt Cron Page**: Redesigned scheduled jobs monitor.
- **UI & Navigation**: Nested PDBs under their parent CDB, toast notifications, header user profile menu, and collapsible left panel.

---

## [2.1.0] — 2026-03-04

### Added
- **Core Database Tabs**: Tablespaces (with capacity bars), Sessions, Objects, Users, and Health views.
- **Topology Map**: Initial infrastructure map view restored.

---

## [2.0.0] — 2026-02-18

### Added
- **Security Foundation**: Least-privilege database accounts, server-side session expiration, audit logging foundation, and safeguard preventing removal of the last administrator.

---

## [1.0.0] — 2026-01-29

### Added
- **Initial Release (DBOps 1)**: Foundational platform with server inventory, database registration, and the initial monitoring dashboard.

---

## [Unreleased / Roadmap]

- **3.8.0 — Performance & Diagnostics**: Host CPU/Memory/I/O telemetry, AWR/ASH wait-event analysis, and live query execution insights.
- **3.9.0 — Fleet Operations**: Bulk fleet patching, cross-environment config drift comparison, and automated health checks.
- **4.0.0 — Web SQL Console & Server Tools**: Browser-based SQL worksheet, Linux file explorer & script editor, and cron/job scheduler.
- **4.1.0 — ETL & Replication Pipelines**: Real-time GoldenGate and Pentaho pipeline monitoring and lag visualization.
- **5.0.0 — Multi-Engine Production Support**: Full production agent and hub support for **MySQL** alongside Oracle.
