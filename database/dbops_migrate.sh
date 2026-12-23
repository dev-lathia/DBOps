#!/bin/bash
# dbops_migrate.sh — apply DBOps schema migrations in order, record them, refuse edited files.   (Batch 40 / Phase B)
#
# Run as the `oracle` OS user on the DBOps database host. Never as root.
#   ORACLE_HOME and ORACLE_SID (the CDB holding the DBOps PDB) must be set; SYS is reached by bequeath (`/ as sysdba`).
#
#   dbops_migrate.sh --pdb DBOPS_PDB --service dbops status          what is recorded, what is pending, checksum problems
#   dbops_migrate.sh --pdb DBOPS_PDB --service dbops plan            the files `apply` would run, in order (runs nothing)
#   dbops_migrate.sh --pdb DBOPS_PDB --service dbops baseline 042    record files numbered <= 042 as BASELINE (runs nothing)
#   dbops_migrate.sh --pdb DBOPS_PDB --service dbops apply           run every pending file, in name order
#   dbops_migrate.sh --pdb DBOPS_PDB --service dbops apply --only 043_dbops_schema_version.sql
#
# Options: --dir DIR (default: the migrations/ folder next to this script), --host (localhost), --port (1521).
#
# How `apply` works:
#   * DBOPS_ADMIN is a schema owner without CREATE SESSION. For the run only, SYS gives it a random password (never shown,
#     passed to sqlplus on stdin, not on the command line) and CREATE SESSION. An EXIT trap always puts it back:
#     CREATE SESSION revoked (only if this script granted it), a new random password set and EXPIRED, the lock and
#     authentication type restored (NO AUTHENTICATION stays NO AUTHENTICATION).
#   * Each file runs in its own sqlplus session with WHENEVER SQLERROR EXIT. Only if the whole file succeeds is a row
#     written to DBOPS_SCHEMA_VERSION (same session). The first failure stops the run; later files are not attempted.
#   * Before anything runs, every recorded file that is still on disk is re-checksummed (sha256, LF endings). A
#     difference means someone edited an applied migration: apply refuses (exit 3). Write a new migration instead.
#   * apply refuses to run until a BASELINE exists (so files from before the runner are never re-run by accident),
#     except `--only 043_dbops_schema_version.sql`, which bootstraps the table itself.
# Exit codes: 0 ok, 1 usage/environment, 2 a migration failed, 3 checksum mismatch, 4 no baseline yet.
set -u
set -o pipefail

PDB=""; SVC=""; HOST="localhost"; PORT="1521"; ONLY=""
DIR="$(cd "$(dirname "$0")" && pwd)/migrations"
BOOTSTRAP="043_dbops_schema_version.sql"
CMD=""; ARG=""

die() { echo "dbops_migrate: $*" >&2; exit 1; }
while [ $# -gt 0 ]; do
  case "$1" in
    --pdb) PDB="${2:-}"; shift 2 ;;
    --service) SVC="${2:-}"; shift 2 ;;
    --host) HOST="${2:-}"; shift 2 ;;
    --port) PORT="${2:-}"; shift 2 ;;
    --dir) DIR="${2:-}"; shift 2 ;;
    --only) ONLY="${2:-}"; shift 2 ;;
    status|plan|apply) CMD="$1"; shift ;;
    baseline) CMD="baseline"; ARG="${2:-}"; shift; [ $# -gt 0 ] && shift ;;
    -h|--help) sed -n '2,30p' "$0"; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done
