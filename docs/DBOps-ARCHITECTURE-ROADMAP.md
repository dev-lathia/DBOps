# DBOps — Architecture & Correctness Roadmap

> The plan for turning DBOps from a working R&D tool into a production-grade platform, **progressively**. Every item lands as a normal batch zip (with `APPLY.md`).
> It is based on an audit of the code in the live clone of 21-11-2026 (hub `server/*`, agent `dbops_agent.py` + `scripts/*`, migrations 021–042) plus Batches 31b–38.
> Version 1.0, 25-11-2026. The companion documents are `DBOps-UI-UX-DESIGN.md` (how it looks) and `DBOps-FEATURESHEET.md` (what it does).

**Guiding rule: DBOps is an operations console, not a visual website.** Every chart, tile and colour must be traceable to a named source (a view, a collector or a table), show when it was read, and agree with every other place the same fact appears. A visual that can't do that doesn't ship.

---

## 1. Audit — is the data correct?

### 1.1 Verified correct ✅
| Area | What was checked |
|---|---|
| Tablespace % | Both the collector (`dbops_agent.py`) and the tab (`read_tablespaces.py`) use **used ÷ max-it-can-grow-to**, with the `MAXBYTES = 0` (non-autoextend) trap handled by `GREATEST(maxbytes, bytes)`. Alerts and gauges therefore agree. |
| Data Guard lag | Transport and apply lag come from `V$DATAGUARD_STATS`, with sequences cross-checked. |
| Objects | Segment sizes roll partitions up to their table/index; payload caps (500 segments + 1500 others) are stated in the UI. |
| Batch 34–38 visuals | KPI bars, gauges, rings, heat strips and timelines are all computed from real fields, with thresholds equal to the alert engine's (tablespace 85/95, Data Guard 5 m/15 m, backups 36 h/72 h). |

### 1.2 Bugs and accuracy gaps found 🔧
| # | Where | Problem | Fix |
|---|---|---|---|
| **B1** | Sessions (`read_sessions.py`) | `STATE` is not read. When `STATE <> 'WAITING'` the session is **on CPU** and `EVENT` is only its *last* wait. Sessions burning CPU are shown as "waiting on db file sequential read", which also skews Batch 36's "waiting on" bar. `SECONDS_IN_WAIT` is deprecated, and there's no `WAIT_CLASS` (idle waits aren't filtered). | Select `state, wait_class, wait_time_micro, final_blocking_session`. Show "ON CPU" when not waiting, drop the Idle class, and use `FINAL_BLOCKING_SESSION` for the true root blocker. |
| **B2** | Fragmentation (`read_fragmentation.py`) | Block size is **hard-coded to 8192**, which is wrong for 16K/32K tablespaces. PCTFREE and block overhead are ignored, so reclaim is overstated. System schemas are excluded by a fixed list of 5 owners. It is ordered by size rather than reclaimable space, so badly fragmented mid-size tables are missed. Stale optimizer stats make the estimate wrong, and nothing says so. Free-space "frag %" is meaningless for autoextend tablespaces. | Join `DBA_TABLESPACES.BLOCK_SIZE`; use `num_rows*avg_row_len / (block_size*(1-pct_free/100) - overhead)`; filter with `ORACLE_MAINTAINED='N'`; order by reclaimable MB; show `LAST_ANALYZED` and `DBA_TAB_STATISTICS.STALE_STATS` beside each row. Optional exact check: `DBMS_SPACE.SPACE_USAGE` for a single table on demand. |
| **B3** | Tablespaces: UNDO | Used = allocated − free counts **expired** undo extents as used, so a healthy UNDO looks almost full. | Use `DBA_UNDO_EXTENTS` grouped by status: ACTIVE and UNEXPIRED are in use, EXPIRED is reusable. Show it as a 3-part gauge. |
| **B4** | Tablespaces | Recycle-bin segments count as used space. | Add "reclaimable by purging the recycle bin" from `DBA_RECYCLEBIN.SPACE × block_size`, per tablespace. |
| **B5** | Single source of truth | The tablespace SQL is written **twice** (collector and tab script), so a fix in one can drift from the other. | One shared SQL file used by both (see §4.3). **Done in Batch 60** (agent 1.23.0, `scripts/sql/tablespace_usage.sql`). |
| **B6** | DBOps DB growth | `MET_SERVER_RAW`, `MET_DB_RAW`, `MET_TABLESPACE_RAW`, `MET_STATUS_TRANSITIONS`, `AUDIT_EVENTS` and `ACT_RUN_LOG` have **no delete anywhere in the hub**. At a 20 s cadence that's ~4,300 rows/day per server and per DB, plus one per tablespace per cycle. Only `MET_ARCH_RAW` (90 d), `MET_RMAN_JOBS` (365 d) and notifications (30 d) are trimmed. *Verify on DEV whether an early migration (001–020) created a DB-side purge job.* | Retention policy plus hourly and daily roll-ups (§5.4). |
| **B7** | Alerts | False "critical" with the text "Database state OPEN READ WRITE" (known: F-1 P1). | F-1. |
| **B8** | Data Guard | `V$DATAGUARD_STATS` values have a `TIME_COMPUTED`. If that is old, the lag shown is stale but is still shown as current. | Flag it when `TIME_COMPUTED` is older than ~2 min ("lag value is N min old"). |
| **B9** | Downtime availability (Batch 37) | It is computed from *logged* downtime only. If the startup/shutdown trigger didn't log an outage, availability is overstated. | Label it "from logged events", and cross-check with heartbeat gaps (`MET_STATUS_TRANSITIONS`) to flag unlogged outages. |
| **B10** | Accessibility | Small grey text fails contrast (3.2–3.7 : 1 against the 4.5 minimum), and lime used as text on white is 4.2 : 1. | Token change (UI Batch 39). |

### 1.3 Important data not shown yet (cheap, read-only, no extra licence)
| Data | Source | Why it matters |
|---|---|---|
| **Stale / missing optimizer statistics** | `DBA_TAB_STATISTICS.STALE_STATS`, `LAST_ANALYZED` | The #1 cause of sudden plan changes. |
| **Block corruption** | `V$DATABASE_BLOCK_CORRUPTION`, `V$BACKUP_CORRUPTION` | Silent data loss: it should be a critical alert. |
| **Long operations with progress/ETA** | `V$SESSION_LONGOPS` | "RMAN 63 %, ~12 min left", "index rebuild 40 %". |
| **Load over time (Average Active Sessions)** | **Our own** sampling of `V$SESSION` each collector cycle, stored in `MET_SESSION_SAMPLE` | A licence-free "load chart" (ON CPU vs waiting by class), no ASH needed. |
| **Patch level / RU** | `DBA_REGISTRY_SQLPATCH` | Fleet patch drift (C8). |
| **Failed logins / locked-out accounts** | Unified audit `UNIFIED_AUDIT_TRAIL` (when enabled) | Security signal for the Users tab. |
| **Invalid-object trend** | Our own daily count | Is it getting worse after a deploy? |
| **Top SQL by elapsed/CPU** | `V$SQLSTATS` (no pack needed) | The single most-asked DBA question. |

> **Licence caution.** `V$ACTIVE_SESSION_HISTORY`, `DBA_HIST_*` (AWR) and SQL Monitor need the **Diagnostics/Tuning Pack**, and table partitioning needs the **Partitioning option** (Enterprise Edition). Nothing in this plan depends on them. Where they would help, a licence-free alternative is listed. Decision needed (§7).

### 1.2a Status after Batch 39 (Phase A)
| # | Status |
|---|---|
| B1 | **Fixed.** `activity` = ON CPU unless `STATE = 'WAITING'`; `wait_class`, `wait_sec` (from the `*_MICRO` columns), `last_wait_event`, `final_blocking_session` on every session row; `summary.activity` counts **all** active sessions by class with Idle kept out of the bar. |
| B2 | **Fixed.** Real block size, PCTFREE + 100-byte block overhead, `ORACLE_MAINTAINED='N'` (name-list fallback), ordered by reclaimable MB, `LAST_ANALYZED` + `STALE_STATS` (fail-soft), tables ≥ 128 blocks. Indexes: unusable first, then BLEVEL ≥ 2, with leaf MB. Free-space frag marks whether the tablespace can autoextend. `DBMS_SPACE` exact check: still open. |
| B3 | **Fixed** (tab only). UNDO used = ACTIVE + UNEXPIRED; split shown with UNDO_RETENTION and tuned retention. |
| B4 | **Fixed** as information (not subtracted, so the tab and alerts agree). |
| B8 | **Fixed.** `lag_age_s` / `datum_age_s` on the standby; amber note when > 2 min. |
| B9 | **Labelled.** Heartbeat-gap cross-check: still open (phase H/I). |
| B10 | **Fixed.** Tertiary text dark #7C8590, light #6B737D; light lime #437A0C (5.2 : 1 on white). |
| ⓘ | `SectionCard source=…` added; used on Tablespaces, Active sessions, Long-running. Remaining cards get it as each tab is touched. |
| Also | Index status chip showed every **VALID** index in red (it checked for `USABLE`); fixed. The fragmentation % bar never rendered (no width); fixed and greyed for tablespaces that can autoextend. |

### 1.4 Formulas still to audit (next pass)
Logical-backup KPIs (compression ratio, throughput, RPO/SLA), archivelog rate/peak, PGA cache hit, server CPU/memory derivation (`deriveStatus`), `dbHealth` / `serverHealth` roll-ups, and the capacity MV's growth regression (its definition is in migrations 001–020, which aren't in the clone, so a fresh live clone is needed).

