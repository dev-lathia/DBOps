#!/usr/bin/env python3
"""
dbops_agent.py — DBOps Phase 1 agent.

Runs locally on a DEV/PROD server and calls OUT to the hub (outbound-only model,
architecture doc §4.1). Nothing connects into this box.

First run (no local credential yet):
    Reads the bootstrap token + server_id passed as install-time arguments, POSTs
    to /api/agent/enroll, writes the returned long-lived credential to a local
    file (chmod 600, owned by the running user). The raw credential is never
    printed or logged after this point.

Steady state (every ~20s):
    Reads local CPU / memory / swap / disk ("/" and "/u01" if present) + load
    averages, formats uptime as "<N>d <N>h", POSTs to /api/agent/telemetry with
    server_id + the locally stored credential + the metrics + a hardcoded
    __version__ for this build.

Resilience:
    If the hub is unreachable, keep the last N payloads in memory, retry with a
    short backoff, and drop the oldest once the buffer is full. Telemetry is
    never written to disk (only recent state matters for the hub's CUR_*).

Dependencies: Python stdlib only (urllib for HTTP; no oracledb — DB telemetry is Phase 2).

Usage:
    python3 dbops_agent.py --server <id> --token <bootstrap-token> --hub <url>
    # After first enrollment the token is ignored (credential is read from disk).
    # Subsequent runs need no --token; the credential file is used.
"""
import argparse
import os
import shutil
import socket
import sys
import time
import json
import re
import urllib.request
import urllib.error
import subprocess
import threading
import urllib.parse

__version__ = "1.32.0"   # 81: instance_state (read) + instance_control (mount / open / open read only / shutdown); 78b: ora_ignore_write (the ORA ignore-list editor writes the database's own table); 78: alert-log watch (ORA- events after the ignore list, how the instance went down), block corruption, dbops_maint.py command; 72: Data Guard read adds DBID, PRIMARY_DB_UNIQUE_NAME and V$DATAGUARD_CONFIG members; broker check fixed; 69: a CDB refusing common users gets its accounts in each PDB (not the root), removal drops them there; 66: sessions OS user + login time, ATP mode of _syssql without a hard-coded path; 64: F-7 relations map — constraints, triggers, identity sequences, index columns; 62: D4c code split into scripts/_agent_*.py; 61: D4b the collector's fixed SQL moved verbatim to scripts/sql/ (60: D4a, B5)

# ---- code reform D4c (1.25.0): parts of this file moved VERBATIM to modules under scripts/ — the folder the updater already on
#      every server installs. They are imported back here (the same objects), so every name below still exists in this module.
#      Edit the moved code in its module. What changes module state at run time (schedule, targets, the job loop) stays here.
_SCRIPTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "scripts")
if _SCRIPTS not in sys.path:
    sys.path.insert(0, _SCRIPTS)
from _agent_base import AGENT_HOME, CRED_FILE, SERVER_ID_FILE, DB_CRED_FILE, DB_WRITE_CRED_FILE, DB_IDS_FILE, DB_CREDS_DIR, CATALOG_FILE, SCRIPTS_DIR, _q, _sec, log  # noqa: E402,F401
from _agent_os import read_meminfo, cpu_times, _FS_REAL, _FS_SKIP_PREFIX, MAX_FILESYSTEMS, _unescape_mount, list_filesystems, collect, _os_pretty, _ip_towards, host_facts  # noqa: E402,F401
from _agent_db import load_db_credential, load_expected_db_ids, _r1, _per_db_ro, _local_dsn_ok, _pmon_running, classify_connect_error, _PDB_CACHE, PDB_TTL_S, sysdba_pdb_inventory, sysdba_standby_probe, mounted_standby_record, _fmt_uptime, _ACCT_LAST, _dbops_accounts, _annotate_accounts, _collect_one, _service_from_dsn, resolve_sid, collect_db, collect_all_db  # noqa: E402,F401