[ -n "$CMD" ] || die "say what to do: status | plan | baseline NNN | apply"
[[ "$PDB" =~ ^[A-Za-z][A-Za-z0-9_]{0,29}$ ]] || die "--pdb NAME is required (letters, digits, _)"
[ "$CMD" != "apply" ] || [[ "$SVC" =~ ^[A-Za-z0-9_.-]{1,128}$ ]] || die "--service NAME is required for apply"
[[ "$HOST" =~ ^[A-Za-z0-9_.-]{1,253}$ ]] || die "bad --host"
[[ "$PORT" =~ ^[0-9]{1,5}$ ]] || die "bad --port"
[ -d "$DIR" ] || die "no migrations folder: $DIR"
[ "$(id -u)" != "0" ] || die "do not run as root"
if [ -z "${DBOPS_MIGRATE_SQLPLUS:-}" ]; then
  [ -n "${ORACLE_HOME:-}" ] && [ -x "$ORACLE_HOME/bin/sqlplus" ] || die "ORACLE_HOME is not set (or has no bin/sqlplus)"
  [ -n "${ORACLE_SID:-}" ] || die "ORACLE_SID is not set (the CDB that holds $PDB)"
fi
SQLPLUS="${DBOPS_MIGRATE_SQLPLUS:-$ORACLE_HOME/bin/sqlplus}"     # DBOPS_MIGRATE_SQLPLUS: tests only
PDB=$(echo "$PDB" | tr '[:lower:]' '[:upper:]')

sum_of() { tr -d '\r' < "$1" | sha256sum | cut -c1-64; }
num_of() { basename "$1" | sed -n 's/^\([0-9]\{3\}\).*/\1/p'; }
valid_name() { [[ "$1" =~ ^[0-9]{3}[A-Za-z0-9_.-]*\.sql$ ]]; }

