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

__version__ = "1.22.0"   # 42: Phase C2 rotate_db_credential, retire_legacy_accounts, password age in the account report

_LAST_CATALOG_SIG = None

HUB = os.environ.get("DBOPS_HUB", "http://127.0.0.1:8091")
CRED_FILE = os.environ.get("DBOPS_CRED_FILE", os.path.join(os.path.dirname(os.path.abspath(__file__)), "agent_credential"))
SERVER_ID_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "agent_server_id")
# Phase 2: LOCAL DB monitoring credential — a SEPARATE file from the hub credential.
# Plain password file (architecture doc §4.2: in-place plain password, owned by oracle,
# chmod 600, no wallet). Read ONCE at startup, used locally only, NEVER sent to the
# hub / logged / put in any payload. Format: one JSON object:
#   {"user": "DBOPS_RO", "password": "ro_temp_1", "connect_string": "localhost:1521/dbops"}
DB_CRED_FILE = os.environ.get("DBOPS_DB_CRED_FILE", os.path.join(os.path.dirname(os.path.abspath(__file__)), "db_credential.json"))
# Phase 4: SEPARATE write-capable DB credential (principle #1 — read and write
# always use distinct credentials). kill_session.py reads this. NEVER reuse
# DB_CRED_FILE for write actions.
DB_WRITE_CRED_FILE = os.environ.get("DBOPS_DB_WRITE_CRED_FILE", os.path.join(os.path.dirname(os.path.abspath(__file__)), "db_write_credential.json"))
# Flag: which databases (by REG_DATABASES id) are expected on this host. If empty
# ("0" or unset), the agent treats this as a pure-OS box and never opens a DB
# connection. Set at install time for DB hosts.
DB_IDS_FILE = os.environ.get("DBOPS_DB_IDS_FILE", os.path.join(os.path.dirname(os.path.abspath(__file__)), "db_ids.txt"))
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
DB_CREDS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "db_creds")   # <SID>.json, written by provision_database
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
                clean.append({"id": int(t.get("id")), "dsn": (t.get("dsn") or None),
                              "sid": sid if isinstance(sid, str) and re.fullmatch(r"[A-Za-z0-9_+#.$\-]{1,64}", sid) and sid not in (".", "..") else None})
            except Exception:
                continue
        DB_TARGETS = clean


def due(last, interval, now):
    """True when `interval` seconds have passed since `last` (monotonic-ish wall time)."""
    return (now - last) >= interval
DB_CONNECT_TIMEOUT = 8
# Phase 3: job-poll/write-action channel.
# Local action catalog file (JSON): the set of ACT_CATALOG rows this agent is
# synced to. Starts empty; refreshed from the catalog_delta on poll responses.
CATALOG_FILE = os.environ.get("DBOPS_CATALOG_FILE", os.path.join(os.path.dirname(os.path.abspath(__file__)), "action_catalog.json"))
# Base dir holding the action scripts the catalog's script_ref points at (resolved
# locally; the agent only ever runs scripts in this dir by the exact name it has
# locally synced — never an arbitrary path).
SCRIPTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "scripts")
POLL_TIMEOUT = 35        # HTTP read timeout for a long-poll (hub holds up to 25s; +margin)
JOB_RUN_TIMEOUT = 60     # per-job execution timeout (subprocess)
# Onboarding actions legitimately take longer (sqlplus / CREATE USER / CONTAINER=ALL grants across PDBs).
# The hub's own TIMED_OUT sweep (JOB_TIMEOUT_S) is larger than every value here.
ACTION_TIMEOUTS = {"detect_database": 90, "provision_database": 170, "deprovision_database": 170, "startup_database": 200,
                   "migrate_db_accounts": 230, "rotate_db_credential": 150, "retire_legacy_accounts": 120,
                   "purge_archivelogs": 230, "add_redo_group": 150, "add_redo_member": 150, "drop_redo_group": 150}


def _sec():
    """scripts/_secfile.py (1.21.0): the one reader/writer of secret files (owner + 0600/0700 enforced, atomic writes)."""
    if SCRIPTS_DIR not in sys.path:
        sys.path.insert(0, SCRIPTS_DIR)
    import _secfile
    return _secfile


def log(msg):
    sys.stdout.write("[dbops_agent] %s\n" % msg)
    sys.stdout.flush()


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


def read_meminfo():
    info = {}
    try:
        with open("/proc/meminfo") as f:
            for line in f:
                k, v = line.split(":", 1)
                info[k.strip()] = int(v.strip().split()[0])  # kB
    except Exception:
        pass
    return info


def cpu_times():
    try:
        with open("/proc/stat") as f:
            parts = f.readline().split()[1:]
        vals = list(map(int, parts))
        idle = vals[3] + (vals[4] if len(vals) > 4 else 0)
        return idle, sum(vals)
    except Exception:
        return 0, 0


_FS_REAL = {"ext2", "ext3", "ext4", "xfs", "btrfs", "zfs", "nfs", "nfs4", "cifs", "smb3", "vfat", "exfat", "fuseblk",
            "f2fs", "jfs", "reiserfs", "ntfs", "ocfs2", "gfs2", "lustre", "gpfs", "acfs", "afs"}
_FS_SKIP_PREFIX = ("/run/", "/snap/", "/var/lib/docker/", "/var/lib/containers/", "/var/lib/kubelet/", "/proc", "/sys", "/dev/")
MAX_FILESYSTEMS = 64


