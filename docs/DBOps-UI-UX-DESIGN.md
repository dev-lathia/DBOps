# DBOps — UI/UX Design Language: **Quiet Signal**

> The single reference for how DBOps looks, moves, and speaks. Every new view, batch, or patch should follow it.
> First implemented in **Batch 34**, which covers the foundation, the shell, the sidebar, the Overview and the login page. Views not yet restyled pick up the tokens automatically; see §12 for the rest of the roadmap.
> Owner: product/UI. Version 1.1, 21-11-2026 (Batch 35: one-scroll sidebar with dock and environment jump, database page, simpler login, per-tab briefs in §13). The logo is **temporary** until the final brand files arrive (§10).

---

## 1. The idea in one line
**A database console that is quiet when everything is healthy and impossible to miss when something isn't.**

An operator's attention is the scarcest resource in the room. Most dashboards spend it on decoration: gradients on every card, colour on every label, and charts that only look like data. DBOps does the opposite. The interface is calm graphite (or paper in the light theme). Colour is a **budget**, spent only on things that need a human: a failing database, a filling tablespace, a stale backup. The one exception is the brand accent, *Signal Lime*, which marks **you**: where you are, what you selected, and what you can act on.

### Why this replaces the Batch 32/33 look
Batches 32 and 33 added tinted environment boxes, indigo CDB containers, six differently coloured KPI cards and decorative waves. Each piece was nice on its own, but together they competed:
- green meant both "PRODUCTION" and "healthy";
- amber meant both "R&D" and "warning";
- cyan meant both "TESTING" and "selected".

The eye can't tell structure from status. Quiet Signal keeps the *ideas* from those batches (the environment → server → CDB → PDB hierarchy, an environment filter, a richer Overview) and expresses them through **type, spacing, rails and one accent** instead of colour fills.

---

## 2. Principles
1. **Status owns colour.** Teal (healthy), amber (warning), rose (critical) and blue (info) are only ever used for state. Nothing structural uses them.
2. **Lime is "you".** Selection, focus, primary actions, live/auto-refresh, and the brand. Never status.
3. **Healthy is quiet.** A healthy item is a small, low-saturation teal dot with no animation. A problem is saturated, pulses gently, and floats to the top.
4. **Structure from rails, not boxes.** Hierarchy comes from indentation guides (1 px rails), type weight and spacing. Avoid nested tinted containers.
5. **Data is the hero.** Numbers, names and times are monospace with tabular figures. Labels are small, quiet sans-serif.
6. **Never fake data.** No decorative chart lines, no invented trends. A mini-visual must be computed from real numbers (e.g. "online vs down" as a split bar). Deltas say what they compare to.
7. **Honest unknowns.** "No data" is a hollow ring and grey text, never green. "Pending grants" is calm blue, never red.
8. **Fast to use.** Keyboard first (⌘K / Ctrl+K everywhere). Every page is at most two clicks from any other. Skeletons instead of spinners, and no layout shift.
9. **Motion explains.** Animate only to show where something came from or that something changed, in 120–240 ms. Respect reduced motion.
10. **One file, one system.** Every colour comes from the theme tokens (`c.*`). Hard-coded hex values are allowed only for identity hues (environments, logo) and live in one place.

---

## 3. Colour

> **Error state (since Batch 45):** a page, tab or map that fails to render shows `ErrorBoundary`'s card, with these parts:
> - a rose border and a warning icon;
> - "This page could not be shown: <name>" and one plain sentence ("the rest of DBOps keeps working; nothing was changed on any database");
> - the error message in mono;
> - the buttons Try again (lime, primary) · Go to Overview / Close · Copy details;
> - "Show technical details" (stack).
>
> Never a blank screen.