---

## 2. Data-first UI rules (added to the design contract)
1. **Every chart has a table.** Like Tablespaces' Gauges/Table toggle: the numbers behind any visual are one click away, sortable and exportable.
2. **Source on every card.** A small ⓘ shows *where this comes from* (view / collector / DBOps table), *when it was read*, and the formula in one line (e.g. "used ÷ max-extendable").
3. **One definition per fact.** If two places show the same number, they share one helper or one SQL. A mismatch is a bug.
4. **Stale is visible.** Any value older than about 3 collector intervals is greyed and says "N min old".
5. **Drill-through.** Every aggregate (KPI, chart segment, chip) is clickable and lands on the filtered rows behind it.

---

## 3. Features F-4 to F-8 (from the feature sheet), in the new structure
| Feature | Plan |
|---|---|
| **F-4 Generate DDL** | A new read action `read_ddl` (`DBMS_METADATA.GET_DDL` with `SQLTERM`/`PRETTY` transforms; needs `SELECT_CATALOG_ROLE` for other schemas). Opens in a **side panel** from Objects, Privileges and the Map: syntax-highlighted, copy, download `.sql`, plus a dropdown for dependent DDL (indexes, grants, constraints). Read-only, audited. |
| **F-5 Table data + row counts** | `num_rows` + `last_analyzed` (+ stale flag) in Objects; "exact count" on demand (`COUNT(*)`, timeout + cost warning on big tables). **Data browser**: `SELECT … FETCH FIRST n ROWS` with paging, cap 100 (max 1000), column types shown. *Decision:* mask sensitive-looking columns (PASSWORD, CARD, PAN, SSN…) by default? |
| **F-6 Profiles** | Its own tab: every profile, RESOURCE vs PASSWORD limits side by side, DEFAULT-inherited values marked, users per profile, and **risky settings flagged** (`PASSWORD_LIFE_TIME UNLIMITED`, `FAILED_LOGIN_ATTEMPTS UNLIMITED`, no verify function). |
| **F-7 Map: indexes & more** | Node types TABLE, INDEX, VIEW, SEQUENCE, CONSTRAINT and TRIGGER, built into the canvas below. **Built in Batch 64 (E2, agent 1.26.0):** the object map adds Constraints (PK / UK / user-named checks, columns, disabled or not validated = amber), Triggers on the table (moved out of Used by), identity Sequences (12c+; the missing 11g view is not a warning), index columns + kind; every canvas card has a kind icon (`nodeKind` in `canvas/graph.js`); the tree builder moved to `features/maps/relGraph.js`. |
| **F-8 Map canvas** | Replace the SVG `MindMap` with a **real canvas** (see §3.1). |