def _unescape_mount(s):
    """/proc/mounts octal-escapes spaces and tabs (\\040, \\011)."""
    return re.sub(r"\\([0-7]{3})", lambda m: chr(int(m.group(1), 8)), s)


def list_filesystems():
    """EVERY real partition on this host: [{mount, device, fstype, size_gb, used_gb, pct}].
    Pseudo filesystems (tmpfs, proc, cgroup, overlay, ...) are skipped; bind mounts / btrfs subvolumes of the
    same device are collapsed to the shortest mount path. statvfs can hang on a dead NFS mount, so each mount is
    probed in a daemon thread with a hard deadline (a hung mount is simply left out this cycle)."""
    mounts = []
    try:
        with open("/proc/mounts") as f:
            for ln in f:
                p = ln.split()
                if len(p) < 3:
                    continue
                dev, mnt, fst = _unescape_mount(p[0]), _unescape_mount(p[1]), p[2]
                if fst not in _FS_REAL or any(mnt.startswith(x) for x in _FS_SKIP_PREFIX):
                    continue
                mounts.append((dev, mnt, fst))
    except Exception:
        return []
    best = {}
    for dev, mnt, fst in mounts:                       # collapse bind mounts: one row per device, shortest path
        key = dev if dev.startswith("/dev/") or ":" in dev else dev + "|" + mnt
        if key not in best or len(mnt) < len(best[key][1]):
            best[key] = (dev, mnt, fst)
    picked = sorted(best.values(), key=lambda x: x[1])[:MAX_FILESYSTEMS]
    results = {}

    def probe(m):
        try:
            u = shutil.disk_usage(m)
            results[m] = u
        except Exception:
            pass

    threads = []
    for _dev, mnt, _fst in picked:
        t = threading.Thread(target=probe, args=(mnt,), daemon=True)
        t.start()
        threads.append(t)
    deadline = time.time() + 6.0
    for t in threads:
        t.join(max(0.0, deadline - time.time()))
    out = []
    gb = 1024.0 ** 3
    for dev, mnt, fst in picked:
        u = results.get(mnt)
        if not u or not u.total:
            continue
        out.append({"mount": mnt, "device": dev, "fstype": fst,
                    "size_gb": round(u.total / gb, 2), "used_gb": round(u.used / gb, 2),
                    "pct": round(100.0 * u.used / u.total, 1)})
    return out


def collect():
    """Read local OS metrics; returns a payload dict (no credential included)."""
    idle1, total1 = cpu_times()
    time.sleep(0.5)
    idle2, total2 = cpu_times()
    dt = total2 - total1
    di = idle2 - idle1
    cpu_pct = round(100.0 * (1 - di / dt), 1) if dt > 0 else 0.0

    mem = read_meminfo()
    total = mem.get("MemTotal", 0)
    avail = mem.get("MemAvailable", mem.get("MemFree", 0))
    used = total - avail
    mem_used_pct = round(100.0 * used / total, 1) if total else 0.0
    mem_used_gb = round(used / 1024 / 1024, 1)
    mem_total_gb = round(total / 1024 / 1024, 1)

    load = [0.0, 0.0, 0.0]
    try:
        with open("/proc/loadavg") as f:
            load = [float(x) for x in f.read().split()[:3]]
    except Exception:
        pass

    def disk_pct(mnt):
        if not os.path.exists(mnt):
            return None
        try:
            u = shutil.disk_usage(mnt)
            return round(100.0 * u.used / u.total, 1) if u.total else None
        except Exception:
            return None

    up = 0.0
    try:
        with open("/proc/uptime") as f:
            up = float(f.read().split()[0])
    except Exception:
        pass
    du, rem = divmod(int(up), 86400)
    dh, _ = divmod(rem, 3600)

    fsl = list_filesystems()
    by_mnt = dict((f["mount"], f["pct"]) for f in fsl)
    # ONE source for disk facts: the root/u01 figures the older UI/alerts read come from the same list
    # (fallback to the direct probe only for a path that is not its own mount, e.g. /u01 on the root fs)
    root_pct = by_mnt.get("/", disk_pct("/"))
    u01_pct = by_mnt.get("/u01", disk_pct("/u01"))

    return {
        "cpu_pct": cpu_pct,
        "mem_used_pct": mem_used_pct,
        "mem_used_gb": mem_used_gb,
        "mem_total_gb": mem_total_gb,
        "uptime": "%dd %dh" % (du, dh),          # spec: "<N>d <N>h"
        "disk_root_pct": root_pct,
        "disk_u01_pct": u01_pct,                  # None if no /u01
        "filesystems": fsl,                       # batch 18: every real partition
        "load_1": load[0],
        "load_5": load[1],
        "load_15": load[2],
    }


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
AGENT_HOME = os.path.dirname(os.path.abspath(__file__))
_HOST_LAST = [0.0]
HOST_INFO_EVERY_S = 600


def _os_pretty():
    try:
        with open("/etc/os-release") as f:
            for ln in f:
                if ln.startswith("PRETTY_NAME="):
                    return ln.split("=", 1)[1].strip().strip('"')[:250]
    except Exception:
        pass
    try:
        import platform
        return platform.platform()[:250]
    except Exception:
        return None


def _ip_towards(hub):
    """The local address the OS would use to reach the hub (what the hub sees us as), without sending a packet."""
    try:
        u = urllib.parse.urlparse(hub)
        host = u.hostname or "127.0.0.1"
        port = u.port or (443 if u.scheme == "https" else 80)
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect((host, port))
            return s.getsockname()[0]
        finally:
            s.close()
    except Exception:
        return None