### 3.1 Theme tokens (the `palettes` object, `c.*`)
> **Where (since Batch 43):** `web/src/design/tokens.js` (palettes, environment hues, `hexToRgba`, `seqFill`, `CAT_HUES`, `riskTone`, `healthTint`), `design/globalStyle.js` (app-wide CSS), and the kit in `design/components/` (`core.jsx`, `card.jsx`, `toast.jsx`, `charts.jsx`, `MindMap.jsx`). Helpers: `web/src/lib/`.

| Token | Role | Dark "Graphite" | Light "Paper" |
|---|---|---|---|
| `void` | app background | `#0B0D10` | `#F4F5F2` |
| `surface` | cards, sidebar, header | `#121519` | `#FFFFFF` |
| `raised` | hover, selected rows, inputs | `#1A1E24` | `#EDEFEA` |
| `hairline` | borders, dividers, rails | `#252A31` | `#DFE2DB` |
| `textPrimary` | content | `#ECEFF2` | `#15181B` |
| `textSecondary` | supporting text | `#9BA3AE` | `#535C66` |
| `textTertiary` | labels, meta, placeholders | `#646D78` | `#8A929B` |
| `signal` | **Signal Lime**: selection, focus, primary action, brand | `#B8F24A` | `#4C8A0E` |
| `onSignal` | text/icon on a lime fill | `#0B0D10` | `#FFFFFF` |
| `ok` | healthy (teal) | `#2DD4BF` | `#0E9384` |
| `onOk` | text on a teal fill | `#04211C` | `#FFFFFF` |
| `warn` | warning (amber) | `#F5B53D` | `#B7700A` |
| `crit` | critical (rose) | `#FF5C6C` | `#D93445` |
| `info` | informational / pending grants | `#6AA8FF` | `#2F6FDB` |

Rules:
- **Primary button** = `signal` background + `onSignal` text. Never white text on lime.
- **Tints** come from `hexToRgba(token, α)`: 0.08–0.12 for backgrounds and 0.3–0.45 for borders of status chips. Tokens must stay 6-digit hex.
- **Light theme:** cards get a soft shadow (`0 1px 2px rgba(20,24,20,.06), 0 1px 1px rgba(20,24,20,.04)`) because hairlines alone are too faint on paper. The dark theme uses hairlines only.

### 3.2 Identity hues (not status, not interactive)
Environments are *identity*, so they use hues the status palette never uses. They appear only as a **6 px dot, a 2 px rail, or a dot plus label chip on a neutral background**. They are never a filled container.

| Env | Label | Dark | Light |
|---|---|---|---|
| PROD | PRODUCTION | `#B794F6` violet | `#7C3AED` |
| TEST | TESTING | `#7CC4FA` sky | `#0369A1` |
| DEV | DEVELOPMENT | `#F28FC6` orchid | `#BE185D` |
| RND | R&D | `#CDB892` sand | `#7C6A48` |
| other | UNASSIGNED | `#94A3B8` slate | `#64748B` |

### 3.3 Colour budget per screen
At rest, a healthy screen shows only neutrals, lime (one selected item and the primary button) and small teal dots. If more colour is visible, something is wrong, and it is the problem that should be colourful.

---

## 4. Typography
- **UI:** *Geist* (400/500/600), with Inter then system-ui as fallbacks. **Data:** *Geist Mono* (400/500), with JetBrains Mono as fallback. Both load from Google Fonts. If the network blocks them, the fallbacks look nearly identical.
- **Tabular figures** (`font-variant-numeric: tabular-nums`) on all `.mono`, so numbers don't jitter when they refresh.

| Use | Size / weight | Notes |
|---|---|---|
| Page title | 18 / 600, −0.01em | in the header |
| Hero statement | 22 / 600 | Overview status line |
| KPI value | 28 / 500 mono | count-up animation |
| Card title | 13 / 600 | |
| Body / table | 13–14 / 400 | |
| Label / table header | 11 / 500, uppercase, +0.06em | `textTertiary` |
| Meta / chip | 11–12 | **minimum 11 px.** Legacy `text-[10px]` is bumped to 11 px and `text-[11px]` to 12 px globally. |

