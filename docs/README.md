# DBOps product documentation (`docs/`)

The product docs live here, next to the code, and **every batch updates the ones it affects**. Planning documents (feature plan, build order, check-later) are kept apart, in the project's `references/` folder.

| # | Document | For whom | Status |
|---|---|---|---|
| D1 | Overview | everyone | to write (Phase 1–2) |
| D2 | User guide | DBAs using DBOps | written as each area is built |
| D3 | Admin guide | DBOps admins | written as each area is built |
| **D4** | [Security & accounts reference](D4-security-and-accounts.md) | you, your superior, auditors | **current at 3.6.0 + Batches 84–86** |
| **D5** | [Architecture (today and target)](D5-architecture.md) | developers, you | **current at 3.6.0 + Batches 84–86** (Part A updated at each phase end) |
| D6 | Data reference (every table) | developers, DBAs | to write |
| D7 | Collection reference (every collector's SQL) | DBAs, auditors | to write (from `scripts/sql/`) |
| D8 | Operations guide (DBOps' own runbook) | whoever runs DBOps | to write |
| D9 | Release notes | everyone | in the app: About (`version/RELEASE-NOTES.json`) |