def host_facts(hub):
    """What this box knows about itself. install_dir is the REAL directory the running agent lives in (baked at
    install time — the agent never re-resolves it); tier comes from the file the installer wrote next to it."""
    tier = None
    try:
        with open(os.path.join(AGENT_HOME, "persistence_tier")) as f:
            tier = f.read().strip() or None
    except Exception:
        pass
    return {"hostname": socket.gethostname()[:250], "ip": _ip_towards(hub), "os": _os_pretty(),
            "install_dir": AGENT_HOME, "tier": tier, "python": "%d.%d.%d" % sys.version_info[:3]}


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



# ===========================================================================
# Phase 2 — DB-level telemetry (local database only)
# ===========================================================================
def load_db_credential():
    """Read the LOCAL DB monitoring credential (separate from the hub credential).
    Returns a dict {user, password, connect_string} or None if the file is missing
    or unreadable. Read once at startup; the value never leaves this process."""
    if not os.path.exists(DB_CRED_FILE):
        return None
    try:
        cfg = _sec().read_json(DB_CRED_FILE)            # 1.21.0: refused (None) when it cannot be made private
        if not cfg.get("user") or not cfg.get("password"):
            return None
        return cfg
    except Exception as e:
        log("db credential file not used: %s" % e)
        return None


def load_expected_db_ids():
    """Return the list of REG_DATABASES ids expected on this host (from the
    install-time config). Empty list => pure-OS box, never connect to a DB."""
    if not os.path.exists(DB_IDS_FILE):
        return []
    try:
        with open(DB_IDS_FILE) as f:
            txt = f.read().strip()
        if not txt or txt == "0":
            return []
        return [int(x) for x in txt.replace(",", " ").split()]
    except Exception as e:
        log("db ids file unreadable: %s" % e)
        return []


def _r1(v):
    return None if v is None else round(v, 1)


def _per_db_ro(sid):
    """(user, password, connect_string|None) from db_creds/<SID>.json, or None -> use the per-box credential."""
    if not sid:
        return None
    try:
        d = _sec().read_json(os.path.join(DB_CREDS_DIR, sid + ".json"))   # 1.21.0: owner + 0600 (and db_creds/ 0700)
        ro = d.get("ro")
        if ro and ro.get("user") and ro.get("password"):
            return ro["user"], ro["password"], d.get("connect_string")
    except Exception:
        pass
    return None


def _local_dsn_ok(dsn):
    """A registry-supplied connect string is only honoured for THIS host (never ship the monitoring
    password to another machine because of a registry edit)."""
    import re
    import socket
    m = re.fullmatch(r"([A-Za-z0-9_.\-]+):(\d{1,5})/([A-Za-z0-9_.$#\-]+)", dsn or "")
    if not m:
        return False
    local = {"localhost", "127.0.0.1", socket.gethostname().lower(), socket.getfqdn().lower()}
    try:
        local.add(socket.gethostbyname(socket.gethostname()))
    except Exception:
        pass
    try:                                   # the per-box credential's connect string always points at THIS machine
        cs = (load_db_credential() or {}).get("connect_string", "")
        local.add(re.match(r"^([^:/]+)", cs).group(1).lower())
    except Exception:
        pass
    return m.group(1).lower() in local


def _pmon_running(sid):
    """True/False if an `ora_pmon_<SID>` process exists on this host (cheap /proc scan, no subprocess);
    None when we cannot tell (no SID, or /proc unreadable). Used to tell 'instance down' from 'listener down'."""
    if not sid:
        return None
    want = ("ora_pmon_" + sid).lower()
    try:
        for pid in os.listdir("/proc"):
            if not pid.isdigit():
                continue
            try:
                with open("/proc/%s/cmdline" % pid, "rb") as f:
                    cmd = f.read().replace(b"\0", b" ").decode(errors="replace").strip().lower()
            except Exception:
                continue
            if cmd == want or cmd.endswith("/" + want):
                return True
        return False
    except Exception:
        return None


def classify_connect_error(err, sid=None):
    """Turn a failed monitoring connect into a DB state the dashboard can show.
    Returns (instance_status, listener_status, db_status, human_reason). Never raises."""
    msg = str(err or "")
    first = (msg.strip().splitlines() or [""])[0][:300]
    pmon = _pmon_running(sid)
    if any(c in msg for c in ("ORA-01034", "ORA-27101")):
        return "DOWN", "UNKNOWN", "CRIT", "Instance is not running (%s)" % first
    if "ORA-01033" in msg or "ORA-01089" in msg:
        return "STARTING", "UNKNOWN", "WARN", "Instance is starting up or shutting down (%s)" % first
    if any(c in msg for c in ("ORA-01017", "ORA-28000", "ORA-28001", "ORA-28002")):
        return "UNKNOWN", "OK", "WARN", "Monitoring account cannot log in — password wrong, locked or expired (%s)" % first
    refused = "ORA-12541" in msg or "Connection refused" in msg or "DPY-6005" in msg
    if refused:
        if pmon is False:
            return "DOWN", "DOWN", "CRIT", "Instance process is not running and the listener is not answering"
        return "UNREACHABLE", "DOWN", "CRIT", "Listener is not answering (%s)" % first
    if any(c in msg for c in ("ORA-12514", "ORA-12505", "ORA-12528")):
        if pmon is False:
            return "DOWN", "OK", "CRIT", "Instance process is not running (listener is up, service not registered)"
        return "UNREACHABLE", "OK", "CRIT", "Listener does not know the service — instance is down, mounting, or not registered (%s)" % first
    if pmon is False:
        return "DOWN", "UNKNOWN", "CRIT", "Instance process is not running (%s)" % first
    return "UNREACHABLE", "UNKNOWN", "CRIT", first or "connect failed"