The text-size preference (Small / Default / Large) scales the whole app through the root font size.

---

## 5. Space, shape, depth
- **Spacing scale:** 4 · 8 · 12 · 16 · 20 · 24 · 32. Card padding is 16–20. Page gutter is 24.
- **Radius:** controls 8 · cards 12 · modals and palette 16 · chips 6 · pills 999.
- **Depth (back → front):** `void` → `surface` (cards) → `raised` (hover/selected) → overlays (modal, palette, toasts: `surface` + shadow `0 24px 48px -12px rgba(0,0,0,.45)` + a 1 px hairline).
- **Backdrop:** overlays dim the page (`rgba(5,7,9,.55)`) and blur it 4 px.

---

## 6. Motion
| Token | Value | Use |
|---|---|---|
| `--ease-out` | `cubic-bezier(.2,.8,.2,1)` | almost everything |
| `--dur-1` | 120 ms | hover, press, colour |
| `--dur-2` | 180 ms | expand/collapse, chevrons, tabs |
| `--dur-3` | 240 ms | page enter, modal, palette |

The motion catalogue:
- **Page enter:** content fades in and rises 4 px when the page changes.
- **Collapse:** sidebar sections animate height using the grid-rows trick (`0fr` → `1fr`), and chevrons rotate.
- **Count-up:** KPI numbers count up from their last value (400 ms), only when the value changes.
- **Overlays:** modals and the palette scale from 0.98 and fade in. Toasts slide in from the right with a draining timer bar.
- **Status:** a critical or warning dot gets a soft pulse ring. A healthy dot never animates.
- **Theme switch:** colours cross-fade over 200 ms.
- **Live:** the "Live" indicator breathes (opacity 0.5 ↔ 1, 2 s) while auto-refresh is on.

**Reduced motion:** both `prefers-reduced-motion` and the in-app "Reduce motion" toggle turn every animation and transition off. Nothing depends on animation to be understood.

---

## 7. Layout & the shell
```
┌─────────────┬──────────────────────────────────────────────────────────────┐
│  SIDEBAR    │  HEADER  breadcrumb / title · Live 12s · [⌘K search] · ↻ · 🔔 · ◐ · avatar │
│  logo       ├──────────────────────────────────────────────────────────────┤
│  filter  /  │  FLEET STRIP ▮▮▮▮▮▮▮▮▮  (one segment per DB, health-coloured)  │
│  Overview   ├──────────────────────────────────────────────────────────────┤
│  Servers    │                                                              │
│  ─ PROD ●   │   PAGE (enters with a fade-rise)                             │
│    server   │                                                              │
│    │ CDB    │                                                              │
│    │ │ PDB  │                                                              │
│  ─ TEST     │                                                              │
│  …          │                                                              │
│  footer nav │                                                              │
└─────────────┴──────────────────────────────────────────────────────────────┘
```

### 7.1 Header
- **Breadcrumb** (clickable ancestors) above the **page title**.
- **Live chip:** a lime breathing dot with "Live · refreshed 12s ago" when auto-refresh is on, or "Paused" (grey) when it's off. Clicking it opens the interval menu.
- **Search button:** "Search or jump to…" with ⌘K / Ctrl+K. It opens the **command palette** (§8.1).
- Refresh, notifications, theme toggle (sun/moon with a rotate-fade), and the avatar (profile).

### 7.2 Fleet strip *(signature element)*
A 4 px bar under the header with **one segment per database**, coloured by health (healthy is dim teal, warning amber, critical rose, unknown grey). It is visible on every page.
- On hover it grows to 10 px and shows the DB name and state. Clicking a segment opens that database.
- It works like a hospital monitor's heartbeat line: you notice a red segment from the corner of your eye, from any page. When everything is healthy it is almost invisible.