_LAST_CATALOG_SIG = None

HUB = os.environ.get("DBOPS_HUB", "http://127.0.0.1:8091")
LOOP_SECONDS = 20
BUFFER_SIZE = 5          # last N payloads kept in memory when the hub is down
ENROLL_TIMEOUT = 10
TELEMETRY_TIMEOUT = 5
RETRY_BACKOFF = 5        # seconds between retries while buffered
DB_LOOP_SECONDS = 20     # Phase 2: DB telemetry cadence (same 20s as OS; independent loop)

# ---- hub-driven configuration (delivered on every job-poll response, applied within ~25 s) ----
# SCHED: {"os": {"interval": 20, "enabled": True}, "db": {...}}   — admin sets these in Admin -> Collectors.
# DB_TARGETS: [{"id": <REG_DATABASES id>, "dsn": "localhost:1523/svc" or None}] — the databases the hub
# expects on this server (None = use the connect string from db_credential.json).
# Both are plain dict/list replacements (atomic under the GIL); until the hub says otherwise the old
# fixed 20 s behaviour applies, so an older hub changes nothing.
MIN_INTERVAL, MAX_INTERVAL = 10, 3600
SCHED = {"os": {"interval": LOOP_SECONDS, "enabled": True}, "db": {"interval": DB_LOOP_SECONDS, "enabled": True}}
DB_TARGETS = None


def apply_hub_config(payload):
    """Validate + adopt the schedule / targets from a poll response. Bad values are ignored, never fatal."""
    global SCHED, DB_TARGETS
    sch = payload.get("schedule")
    if isinstance(sch, dict):
        new = {}
        for k in ("os", "db"):
            v = sch.get(k)
            if isinstance(v, dict):
                try:
                    iv = int(v.get("interval"))
                except Exception:
                    continue
                new[k] = {"interval": max(MIN_INTERVAL, min(MAX_INTERVAL, iv)),
                          "enabled": True if k == "os" else bool(v.get("enabled", True))}   # OS telemetry is the heartbeat: always on
        if new:
            merged = dict(SCHED)
            merged.update(new)
            if merged != SCHED:
                log("collector schedule updated: %s" % ", ".join("%s=%ss%s" % (k, v["interval"], "" if v["enabled"] else " (off)") for k, v in merged.items()))
            SCHED = merged
    tg = payload.get("db_targets")
    if isinstance(tg, list):
        clean = []
        for t in tg:
            try:
                sid = t.get("sid")
                one = {"id": int(t.get("id")), "dsn": (t.get("dsn") or None),
                       "sid": sid if isinstance(sid, str) and re.fullmatch(r"[A-Za-z0-9_+#.$\-]{1,64}", sid) and sid not in (".", "..") else None}
                # Batch 78: where this database's ORA ignore list lives (owner.table, validated again before use), or the hub's copy of
                # another member's list (a standby uses its primary's) — for the alert-log watch (scripts/_alertwatch.py)
                ig = t.get("ignore")
                if isinstance(ig, dict) and all(isinstance(ig.get(k), str) and re.fullmatch(r"[A-Z][A-Z0-9_$#]{0,127}", ig.get(k)) for k in ("owner", "table")):
                    one["ignore"] = {"owner": ig["owner"], "table": ig["table"]}
                rules = t.get("ignore_rules")
                if isinstance(rules, list):
                    one["ignore_rules"] = [{"code": str(r.get("code"))[:40], "role": str(r.get("role") or "COMMON")[:12].upper(), "enabled": r.get("enabled") is True}
                                           for r in rules[:500] if isinstance(r, dict) and r.get("code")]
                    one["ignore_from"] = str(t.get("ignore_from") or "")[:80]
                clean.append(one)
            except Exception:
                continue
        DB_TARGETS = clean


def due(last, interval, now):
    """True when `interval` seconds have passed since `last` (monotonic-ish wall time)."""
    return (now - last) >= interval