# ---- PDB inventory via the LOCAL sysdba (bequeath) path ---------------------------------------------------
# On Oracle 26ai a non-SYS user (even the common monitoring user) sees ZERO rows in V$PDBS / CDB_PDBS, so the
# monitoring connection cannot discover pluggable databases. The agent runs as the `oracle` OS user and
# `sqlplus / as sysdba` can always see them — that is the ONE discovery source for PDBs. Everything downstream
# (tree, counts, headers, PDBs tab, alerts) is fed from this single list. Cached briefly: it spawns sqlplus.
_PDB_CACHE = {}
PDB_TTL_S = 40

def sysdba_pdb_inventory(sid, force=False):
    """-> (list_of_pdb_dicts | None, note). None means 'could not read' (caller keeps the previous knowledge)."""
    now = time.time()
    c = _PDB_CACHE.get(sid)
    if c and not force and now - c[0] < PDB_TTL_S:
        return c[1], c[2]
    try:
        if SCRIPTS_DIR not in sys.path:
            sys.path.insert(0, SCRIPTS_DIR)
        import _orasys
        env, _src = _orasys.load_env(sid)
        base = ("SELECT '@@P|'||name||'|'||con_id||'|'||open_mode||'|'||restricted||'|'||"
                "NVL(TO_CHAR(open_time,'YYYY-MM-DD HH24:MI:SS'),'')||'|'||ROUND(total_size/1073741824,2)||'|'||%s FROM v$pdbs ORDER BY con_id;\n")
        # R10: guard the bequeath — read v$instance.name in the same call and reject if the connection
        # resolved to a DIFFERENT instance (oratab miss / ORACLE_SID fallback / wrong env). Without this,
        # the box's primary SID's PDBs were silently stamped onto the requested db_id.
        out = _orasys.run_sqlplus(env, _orasys.PRELUDE + "SELECT '@@I|'||name FROM v$instance;\n" + base % "NVL(recovery_status,'')" + "EXIT\n", timeout=40)
        if "ORA-00904" in out:       # release without RECOVERY_STATUS
            out = _orasys.run_sqlplus(env, _orasys.PRELUDE + "SELECT '@@I|'||name FROM v$instance;\n" + base % "''" + "EXIT\n", timeout=40)
        inst_name = None
        for _ln in out.splitlines():
            if _ln.startswith("@@I|"):
                inst_name = _ln[4:].strip(); break
        if inst_name and inst_name.lower() != sid.lower():
            note = "instance guard: connected to %s, not %s — PDBs not trusted" % (inst_name, sid)
            _PDB_CACHE[sid] = (time.time(), None, note)
            return None, note
        pdbs = []
        for ln in out.splitlines():
            if not ln.startswith("@@P|"):
                continue
            f = ln.split("|")
            if len(f) < 7:
                continue
            try:
                size = float(f[6]) if f[6].strip() else None
            except ValueError:
                size = None
            pdbs.append({"name": f[1].strip(), "con_id": int(f[2]), "open_mode": f[3].strip(), "restricted": f[4].strip(),
                         "open_since": f[5].strip() or None, "size_gb": size,
                         "recovery_status": (f[7].strip() if len(f) > 7 and f[7].strip() else None),
                         "is_seed": f[1].strip() == "PDB$SEED"})
        if not pdbs and re.search(r"ORA-\d{5}", out):
            note = "sysdba PDB read failed: " + re.search(r"(ORA-\d{5}[^\n]*)", out).group(1)[:140]
            _PDB_CACHE[sid] = (now, None, note)
            return None, note
        _PDB_CACHE[sid] = (now, pdbs, None)
        return pdbs, None
    except Exception as e:
        note = "sysdba PDB read unavailable: %s" % (str(e).splitlines() or [""])[0][:140]
        _PDB_CACHE[sid] = (now, None, note)
        return None, note