### 3.1 The canvas ("Miro / NotebookLM mind-map feel")
- **Engine:** **React Flow (`@xyflow/react`, MIT)** for the pannable/zoomable canvas, plus **ELK (`elkjs`)** or **dagre** for automatic layout (tree, radial, layered). Both are industry standard and need npm installs (decision §7).
- **Interactions:**
  - drag to pan, wheel or pinch to zoom around the cursor, and a fit-to-screen button;
  - a **minimap** in the corner;
  - click a node to expand or collapse it with **animated re-layout**, NotebookLM-style;
  - **focus mode**: dim everything not connected to the selected node;
  - search-to-node, which centres and highlights it;
  - keyboard: arrows move between nodes, Enter expands;
  - nodes can be dragged to rearrange, with "reset layout";
  - export PNG/SVG.
- **Nodes:** each node is a small card (type icon, name, size/status chip) with a side panel for details, DDL (F-4) and actions. Edges are labelled with the relation (FK, index-of, grant, depends-on).
- **Reuse:** the same canvas powers the Relations map, the Objects map (F-7), the Privileges grant map, the Redo/Archivelog flow maps and later the **estate topology** (C11: environment → server → CDB → PDB, plus Data Guard links).
- **Built in Batch 63 (E1):** `design/components/canvas/` — React Flow 12.12.1 + `@dagrejs/dagre` 3.1.3 (both MIT; dagre chosen over elkjs, which is EPL-2.0). `MindMap` keeps its props and loads the canvas lazily (its own chunk), so every map moved at once. Decisions taken with the user (27-11-2026):
  - **Growing, not restarting:** ↗ on a relation-map node opens its relations **in place, to its right**. A neighbour already on its own path is "shown above" (no loops; also self-referencing FKs). **Batch 65:** the ⋯ "restart the map from here" button and its trail were removed after user testing (mislabelled "Details & actions", threw the grown map away, trail looped); every grown node now keeps its container, so what grows under a PDB on the CDB map is read in that PDB (it was read in the CDB root: "not found"). ⋯ remains only on the Sessions blocking map ("Session details").
  - **Opening and focusing:** a map opens as before (usually fully open, for the overview). The **first** click on a branch focuses it once — its path and its subtree stay open, every other branch folds; later clicks only toggle that node. "Expand all" / "Collapse all" are on the toolbar.
  - **Esc** clears in steps (search → focus mode → selection) before it closes the modal. The wheel zooms only in modal maps; inline maps leave page scrolling alone.
  - **Still to do in E:** edge labels, PNG/SVG export (needs a small image library), C11 estate topology. (F-7 node types and icons: done in Batch 64.)

---

## 4. Code architecture reform
**Today:**
- `web/src/OpsDashboard.jsx` is **~6,900 lines** (5,985 before Batches 31b–38), and every page, component and helper lives in one file.
- The hub `server/agent.js` is **3,073 lines / 115 functions**, and `index.js` routes with **59 `if (pathname === …)` branches**.
- The agent `dbops_agent.py` is 1,342 lines, with collectors, transport and scheduling mixed together; `scripts/*` is reasonably modular.

**Method: strangler, not a rewrite.** Each batch moves one slice with **zero behaviour change**. A slice must build with identical output and pass the tests, and the next batch starts from it. There's no big-bang rewrite.

### 4.1 Web (React + Vite)
```
web/src/
  main.jsx · App.jsx
  app/            router (React Router: real URLs per page/DB/tab → deep links), providers (theme, toast, pip, export ctx)
  design/         tokens.js · global.css · components/ (Card, KpiTile, DataTable, Chip, ToneChip, Modal, SidePanel,
                  Donut, HeatStrip, SegBar, CountUp, EmptyState…) — the Quiet Signal kit
  features/       overview/ · sidebar/ · database/{hero, tabs/{health,tablespaces,sessions,…}} · servers/ · alerts/
                  capacity/ · audit/ · admin/ · atp/ · bucket/ · canvas/ · login/ · palette/
  lib/            api.js · format.js (fmt*) · health.js (dbHealth…) · parsers (bucket, infra) · constants
  hooks/          useFleet · useDbDetail · useLive (keeps the 28C stale-while-revalidate cache exactly as decided)
  test/           Vitest unit tests (the existing 28 tests move here)
```
- **Tooling:** ESLint + Prettier, Vitest; TypeScript introduced gradually (`allowJs`, new files in TS first).
- **Routes:** real URLs (`/db/10/tablespaces`) so a page can be bookmarked or shared, and Back/Forward work. *(Done in Batch 46 with the History API; see Progress.)*
- **Performance:** each route lazy-loaded, and long tables virtualized.
- **Progress:**
  - **D1a (Batch 43): `lib/` and `design/` extracted.** 134 declarations (≈1,000 lines) moved verbatim into 15 modules: lib/constants, format, api, health, infraTree, bucketParser, exportTables, cron; design/tokens, globalStyle, components/{core, card, toast, charts, MindMap}. `OpsDashboard.jsx` went from 7,537 to 6,525 lines.
  - **How:** done with `tools/split.mjs`. The layered modules never import from the monolith (no cycles). Every moved text is checked verbatim, and the split build was compared with the monolith build on about 50 views.
  - **Bugs fixed on the way** (the inventory found them as undefined identifiers): Data Guard **Switch log / Diagnose** called an undefined `toast` (their messages never showed), and the DR watch window never saved its dragged position (`intervalSec` undefined).
  - **D1b (Batch 44): `hooks/` + `features/` extracted.** 265 declarations moved verbatim into 49 modules, and `OpsDashboard.jsx` went from 6,526 to **369 lines** (the app shell only).
    - **Where things went:** `hooks/` (useDbDetail with the 28C cache, useFleet, useRegistry, …); `features/` (sidebar, shell, overview, alerts, servers, capacity, audit, cron, atp, bucket, registry, admin, profile, maps, and database/{DatabaseDetail, states, shared, tabs/×15}); and `design/components/` gained DataTable, Popover and StepList.
    - **Cycle resolved:** the only one (relation map ↔ database page) was removed by moving the "unavailable / mounted standby" cards into `features/database/states.jsx`. Small pieces several tabs share went to `features/database/shared.jsx`.
    - **Proof:** the CSS is identical; 0 unresolved identifiers in 68 files; about 45 views compared side by side were identical. The Audit log and Bucket pages need mock data the harness lacks: they fail identically in both builds and are checked on DEV.
  - **D1c (Batch 45): error boundaries.** `design/components/ErrorBoundary.jsx` is used at three levels:
    - around every page (in the shell);
    - around the database tab area (`DatabaseDetail`);
    - around the relation map.

    A render error now shows a contained card ("This page / tab could not be shown", the message, **Try again**, **Go to Overview** or **Close**, **Copy details**, technical details) and logs one console line. The sidebar, header and other tabs keep working, and the card clears itself when you go to another page or tab. App.jsx's full-screen "Render Error" stays as the last resort. Nothing else changed: about 20 views compared identically. (`app/` providers deferred: little value until D2.)
  - **D2 (Batch 46): real URLs.**
    - **Paths:** `/db/10/tablespaces`, `/pdb/101/sessions`, `/server/4`, `/server/4/cron`, `/server/4/bucket`, `/admin/credentials`, `/alerts`, …
    - **What works:** bookmark, share, reload in place, Back/Forward through pages and tabs. A link to something no longer registered goes to the overview.
    - **How:** `lib/routes.js` (pure, 7 unit tests) + `hooks/useUrlSync.js` (History API) keep the shell's existing state and the address in step. Every existing navigation works unchanged.
    - **Decision:** **no React Router**. The app's navigation is two state values, so the History API gives the same result with no new dependency, no `npm install` on the servers and no shell rewrite. Revisit only if nested layouts or per-route data loading are ever needed.
    - **No hub change:** the hub already answers every non-file path with index.html.