DB_CONNECT_TIMEOUT = 8
POLL_TIMEOUT = 35        # HTTP read timeout for a long-poll (hub holds up to 25s; +margin)
JOB_RUN_TIMEOUT = 60     # per-job execution timeout (subprocess)
# Onboarding actions legitimately take longer (sqlplus / CREATE USER / CONTAINER=ALL grants across PDBs).
# The hub's own TIMED_OUT sweep (JOB_TIMEOUT_S) is larger than every value here.
ACTION_TIMEOUTS = {"detect_database": 90, "provision_database": 170, "deprovision_database": 170, "startup_database": 200,
                   "migrate_db_accounts": 230, "rotate_db_credential": 150, "retire_legacy_accounts": 120,
                   "purge_archivelogs": 230, "add_redo_group": 150, "add_redo_member": 150, "drop_redo_group": 150,
                   "ora_ignore_write": 120,
                   "instance_state": 60, "instance_control": 220}   # 81: under the hub's 240 s sweep


_LAST_REJECT_LOG = 0.0


def _credential_rejected(code):
    """Log (at most every 10 minutes) that the hub refuses this agent's credential, and what to do about it."""
    global _LAST_REJECT_LOG
    now = time.time()
    if now - _LAST_REJECT_LOG >= 600:
        _LAST_REJECT_LOG = now
        log("hub rejected this agent's credential (HTTP %s): the server was removed from DBOps, or revoked / re-keyed. "
            "If it was removed on purpose, stop this agent (systemctl stop dbops-agent, or kill the process and remove the "
            "'# dbops-agent' crontab line) and delete the install directory. If it was re-keyed, run the new install command "
            "from the dashboard. Checking again every 2 minutes." % code)



def post_json(url, payload, timeout):
    """POST JSON via stdlib (no external deps). Returns (status_code, parsed_json)."""
    data = json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data,
                                 headers={"Content-Type": "application/json"}, method="POST")
    try:
        resp = urllib.request.urlopen(req, timeout=timeout)
        code = resp.status
        body = resp.read().decode()
    except urllib.error.HTTPError as e:
        code = e.code
        body = e.read().decode()
    except (urllib.error.URLError, OSError):
        return None, None  # unreachable
    try:
        return code, json.loads(body) if body else {}
    except Exception:
        return code, {}


def enroll(hub, server_id, token):
    """First run: exchange the bootstrap token for a long-lived credential.
    Writes it to a 0600 file. Returns the raw credential (never logged again)."""
    url = hub.rstrip("/") + "/api/agent/enroll"
    code, payload = post_json(url, {"serverId": server_id, "bootstrapToken": token, "host": host_facts(hub)}, ENROLL_TIMEOUT)
    if code != 200:
        why = {401: "token expired, already used, or wrong server — regenerate the package in the dashboard", None: "hub unreachable"}.get(code, "hub answered HTTP %s" % code)
        raise SystemExit("enrollment failed: %s" % why)
    cred = (payload or {}).get("credential")
    if not cred:
        raise SystemExit("enrollment returned no credential")
    # write the raw credential to disk (0600), and remember the server_id
    _sec().write_atomic(CRED_FILE, cred)                 # 0600, temp file + rename
    with open(SERVER_ID_FILE, "w") as f:
        f.write(str(server_id))
    log("enrolled: credential stored in %s (mode 600)" % CRED_FILE)
    return cred


def load_credential():
    """The agent's own hub credential. Loose permissions are tightened. Unlike the DATABASE credentials it is not
    refused when it cannot be made safe (that would silence the whole server); it is used with a loud warning."""
    if not os.path.exists(CRED_FILE):
        return None
    try:
        return _sec().read_text(CRED_FILE).strip()
    except Exception as e:
        log("WARNING: hub credential %s is not private (%s) - fix ownership/permissions (oracle, 0600)" % (CRED_FILE, e))
        with open(CRED_FILE) as f:
            return f.read().strip()


