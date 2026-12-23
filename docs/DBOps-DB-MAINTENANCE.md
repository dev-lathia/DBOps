# DBOps database — maintenance runbook (migrations, retention, roll-ups)

> **Since Batch 40 (Phase B).** Covers how schema changes are applied and how history is kept bounded.
> Design background: `DBOps-ARCHITECTURE-ROADMAP.md` §5.4 (and bug B6 in §1.2).

## 1. Migrations: `database/dbops_migrate.sh`
Run it as the `oracle` OS user on the DBOps database host, never as root. `ORACLE_HOME` must be set, and `ORACLE_SID` must name the CDB that holds the DBOps PDB.

| Command | What it does |
|---|---|
| `status` | Lists what is recorded, what is pending, and any applied file edited since. |
| `plan` | Lists the files `apply` would run, in order. Runs nothing. |
| `baseline 042` | Records files numbered ≤ 042 as already present. Done once per database; runs nothing. |
| `apply` | Runs every pending file in name order, stopping at the first failure. |
| `apply --only FILE` | Runs one pending file. |

Always pass `--pdb <PDB> --service <listener service of that PDB>`, e.g. `--pdb DBOPS_PDB --service dbops`.

**Rules:**
- **Never edit a migration that has been applied.** `apply` refuses (exit 3) when a recorded file's checksum changed. Write a new, higher-numbered file instead.
- **Containers:** new migrations do not contain `ALTER SESSION SET CONTAINER`; the runner connects straight into the PDB.
- **Re-runnable:** a migration must be safe to run twice (check before CREATE; use `MERGE … WHEN NOT MATCHED` for seed rows).
- **What the runner does to DBOPS_ADMIN:** for the run only, it gives the account `CREATE SESSION` and a random password (never shown, never on a command line). Afterwards it always puts the account back as it found it: privilege revoked, new random password expired, lock restored.
- **Record:** every applied file has a row in `DBOPS_ADMIN.DBOPS_SCHEMA_VERSION` (file, sha256, when, OS user, seconds).

## 2. Retention: `CFG_RETENTION`
The hourly job `DBOPS_MAINT_HOURLY` calls `DBOPS_MAINT.hourly`. Each run does the roll-ups first, then the purges below.

| Table | Keeps | Notes |
|---|---|---|
| `MET_SERVER_RAW` | 14 days | One row per agent push. Rolled up first. |
| `MET_SERVER_1H` | 90 days | avg / max / p95 CPU, memory, disks, load |
| `MET_SERVER_1D` | 2 years | |
| `MET_DB_RAW` | 14 days | State changes stay in `MET_STATUS_TRANSITIONS`. |
| `MET_DB_1H` | 400 days | Samples per hour and status. An hour with too few samples means DBOps didn't hear from the DB. |
| `MET_TABLESPACE_RAW` | 30 days | **Starts inactive.** Turned on once the new forecast agrees with the old MV (Batch 40 APPLY §8). |
| `MET_TABLESPACE_1D` | 5 years | The input of the capacity forecast. |
| `MET_STATUS_TRANSITIONS` | 2 years | |
| `AUDIT_EVENTS` | 2 years | Raise it if policy requires a longer audit retention. |
| `ACT_RUN_LOG` | 400 days | **Finished** rows only. The job queue (PENDING / DISPATCHED / RUNNING) is never touched. |
| `ACT_RUN_LOG` → `TRIM_READ_OUTPUT` | 30 days | Clears only the OUTPUT payload of finished READ actions. Who, what, when and the outcome stay. |
| `DBOPS_MAINT_LOG` | 90 days | The job's own log. |
| `ALR_ALERTS` | 180 days | Migration 047 (Batch 54). **Resolved** alerts only (`RESOLVED_AT`); open alerts are never purged. Written by the hub's alert evaluator, about every 60 s. |
| *(hub)* `MET_ARCH_RAW` 90 d, `MET_RMAN_JOBS` 365 d, `NOTIFICATIONS` 30 d | | Still trimmed by the hub, as before. |

**Change a rule** (as DBOPS_ADMIN, or as SYS with the owner prefix):
```sql
UPDATE dbops_admin.cfg_retention SET keep_days = 60, updated_at = SYSTIMESTAMP WHERE table_name = 'MET_SERVER_RAW' AND action = 'PURGE';
UPDATE dbops_admin.cfg_retention SET is_active = 0 WHERE table_name = 'AUDIT_EVENTS';     -- pause one rule
COMMIT;
```

**Safety built in:**
- Raw rows are never purged before they are rolled up (the watermarks are in `DBOPS_MAINT_STATE`).
- Deletes run 5,000 rows at a time, with a commit after each batch.
- Each rule gets at most 5 minutes per run; the rest continues next hour.
- A failing rule is logged and the others continue.

## 3. Checking on it
```sql
-- as SYS in the DBOps PDB, or use sql/b40_status.sql from the Batch 40 zip
SELECT step, table_name, rows_affected, seconds, outcome, message FROM dbops_admin.dbops_maint_log ORDER BY id DESC FETCH FIRST 20 ROWS ONLY;
SELECT job_name, enabled, state, last_start_date, next_run_date, failure_count FROM dba_scheduler_jobs WHERE owner = 'DBOPS_ADMIN';
```
- **Dry run:** `EXEC dbops_admin.dbops_maint.run_all(p_dry_run => TRUE)`. Roll-ups run as normal; purges only count the rows they would remove.
- **Pause everything:** `EXEC DBMS_SCHEDULER.DISABLE('DBOPS_ADMIN.DBOPS_MAINT_HOURLY')`.

