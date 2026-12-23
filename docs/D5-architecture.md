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

### A.2c Added in Phase 2 by Batch 78 (agent 1.30.0, migration 053)
- **The agent watches each local database's alert log** (`scripts/_alertwatch.py`, once a minute): the same path rule and safety checks as the Alert log tab's live view; the path is remembered so the log is still read while the database is down; read position in `<agent>/alertwatch_state.json` (0600, no secrets); a new database starts at the end of its log; rotation handled; at most 512 KB per pass.
  It sends, inside the normal DB telemetry record: new errors grouped per code **after the database's own ignore list** (or its Data Guard primary's, sent by the hub in the agent's configuration), how the instance last went down, and the rules it read. Groups wait in the state file until the hub accepted the push.
- **Block corruption** (`V$DATABASE_BLOCK_CORRUPTION`, every 10 min; the monitoring account, else the local SYSDBA) — a critical condition alert while blocks are corrupt.
- **Hub:** `services/alertLogEvents.js` (ingest side + readers), `lib/oraEvents.js` (pure rules), `db/sql/evt.js` + `db/repositories/evt.js`; new columns on `CUR_DB_STATUS` (STOP_*, CORRUPT_*, ALOG_*), table `CUR_ORA_IGNORE` (DBOps' copy of each database's own list), `ALR_ALERTS.OCCURRENCES`.
- **`dbops_maint.py`** on a server → `POST /api/agent/maintenance` (agent self-auth, like telemetry) → a planned-downtime window with source COMMAND.
- Read: `GET /api/databases/:id/alert-watch` (view.details, environment-scoped) for the Alert log tab.

### A.2d Added in Phase 2 by Batch 78b (agent 1.31.0, migration 054)
- **ORA ignore-list editor:** `GET /api/ora-ignore` (view.details; every visible database's own table, DBOps' copy, writable or why not, the compare rows), `POST /api/ora-ignore/apply` (run.actions; `{changes | source_id, database_ids, prod_confirm}` → 202 and a run), `GET /api/ora-ignore/apply/:run` (progress, a result per database; runs kept 6 h in memory).
- **Hub:** `services/oraIgnoreEditor.js` (runs the writes one database after another), `lib/oraIgnore.js` (pure rules: validate, encode, diff, summarize, compare), `routes/oraIgnore.js`; `agentBus.triggerAction` fills owner / table / SID for `ora_ignore_write` from the registry.
- **Agent:** `scripts/ora_ignore_write.py` (WRITE lane, 120 s) prints one JSON line `{ok, applied, before, after, rules}`; the hub saves `rules` into `CUR_ORA_IGNORE` at once.
- **Web:** `features/database/tabs/OraIgnoreDialog.jsx` + `lib/oraIgnore.js`; the kit's `Segmented` now re-measures its thumb when its size changes.