def load_server_id():
    if os.path.exists(SERVER_ID_FILE):
        try:
            with open(SERVER_ID_FILE) as f:
                return int(f.read().strip())
        except Exception:
            return None
    return None



# ---- host facts: the agent is the ONLY source of a server's hostname / ip / os / install path / persistence tier ----
_HOST_LAST = [0.0]
HOST_INFO_EVERY_S = 600


def push(hub, server_id, credential, metrics):
    """POST one telemetry payload. Returns the HTTP status code, or None if the
    hub was unreachable (network error). 200 means the hub accepted it."""
    url = hub.rstrip("/") + "/api/agent/telemetry"
    body = {
        "server_id": server_id,
        "credential": credential,
        "agent_version": __version__,
    }
    body.update(metrics)
    if time.time() - _HOST_LAST[0] > HOST_INFO_EVERY_S:       # facts change rarely: first push + every 10 min
        body["host_info"] = host_facts(hub)
    code, _ = post_json(url, body, TELEMETRY_TIMEOUT)
    if code == 200 and "host_info" in body:
        _HOST_LAST[0] = time.time()
    return code  # 200 on success, other code on rejection, None if unreachable


def flush_buffer(hub, server_id, credential, buffer):
    """Send buffered payloads oldest-first after the hub comes back. Returns the
    (possibly shorter) list of payloads that were NOT sent, so the caller can keep
    them for the next cycle. If a flush attempt fails partway, everything from the
    failed point onward is retained — we never drop data the hub didn't accept."""
    sent = 0
    for payload in buffer:
        if push(hub, server_id, credential, payload) != 200:
            break  # hub went away again; keep the rest for next time
        sent += 1
    if buffer:
        log("flushed %d/%d buffered payload(s)" % (sent, len(buffer)))
    return buffer[sent:]


def push_db(hub, server_id, credential, databases):
    """POST a DB telemetry payload. Returns the HTTP status code (None if unreachable)."""
    url = hub.rstrip("/") + "/api/agent/db-telemetry"
    body = {"server_id": server_id, "credential": credential, "agent_version": __version__}
    body["databases"] = databases
    code, _ = post_json(url, body, DB_CONNECT_TIMEOUT)
    return code


# ===========================================================================
# Phase 3 — job-poll/write-action channel (independent thread)
# ===========================================================================
def load_catalog():
    """Load the locally-synced action catalog (JSON list of {name,version,
    script_ref, parameters_schema, lane}). Empty list if the file is missing
    or unreadable. This is the SOLE source of truth for what this agent may
    execute (hard rule #2)."""
    if not os.path.exists(CATALOG_FILE):
        return []
    try:
        with open(CATALOG_FILE) as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except Exception as e:
        log("action catalog unreadable: %s" % e)
        return []