- **Hub progress:**
  - **D3a (Batch 47): `server/agent.js` split, 3,225 → 57 lines (a facade).** 172 declarations moved verbatim into:
    - `db/pool.js`, `lib/util.js`, `config/constants.js` and `paths.js`;
    - `services/{agentBus, ingest, install, reads, live, dataguard, registry, alerts, capacity, auditLog, notifications, collectorsConfig, atpHub}.js`.
    - **What did not change:** the facade's export list, `index.js` and every other module.
    - **New tool checks for server code:** a moved `let` may only be assigned inside its new module (ES imports are read-only); `import.meta` code may not change folder (so `HERE` went to `server/paths.js`); and imports keep the `.js` extension.
    - **Proof:** the old and new `agent.js` loaded side by side export the same 71 names, the 70 functions have byte-identical source, and the 1 value is deep-equal. All 18 files pass `node --check`, and every identifier resolves.
  - **D3b (Batch 48): `index.js` 978 → 160 lines.**
    - **Helpers:** `requirePerm`, `cookieToken`, `hubBase`, `PORT`, `deliverLink` and the parameter cleaners moved to `http/helpers.js`.
    - **Routes:** the 83 route blocks moved verbatim into 18 groups under `routes/`. Each group runs with the same six request names and returns `NOT_HANDLED` when nothing matched. `handleApiImpl` calls the groups in the original order, then keeps `/api/health`, the dashboard permission check and the 404.
    - **Proof (differential):** the old and new hub ran side by side with the database stubbed, and got **1,012 identical answers** (85 paths × 4 methods × signed out / viewer / admin).
    - **Found (pre-existing, not changed):** `GET /set-password` writes its 200 header before reading `set_password.html`. If the read fails, the 500 path throws "headers already sent" and the **hub process exits**. It's a public route, so a missing file would let anyone crash the hub. There is also no process-wide `unhandledRejection` guard. Fix proposed as its own batch.
  - **Hub crash fix (Batch 49, behaviour change on purpose):** two public requests could stop the whole hub.
    - **1.** `GET /set-password` with an unreadable page. Fixed: the route now reads the page first and writes after.
    - **2.** Any malformed address such as `GET /%`. `decodeURIComponent` in the static handler threw, and nothing caught it. Found while testing 1.
    - **Guard:** `index.js` now runs every request inside one `.catch`. A failing request answers **400** for a malformed address, **500** otherwise, or the connection is closed if the answer had started. The error is logged and the hub keeps running.
    - **Logger:** a process-wide `unhandledRejection` logger covers background tasks. Synchronous uncaught exceptions still stop the process (Node's default).
    - **Proof:**
      - `tests/test_crash_guard.mjs`: the old hub stops on the first request; the new one answers all 5 and stays up.
      - The differential test (now also reads `routes/*.js`) gives the same 1,012 identical answers as Batch 48.
  - **D3c1 (Batch 50): SQL catalogue `server/db/sql/`.**
    - **What moved:** every fixed statement, word for word (whitespace included, so Oracle sees the same text): **269 call sites → 238 constants in 10 area files** (reg 89, sec 53, act 28, cur 26, agt 13, met 11, cfg 8, ntf 5, audit 4, misc 1).
    - **Call sites:** they use `REG_SQL.<FUNCTION>_<VERB>_<TABLE>`. A new fixed statement goes into the catalogue, not inline.
    - **Left for D3c2:** 37 statements built at run time (variable WHERE / IN lists / column lists).
    - **Proof:**
      - *Text round trip:* with the literals put back, all 13 files are byte-identical to Batch 49.
      - *Recorded SQL:* old and new hubs with a recording driver stub sent identical SQL for each of 1,012 requests plus the background jobs (73 of 238 statements reached at run time).
      - *HTTP:* 1,012 identical answers.
      - *Negative checks:* both new tests fail on a deliberately broken copy.
  - **D3c2 (Batch 51): no SQL outside the catalogue.**
    - **What moved:** the 37 run-time statements.
      - **12 became fixed statements:** their only variable part was a constant (offline sweep sub-query, RMAN "hours ago", set-up columns, capacity variants).
      - **25 became 31 builders** (lowerCamel; fixed statements stay UPPER). They are copies of the code they replace: the WHERE / `IN (:p0…)` builders return `{ sql, binds }`, plus the range and CLIENT_IP fragments.
    - **Catalogue now:** 250 fixed statements, 31 builders, 2 column lists.
    - **Proof:**
      - *Function-level differential* (`test_sql_builders.mjs` + `fn_runner.mjs`): old vs new code in 471 scenarios, with a recording driver and `child_process` stubbed. 1,140 statements, their binds and the results are all identical.
      - *Coverage:* V8 coverage shows all 31 builders ran.
      - *Negative checks:* both kinds of slip (one space in a builder, one wrong argument at a call site) are caught.
      - *Earlier tests:* the recorded-SQL and HTTP tests still give identical results.
  - **D3c3 slice 1 (Batch 52): repositories for cfg and ntf.**
    - **The pattern:** `server/db/repositories/<area>.js`. A repository function takes an open `conn`, runs its catalogue statement(s), makes the binds (cut to the column sizes) and maps rows to plain objects. It never opens, commits or releases a connection, and never decides what a missing table means. Those rules stay in the services.
    - **Unit tests:** `server/test/repositories/*.test.mjs` (`node --test`, with `test/fakeConn.mjs`): 17/17 pass.
    - **This slice:** cfg has 8 functions (credential policy ×3, ATP buckets ×3, collector schedule ×2); ntf has 8 (visibility, de-dup check, insert, last seen, list, unread count, mark read, purge).
    - **Proof:**
      - *Function-level differential:* 41 more scenarios, 512 in all, are identical.
      - *Coverage:* the coverage gate now also requires every repository function to run (16/16).
      - *Earlier tests:* the recorded-SQL and HTTP tests are identical.
  - **D3c3 slice 2 (Batch 53): repositories for audit and met.**
    - **audit (11 functions):** AUDIT_EVENTS plus the CLIENT_IP dictionary check. The job side of `audit.js` waits for the act slice.
    - **met (13 functions):** the history sample writes and trims, RMAN jobs, status transitions, the tab histories, and capacity growth from the view or the old MV. The fallback and sampling rules stay in the services.
    - **Proof:**
      - *Unit tests:* 32/32 pass.
      - *Function-level differential:* 44 more scenarios, 556 in all (including a Data Guard role drift driven through the agent-read path), are identical.
      - *Coverage:* 41/41 repository functions ran.
      - *Earlier tests:* the recorded-SQL and HTTP tests are identical.
  - **Batch 54 (feature, between slices):** the alert lifecycle and admin thresholds. See phase H in §6, and decision 8 in §7. It added the `alr` area (catalogue + repository).
  - **D3c3 slice 3 (Batch 55): repositories for agt and cur.**
    - **agt (11 functions):** credentials and enrollment tokens. Only hashes enter the repository; the hash comparison and the identity binding stay in the services.
    - **cur (34 functions):** every Layer 3 read and write. `buildAlerts` now reads named rows instead of positional tuples.
    - **Proof:**
      - *Unit tests:* 72/72 pass.
      - *Function-level differential:* 31 more scenarios, 599 in all (install / enroll / revoke included), are identical.
      - *Coverage:* 99/99 repository functions ran.
      - *Earlier tests:* the recorded-SQL and HTTP tests are identical.
  - **D3c3 slice 4 (Batch 56): repository for act.**
    - **act (36 functions):** the action catalogue and the job log — catalogue sync, the claim, results, sweeps, the read / write waiters, the UI's job views, the hub's own ATP reads, server removal, and the job side of the audit timeline. The rules stay in the services: the conditional claim and its "exactly one row" check, one WRITE at a time, the job-to-agent identity binding, RBAC and environment scope.
    - **Proof:**
      - *Unit tests:* 82/82 pass.
      - *Function-level differential:* 71 more scenarios, 670 in all (claim, report, sweeps, waits, a credential rotation, ATP reads with a scripted script result), are identical. The runner now also records execute options (fetchInfo), and runs with a throwaway ATP home and agent source.
      - *Coverage:* 135/135 repository functions ran.
      - *Earlier tests:* the recorded-SQL and HTTP tests are identical.
  - **D3c3 slice 5 (Batch 57): repository for sec.**
    - **sec (50 functions):** users, roles, environment scopes, one-time links, the invite sweep, and the password-rotation requests. Only hashes enter the repository (scrypt for passwords, SHA-256 for links). Verifying a password, the password policy, the last-Admin rule and ending sessions stay in `auth.js`.
    - **Proof:**
      - *Unit tests:* 91/91 pass.
      - *Function-level differential:* 67 more scenarios, 737 in all (sign-in, every user edit, links, rotations), are identical. Password hashes (random salt) are masked.
      - *Coverage:* 185/185 repository functions ran.
      - *Earlier tests:* the recorded-SQL and HTTP tests are identical. The recorded-SQL test caught one ordering slip during the work (both Admin counts must be sent before either is read); it was fixed before packaging.
  - **D3c3 slice 6, part 1 (Batch 58): repository for reg — registry management.** The reg slice (106 uses) is split in two batches so that each stays reviewable.
    - **reg part 1 (54 functions):** the server list (with its schema fallbacks), add server / database / PDB, SID, quick add and set-up, agent statuses and host facts, database and server removal (the registry procedures), PDB sync, the abandoned-set-up sweep, the Data Guard registry lookups, the agent's database targets and the DBOps account facts. Callers: `auth.js`, `credentials.js`, `services/{registry,install,collectorsConfig,dataguard}.js`. The services keep every schema fallback (they call the `…Base` variant), every validation and every rule.
    - **Proof:**
      - *Unit tests:* 100/100 pass.
      - *Function-level differential:* 67 more scenarios, 804 in all, are identical.
      - *Coverage:* 239/239 repository functions ran.
      - *Earlier tests:* the recorded-SQL and HTTP tests are identical.
  - **D3c3 slice 6, part 2 (Batch 59): repository for reg — the services' registry lookups. D3c is complete.**
    - **reg part 2 (40 more functions, 94 in reg):** agent identity and the offline sweep, action targets (database owner, SID / DSN, redo and startup checks, owner state), live-read targets on three schema versions, PDB scope, environment-scope checks, log-table locations, the alert and overview reads (with their pre-020 / 023 fallbacks), ATP registration and the database telemetry writes (PDB auto-register, DBOps account facts).
    - **Result:** no hub code outside `db/` imports the SQL catalogue. 10 repositories, 279 functions. A guard test (`test/repositories/layering.test.mjs`) fails if a catalogue import appears outside `db/` again, or if a repository imports anything but the catalogue and the driver.
    - **Proof:**
      - *Unit tests:* 109/109 pass.
      - *Function-level differential:* 51 more scenarios, 855 in all, are identical.
      - *Coverage:* 279/279 repository functions ran.
      - *Earlier tests:* the recorded-SQL and HTTP tests are identical.
  - **Next:**
    - **D4a (Batch 60, agent 1.23.0): the shared SQL folder; B5 fixed.**
      - **Where:** `agent/scripts/sql/<name>.sql`, loaded by `scripts/_sql.py`, NOT a top-level `sql/`. The updater already on every server (`scripts/update_agent.py`) installs only `dbops_agent.py` and `scripts/*`, so a top-level folder would never reach an agent that updates itself from an older version (it would start without its SQL). The hub packages `scripts/sql/*.sql` (`services/install.js packageFileList`).
      - **B5:** `tablespace_usage.sql` (+ the no-DBA_FREE_SPACE fallback) is the ONE definition of the tablespace space facts. The db collector (CUR_TABLESPACE_STATUS, alerts) keeps PERMANENT; the Tablespaces tab rounds the exact bytes the way Oracle's ROUND did, so it shows the same numbers.
      - **Proof:** 400+ random databases (old vs new tab identical, incl. x.xx5 GB boundaries), 300+ collector records identical with and without DBA_FREE_SPACE, both send the same statement, the 1.22.0 updater installs `scripts/sql`; on DEV, old and new code read the real database side by side and must agree.
    - **D4b (Batch 61, agent 1.24.0): the collector's fixed SQL in `scripts/sql/`, verbatim.** 9 statements: 6 OCI (Data Guard probe, identity, instance, full version, container id, total size) and 3 SYSDBA sqlplus scripts (PDB inventory with / without RECOVERY_STATUS, standby probe). Each file holds the old literal's exact value (generated from the old source); a recording test proves 180 statements / scripts byte-identical over 21 scenarios, and DEV compares the whole collector record and the PDB list, old vs new, on the real database. Only the DBOps-account query stays in code (its IN list comes from `_accounts` constants). From 1.24.0 a missing `scripts/sql` file fails the database record with "agent package incomplete: scripts/sql/… missing" (1.23.0: only the tablespaces). Noted for later (a behaviour change, not part of the reform): the registry's PDB sync still reads `read_pdbs.py` with the read-only account, which cannot see V$PDBS on 26ai, while the collector reads PDBs as SYSDBA — a second source for one fact.
    - **D4c (Batch 62, agent 1.25.0): `dbops_agent.py` split, verbatim.** 44 of its 80 top-level names moved to `scripts/_agent_base.py` (paths, `log`, `_sec`, `_q`), `scripts/_agent_os.py` (OS telemetry, host facts) and `scripts/_agent_db.py` (the database collector); `dbops_agent.py` (1,415 → 618 lines) stays the entry point and imports them back as the same objects. Everything that changes module state at run time (schedule, targets, the job loop, `main`) stays in `dbops_agent.py`. Under `scripts/` because the updater already installed delivers only that folder; the hub's package pattern already covers the files. Proof: every moved source text identical (the 8 path constants: "this file's folder" → `AGENT_HOME`, values equal), every name resolves in its module, no moved `global`, the earlier behaviour tests (D4a, D4b) identical, the real main loop old vs new logs the same lines, and DEV compares the collector record, the PDB list, the Tablespaces tab and the OS telemetry old vs new.
    - **Next (D4, optional):** the job channel (catalog, `execute_job`, the poll loop) and transport into modules too — they hold the run-time state, so they move together, in one module, with that state. A real Python package outside `scripts/` needs an updater that knows it first (one release earlier).

### 4.2 Hub (Node)
```
server/
  index.js        boot only (http server, config, graceful shutdown)
  config.js       env + defaults in one place
  http/           router.js (table-driven), middleware (auth, perms, env-scope, rate-limit), errors.js, validate.js
  routes/         auth · registry · live · actions · atp · admin · audit · notifications · install
  services/       agentBus (jobs to/from agents) · collectors · alerts · atp · audit · mailer
  db/             pool.js · repositories/ (reg, cur, met, act, sec, cfg…) — every SQL statement lives here
  jobs/           sweeps · retention/rollups · credential rotation scheduler
  lib/            logging (structured JSON), time, ids
  test/           node:test for routes + repositories
```
- **Validation:** input validated with a schema (ajv/zod).
- **Logging:** structured logs (pino or a small wrapper).
- **Process:** run under **systemd**, not `nohup` (auto-restart, journald logs).

### 4.3 Agent (Python)
```
agent/
  dbops_agent/            package
    __main__.py · config.py · transport.py (hub API) · scheduler.py · logging.py
    collectors/ os.py · db.py · tablespace.py · archive.py · rman.py · sessions.py …
    actions/    registry.py (the action catalog) + one module per action
    oracle/     connect.py (bequeath / SEPS wallet / ATP) · sqlrun.py
  scripts/sql/            named .sql files — ONE definition per fact, used by BOTH collectors and read actions (fixes B5; Batch 60).
                          Under scripts/ so the updater already installed on every server delivers it.
  scripts/                thin CLI shims kept for the existing action catalog (backward compatible)
  tests/                  pytest with a fake cursor (already used ad-hoc in 31a)
```
- **Packaging:** a version file and a checksum-verified update.
- **Process:** a systemd unit, rotating logs, and Python 3 type hints with ruff.

---

## 5. DBOps database architecture
### 5.1 Today
- **Accounts:** owner `DBOPS_ADMIN` (CREATE SESSION is granted temporarily for each migration, then revoked); runtime `DBOPS_APP`.
- **Table groups by prefix:**
  - `REG_` registry
  - `CUR_` current state
  - `MET_` history
  - `ACT_` actions
  - `SEC_` users and security
  - `AGT_` agent enrolment
  - `CFG_` configuration
- **Outliers** that break the convention: `AUDIT_EVENTS`, `NOTIFICATIONS`, `NOTIFICATION_STATE`, and the `MET_TABLESPACE_DAILY_MV` materialised view.
- **Migrations:** numbered SQL files run by hand with sqlplus. There's no version table and no checksum, and 001–020 are not in the clone.

### 5.2 Target layout
| Domain | Prefix | Contents |
|---|---|---|
| Registry | `REG_` | servers, databases, PDBs, log tables |
| Current state | `CUR_` | one row per entity: latest reading |
| Metrics | `MET_` (raw) · `MET_…_1H` · `MET_…_1D` | time series with roll-ups |
| Alerts | `ALT_` *(new, F-1)* | events, acks, suppressions, thresholds |
| Actions | `ACT_` | catalog, run log |
| Security | `SEC_` | app users, roles, scopes, tokens |
| Agents | `AGT_` | enrolment, agent credentials, versions |
| Config | `CFG_` | collectors, retention, thresholds, credential policy, maintenance windows, ATP buckets |
| Audit | `AUD_` | `AUDIT_EVENTS` → `AUD_EVENTS` (append-only) |
| Notifications | `NTF_` | `NOTIFICATIONS` → `NTF_NOTIFICATIONS`, `NTF_STATE` |
| Meta | `DBOPS_` | `DBOPS_SCHEMA_VERSION` (migration id, checksum, applied_at, applied_by) |

- **Renames without breaking anything:** create the new name, leave a compatibility **view/synonym** under the old name for one release, switch the code, then drop the old name.
- **`COMMENT ON TABLE/COLUMN`** for every table, so the schema documents itself.

### 5.3 Accounts and access
- **Owner:** `DBOPS_ADMIN` becomes a **schema-only account** (`NO AUTHENTICATION`, 18c+). Migrations run through a proxy user, so there are no more temporary CREATE SESSION grants.
- **Runtime:** `DBOPS_APP` gets privileges **through a role** (`DBOPS_APP_ROLE`), never directly. Append-only tables (`AUD_*`, `ACT_RUN_LOG`) get INSERT/SELECT only, with no UPDATE or DELETE.
- **Read-only:** `DBOPS_REPORT` (optional), for reports and BI.
- **Migration runner:** a small script that applies pending migrations in order, records them in `DBOPS_SCHEMA_VERSION` and refuses edited (checksum-changed) files. `APPLY.md` then calls the runner instead of raw sqlplus.

### 5.4 Time series: retention and roll-ups (fixes B6)
- **`CFG_RETENTION`** per table: raw 14 days, 1-hour roll-up 90 days, 1-day roll-up 2 years (tunable).
- **Roll-up job** (hub `jobs/` or `DBMS_SCHEDULER`): raw → `MET_*_1H` (avg/min/max/p95) → `MET_*_1D`, then delete raw past retention **in small batches**.
- **Indexes:** `(entity_id, metric_time)` on every `MET_` table.
- **With the Partitioning option** (licence decision): interval-partition `MET_*_RAW` by day and drop old partitions instead of deleting rows.
- **Charts** read the right resolution automatically: raw for ≤ 24 h, hourly for ≤ 90 d, daily beyond.
- **Built (Batch 40):**
  - tables `CFG_RETENTION`, `MET_SERVER_1H/1D`, `MET_DB_1H`, `MET_TABLESPACE_1D`, `DBOPS_MAINT_STATE/LOG`;
  - package `DBOPS_MAINT`, run by the hourly scheduler job `DBOPS_MAINT_HOURLY`, owned by DBOPS_ADMIN (no hub involvement);
  - view `MET_TABLESPACE_CAPACITY_V`, which replaces the hub's read of the MV;
  - the runner `database/dbops_migrate.sh`.
  - Operational detail: `DBOps-DB-MAINTENANCE.md`.
  - **Not yet:** the hub doesn't chart from the roll-ups (phase G server detail); the MV is not dropped; there's no Admin screen for `CFG_RETENTION` (phase G).

### 5.5 Monitoring users on target databases (naming + rotation)
**Naming encodes where the user lives and what it may do:**

| Where it's created | Read (monitoring) | Write (approved actions) | Profile |
|---|---|---|---|
| CDB root, common (`CONTAINER=ALL`) | `C##DBOPS_MON` | `C##DBOPS_OPS` | `C##DBOPS_SVC` |
| PDB-local (only when common users aren't allowed) | `DBOPS_PDB_MON` | `DBOPS_PDB_OPS` | `DBOPS_PDB_SVC` |
| Non-CDB | `DBOPS_DB_MON` | `DBOPS_DB_OPS` | `DBOPS_DB_SVC` |
| ATP (created by ADMIN) | `DBOPS_ATP_MON` | — | `DBOPS_ATP_SVC` |

(Today: `C##DBOPS_RO`/`_WR` or `DBOPS_RO`/`_WR`. The migration creates the new users, re-grants, switches the agent, then drops the old ones, one database at a time.)

**Profile (today's `PASSWORD_LIFE_TIME UNLIMITED` and `FAILED_LOGIN_ATTEMPTS UNLIMITED` are a security finding):**
`PASSWORD_LIFE_TIME 180`, `PASSWORD_GRACE_TIME 14`, `FAILED_LOGIN_ATTEMPTS 10`, `PASSWORD_LOCK_TIME 1/24`, `PASSWORD_REUSE_MAX 5`, plus a password verify function.

**Rotation every 6 months:**
- **New action `rotate_db_credential`** (agent, audited, no secret ever leaves the server), in five steps:
  1. generate a strong password;
  2. `ALTER USER … IDENTIFIED BY …`;
  3. test-connect with the new password;
  4. switch the stored credential atomically;
  5. keep the old one until the test passes, rolling back on failure.
- **Hub tracking:** `REG_DB_CREDENTIAL_META` holds the user, container, created_at, last_rotated_at, next_due and last_result. **It never stores the password.**
- **`CFG_CREDENTIAL_POLICY`:** rotate at **150 days** (well before the 180-day expiry), and warn 14 days before.
- **Scheduler:** auto-rotates for RND/DEV/TEST. **PROD needs an approval click** (decision §7).
- **Alerts:** "rotation overdue" and "rotation failed".
- **Data Guard:** rotate on the **primary only**; the standby receives the change through redo. The UI shows "standby follows primary".

**Credentials at rest (decided 26-11-2026: hardened files, no wallet; see §7.7):**
- **Where:** JSON files on each server only (`db_creds/<SID>.json`, per-box `db_credential.json`).
- **Rules:**
  - every read goes through `scripts/_secfile.py`: the file must be owned by the agent user, mode 0600, in a 0700 folder, and not a symlink;
  - looser permissions are tightened; files that can't be fixed are refused;
  - every write is atomic (temp file + rename).
- **Built in Batch 41 (agent 1.21.0).**

### 5.6 What a production DBOps also needs (progressively)
| Item | Table / mechanism |
|---|---|
| Alert lifecycle (F-1): transitions, acks, recovered, MTTR | `ALT_EVENTS`, `ALT_ACKS`, `ALT_SUPPRESSIONS` |
| Editable thresholds per metric / environment / database (C1, P5) | `CFG_THRESHOLDS` (alert engine reads it, no hard-coded constants) |
| Maintenance windows suppress alerts (C7) | `CFG_MAINT_WINDOWS` |
| Collector settings per database (interval, enabled, which reads) | extend `CFG_COLLECTOR_SCHEDULE` with a `scope` (global / env / db) |
| Agent fleet versions + health | `AGT_VERSIONS`, heartbeat history (roll-up) |
| DBOps watches itself | Register DBOPS_PDB / prod DBOps DB as a monitored DB; RMAN/Data Pump backup of the DBOps DB with its own RPO alert |
| Hub high availability (later) | stateless hub behind a reverse proxy; sessions moved from memory to `SEC_SESSIONS` |
| Notifications out (C2) | `NTF_CHANNELS` (email/webhook), per-user subscriptions |

---

## 6. Phased roadmap (progressive: each phase is one or more batches)
| Phase | Scope | Why this order |
|---|---|---|
| **A: Correctness** — *built in Batch 39 (agent 1.20.0)* | B1 sessions STATE, B2 fragmentation, B3 UNDO, B4 recycle bin, B8 Data Guard staleness, B9 labelling, B10 contrast; ⓘ source on cards | Wrong numbers erode trust. Small and safe. |
| **B: Data hygiene** — *built in Batch 40 (migrations 043–044)* | Retention + roll-ups (B6), `DBOPS_SCHEMA_VERSION` + migration runner, `COMMENT ON` | Unbounded growth must be stopped early. |
| **C: Security** — *C1 built in Batch 41 (agent 1.21.0, migration 045); C2 built in Batch 42 (agent 1.22.0, migration 046)* | **C1:** hardened credential files, approved user naming + 180-day profile, `migrate_db_accounts`, account tracking (`REG_DB_CREDENTIAL_META`), expiry alerts. **C2:** `rotate_db_credential` + scheduler + PROD approval, legacy accounts retired, credentials view | Removes non-expiring passwords and keeps them private. |
| **D: Code reform** — *D1a built in Batch 43, D1b in 44, D1c in 45, D2 in 46, D3a in 47, D3b in 48, hub crash fix in 49, D3c1 in 50, D3c2 in 51, D3c3 slices: cfg+ntf in 52, audit+met in 53, agt+cur in 55, act in 56, sec in 57, reg part 1 in 58, reg part 2 in 59 (D3c complete), D4a in 60 (agent 1.23.0, B5), D4b in 61 (agent 1.24.0), D4c in 62 (agent 1.25.0)* | D1 web split into `design/`, `lib/`, `features/` (mechanical); D2 React Router deep links; D3 hub router + repositories; D4 agent package + shared `sql/` (fixes B5) | New features then land in the clean structure instead of the monolith. |
| **E: Canvas** — *E1 (F-8 canvas) built in Batch 63, E2 (F-7 node types + icons, agent 1.26.0) in 64, relations-map fixes (PDB context, ⋯/trail removed, narrow layout) in 65* | F-8 React Flow canvas → F-7 node types → C11 estate topology | Reuses one engine everywhere. |
| **F: Object tools** | F-4 DDL side panel, F-5 data browser + row counts, F-6 Profiles tab | Built on the canvas + side panel. |
| **G: Remaining pages** | Server grid + detail, Capacity runway, Audit timeline, Admin styling; backup calendar; one chart style (from the UI review) | Finishes the redesign. |
| **H: Alerts** — *H1 built in Batch 54 (migration 047): lifecycle (auto-resolve, re-open/flapping, held on missing information) + admin thresholds* | F-1 lifecycle + Alerts inbox + `CFG_THRESHOLDS` + maintenance windows. **Still open:** acknowledge / assign, maintenance windows, per-environment thresholds, notifications on raise / resolve, MTTR report | Needs `ALT_` tables (phase B foundation). Built as `ALR_ALERTS` + `CFG_ALERT_THRESHOLDS`. |
| **I: New insight** | stale stats, block corruption, long-ops ETA, AAS sampling + load chart, top SQL, patch level, failed logins | Highest DBA value once the base is clean. |

Phases A and B can start immediately. D is the largest and is split into many small zero-behaviour-change batches.

---

## 7. Decisions
**Decided (25-11-2026):**
1. **npm packages: yes.** React Flow + elkjs/dagre (canvas), React Router (deep links), and ESLint/Prettier/Vitest may be added. The R&D server runs `npm install`.
2. **Licences: stay licence-free.** No Partitioning option, no Diagnostics/Tuning Pack features on on-premises databases. Retention uses batched deletes plus roll-ups, and load charts use our own session sampling. Everything a licence *would* add is logged separately for a proposal in `DBOps-LICENSED-FEATURES-PROPOSAL.md`.
3. **Credentials:** an **SEPS wallet** per server; RND/DEV/TEST rotate automatically, **PROD rotates only after an approval click**. Expiry is 180 days, rotation at 150.
4. **First phase: A (Correctness).**
6. **User naming (26-11-2026):** §5.5 approved as written.
7. **Credential storage (26-11-2026): hardened files, no SEPS wallet.** This replaces decision 3's wallet part and §5.5's wallet mention. The credentials stay in the agent's JSON files (`db_credential.json`, `db_creds/<SID>.json`), with these rules:
   - **Permissions:** `oracle`-owned, 0600 files in a 0700 folder; the agent refuses looser permissions.
   - **Exposure:** never in logs, on command lines, in the hub or in bundles.
   - **Rotation:** writes a temporary file, verifies the login, then swaps atomically.
   - **Why:** a wallet would force python-oracledb Thick mode on every agent, and rotating it needs a stored wallet password. An auto-login wallet adds little over a 0600 file on hosts where `oracle` already has `/ as sysdba`.
   - Expiry (180 d), rotation (150 d) and PROD approval are unchanged.
8. **Alert thresholds (26-11-2026): editable in Admin › Settings, with guard rails.**
   - **Scope:** one global set for now; per environment later if needed.
   - **Guard rails:** a fixed list of settings with defaults equal to the old constants, allowed ranges, warning < critical, editing needs manage.settings, and every change is audited.
   - **Lifecycle:** alerts are remembered (Batch 54):
     - auto-resolve after 2 min clear;
     - re-open within 10 min counts as flapping;
     - never resolved on missing information.
5. **Retention (26-11-2026):** the Batch 40 defaults are accepted, including clearing the OUTPUT payload of finished READ actions after **30 days** (who, what, when and the outcome are kept). All values stay editable in `CFG_RETENTION`.

**Still open:**
- **User naming** in §5.5: approve, or adjust.
- **F-5 data browser:** row cap (100 / 1000), and mask sensitive-looking columns by default?