# ---- 26c: a MOUNTED physical standby is a healthy, expected state — not a failed connect --------------------------------
# The monitoring account cannot log in to a database that is only MOUNTED (ORA-12528 / ORA-01033), which used to paint a recovering standby
# CRIT/UNREACHABLE. The local sysdba (bequeath) CAN read the fixed views, so when the normal connect fails we ask THAT before classifying.
# Only PHYSICAL STANDBY + MOUNTED is treated as healthy; any other role/state keeps the existing classification (a mounted PRIMARY is not "fine").
def sysdba_standby_probe(sid):
    """-> dict(instance_status, role, open_mode, startup_time, uptime_h, db_unique_name, host_name, log_mode, version) | None. Never raises."""
    if not sid:
        return None
    try:
        if SCRIPTS_DIR not in sys.path:
            sys.path.insert(0, SCRIPTS_DIR)
        import _orasys
        env, _src = _orasys.load_env(sid)
        out = _orasys.run_sqlplus(env, _orasys.PRELUDE + (
            "SELECT '@@S|'||i.instance_name||'|'||i.status||'|'||d.database_role||'|'||d.open_mode||'|'||"
            "NVL(TO_CHAR(i.startup_time,'YYYY-MM-DD HH24:MI:SS'),'')||'|'||TRUNC((SYSDATE-i.startup_time)*24)||'|'||"
            "d.db_unique_name||'|'||i.host_name||'|'||d.log_mode||'|'||i.version FROM v$instance i, v$database d;\nEXIT\n"), timeout=30)
        for ln in out.splitlines():
            if ln.startswith("@@S|"):
                f = (ln.split("|") + [""] * 11)[1:11]
                if f[0].strip().lower() != str(sid).lower():           # same guard as the PDB inventory: never trust a different instance
                    return None
                return {"instance_status": f[1].strip(), "role": f[2].strip(), "open_mode": f[3].strip(), "startup_time": f[4].strip() or None,
                        "uptime_h": int(f[5]) if f[5].strip().isdigit() else None, "db_unique_name": f[6].strip() or None,
                        "host_name": f[7].strip() or None, "log_mode": f[8].strip() or None, "version": f[9].strip() or None}
    except Exception:
        return None
    return None


def mounted_standby_record(did, probe, connect_error):
    """The uniform record for a physical standby that is MOUNTED (recovering): OK, with a note saying why the dashboard has only fixed-view data."""
    why = ("Standby MOUNTED (recovering): the monitoring account cannot log in to a mounted database, so facts are read locally from the fixed views. "
           "Normal and expected for a physical standby — do NOT open it read-write.")
    return {"database_id": did, "status": "OK", "instance_status": probe["instance_status"], "open_mode": probe["open_mode"], "listener_status": "UNKNOWN",
            "uptime": _fmt_uptime(probe["uptime_h"]) if probe.get("uptime_h") is not None else None, "startup_time": probe.get("startup_time"),
            "role": probe["role"], "db_unique_name": probe.get("db_unique_name"), "host_name": probe.get("host_name"), "log_mode": probe.get("log_mode"),
            "version": probe.get("version"), "dg_configured": True, "standby_mounted": True, "tablespaces": [], "pdbs": None, "notes": [why]}