def save_catalog(rows):
    """Persist the locally-synced catalog (JSON list). Atomic-ish: write to a
    temp file then rename, so a crash never leaves a half-written catalog."""
    fd = os.open(CATALOG_FILE + ".tmp", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(rows, f)
    os.replace(CATALOG_FILE + ".tmp", CATALOG_FILE)
    try:
        os.chmod(CATALOG_FILE, 0o600)
    except Exception:
        pass


def find_local_action(action_name, action_version):
    """Look up (name, version) in the LOCAL catalog. Returns the row dict, or
    None. The version must match EXACTLY — a name match with a different version
    is treated as unknown (architecture doc §5.6: version matters, not just name)."""
    want_ver = int(action_version)
    for row in load_catalog():
        if row.get("name") == action_name and int(row.get("version", 0)) == want_ver:
            return row
    return None


def _script_path(script_ref):
    """Resolve a catalog script_ref to a path inside SCRIPTS_DIR ONLY. Never
    allow path traversal / absolute paths — the agent only runs scripts in its
    own scripts dir, by exact name."""
    if not script_ref:
        return None
    # reject anything that is a path (has a separator) or a dotfile — basename only
    if ("\\" in script_ref) or ("/" in script_ref) or script_ref.startswith("."):
        return None  # no directory components allowed; exact basename only
    p = os.path.join(SCRIPTS_DIR, script_ref)
    # ensure it stays under SCRIPTS_DIR
    if os.path.dirname(os.path.abspath(p)) != os.path.abspath(SCRIPTS_DIR):
        return None
    return p


_RUNTIME = {"hub": None, "server_id": None, "credential": None}   # set by job_poll_loop; lets action scripts (e.g. update_agent) reach the hub + identity

def execute_job(job):
    """Validate a job against the LOCAL catalog, then run its script with
    STRUCTURED args (never a shell string). Returns (status, output, error).
    Hard rule #2: if the action isn't in the local catalog, do NOT execute —
    return FAILED with a rejection reason. Hard rule #3: parameters are passed
    as subprocess argument list items, never concatenated into a shell."""
    action_name = job.get("action_name")
    action_version = job.get("action_version")
    params = job.get("parameters") or {}

    row = find_local_action(action_name, action_version)
    if row is None:
        # Rejected: unknown name OR version not locally synced. Never interpret
        # the job payload directly.
        return ("FAILED",
                "",
                "rejected: action %s@%s not in local catalog (unknown or stale version); refusing to execute"
                % (action_name, action_version))

    script_ref = row.get("script_ref")
    script_path = _script_path(script_ref)
    if not script_path or not os.path.isfile(script_path):
        return ("FAILED", "",
                "rejected: script %r not present locally (catalog/script mismatch)" % script_ref)

    # Build the argument list: the script path first, then structured params.
    # We pass each parameter as a separate argv item ("--key value" pairs), never
    # a shell string. Values are stringified; booleans -> true/false.
    argv = [sys.executable, script_path]
    for k, v in (params or {}).items():
        key = str(k).lower().replace("_", "-")
        argv.append("--" + key)
        if v is None:
            argv.append("")
        elif isinstance(v, bool):
            argv.append("true" if v else "false")
        else:
            argv.append(str(v))

    # Pass the local DB credential paths to the script via env. READ actions read
    # DBOPS_DB_CRED_FILE (read-only monitoring cred); WRITE actions (e.g.
    # kill_session) read DBOPS_DB_WRITE_CRED_FILE — a SEPARATE credential
    # (principle #1: read/write never share a credential file). The script picks
    # the one it needs; the agent just makes both available if present.
    run_timeout = ACTION_TIMEOUTS.get(str(action_name or "").lower(), JOB_RUN_TIMEOUT)
    run_env = dict(os.environ)
    if os.path.exists(DB_CRED_FILE):
        run_env["DBOPS_DB_CRED_FILE"] = DB_CRED_FILE
    if os.path.exists(DB_WRITE_CRED_FILE):
        run_env["DBOPS_DB_WRITE_CRED_FILE"] = DB_WRITE_CRED_FILE
    # Runtime identity for actions that must reach the hub (e.g. update_agent self-update).
    # DBOPS_HUB = the hub the agent is actually talking to (from --hub), DBOPS_AGENT_CREDENTIAL =
    # the agent's own long-lived hub credential, DBOPS_AGENT_PID = the agent process (so a script
    # can request a self-restart). These are internal to the agent; never logged.
    if _RUNTIME.get("hub"):
        run_env["DBOPS_HUB"] = _RUNTIME["hub"]
    if _RUNTIME.get("server_id"):
        run_env["DBOPS_SERVER_ID"] = str(_RUNTIME["server_id"])
    if _RUNTIME.get("credential"):
        run_env["DBOPS_AGENT_CREDENTIAL"] = _RUNTIME["credential"]
    run_env["DBOPS_AGENT_PID"] = str(os.getpid())

    try:
        proc = subprocess.run(
            argv,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            timeout=run_timeout, check=False,
            env=run_env,
        )
    except subprocess.TimeoutExpired:
        return ("FAILED", "", "job timed out after %ds" % run_timeout)
    except Exception as e:
        return ("FAILED", "", "failed to start script: %s" % e)

    out = (proc.stdout or b"").decode(errors="replace")
    err = (proc.stderr or b"").decode(errors="replace")
    status = "COMPLETED" if proc.returncode == 0 else "FAILED"
    return (status, out, err)


def post_json_url(url, payload, timeout):
    """POST JSON; returns (status_code, parsed_json). (Same shape as post_json but
    takes an absolute URL so the job loop can target job-result directly.)"""
    data = json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data,
                                 headers={"Content-Type": "application/json"}, method="POST")
    try:
        resp = urllib.request.urlopen(req, timeout=timeout)
        code = resp.status
        body = resp.read().decode()
    except urllib.error.HTTPError as e:
        code = e.code
        body = e.read().decode()
    except (urllib.error.URLError, OSError):
        return None, None
    try:
        return code, json.loads(body) if body else {}
    except Exception:
        return code, {}