## 4. Capacity forecast
`MET_TABLESPACE_CAPACITY_V` (read by `/api/capacity/tablespaces`) gives one row per tablespace:
- **growth % per day:** the regression slope of the daily average used % over the last 90 days. It needs at least 7 days of history.
- **predicted full date:** today + (100 − latest used %) ÷ slope. Shown only when growth is positive and the date is within 10 years.

Used % is "of what the tablespace can grow to" (autoextend-aware), the same figure the alerts use. The old `MET_TABLESPACE_DAILY_MV` is left in place, and the hub falls back to it if the view is missing. Drop the MV in a later migration once nothing reads it.

## 5. Licence note
No licensed option is used. With the Partitioning option, the `MET_*_RAW` tables could be interval-partitioned by day, and the purge would become a partition drop (see `DBOps-LICENSED-FEATURES-PROPOSAL.md` §3).

## 6. Database accounts and credentials (since Batch 41, Phase C1)
| Where | Monitoring | Actions | Profile |
|---|---|---|---|
| CDB, common users | `C##DBOPS_MON` | `C##DBOPS_OPS` | `C##DBOPS_SVC` |
| CDB without common users | `DBOPS_PDB_MON` | `DBOPS_PDB_OPS` | `DBOPS_PDB_SVC` |
| Non-CDB | `DBOPS_DB_MON` | `DBOPS_DB_OPS` | `DBOPS_DB_SVC` |

- **The profile:**
  - passwords expire after **180 days**, with a 14-day grace period;
  - **10 failed logins** lock the account for 1 hour;
  - a password can't be reused within 365 days.
- **Rotation is due before day 150 (Phase C2).** Until C2 is applied, the hub alerts 14 days before an account in use expires.
- **Legacy accounts** (`C##DBOPS_RO/WR`, `DBOPS_RO/WR`) keep working, with no expiry, on a `*_LEGACY` profile. Phase C2 retires them.
- **Moving a database to the new names:** run `scripts/migrate_db_accounts.py --dbsid SID` on its server as `oracle`, adding `--dry_run true` first. It creates the new accounts, logs in with them, and only then switches `db_creds/<SID>.json`.
- **Where the passwords are:** only on the database's own server (`db_creds/<SID>.json`). The file is mode 0600 in a 0700 folder, owned by `oracle`. The agent tightens looser permissions and refuses files owned by anyone else, or symlinks. The hub stores no passwords, only the account state (`REG_DB_CREDENTIAL_META`).

### 6.1 Rotation (since Batch 42, Phase C2)
- **Where:** Admin → **Database accounts** lists every database's DBOps accounts: in use, expiry, last rotation, next due, and the state of any request.
- **Automatic:** RND, DEV and TEST are rotated by the hub once the passwords are 150 days old. The hub checks hourly and acts as `dbops-scheduler`, a disabled, no-login identity, so automatic work is never attributed to a person.
- **PROD:** a request appears as **Needs approval**, with an alert and a notification. A person approves it (with the PROD confirmation), and the rotation runs immediately under their name. **Rotate now** by a person counts as the approval.
- **What a rotation does** (`rotate_db_credential`, on the database's own server, on the primary):
  1. stage the new password in `db_creds/<SID>.json.pending`;
  2. `ALTER USER`;
  3. switch the file atomically;
  4. log in to verify.

  A failed `ALTER USER` changes nothing. A failed login check after a successful `ALTER USER` keeps the new password in the file, because that is what the database has, and is reported as a failure. An interrupted run is recovered on the next run.
- **Legacy accounts:** **Move to new names** runs `migrate_db_accounts`, then **Lock legacy** runs `retire_legacy_accounts`. It only locks, which is reversible, and only accounts with no session, no login in 24 h and no credential file on the server using them. Dropping stays with removing the database.
- **History:** `SEC_CRED_ROTATIONS` (kept 2 years). Each job is also in `ACT_RUN_LOG`, and each decision in the audit log.
- **ATP:** its accounts are created by ADMIN on the ATP side and are not rotated by DBOps yet.

## 7. Alerts: history and thresholds (since Batch 54, migration 047)
- **`ALR_ALERTS`:** one row per alert occurrence, written only by the hub's evaluator (about every 60 s): first seen, last seen, current and worst severity, resolved time and reason (`cleared` / `target_removed`), and how often it came back (`REOPEN_COUNT`). A unique index keeps at most one open row per alert key.
- **`CFG_ALERT_THRESHOLDS`:** admin overrides of the thresholds (Admin › Settings). A key with no row uses the hub default. Clearing an override from SQL is safe:
```sql
DELETE FROM dbops_admin.cfg_alert_thresholds WHERE setting_key = 'ts_warn_pct'; COMMIT;   -- the hub uses the default within a minute
```
- **Check on it:**
```sql
SELECT kind, sev, peak_sev, source, first_seen, last_seen, clear_since FROM dbops_admin.alr_alerts WHERE resolved_at IS NULL ORDER BY first_seen;
SELECT source, kind, peak_sev, first_seen, resolved_at, resolve_note, reopen_count FROM dbops_admin.alr_alerts WHERE resolved_at > SYSTIMESTAMP - 7 ORDER BY resolved_at DESC;
```
- If `last_seen` stops moving, look for `[alerts] lifecycle error` in the hub log.