def _fmt_uptime(hours):
    h = int(hours or 0)
    return "%dd %dh" % (h // 24, h % 24)


_ACCT_LAST = {}          # database id -> time the DBOps accounts were last reported (hourly is enough: expiry moves in days)


def _dbops_accounts(cur, did, me):
    """1.21.0: state of every DBOps account in this database (new MON/OPS and legacy RO/WR names, fixed list from
    _accounts.py): status, profile, created, password expiry, lock date. No secrets. Reported at most hourly per
    database; None = not due this cycle (the hub then keeps the last report). A failed read returns None too."""
    now = time.time()
    if now - _ACCT_LAST.get(did, 0) < 3600:
        return None
    try:
        if SCRIPTS_DIR not in sys.path:
            sys.path.insert(0, SCRIPTS_DIR)
        import _accounts
        names = ",".join("'%s'" % n for n in _accounts.ALL_USERS)        # fixed constants, never input
        rows = cur.execute(
            "SELECT username, account_status, profile, TO_CHAR(created, 'YYYY-MM-DD HH24:MI:SS'), "
            "TO_CHAR(expiry_date, 'YYYY-MM-DD HH24:MI:SS'), TO_CHAR(lock_date, 'YYYY-MM-DD HH24:MI:SS') "
            "FROM dba_users WHERE username IN (%s) ORDER BY username" % names).fetchall()
    except Exception as e:
        log("database id %s: DBOps account check skipped: %s" % (did, (str(e).splitlines() or [""])[0][:160]))
        return None
    _ACCT_LAST[did] = now
    out = []
    for r in rows:
        kind, legacy = _accounts.kind_of(r[0])
        out.append({"username": r[0], "account_status": r[1], "profile": r[2], "created": r[3], "expiry_date": r[4],
                    "lock_date": r[5], "kind": kind, "legacy": legacy, "in_use": (me or "").upper() == r[0]})
    return out


def _annotate_accounts(accounts, sid):
    """1.22.0: mark the accounts this server's db_creds/<SID>.json holds as in use (MON and OPS), with the time their
    password was last set by DBOps (set_at; no secrets). The hub derives the next rotation date from it."""
    if not accounts or not sid:
        return accounts
    try:
        doc = _sec().read_json(os.path.join(DB_CREDS_DIR, sid + ".json"))
    except Exception:
        return accounts
    held = {}
    for k in ("ro", "wr"):
        slot = doc.get(k) or {}
        if slot.get("user"):
            held[str(slot["user"]).upper()] = slot.get("set_at")
    for a in accounts:
        u = str(a.get("username") or "").upper()
        if u in held:
            a["in_use"] = True
            a["pw_set_at"] = held[u]
    return accounts


def _collect_one(conn, did):
    """Collect identity + instance status + CDB/PDB inventory + per-tablespace metrics from ONE open
    connection for REG_DATABASES id `did`. Read-only (monitoring account). Closes the connection.
    Every optional block (PDBs, sizes, free space) degrades on its own: a missing grant never loses the
    whole record, it just leaves that field null (and is reported in `notes`)."""
    notes = []
    try:
        cur = conn.cursor()

        def one(sql, default=None):
            try:
                return cur.execute(sql).fetchone()
            except Exception as e:
                notes.append("%s: %s" % (sql.split(" from ")[-1].split()[0], str(e).splitlines()[0][:120]))
                return default

        # 26c: is Data Guard configured here? (standby role, or an active STANDBY destination). None = cannot tell (no grant) -> the UI keeps the tab.
        dg_configured = None
        try:
            _r = cur.execute("select (select count(*) from v$archive_dest where target = 'STANDBY' and status <> 'INACTIVE'), database_role from v$database").fetchone()
            dg_configured = bool(_r and (int(_r[0] or 0) > 0 or "STANDBY" in str(_r[1] or "").upper()))
        except Exception:
            dg_configured = None

        # --- identity / state (V$DATABASE + V$INSTANCE are always granted) ---
        vdb = cur.execute("select name, open_mode, log_mode, database_role, cdb, dbid, db_unique_name from v$database").fetchone()
        inst = cur.execute("select status, database_status, instance_name, version, startup_time, "
                           "trunc((sysdate-startup_time)*24), host_name from v$instance").fetchone()
        try:
            ver = cur.execute("select version_full from v$instance").fetchone()
            version = (ver[0] if ver and ver[0] else inst[3])
        except Exception:
            version = inst[3]
        instance_status = inst[0] if inst else "UNKNOWN"
        open_mode = vdb[1] if vdb else "UNKNOWN"
        cdb_arch = bool(vdb and str(vdb[4]).upper() == "YES")
        cr = one("select sys_context('USERENV','CON_ID') from dual")
        try:
            con_id = int(cr[0]) if cr and cr[0] is not None else 0
        except (TypeError, ValueError):
            con_id = 0
        # NONCDB: plain database.  CDB: connected to CDB$ROOT.  PDB: connected to a pluggable database (its own facts only).
        container = "NONCDB" if not cdb_arch else ("CDB" if con_id in (0, 1) else "PDB")
        is_cdb = container == "CDB"

        # --- total size: datafiles + tempfiles + online redo (CDB-wide when V$ views are visible) ---
        size_gb = None
        r = one("select (select nvl(sum(bytes),0) from v$datafile) + (select nvl(sum(bytes),0) from v$tempfile) + "
                "(select nvl(sum(bytes*members),0) from v$log) from dual")
        if r and r[0] is not None:
            size_gb = round(float(r[0]) / 1024 / 1024 / 1024, 2)

        # --- container kind: the PDB list is NOT read here. On 26ai the monitoring user is blind to V$PDBS, and a
        #     second (RO) feed for the same fact would disagree with the sysdba one. collect_db() owns it (CDB branch).
        pdbs = []

        # --- tablespaces: REAL fullness = (allocated - free) / max-extendable, from DBA_FREE_SPACE ---
        # per file the ceiling is MAXBYTES when autoextensible else BYTES; used = allocated - free.
        ts_rows = []
        mode = "skipped"
        if not str(open_mode or "").upper().startswith("READ"):
            notes.append("database is %s — tablespace data not readable" % (open_mode or instance_status))
        else:
          try:
            ts_rows = cur.execute("""
                select df.tablespace_name,
                       df.alloc_b, nvl(fs.free_b,0), df.max_b, df.n_yes, df.n_all
                from (select tablespace_name, sum(bytes) alloc_b,
                             sum(case when autoextensible='YES' then greatest(maxbytes,bytes) else bytes end) max_b,
                             sum(case when autoextensible='YES' then 1 else 0 end) n_yes, count(*) n_all
                      from dba_data_files group by tablespace_name) df
                left join (select tablespace_name, sum(bytes) free_b from dba_free_space group by tablespace_name) fs
                       on fs.tablespace_name = df.tablespace_name
                where df.tablespace_name in (select tablespace_name from dba_tablespaces where contents='PERMANENT')
                order by 1""").fetchall()
            mode = "free_space"
          except Exception as e:
            notes.append("DBA_FREE_SPACE not readable (grant SELECT ON SYS.DBA_FREE_SPACE): %s" % str(e).splitlines()[0][:100])
            mode = "datafile_only"
            ts_rows = [(a, b, 0, c, d, e2) for (a, b, c, d, e2) in cur.execute(
                "select tablespace_name, sum(bytes), sum(case when autoextensible='YES' then greatest(maxbytes,bytes) else bytes end), "
                "sum(case when autoextensible='YES' then 1 else 0 end), count(*) from dba_data_files "
                "where tablespace_name in (select tablespace_name from dba_tablespaces where contents='PERMANENT') "
                "group by tablespace_name").fetchall()]

        tablespaces, worst = [], 0.0
        for (tname, alloc_b, free_b, max_b, n_yes, n_all) in ts_rows:
            alloc_b, free_b, max_b = float(alloc_b or 0), float(free_b or 0), float(max_b or 0)
            used_b = max(alloc_b - free_b, 0.0)
            ceiling = max_b if max_b > 0 else alloc_b
            upct = round(used_b / ceiling * 100, 1) if ceiling > 0 else None
            if mode != "free_space":
                upct = None          # without free-space data a percentage would be fiction — send null, not a guess
            if upct is not None and upct > worst:
                worst = upct
            tablespaces.append({
                "name": tname, "used_pct": upct,
                "free_gb": round(max(ceiling - used_b, 0) / 1024 ** 3, 1) if mode == "free_space" else None,
                "total_gb": round(ceiling / 1024 ** 3, 1),
                "used_mb": round(used_b / 1024 ** 2, 1) if mode == "free_space" else None,
                "size_mb": round(alloc_b / 1024 ** 2, 1),
                "autoextend": "YES" if n_yes == n_all else ("NO" if not n_yes else "MIXED"),
            })

        # --- archivelog / FRA / redo health (batch 21): ONE shared definition (scripts/_archstat.py), also used by the
        #     Archivelog tab. Instance-level, so not for a PDB connection. Unreadable => None (+ a note), never a guess.
        archive = None
        if container != "PDB":
            try:
                if SCRIPTS_DIR not in sys.path:
                    sys.path.insert(0, SCRIPTS_DIR)
                import _archstat
                archive = _archstat.summary(cur, (vdb[2] if vdb else None) == "ARCHIVELOG")
                a_notes = archive.pop("notes", [])
                if not any(archive.get(k) is not None for k in ("fra", "inventory", "redo")):
                    archive = None            # completely blind (e.g. ATP, or no grants): no data, and no noise in the status text
                else:
                    for n in a_notes[:2]:
                        notes.append("archive: " + n)
            except Exception as e:
                notes.append("archive: %s" % str(e).splitlines()[0][:120])

        # --- RMAN backup health (batch 22): ONE shared definition (scripts/_backupstat.py), also used by the Backups tab.
        backup = None
        if container != "PDB":
            try:
                if SCRIPTS_DIR not in sys.path:
                    sys.path.insert(0, SCRIPTS_DIR)
                import _backupstat
                backup = _backupstat.collect(cur)
            except Exception as e:
                if "ORA-00942" not in str(e):          # a missing view/grant (or ATP) is silent; anything else is worth a note
                    notes.append("backup: %s" % str(e).splitlines()[0][:120])

        role_u = str(vdb[3] if vdb else "").upper()
        if instance_status == "MOUNTED" and "STANDBY" in role_u:
            db_status = "OK"                      # a mounted physical standby is its normal state, not a fault
        elif instance_status != "OPEN":
            db_status = "CRIT"
        elif worst >= 95:
            db_status = "CRIT"
        elif worst >= 85:
            db_status = "WARN"
        else:
            db_status = "OK"
        if archive is not None and db_status != "CRIT" and instance_status == "OPEN":
            try:
                db_status = _archstat.fold_status(db_status, archive)    # a FRA about to stall archiving colours the dot
            except Exception:
                pass

        accounts = _dbops_accounts(cur, did, getattr(conn, "username", None))
        return {
            "database_id": did, "status": db_status, "archive": archive, "backup": backup,
            "dbops_accounts": accounts,
            "instance_status": instance_status, "open_mode": open_mode,
            "listener_status": "OK",                       # we just connected through it
            "uptime": _fmt_uptime(inst[5]) if inst else None,
            "startup_time": inst[4].strftime("%Y-%m-%d %H:%M:%S") if inst and inst[4] else None,
            "dg_configured": dg_configured, "log_mode": vdb[2] if vdb else None, "role": vdb[3] if vdb else None,
            "version": version, "cdb": is_cdb, "container": container, "db_unique_name": vdb[6] if vdb else None,
            "host_name": inst[6] if inst else None, "size_gb": size_gb,
            "pdbs": pdbs, "tablespaces": tablespaces,
            "notes": notes[:6],
        }
    finally:
        conn.close()


def _service_from_dsn(dsn):
    m = re.fullmatch(r"(?://)?[A-Za-z0-9_.\-]+(?::\d{1,5})?/([A-Za-z0-9_.$#\-]+)", str(dsn or "").strip())
    return m.group(1) if m else None


def resolve_sid(sid, dsn):
    """The CDB's SID for the local bequeath read. Registry value wins (the hub already sends it); when it is empty the
    agent derives it from the connect string's SERVICE matched against THIS host's oratab (case-insensitive, domain
    suffix ignored). Only a real oratab entry is ever returned — never a guess.  -> (sid | None, how)."""
    if sid:
        return sid, "registry"
    svc = _service_from_dsn(dsn)
    if not svc:
        return None, "no connect-string service to derive a SID from"
    try:
        if SCRIPTS_DIR not in sys.path:
            sys.path.insert(0, SCRIPTS_DIR)
        import _orasys
        known = _orasys.oratab_sids()
    except Exception:
        return None, "oratab not readable on this host"
    for cand in (svc, svc.split(".")[0]):
        for k in known:
            if k.lower() == cand.lower():
                return k, "derived from oratab (service %s)" % svc
    return None, "service %s matches no oratab entry" % svc


def collect_db(target, db_cred=None):
    """ONE collector, ONE uniform record, for ONE target (REG_DATABASES id). The type only switches which fields are
    filled:  CDB -> identity/ts + PDB list (local sysdba bequeath, the only path that can see PDBs on 26ai);
             NON-CDB and PDB targets -> identity/ts, pdbs = [] and NO bequeath at all.
    Never raises: an unreachable database is REPORTED (status CRIT, instance_status DOWN/...), not skipped.
    target = {"id", "dsn" (None = the per-box connect string), "sid"}."""
    import oracledb  # imported here so a missing module can't break OS telemetry
    db_cred = db_cred or load_db_credential()
    did, dsn, sid = target["id"], target.get("dsn"), target.get("sid")
    per = _per_db_ro(sid)      # this database's OWN read-only account when DBOps provisioned one
    # A credential is either this database's provisioned per-DB account OR the box-level credential.
    # A box installed "pure-OS" that later had a database added via DBOps has the per-DB cred but NO box
    # level db_credential.json - that must still collect, so only error when BOTH are missing.
    if db_cred is None and per is None:
        # 26c: a provisioning gap is REPORTED (config card in the UI), never a crash. A MOUNTED physical standby needs no credential to be seen as healthy.
        pr = sysdba_standby_probe(sid)
        if pr and "PHYSICAL STANDBY" in pr["role"].upper() and pr["open_mode"].upper() == "MOUNTED":
            return mounted_standby_record(did, pr, None)
        return {"database_id": did, "status": "WARN", "instance_status": "UNKNOWN", "open_mode": None, "listener_status": "UNKNOWN", "uptime": None,
                "tablespaces": [], "pdbs": None,
                "config_gap": "No monitoring credential on this host — add the read-only account via Admin → Registry → Provision"}
    if dsn and not _local_dsn_ok(dsn):
        log("database %s: connect string %r is not this host - refused" % (did, dsn))
        return {"database_id": did, "status": "WARN", "instance_status": "UNKNOWN", "open_mode": None,
                "listener_status": "UNKNOWN", "uptime": None, "tablespaces": [], "pdbs": None,
                "error": "connect string %s is not this host - refused" % dsn}
    box_dsn = (db_cred or {}).get("connect_string")
    eff_dsn = dsn or (per[2] if per and per[2] else None) or box_dsn or "localhost:1521/dbops"
    try:
        user, pw = (per[0], per[1]) if per else (db_cred["user"], db_cred["password"])
        conn = oracledb.connect(user=user, password=pw, dsn=eff_dsn)
    except Exception as e:
        rsid, _how = resolve_sid(sid, eff_dsn)
        if any(c in str(e) for c in ("ORA-12528", "ORA-01033", "ORA-12514", "ORA-12505", "ORA-01219")):       # only the "not open for normal logins" family
            pr = sysdba_standby_probe(rsid)
            if pr and "PHYSICAL STANDBY" in pr["role"].upper() and pr["open_mode"].upper() == "MOUNTED":
                return mounted_standby_record(did, pr, e)
        ist, lst, st, why = classify_connect_error(e, rsid)
        log("database id %s unreachable: %s -> %s" % (did, (str(e).splitlines() or [""])[0][:160], ist))
        return {"database_id": did, "status": st, "instance_status": ist, "open_mode": None,
                "listener_status": lst, "uptime": None, "tablespaces": [], "pdbs": None, "error": why}
    try:
        rec = _collect_one(conn, did)
        if rec.get("dbops_accounts"):
            _annotate_accounts(rec["dbops_accounts"], sid)
    except Exception as e:
        log("db telemetry query failed for database id %s: %s" % (did, e))
        return {"database_id": did, "status": "WARN", "instance_status": "UNKNOWN", "open_mode": None,
                "listener_status": "OK", "uptime": None, "tablespaces": [], "pdbs": None,
                "error": "connected, but the monitoring queries failed: %s" % (str(e).splitlines() or [""])[0][:200]}

    # ---- type switch (the ONLY place the type matters) ----
    if rec.get("container") == "CDB":
        rsid, how = resolve_sid(sid, eff_dsn)
        if not rsid:
            rec["pdbs"] = None                         # unknown, never "0 PDBs"
            rec["config_gap"] = "SID unknown for this CDB (%s) — set it in Admin → Registry so PDBs can be discovered" % how
        elif str(rec.get("instance_status")).upper() in ("OPEN", "MOUNTED"):
            inv, note = sysdba_pdb_inventory(rsid)
            if inv is not None:
                rec["pdbs"] = inv
            else:
                rec["pdbs"] = None                     # failed read = unknown; the hub keeps its last good inventory
                rec["notes"] = (rec.get("notes") or []) + [note or "PDB discovery failed"]
        else:
            rec["pdbs"] = None
    else:
        rec["pdbs"] = []                               # NON-CDB / PDB target: no PDB dimension, no bequeath
    return rec


def collect_all_db(targets):
    """Fan-out only: the single collect_db() once per target at the ONE shared db cadence (so every database's CUR_* row
    refreshes together). One target failing never blocks the others. Returns the 'databases' list for the payload.
    The box-level credential may be None (a pure-OS box that later got DBOps-provisioned databases); each target then
    falls back to its OWN per-DB credential inside collect_db. Only a target with NEITHER credential errors out."""
    db_cred = load_db_credential()
    out = []
    for t in targets:
        try:
            out.append(collect_db(t, db_cred))
        except Exception as e:
            log("collect_db crashed for database id %s: %s" % (t.get("id"), e))
            out.append({"database_id": t.get("id"), "status": "WARN", "instance_status": "UNKNOWN", "open_mode": None,
                        "listener_status": "UNKNOWN", "uptime": None, "tablespaces": [], "pdbs": None,
                        "error": "collector error: %s" % (str(e).splitlines() or [""])[0][:200]})
    return out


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
                if databases:
                    db_code = push_db(hub, server_id, credential, databases)
                    if db_code != 200:
                        log("db-telemetry rejected/unreachable (code=%s) this cycle" % db_code)
            except Exception as e:
                # connect/collect failed for all targets: log and CONTINUE — OS telemetry keeps working.
                # DB payloads are NOT buffered (current-state snapshot: only the latest matters).
                log("db telemetry skipped this cycle: %s" % e)

        time.sleep(TICK)


if __name__ == "__main__":
    main()