def job_poll_loop(hub, server_id, credential):
    """Phase 3 long-poll loop. Runs in its own thread so a slow/stuck poll cycle
    can't stall the OS/DB telemetry loops (and vice versa). Reconnects immediately
    after every response (empty or not). On each claimed job: refresh the local
    catalog from any catalog_delta, validate + execute, report the result."""
    global _RUNTIME
    _RUNTIME = {"hub": hub, "server_id": server_id, "credential": credential}
    base = hub.rstrip("/")
    poll_url = base + "/api/agent/poll-jobs"
    result_url = base + "/api/agent/job-result"
    log("job-poll loop started (server_id=%s)" % server_id)
    while True:
        catalog = load_catalog()
        # Report the catalog FINGERPRINT: {count, max_version}. The hub compares both
        # (count catches newly-ADDED actions at the same version; max_version catches
        # version bumps/deactivations). A mismatch -> the hub piggybacks a full delta.
        cat_ver = {
            "count": len(catalog),
            "max_version": max((int(r.get("version", 0)) for r in catalog), default=0),
        }
        # Long-poll is a POST the hub holds open up to ~25s. The credential goes in
        # the BODY (not a URL query string) so it can't leak into access/proxy logs.
        # Reconnect after every response (empty or not) — same loop shape either way.
        poll_body = json.dumps({"server_id": server_id, "credential": credential,
                                "catalog_version": cat_ver}).encode()
        try:
            req = urllib.request.Request(
                poll_url, data=poll_body,
                headers={"Content-Type": "application/json"}, method="POST")
            resp = urllib.request.urlopen(req, timeout=POLL_TIMEOUT)
            code = resp.status
            raw = resp.read().decode()
        except urllib.error.HTTPError as e:
            code = e.code
            raw = e.read().decode()
        except (urllib.error.URLError, OSError):
            # hub unreachable: back off and reconnect (resets the long-poll timer)
            log("job-poll: hub unreachable; retrying in 5s")
            time.sleep(5)
            continue
        if code in (401, 403):
            # The hub no longer accepts this credential: the server was removed from DBOps, or it was re-keyed / revoked and a
            # new install package has not been run here yet. Do NOT hammer the hub; say why (rate-limited) and check back slowly.
            _credential_rejected(code)
            time.sleep(120)
            continue
        try:
            payload = json.loads(raw) if raw else {}
        except Exception:
            payload = {}

        # Refresh the local catalog from any delta the hub sent — this happens on
        # BOTH the idle path (200 with job:null when the agent is stale) and the
        # job path, so newly-seeded actions are picked up even when idle.
        apply_hub_config(payload)
        delta = payload.get("catalog_delta")
        if isinstance(delta, list):
            save_catalog(delta)
            _sig = json.dumps(delta, sort_keys=True, default=str)
            global _LAST_CATALOG_SIG
            if _sig != _LAST_CATALOG_SIG:             # batch 18: log only when the catalog really changed
                _LAST_CATALOG_SIG = _sig
                log("local action catalog refreshed: %d row(s)" % len(delta))

        job = payload.get("job")
        if code == 204 or not job:
            # idle (204, or 200 with no job) — reconnect (loop tops back out immediately)
            continue

        job = job or {}
        # validate + execute (local catalog only), then report
        status, out, err = execute_job(job)
        report = {
            "server_id": server_id,
            "credential": credential,
            "job_id": job.get("id"),
            "status": status,
            "output": out,
            "error": err,
        }
        rc, _ = post_json_url(result_url, report, POLL_TIMEOUT)
        if rc != 200:
            log("job-result not accepted (code=%s) for job %s" % (rc, job.get("id")))
        else:
            log("job %s (%s@%s) -> %s" % (job.get("id"), job.get("action_name"),
                                          job.get("action_version"), status))