# ---- SYS (bequeath) helpers. Output: data lines only.
sys_sql() {   # stdin: SQL
  { echo "WHENEVER SQLERROR EXIT FAILURE"
    echo "SET HEADING OFF FEEDBACK OFF PAGESIZE 0 LINESIZE 1000 TRIMSPOOL ON TRIMOUT ON VERIFY OFF DEFINE OFF"
    echo "ALTER SESSION SET CONTAINER = $PDB;"
    cat
    echo "EXIT"; } | "$SQLPLUS" -S -L "/ as sysdba"
}
table_exists() {
  local n
  n=$(echo "-- OP:exists
SELECT COUNT(*) FROM dba_tables WHERE owner = 'DBOPS_ADMIN' AND table_name = 'DBOPS_SCHEMA_VERSION';" | sys_sql | tr -d ' \r' | grep -E '^[0-9]+$' | head -1)
  [ "${n:-0}" = "1" ]
}
recorded() {  # lines: filename|checksum|kind
  echo "-- OP:list
SELECT filename || '|' || checksum || '|' || kind FROM dbops_admin.dbops_schema_version ORDER BY filename;" | sys_sql | tr -d '\r' | grep '|'
}

files_on_disk() { (cd "$DIR" && LC_ALL=C ls -1 -- *.sql 2>/dev/null) | while read -r f; do valid_name "$f" && echo "$f"; done; }

REC=""
load_recorded() { if table_exists; then REC=$(recorded) || die "could not read DBOPS_SCHEMA_VERSION"; HAVE_TABLE=1; else REC=""; HAVE_TABLE=0; fi; }
is_recorded() { echo "$REC" | cut -d'|' -f1 | grep -qxF -- "$1"; }
pending() { files_on_disk | while read -r f; do is_recorded "$f" || echo "$f"; done; }
mismatches() {  # recorded files still on disk whose checksum changed
  echo "$REC" | while IFS='|' read -r f s k; do
    [ -n "$f" ] && [ -f "$DIR/$f" ] && [ -n "$s" ] && [ "$(sum_of "$DIR/$f")" != "$s" ] && echo "$f ($k)"
  done
}

# ---- commands
cmd_status() {
  load_recorded
  if [ "$HAVE_TABLE" = 0 ]; then echo "DBOPS_SCHEMA_VERSION: not installed yet (apply --only $BOOTSTRAP)"; fi
  echo "Recorded:"; [ -n "$REC" ] && echo "$REC" | sed 's/^/  /' || echo "  (none)"
  echo "Pending:";  local p; p=$(pending); [ -n "$p" ] && echo "$p" | sed 's/^/  /' || echo "  (none)"
  local m; m=$(mismatches); if [ -n "$m" ]; then echo "EDITED AFTER BEING APPLIED (checksum differs):"; echo "$m" | sed 's/^/  /'; return 3; fi
  return 0
}

cmd_plan() {
  load_recorded
  local p; p=$(pending)
  if [ -n "$ONLY" ]; then p=$(echo "$p" | grep -xF -- "$ONLY" || true); fi
  [ -n "$p" ] && echo "$p" || echo "(nothing pending)"
}

cmd_baseline() {
  [[ "$ARG" =~ ^[0-9]{3}$ ]] || die "baseline needs a 3-digit migration number, e.g. baseline 042"
  load_recorded
  [ "$HAVE_TABLE" = 1 ] || die "DBOPS_SCHEMA_VERSION is missing: run 'apply --only $BOOTSTRAP' first"
  local f n s added=0
  for f in $(files_on_disk); do
    n=$(num_of "$f"); [ -n "$n" ] || continue
    [ "$((10#$n))" -le "$((10#$ARG))" ] || continue
    is_recorded "$f" && continue
    s=$(sum_of "$DIR/$f")
    echo "-- OP:record $f $s BASELINE
INSERT INTO dbops_admin.dbops_schema_version (filename, checksum, kind, note) VALUES ('$f', '$s', 'BASELINE', 'present before the runner; not run by it');
COMMIT;" | sys_sql >/dev/null || die "could not record $f"
    echo "baseline: $f"; added=$((added + 1))
  done
  echo "baseline: $added file(s) recorded (numbers <= $ARG). Files 001-020 are not in this folder, so they are not listed."
}

PW=""; GRANTED=0; WAS_LOCKED=0; AUTH_TYPE=""; PREPARED=0
rand_pw() { echo "Dm$(head -c 64 /dev/urandom | tr -dc 'A-Za-z0-9' | head -c 22)_9"; }

prepare_admin() {
  local info
  info=$(echo "-- OP:admin_info
SELECT (SELECT COUNT(*) FROM dba_sys_privs WHERE grantee = 'DBOPS_ADMIN' AND privilege = 'CREATE SESSION')
       || '|' || u.account_status || '|' || u.authentication_type
FROM dba_users u WHERE u.username = 'DBOPS_ADMIN';" | sys_sql | tr -d '\r' | grep '|' | head -1)
  [ -n "$info" ] || die "user DBOPS_ADMIN not found in $PDB"
  local had status
  had=$(echo "$info" | cut -d'|' -f1); status=$(echo "$info" | cut -d'|' -f2); AUTH_TYPE=$(echo "$info" | cut -d'|' -f3)
  echo "$status" | grep -q LOCKED && WAS_LOCKED=1
  PW=$(rand_pw)
  PREPARED=1                                     # from here on the EXIT trap restores the account
  { echo "-- OP:admin_open"
    echo "ALTER USER DBOPS_ADMIN IDENTIFIED BY \"$PW\" ACCOUNT UNLOCK;"
    if [ "$had" = "0" ]; then echo "GRANT CREATE SESSION TO DBOPS_ADMIN;"; fi; } | sys_sql >/dev/null || die "could not open DBOPS_ADMIN for the run"
  [ "$had" = "0" ] && GRANTED=1
  return 0
}

restore_admin() {
  [ "$PREPARED" = 1 ] || return 0
  PREPARED=0
  local pw2; pw2=$(rand_pw)
  { echo "-- OP:admin_close"
    [ "$GRANTED" = 1 ] && echo "REVOKE CREATE SESSION FROM DBOPS_ADMIN;"
    if [ "$AUTH_TYPE" = "NONE" ]; then echo "ALTER USER DBOPS_ADMIN NO AUTHENTICATION;"
    else echo "ALTER USER DBOPS_ADMIN IDENTIFIED BY \"$pw2\" PASSWORD EXPIRE;"; fi
    [ "$WAS_LOCKED" = 1 ] && echo "ALTER USER DBOPS_ADMIN ACCOUNT LOCK;"; } | sys_sql >/dev/null \
    && echo "DBOPS_ADMIN restored (CREATE SESSION $([ "$GRANTED" = 1 ] && echo revoked || echo 'unchanged'), password $([ "$AUTH_TYPE" = NONE ] && echo 'NO AUTHENTICATION' || echo 'random + expired')$([ "$WAS_LOCKED" = 1 ] && echo ', locked'))." \
    || echo "WARNING: could not restore DBOPS_ADMIN. As SYS in $PDB: REVOKE CREATE SESSION FROM DBOPS_ADMIN; ALTER USER DBOPS_ADMIN PASSWORD EXPIRE;" >&2
  PW=""
}
trap restore_admin EXIT
trap 'exit 130' INT TERM

run_file() {  # $1 = filename
  local f="$1" s; s=$(sum_of "$DIR/$f")
  echo "=== $f"
  { echo "-- OP:apply $f $s"
    echo "WHENEVER SQLERROR EXIT FAILURE ROLLBACK"
    echo "WHENEVER OSERROR EXIT FAILURE ROLLBACK"
    echo "CONNECT DBOPS_ADMIN/\"$PW\"@//$HOST:$PORT/$SVC"
    echo "SET SERVEROUTPUT ON SIZE UNLIMITED"
    echo "SET DEFINE OFF"
    echo "VARIABLE t0 VARCHAR2(30)"
    echo "EXEC :t0 := TO_CHAR(SYSDATE, 'YYYY-MM-DD HH24:MI:SS')"
    echo "@\"$DIR/$f\""
    echo "INSERT INTO DBOPS_SCHEMA_VERSION (filename, checksum, kind, duration_s) VALUES ('$f', '$s', 'APPLIED', ROUND((SYSDATE - TO_DATE(:t0, 'YYYY-MM-DD HH24:MI:SS')) * 86400));"
    echo "COMMIT;"
    echo "EXIT SUCCESS"; } | "$SQLPLUS" -S -L /nolog
}

cmd_apply() {
  load_recorded
  local list
  if [ "$HAVE_TABLE" = 0 ]; then
    [ "$ONLY" = "$BOOTSTRAP" ] || { echo "DBOPS_SCHEMA_VERSION is missing: run 'apply --only $BOOTSTRAP' first." >&2; exit 4; }
    [ -f "$DIR/$BOOTSTRAP" ] || die "$BOOTSTRAP not found in $DIR"
    list="$BOOTSTRAP"
  else
    local m; m=$(mismatches)
    if [ -n "$m" ]; then echo "REFUSED: these applied migrations were edited afterwards (checksum differs):" >&2; echo "$m" | sed 's/^/  /' >&2; exit 3; fi
    echo "$REC" | cut -d'|' -f3 | grep -qx BASELINE || { echo "REFUSED: no BASELINE recorded yet. Run 'baseline NNN' (the last migration applied by hand) first." >&2; exit 4; }
    list=$(pending)
    if [ -n "$ONLY" ]; then list=$(echo "$list" | grep -xF -- "$ONLY" || true); [ -n "$list" ] || die "$ONLY is not pending"; fi
  fi
  [ -n "$list" ] || { echo "Nothing pending."; exit 0; }
  echo "Will apply, in order:"; echo "$list" | sed 's/^/  /'
  prepare_admin
  local f
  for f in $list; do
    if ! run_file "$f"; then
      echo "FAILED: $f — stopped here; it was NOT recorded, later files were not run." >&2
      exit 2
    fi
    echo "--- recorded $f"
  done
  echo "All done."
}

case "$CMD" in
  status) cmd_status; exit $? ;;
  plan) cmd_plan ;;
  baseline) cmd_baseline ;;
  apply) cmd_apply ;;
esac