### A.2e Brand 1 (no migration, agent unchanged)
- **One drawing:** `web/src/design/brandArt.js` is generated from the masters in `references/brand` (symbol, lockup, tones brand / warn / crit; crit = the user's red master, the play triangle becomes a stop square). `brand.jsx` draws `LogoMark` / `Lockup` / `Wordmark` from it; nothing else draws the logo.
- **Status tone:** `hooks/useBrandStatus.js` (+ pure `lib/brandStatus.js`) turns the open alert counts the app already has into the tab icon (an SVG data URL), the "(n)" title and the installed app's badge (Badging API; secure contexts only).
- **Public files:** `favicon.svg` / `.ico`, `apple-touch-icon.png`, `icon-192/512.png`, `icon-maskable-512.png`, `manifest.webmanifest`; served with a one-day cache (hashed `/assets/` stay immutable).
- **Email:** `server/lib/brandMail.js` holds the header picture; `emailLayout.headerLogo()` shows it by `cid:`, and `mailer.mime()` sends multipart/related (alternative + the inline PNG) only when the HTML uses it.

### A.2f Brand 2 — entry moments (web only; no migration, agent and hub server unchanged)
- **`web/src/features/entry/`:** `entryArt.js` (generated: the symbol split into its moving parts, the 404 glyphs), `cineArt.js` (generated: the cinematic background, loaded with `import()` = its own ~76 KB chunk, only on login / Power on / 404), `entryStyle.js` (all CSS, `dx-` scoped), `cinePerf.js` (the speed guard, pure), `Backdrop.jsx` (cinematic or plain + the guard), `EntryLogo.jsx`, `PowerOn.jsx`, `BootMeter.jsx`, `NotFoundPage.jsx`, `useReducedMotion.js`.
- **`App.jsx` decides the moment:** right after signing in → **Power on** (once; the login page and Power on share one stage, so the background never changes; the app loads behind it and the show waits for it). Opening while signed in → a plain cover for up to **0.4 s** (counted from the app's start); done by then → no splash and the sidebar logo's one-time build (`Lockup build`); slower → the **Boot meter**, whose bars follow the real steps the shell reports (`OpsDashboard onProgress`: registry, fleet, alerts), then the logo flies onto the sidebar logo (`data-brand-anchor`). An address that is not a page → the **404 page** (`lib/routes.js isKnownPath` / `traceAddress`; unknown database tabs are now 404s, `DB_TABS`); a link to a database / server that is no longer registered too (`useUrlSync onMissing`).
- **Speed guard:** each browser remembers what it can afford (`localStorage dbops_cine_perf`, 30 days): full motion, **calm** (same picture, standing still) or plain; it measures the frames once and calms the motion at once if they stutter; a tab in the background is never measured. The user's own choice (`dbops_entry_bg`, the switch on the login page) wins; choosing Cinematic measures again. Reduced motion = fades only everywhere.
- **The background speed test:** `references/brand/cine-speed-test.html` (self-contained; same background, same rules) gives the verdict DBOps would make on a given PC.

### A.2g Brand 3 — motion inside the app (web only; no migration, agent and hub server unchanged)
- **The motion kit:** `web/src/design/components/motion.jsx` (+ CSS `design/motionStyle.js`, `mo-` scoped, injected once on first use). Everything is the logo's symbol split into its parts (brandArt + entryArt). One meaning everywhere: **bars moving = working; still = idle and fine; grey = not live.** Pieces: `Heartbeat` (the only loader: no spinner remains), `Loading` (Heartbeat + what is read; past **2 s** it becomes Full speed with the seconds), `FullSpeed` / `WaitBand` (the racing logo for long waits; it brakes and settles when the data arrives), `RefreshMark` (on every refresh button: the bars run twice on a click and keep running while busy), `DbMark` (the sidebar's per-database / PDB status icon), `AllClear`, `HubLinkCard`. New screens use these; `LiveSpinner` now draws `Loading` above a faint skeleton.
- **`lib/hubLink.js` (pure store):** `lib/api.js` reports every request: a network error or 502 / 503 / 504 = the hub is **lost** → the card "Lost the hub · Reconnecting in n s…" (asks the public `/api/health` after 2, 4, 8, 15, then every 30 s, or **Try now**); any answer = **back** → "Connected · Live again" for 3.5 s and the app re-reads once (`onReconnect`). While lost a failed registry reload keeps the open page (`useRegistry`). Live reads (`/api/cur/live/<kind>?database_id=..[&pdb_id=..]`) mark their database / PDB busy, so its sidebar icon runs while it is read.
- **Light pages:** the pale gradient stops get deeper twins under `[data-mode=light]` (the app frame carries `data-mode`).
- **Reduced motion** (the OS setting, or Profile › Reduce motion, now also set as `html.reduce-motion` so pop-ups, menus and the entry moments follow it): nothing moves or blinks; the loaders only **breathe** (a slow fade, so a wait never looks frozen); Full speed keeps only fading streaks; the two charts that still animated follow it; the toast's countdown bar stays full.

### A.2h Added in Phase 2 by Batch 79 (migration 055; agent unchanged)
- **Runbooks:** `server/lib/runbooks.js` (pure: kinds, the line marks `#` heading / `1.` step / `$` command / `!` caution, the secret guard, 18 starters, pick = the environment's → the general one → the starter); `db/sql/kb.js` + `db/repositories/kb.js`; `services/runbooks.js` (60 s cache). Routes: `GET/PUT /api/runbooks`, `GET /api/runbooks/:kind`, `DELETE /api/runbooks/:kind/:env|ALL` (manage.settings to write), `POST /api/alerts/:id/fix` (ack.alerts). Messages carry "First steps" (`lib/notifyMessage.js`, raise / worse / remind only).
- **Forecast alerts:** `lib/forecast.js` (pure least-squares over daily peaks: ≥ 4 days, slope ≥ 0.2 %/day, r² ≥ 0.6; kind `forecast`; skipped while the % alert on the same target is live). Inputs from `services/intelligence.js` (15-minute cache).
- **DBOps itself:** `lib/dbopsChecks.js` (collectors reporting, own space, failing notification destination, clean-up job paused / late / failed; kind `dbops_health`, entity OTHER, URLs scrubbed).
- **Web:** `features/alerts/Knowledge.jsx` (runbook view, fixes, fix form, forecast bar), `features/admin/AdminRunbooksPage.jsx`, `lib/runbookText.js` (the same parser as the hub; a test keeps them equal), `lib/alertGroups.js` (server offline holds its databases' alerts); kit additions `PickChips`, `TextArea`.

### A.2i Added in Phase 2 by Batch 80 (migration 056; agent unchanged)
- **Team broadcasts:** `server/lib/broadcasts.js` (pure: `@` parsing, recipients = users / notification groups by email / all, sender left out; the page check; the secret guard; the Google Chat card), `db/sql/tb.js` + `db/repositories/tb.js`, `services/broadcasts.js` (directory, send, inbox, history, detail for the sender and recipients only, Seen, reply, templates; before 056 reads say `ready: false`, writes 409), `routes/broadcasts.js` (`/api/broadcasts…`; templates written with manage.settings). Google Chat goes through `notifyOut.sendChatCards` (the existing destinations and their secret file).
- **Web:** `lib/broadcastText.js` (the same `@` rules as the hub; a test keeps them equal), `hooks/useTeam.js` (polls every 30 s), `features/team/` (`TeamShell.jsx` round button / Important banner / bell list, `Composer.jsx` with the `@` box, `TeamParts.jsx`, `BroadcastsPage.jsx`). Shortcuts `T` and `G B`; route `/broadcasts`.

### A.2j Added in Phase 2 by Batch 81 (migration 057; agent 1.32.0)
- **Start / stop:** `server/lib/instanceControl.js` (pure: steps per state, the exact command, request checks — PROD name, ABORT = admin + confirmation, planned 5–1440 min with manage.maintenance — the window, what happens to it after the job), `db/sql/ictl.js` + `db/repositories/ictl.js`, `services/instanceControl.js` (live state through `instance_state`; one step through `startup_database` or `instance_control`; follows the job in the background and ends windows), `routes/instance.js` (`GET` view.details / `POST` run.actions `/api/databases/:id/instance`). `agentBus.triggerAction` takes an `internal` token: `instance_control` only from that service; SID from the registry; ATP refused.
- **Agent:** `scripts/_instctl.py` (one state read: v$instance, v$database, PDBs, user sessions / top users, v$transaction, cluster, MRP; the go / noop / refuse rules), `scripts/instance_state.py` (READ), `scripts/instance_control.py` (WRITE: precheck, fixed command over the local SYSDBA, re-read). Timeouts 60 s / 220 s.
- **Web:** `features/database/InstanceControl.jsx` (`InstanceLadder`, `InstanceControlCard`, `InstanceDialog`), `lib/instanceSteps.js` (the same steps / commands as the hub; a test keeps them equal); kit addition `ChoiceTiles` (one choice with a sentence; refused tiles show why).

### A.2k Added in Phase 2 by Batch 82 (no migration; agent unchanged)
- **Kit:** `web/src/design/components/tip.jsx` (`TipLayer`, `Tip`) with the pure `web/src/lib/tipText.js` (text, keys, placement); `Select` in `forms.jsx`. Portals render into `.app-root` and use its CSS variables (`--c-surface`, `--c-hairline`, `--c-shadow-pop`, …), so they follow light / dark without props.
- **Reach test:** `server/lib/reachTest.js` (pure: token, device / network kind, verdict, the Chat card, the email, the page), `services/reachTest.js` (tests kept in memory, 20 at most, 48 h), `routes/reach.js` (public `GET` / `HEAD` / `POST /reach/<token>`), `notifyOut.sendReachTest`, `GET /api/admin/notify/reach-tests` and `POST /api/admin/notify/reach-test` (manage.settings); web `features/admin/ReachTest.jsx`.

### A.2l Added in Phase 2 by Batch 83 — the right-click menu (no migration; agent and hub server unchanged; closes Phase 2 → 3.6.0)
- **Kit:** `web/src/design/components/contextMenu.jsx` — `MenuHost` (one `contextmenu` listener on the document, inside `.app-root`; keyboard Shift F10 / the Menu key; a 500 ms long-press on touch), `ContextMenu` (role `menu`, 32 px rows, submenus, type-ahead, risky items last in rose, greyed items say why), `useContextMenu(itemsFor)` for a row or card that builds its own menu, `useMenuOpen()` for React Flow handlers, and `chartData(name, rows)` so a chart can offer "Copy the data as CSV". The rules and every place's items are pure in `web/src/lib/menuModel.js` (tested without a browser).
- **How a place gets a menu:** mark it `data-cm="db-<id>" | "pdb-<id>" | "srv-<id>"` (the shell resolves it from the fleet), or use the hook; the main scroll area is `data-cm-page`; Recharts charts get the chart menu by themselves. `DataTable` takes `rowMenu(row)` and adds the table items (copy cell / row / table, filter, hide column).
- **Menu items call the pages' own functions**, never copies: `web/src/hooks/useHandoff.js` hands "open your Planned downtime form for X" (`dbops.plan`) or "open this alert on its Runbook part" (`dbops.alert`) to the page; alert actions use the same `POST /api/alerts/:id/<action>` as the panel (`features/alerts/alertMenu.js`); Start / stop opens the existing `InstanceDialog`.
- **The browser keeps its own menu** in fields, links, code, on selected text and on Shift + right-click.

### A.2m Added in Phase 3 by Batch 84 — the ATP area (migration 058; agent unchanged)
- **The ATP node has its own page:** `web/src/features/atp/AtpNodePage.jsx` (the shell sends a `hub_direct` server there instead of `ServerDetail`): a card per ATP database from the stored fleet data, the buckets (`GET /api/atp/buckets`), and how the hub reaches them. Opening it runs no live read.
- **Six ATP tabs** — Overview, Compute, Workload, Storage, Autonomous, Checks — replace Health / Resources / Analysis on an ATP database. Each is one **pack** in `server/atp_tools.py` (`_Q` statements grouped by `_PACK_IDS`; still checked at import: constant SELECT / WITH only). `features/atp/AtpArea.jsx` (`AtpTab`, `useAtpPack`) shows them; the pure `web/src/lib/atpVerdicts.js` turns each section into a **verdict** (tone + headline + a plain "why"), the Overview tiles, the service hints (which ATP service an application should use) and the Checks findings. Storage keeps the Tablespaces view underneath.
- **What runs when:** light sections (V$ views) read when a tab opens; the hub keeps a pack's answer for **60 s** (`ATP_PACK_CACHE_MS`, `packCache` in `services/atpHub.js`) and runs one pack read at a time per database (`packChain`). **Heavy** sections (dictionary scans: sequences near their maximum, tables without a primary key, reclaimable space, Segment Advisor, tablespace quota) run only on "Run the checks" (`GET /api/atp/pack?…&heavy=1`); without it `atp_tools.py` answers "runs when you ask" without connecting.
- **Audit:** each pack read is a READ action `read_atp_<pack>` (migration 058) in `ACT_RUN_LOG`; `MIN_SCHEMA` is 058.
- **Fix:** the right-click menu of the ATP node now knows it is the cloud node (`connectionMethod === 'hub_direct'`; Batch 83 used a flag that is never set), so it offers Bucket.

### A.2n Added in Phase 3 by Batch 85 — DBOps' own account on each ATP, Check grants, wallet expiry (migration 059; agent unchanged)
- **Which views DBOps needs** is one file: `server/config/atpGrants.json` (account `DBOPS_ATP_MON`, profile `DBOPS_ATP_SVC` and its limits, nine groups of V$ / DBA_ views with the tabs that use them). The JS side (`server/lib/atpAccess.js`) and `atp_tools.py grant_objects()` read the same file; a test checks every view the ATP packs read is in it.
- **"Show me the script"** (`GET /api/atp/account-script`, manage.settings): `accountScript()` builds a PL/SQL block — profile if missing, `CREATE USER` or `ALTER USER … ACCOUNT UNLOCK`, `CREATE SESSION`, `SELECT ANY DICTIONARY`, then `SELECT` on each view and the registered log tables, each in its own error-tolerant `run()` that prints ok / not. The password is a placeholder: the browser makes one (`web/src/lib/atpAccess.js makePassword`, `crypto.getRandomValues`), shows it as dots and puts the real value only in the copy. The person runs the script as ADMIN; DBOps never sees the ADMIN password.
- **"Use this account"** (`POST /api/atp/account`, manage.settings): refuses ADMIN / built-in names, checks the password rule and that the service is in the wallet, logs in once through the wallet (`atp.testAccountForDb`), and only then swaps `_atp/creds/<id>.json` (written to a temp file and renamed: never half-written), updates `REG_DATABASES` (user, alias) and runs the grant check.
- **"Check grants"** (`POST /api/atp/check-grants`, view.details; 20 s cooldown, one at a time per database): `atp_tools.py grants` logs in and reports the account (status, password expiry), `session_privs`, `session_roles`, and for each view `SELECT COUNT(*) FROM (SELECT 1 FROM <view> WHERE ROWNUM <= 1)` (reads no data), plus whether DBMS_CLOUD and which bucket credentials are visible. `summarizeCheck()` turns it into a verdict (locked / expired > ADMIN > more than read > password expiring > grants missing > ok), groups per tab and the missing `GRANT` lines. Audited as the READ action `read_atp_grants` (migration 059) in `ACT_RUN_LOG`; the tab check and the pack cache for that database are forgotten after it.
- **Wallet expiry:** `atp_tools.py wallet_expiry()` reads the README date, else the earliest certificate end in `ewallet.pem` (certificate blocks only; the key is never parsed); kept in the wallet's `.meta.json` and in `CUR_ATP_ACCOUNT.WALLET_EXPIRES_AT`. **Replace wallet** (`POST /api/atp/wallet/replace`, manage.settings) tests the stored account through the uploaded wallet first; the old wallet is renamed aside and put back if the swap fails.
- **Stored:** `CUR_ATP_ACCOUNT` (migration 059, one row per ATP database, `ON DELETE CASCADE`): the last check (raw JSON + the summary columns), who / when, the wallet's expiry. `services/atpAccess.js` runs the check once a day per ATP (hourly loop, first after 90 s; `CHECKED_BY` 'DBOps (daily)', not in `ACT_RUN_LOG`).
- **Alerts:** kind `atp_access` (family `atp`, category accounts): wallet at 60 (info) / 30 (warn) / 7 days and expired (crit), the account locked / expired, its password expiring, DBOps on ADMIN, an account that can do more than read; keys `atp_access:db:<id>:wallet|status|password|admin|extra`; a starter runbook.
- **Web:** `features/atp/AtpAccess.jsx` — `AccessDialog` (three steps: who DBOps logs in as, what it can read, the wallet) and `AccessStrip` (the key line on each ATP card). Opened from the card, the "DBOps access" button on an ATP database page, or the right-click item "DBOps access…" (hand-off `dbops.atpAccess`). The registry now picks the `_low` service for a new ATP database. `MIN_SCHEMA` is 059.

### A.2o Added in Phase 3 by Batch 86 — stored ATP samples, the auto-scaling timeline, kept findings and the nightly check (migration 060; agent unchanged)
- **Sampler** (`services/atpHistory.js`, started by `index.js`): every 5 minutes (`ATP_SAMPLE_MS`), two ATP databases at a time, the hub runs `atp_tools.py sample` — six constant SELECTs: the last 65 minutes of `V$RSRCPDBMETRIC_HISTORY` (CPU %, sessions on CPU = `running`, waiting for CPU = `queued`, CPU wait, I/O throttle), `CPU_COUNT`, `NUM_CPUS`, storage used / limit (`V$PDBS`), TEMP in use and sessions per service (`V$SESSION`, 12 services). Minutes are turned to **UTC** in the SELECT. Like telemetry: no person, not in `ACT_RUN_LOG`, paused when the database collector is off. A view that cannot be read is named in the answer (`missing`), the rest still lands.
- **Stored** (migration 060, all `ON DELETE CASCADE` from `REG_DATABASES`): `MET_ATP_RAW` (one row per database and minute; a minute read again keeps its storage / sessions values — `NVL` in the `MERGE`), `MET_ATP_1H` and `MET_ATP_1D` (written by the hub right after the minutes, not by `DBOPS_MAINT`: only the touched hours and days are rolled up again). Retention rows: raw 7 days, hours 90, days 730 (Admin › Settings › Data retention; the screen keeps at least 7 / 31 days because the timeline needs them).
- **The auto-scaling model** (`lib/atpHistory.js`): SQL cannot read the base ECPU count or the auto-scaling switch. If any hour in the last 30 days ran more sessions on CPU than `CPU_COUNT` (× 1.05), `CPU_COUNT` is the **base** and the ceiling is 3 × it; otherwise `CPU_COUNT` is taken as the **ceiling** (base = a third, marked "assumed"). `REG_DATABASES.ATP_AUTOSCALE` (new column; set on the Compute tab, manage.settings, audited `atp_autoscale_set`): off → base = ceiling = `CPU_COUNT`. A minute is *scaled* above base × 1.02, *at the ceiling* at ≥ 95 % of it (or ≥ 80 % with sessions waiting); an *episode* starts after at least 3 minutes below the ceiling.
- **Routes** (view.details, env-scoped, stored rows only): `GET /api/atp/history?database_id=&range=day|week|month` (5-minute points for a day and hourly for a week from the minutes; hourly for 30 days from `MET_ATP_1H`; the state now; one sentence; coverage; storage with its forecast), `GET /api/atp/history/all` (24 hourly points + the state per ATP, for the node cards). `PUT /api/atp/history/autoscale` (manage.settings).
- **Findings kept** (`lib/atpFindings.js`, a server copy of the web's rules held equal by a parity test): after **any** pack read — a person's tab, "Check all tabs now", the nightly check — the findings of each section that was READ replace that section's rows in `CUR_ATP_FINDINGS` (first seen kept); a section that did not run (grant missing, on request, timed out) leaves its findings alone. Hooked in by `atpHub.onPackRead` (a setter: no import cycle).
- **The nightly check** (`services/atpFindings.js`): once an hour; between 03:00 and 06:00 hub time every ATP whose last check is older than 20 hours is read pack by pack — overview, autonomous, storage and checks with their dictionary scans — through `atpHub.sweepPack` (the same per-database queue as the tabs, not cached, not in `ACT_RUN_LOG`; `CUR_ATP_SWEEP` keeps when, by whom ('DBOps (nightly)') and which reads failed). **"Check all tabs now"** (`POST /api/atp/findings/run`, view.details) reads the same four packs as the person, each audited like a tab read. `GET /api/atp/findings` lists them.
- **Alerts:** `atp_load` (family `atpload`, category performance; only when the newest minute is ≤ 20 min old): sessions waiting in ≥ 10 of the last 15 minutes (crit when about 2 or more wait the whole time), at the ceiling ≥ 10 of 15 minutes. `atp_storage` (family `atpload`, category space): ≥ 85 % warn, ≥ 95 % crit, else full in ≤ 30 days warn / ≤ 7 crit (`forecastSeries` on the daily values). `atp_finding` (family `atpcheck`, new category **checks** — "Design & hygiene checks"): warn / crit findings seen in the last 48 hours; key `atp_finding:db:<id>:<finding id>`. Starter runbooks for the three. `notifyPlan.validateRule` now takes the category list from `CATEGORIES` (it had missed `errors` since Batch 78).
- **Web:** `features/atp/AtpHistory.jsx` — `ScaleTimeline` (Compute tab: the band between base and ceiling, CPUs in use, the peak, waits as bars, day / week / month, four numbers, the sentence, how base and ceiling were read, the auto-scaling switch), `ScaleStrip` (Overview), `StorageOutlook` (Storage), `KeptChecks` (Checks: the kept findings with their age, the last nightly check, "Check all tabs now"), `CardSpark` (node cards; the node header counts "At the ceiling"). `web/src/lib/atpHistory.js` holds the wording. `MIN_SCHEMA` is 060.
- **Not yet:** the hygiene checklist (feature plan §4) and the Jobs tab (Batch 87). The base ECPU count from OCI needs the OCI API (CHECK-LATER #13).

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
| 3 ATP | ATP Overview + tabs (**Batch 84 built**), dedicated account + grant check + wallet expiry (**Batch 85 built**), stored ATP samples + auto-scaling timeline + kept findings (**Batch 86 built**), jobs, audit | `MET_ATP_*` (new), `atp_tools.py` packs → cards, `features/atp/` |
| 4 Performance | collectors with a cost table, Performance / SQL tabs (ASH only on ATP) | agent `scripts/sql/perf_*.sql`, `MET_PERF_*` |
| 5 Objects & daily ops | DDL / data viewer, history & notes, hygiene, scheduler jobs, "full in N days" | `features/database/tabs/*`, `REG_NOTES` |
| 6 Fleet & server page | sidebar redesign, Fleet (patches, compare, standards, map), server page, agent store-and-forward | `features/fleet`, `features/servers`, agent local queue |
| 7 Scripts & schedules | live output channel (SSE), script catalogue with instant change detection, schedules, log profiles | hub SSE endpoint, agent watcher (inotify), `SCR_*` |
| 8 Big tools | SQL console, file browser | hub + agent, read first |
| 9 The AI (DBOps 4) | AI service next to the hub, tools over DBOps data, the Dev page | a separate process (vLLM / local model), its own read-only account |
| 10–12 | mobile, housekeeping, release bundle + update script, installer | |
| Later | MySQL mode (DBOps 5), ETL | `ENGINE` column already in place |

**Table naming:** `REG_` registry · `CUR_` current state · `MET_` history · `ACT_` jobs & audit of actions · `SEC_` users · `NTF_` notifications · `CFG_` settings · `ALR_` alerts · `AGT_` agents · new areas get their own prefix (`SCR_`, `ATP_`…).