import urllib.parse

def main():
    ap = argparse.ArgumentParser(description="DBOps agent (Phase 1 OS + Phase 2 DB telemetry)")
    ap.add_argument("--server", type=int, help="server_id (from the install command)")
    ap.add_argument("--token", help="bootstrap token (from the install command)")
    ap.add_argument("--hub", default=HUB, help="hub base URL (default: %s)" % HUB)
    ap.add_argument("--reenroll", action="store_true",
                    help="ignore a stored credential and enroll again with --server/--token (re-key / regenerated package)")
    ap.add_argument("--verify", action="store_true",
                    help="send ONE real telemetry push with the stored credential; print OK connected / FAIL <reason> (installer)")
    ap.add_argument("--enroll-only", action="store_true",
                    help="enroll (if not yet enrolled) and exit; used by install.sh")
    args = ap.parse_args()

    hub = args.hub
    server_id = args.server or load_server_id()

    # --- enrollment (first run only) ---
    credential = load_credential()
    if args.reenroll and args.server and args.token:
        credential = None          # the hub issues a fresh credential and invalidates the old one
    if credential is None:
        if not (args.server and args.token):
            raise SystemExit("no local credential and no --server/--token provided")
        credential = enroll(hub, server_id, args.token)
    if server_id is None:
        raise SystemExit("server_id unknown")
    if args.enroll_only:
        log("enrolled (server_id=%s); --enroll-only, exiting" % server_id)
        return
    if args.verify:
        code = push(hub, server_id, credential, collect())
        if code == 200:
            print("OK connected (server_id=%s, agent %s)" % (server_id, __version__))
            return
        print("FAIL %s" % {None: "hub unreachable from this host", 401: "credential rejected (revoked or re-keyed) — regenerate the package"}.get(code, "hub answered HTTP %s" % code))
        raise SystemExit(1)

    # Batch 78: the hub address for scripts/dbops_maint.py (planned downtime from a patch script). Not a secret; refreshed every start.
    try:
        _sec().write_atomic(os.path.join(AGENT_HOME, "agent_hub.json"), {"hub": hub, "agent": __version__})
    except Exception as e:
        log("agent_hub.json not written (dbops_maint.py needs --hub): %s" % e)

    # Phase 2: DB telemetry setup (independent of OS telemetry).
    # db_ids empty => pure-OS box, never connect to a DB.
    db_ids = load_expected_db_ids()
    do_db = load_db_credential() is not None      # may become true later via hub-supplied db_targets
    if not os.path.exists(DB_IDS_FILE):
        log("no db_ids file -> pure-OS box; DB telemetry disabled")
    elif not db_ids:
        log("db_ids empty -> pure-OS box; DB telemetry disabled")
    elif load_db_credential() is None:
        log("db_ids set but no local DB credential file -> DB telemetry skipped (OS continues)")
    else:
        log("DB telemetry enabled for database ids %s" % db_ids)

    # Phase 3: start the job-poll loop in its OWN thread, independent of the OS/DB
    # telemetry loops below. A slow/stuck poll can't stall telemetry, and vice versa.
    do_jobs = True  # the channel is always on; a pure-OS box simply gets no jobs
    job_thread = threading.Thread(
        target=job_poll_loop, args=(hub, server_id, credential),
        name="job-poll", daemon=True)
    job_thread.start()

    try:                                              # 1.21.0: every secret file private (tighten or refuse), reported once
        for finding in _sec().audit([CRED_FILE, DB_CRED_FILE, DB_WRITE_CRED_FILE], dirs=[DB_CREDS_DIR]):
            log("secret files: %s" % finding)
    except Exception as e:
        log("secret-file audit skipped: %s" % e)
    log("agent v%s starting: server_id=%s, hub=%s (os every %ds, buffer %d%s, jobs=on; schedule is hub-driven)"
        % (__version__, server_id, hub, SCHED["os"]["interval"], BUFFER_SIZE,
           ", db every %ds" % SCHED["db"]["interval"] if do_db else ""))

    buffer = []  # in-memory ring of last N OS payloads when the hub is down
    last_os = 0.0   # wall time of the last OS push / DB push; intervals come from SCHED (hub-driven)
    last_db = 0.0
    TICK = 2        # scheduler granularity; the actual cadence is the collector's interval
    while True:
        now = time.time()
        sc = SCHED

        # --- OS telemetry (ALWAYS on: it is also the heartbeat), interval from Admin -> Collectors ---
        if due(last_os, sc["os"]["interval"], now):
            last_os = now
            metrics = collect()
            code = push(hub, server_id, credential, metrics)
            if code == 200:
                if buffer:
                    buffer = flush_buffer(hub, server_id, credential, buffer)
            elif code in (401, 403):
                _credential_rejected(code)     # nothing to buffer: the hub will not take it
            else:
                buffer.append(metrics)
                if len(buffer) > BUFFER_SIZE:
                    buffer.pop(0)  # drop oldest when full
                log("hub unreachable (code=%s); buffered %d OS payload(s) in memory" % (code, len(buffer)))

        # --- DB telemetry: its own interval + enable switch; never takes down OS ---
        targets = DB_TARGETS if DB_TARGETS is not None else [{"id": i, "dsn": None} for i in db_ids]
        # A box that started "pure-OS" (no db_ids / no local cred) must still start collecting when the hub
        # later supplies db_targets (a database was added to it after the agent was installed). So the gate is
        # "there IS a target list" (hub-driven), not the frozen startup `do_db` flag.
        if (do_db or DB_TARGETS) and targets and sc["db"]["enabled"] and due(last_db, sc["db"]["interval"], now):
            last_db = now
            try:
                databases = collect_all_db(targets)  # one collect_db() per target, one shared cadence
                watched = []
                try:                                     # Batch 78: alert-log watch (ORA- events, how it went down) — never breaks telemetry
                    import _alertwatch
                    watched = _alertwatch.annotate(databases, targets)
                except Exception as e:
                    log("alert-log watch skipped this cycle: %s" % e)
                if databases:
                    db_code = push_db(hub, server_id, credential, databases)
                    if db_code == 200 and watched:
                        _alertwatch.ack(watched)          # only now: a refused push keeps them for the next one
                    if db_code != 200:
                        log("db-telemetry rejected/unreachable (code=%s) this cycle" % db_code)
            except Exception as e:
                # connect/collect failed for all targets: log and CONTINUE — OS telemetry keeps working.
                # DB payloads are NOT buffered (current-state snapshot: only the latest matters).
                log("db telemetry skipped this cycle: %s" % e)

        time.sleep(TICK)


if __name__ == "__main__":
    main()