### 7.3 Sidebar
**Layout (Batch 35): one scroller, never nested.** A scroll area inside a scroll area traps the mouse wheel and squeezes the tree, so the panel has exactly one scroll region:
- **Pinned top:** the logo mark and wordmark; the collapse control (`[`); the filter field (`/` focuses it).
- **Scroll region:** Overview and All servers, then the **INFRASTRUCTURE** row (sticky inside the scroll, so it never scrolls away), then the environment sections.
- **Pinned bottom dock:** Capacity · Alerts (badge) · Audit · Admin, as icon + label buttons. **Admin opens a small menu upwards** (Users & roles, Registry, Collectors, System settings) instead of expanding inline, so it can never shrink the tree.
- **Environment jump diamonds:** on the right of the INFRASTRUCTURE row, one ◆ per environment (PROD → TEST → DEV → R&D, plus UNASSIGNED if used), in its identity hue.
  - Click opens that environment, scrolls the panel so its header sits under the sticky row, and flashes the header once. (An environment near the end of the list scrolls as far as it can and is fully visible.)
  - The environment you are *in* (it contains the current selection) has a **slow-glowing** diamond.
  - An environment with problems shows a 5 px rose/amber dot on the diamond's corner.
  - An empty environment shows a hollow diamond and is disabled.
- **Infrastructure tree** (data from Batch 32's `buildInfra`):
  - **Environment** is a *section header*, not a box. It shows a 6 px identity dot, the label (11 px uppercase, tracked), and a health summary on the right: "✓ 3" in quiet teal, or rose/amber counts of servers that need attention. A 2 px identity-coloured rail runs down the left of the section.
  - **Server** is a row: icon, hostname, issue count, status dot.
  - **CDB** is a row with a chevron. Its **PDBs hang off a 1 px rail** and are indented. While expanded, the CDB and its PDBs share a faint `raised` group background, so they read as one unit without a coloured box.
  - **Non-CDB / ATP DB** is a row directly under its server. ATP carries a small "ATP" tag.
  - **Utility rows** (Cron jobs / Bucket) are smaller tertiary text.
  - **Selected** = `raised` background, primary text, and a **2 px lime indicator** on the left edge. It's the same for every level, so "where am I" is always one consistent mark.
- Expand/collapse is animated and remembered. Search keeps the hierarchy. Width is resizable (232–480 px). A collapsed icon rail is available.

---

## 8. Interaction patterns

### 8.1 Command palette (⌘K / Ctrl+K)
A centred overlay (640 px) for jumping anywhere and doing common things without the mouse.
- **Sections:** Pages · Servers · Databases & PDBs (with environment and health) · Actions (toggle theme, collapse sidebar, refresh now, sign out).
- Fuzzy-ish matching on name, host and environment. **↑ ↓** moves, **Enter** opens, **Esc** closes. Results show a kind icon and a right-aligned hint.

### 8.2 Keyboard
| Key | Does |
|---|---|
| ⌘K / Ctrl+K | command palette |
| `/` | focus the sidebar filter |
| `[` | collapse / expand the sidebar |
| Esc | close overlay / clear filter |

Shortcuts are ignored while typing in an input.

### 8.3 Tables
- Header labels are uppercase 11 px tertiary. Every column sorts (click) and filters (funnel). A `#` column is included.
- Row hover uses `raised`; a clickable row has a pointer cursor and opens its object.
- Status lives in a **chip** (soft tint + 1 px tinted border + label) or a **dot**, never in coloured text alone.
- Empty means a calm message that says *why* it's empty.

### 8.4 Chips
| Chip | Look |
|---|---|
| Severity | soft rose or amber fill, tinted border, uppercase label (CRITICAL / WARNING) |
| State (OPEN, MOUNTED, DOWN…) | same recipe, coloured by health |
| Environment | neutral `raised` fill + identity dot + label. Never a coloured fill. |
| Count/badge | pill, mono |

### 8.5 Feedback
- **Toasts:** top right, with a draining timer bar that pauses on hover. Kinds: Done (teal), Error (rose), Notice (lime).
- **Inline errors:** a soft rose strip with a plain-language message, and the raw error underneath in mono tertiary.
- **Loading:** skeletons in the shape of the content. A spinner appears only on the button that started the action.

---

## 9. Voice & tone
- **Plain and specific:** "LEGACY11 is down — not responding since 09:14", not "Error state detected".
- **Say what happens next:** "This view fills in by itself once EXECUTE on DBMS_CLOUD is granted."
- **Calm, never alarming in wording.** Colour carries urgency, so words stay factual.
- **Sentence case** everywhere, except section labels and chips, which are uppercase.
- **Dates:** `DD-MM-YYYY HH:MI:SS AM`, shown through the shared `fmt*` helpers. Relative times ("12s ago") appear only next to an absolute time or in Live.
- **Identity:** a database is always written `NAME (host)`.

---

## 10. Brand (temporary)
- **Mark:** the ideation logo is a lime → green "D" whose right side is an arrow/play chevron, with three "server" stripes on the left. It is drawn as an inline SVG component (`LogoMark`) plus `web/public/favicon.svg`.
- **Wordmark:** "DBOPS", Geist 600, tracked +0.08em, with the **O drawn as a power symbol** (a nod to the ideation file).
- **Replacement plan:** when the final logo files arrive, swap `LogoMark`'s SVG and `favicon.svg`. Nothing else references the artwork.
- **Login page (Batch 35): sign-in only.** DBOps is an internal tool, so there is no marketing copy and no tagline panel.
  - **On the page:** a calm graphite (or paper) canvas, two soft corner glows, two lime light-streaks that sweep in once and then stay still, the logo and wordmark top-left, a live clock top-right (DD-MM-YYYY HH:MI:SS AM), a one-line footer, and a single centred form.
  - **Small conveniences:** the last username is remembered ("Welcome back"), show/hide password, a Caps Lock warning, and a brief "Signed in" confirmation.
  - **Tried and rejected:** an animated node constellation, a heartbeat line and a glass card. They read as gimmicky, so keep this page quiet.
  - The seed password is never printed on the page.

---

## 11. Accessibility
- Text contrast is at least 4.5:1 (body) and 3:1 (large text and icons) in both themes. Lime is used as text only where it passes (`#4C8A0E` on paper, `#B8F24A` on graphite).
- **Never colour alone:** status always pairs colour with a label, icon or shape (a hollow ring for unknown).
- A visible lime focus ring (2 px, offset 2) on every interactive element. Keyboard reaches everything.
- Hit targets are at least 28 px tall in dense lists and 36 px for primary actions.
- Reduced motion is honoured (§6).

---

## 12. Roadmap
| Phase | Scope | Status |
|---|---|---|
| **1. Foundation + shell (Batch 34)** | tokens (dark/light/**system**), fonts, global CSS (focus, scrollbars, selection, motion, min type size), shared components (card, KPI, table header, chips, modal, toast, tabs, toggle), header (Live chip, ⌘K, fleet strip), command palette, keyboard shortcuts, sidebar restyle, Overview (hero status line, 4 real-data KPI cards, attention table, inventory), login, logo + favicon | **this batch** |
| 2. Database page | health-tinted hero header (name, health/type/role/environment chips, fact grid); underline tabs with a sliding lime indicator, ← → keys and a right-edge fade; Health tab summary line + check cards; eyebrow table headers app-wide; one empty/error state | **Batch 35** |
| 2b. Per-tab designs, part 1 | Tablespaces, Sessions, Alert log, Redo, Archivelog (§13) | **Batch 36** |
| 2c. Per-tab designs, part 2 | Data Guard, Backups, PDBs, Instance, Parameters, Downtime (§13) | **Batch 37** |
| 2d. Per-tab designs, part 3 | Users, Privileges, Objects, ATP Resources/Analysis, Bucket restyle (§13) | **Batch 38** |
| 3. Data views | Tablespaces/Sessions/Objects/Backups: consistent toolbars (search · filters · export), sticky headers, row detail drawers instead of inline cards where the content is long | later |
| 4. Admin & settings | forms on a single 2-column pattern, inline validation, destructive actions with typed confirmation (pattern already used by kill session) | later |
| 5. Alert lifecycle UI (with F-1) | acknowledge, recovered chips that fade, timeline | with F-1 |

**Definition of done for any new UI:** it uses only `c.*` tokens; status uses a chip or dot (§8.4); it has keyboard access and a focus ring; it has an empty state that explains itself; it works in light and dark; it passes reduced motion.

---

## 13. Per-tab design briefs (Batch 36+)
Every tab is designed **for its job**, not stamped from one template. Individuality comes from the **form of the visualisation and the layout**, not from new colours. The rules that keep it one app:
- **Status colours keep their meaning everywhere** (§3.1).
- **Magnitude** (size, rate, utilisation) uses one *sequential* scale, from `hairline` up to lime (`signal`) at 25 / 45 / 65 / 85 % strength. It turns amber or rose only when a threshold is crossed.
- **Categories** (wait classes, object types, backup types) use one fixed *categorical* set that avoids status hues: violet, sky, orchid, sand, slate, lime. Each category keeps the same hue on every tab.
- **Motion only where the data is live:** Data Guard, Alert log, Sessions. Everything else is still.

| Tab | Purpose | Design |
|---|---|---|
| **Health** | "Is this DB OK?" | **Done (35):** summary line + 4 check cards → details table. |
| **PDBs** | many small databases | **Done (37):** four tiles (PDBs, open, PDB data, whole CDB) and a **card grid** sorted by size. Each card has a status dot, name, con id, open-mode and RESTRICTED chips, size with its share of PDB data as a lime bar, open-since and recovery, plus "adding to tree…" for an unregistered PDB. Clicking a card opens the PDB. The old table and bar chart are replaced. |
| **Tablespaces** | running out of space | **Done (36):** four summary tiles (used of max, at risk ≥ 85 %, fullest, soonest full). **Gauges view** (default, remembered): rows sorted by risk, used on the sequential scale (amber ≥ 85 %, rose ≥ 95 %, matching the alert engine), allocated-but-free lighter, autoextend headroom hatched, 85 / 95 ticks, one decimal near the thresholds, and a "full DD-MM-YYYY" chip (rose < 30 days, amber < 90). Datafiles open in an animated drawer. The original numeric **Table view** is kept one click away. |
| **Sessions** *(live)* | who is doing what, who blocks whom | **Done (36):** an activity header with counters that count up (user / active (breathing lime dot) / inactive / background / blocked), the active share, and **"active sessions are waiting on"** as a categorical bar + legend (top 5 events). Blocking chains drawn with rose rails (root = rose dot with halo, waiters = amber). A calm teal strip when nothing is blocked. Kill stays behind a typed confirmation. |
| **Objects** | catalogue | **Done (38):**<br>• **Type facets:** each type is a chip with a categorical hue, its count, and a rose "N invalid" badge. Click to filter; click again to clear.<br>• **By owner:** shows a size share bar on the lime scale, and the selected owner gets a lime edge.<br>• **Object table:** sizes get a small inline bar.<br>The filters, Top-N chips, "Invalid only" and "Load more" are unchanged. |
| **Users** | identity & access | **Done (38):** four tiles that act as filters (Open, Locked, Expired, password expires in ≤ 14 days). **Problem accounts are listed first** (expired → locked → expiring soon). Status chips by meaning: EXPIRED rose, LOCKED / EXPIRED(GRACE) amber, OPEN teal. A soon-to-expire password shows "in N d". Profiles are unchanged. |
| **Data Guard** *(live)* | is the standby keeping up | **Done (37):** a **"Redo flow" diagram** above the standby cards, with the primary node (lime) linked to each standby node by a curved line.<br>• The line **animates only while transport is ACTIVE**: teal and fast when in sync, amber and slower past 5 min lag, rose and static (dashed) when transport is down.<br>• Each link carries a chip: "⇢ transport · apply" lag.<br>• Standby nodes show role/open mode, received/applied sequence, with the applied sequence turning amber when more than 3 behind.<br>Everything existing (command bar, cards, propagation table, history, broker, PiP) is kept. |
| **Archivelog** | FRA pressure & generation | **Done (36):** the FRA as a **ring gauge** (used-not-reclaimable on the sequential scale, or amber/rose past 85/95; reclaimable in sand; free) with a legend and the limit. "Logs archived per hour" is a 24-cell heat strip. Redo MB per hour stays a bar chart. |
| **Redo** | log switching health | **Done (36):** groups as **slots in writing order** (CURRENT = lime with a soft breathing ring, ACTIVE = sand, INACTIVE = quiet, inactive-but-unarchived = rose border), the same colours in the table, and the switch rate as a **24-hour heat strip** that turns amber above 4 switches an hour, with a count of hot hours. The agent returns 24 hourly bins, not hour × day, so the strip is one day. |
| **Backups** | can we restore | **Done (37, Physical):**<br>• A **recovery-point meter**: the age of the last good database backup on a 0–96 h scale banded teal / amber / rose at the 36 h / 72 h alert thresholds, with a marker.<br>• An **RMAN runs · last 14 days** timeline, one block per job coloured by result.<br>The KPI tiles, trend and job tables stay. The Logical mode is unchanged (Batch 13 design). |
| **Alert log** *(live)* | what is the database saying | **Done (36, Live mode):** a terminal console, always dark even in the light theme.<br>• **Title bar:** LIVE / PAUSED / IDLE with a breathing lime dot, the file name, and counts.<br>• **Lines:** a line-number gutter; timestamp lines act as separators; error lines get a rose left bar and tint with **ORA codes as rose pills**; ignored lines are dimmed and tagged.<br>• **Motion:** new lines after the first read slide in.<br>• **Follow:** scrolling up pauses it, a "↓ N new lines" pill appears, and clicking it (or scrolling to the bottom) resumes.<br>The Historical mode is unchanged. |
| **Privileges** | who has what | Already an explorer (picker, grants with ADMIN / GRANT OPTION findings, access check, grant map), so it is kept. **Batch 38** adds four summary tiles for the selected principal: name/kind, roles (including nested), effective system privileges, and direct object privileges. |
| **Instance** | memory shape | **Done (37):** a **Server RAM plan** bar (SGA + PGA target as a share of RAM, with the resize procedure's warn/crit ticks), and the SGA breakdown as a **stacked composition bar** in categorical hues with a legend (size and %). The tiles, PGA/host panel and tables stay. |
| **Parameters** | configuration | **Done (37):** four tiles (parameters, changed from default (click to filter), in spfile, changed & static). Changed rows are listed first with a **lime** left edge and a lime "changed" chip: changed is identity, not a warning. The default value isn't in the agent's data, so there is no default → current diff. |
| **Downtime** | availability | **Done (37):** **availability %** for 30 days and 12 months as headline tiles (amber below 99.9 %, rose below 99 %) above the existing heartbeat, KPIs, timeline and history. |
| **ATP Resources / Analysis** | autoscale & tuning | **Done (38):** a **compute card**: CPU utilisation as a ring (lime scale, amber ≥ 80 %, rose ≥ 95 %) beside allocated CPUs / auto-scale ceiling, throttle wait (amber when > 0), queued sessions and user sessions. "Pending grants" notes and calm section states use **info blue**, not lime. Disabled action cards stay visibly disabled. |
| **Bucket** | backup coverage | The 31b layout is kept. **Batch 38:** the pending-grants card and the per-bucket privilege strips use info blue. The coverage cells already use status semantics. |
