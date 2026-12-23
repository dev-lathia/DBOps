"""_instctl.py — Batch 81 (feature plan 6.6): what state a local instance is in, and which start / stop step is allowed next.

Shared by instance_state.py (READ) and instance_control.py (WRITE). Everything goes through `sqlplus / as sysdba` as the
`oracle` OS user (bequeath: no listener, no password), the same way startup_database.py already works. Nothing secret is
read or returned. Each fact is read with its own statement, so a NOMOUNT instance (no V$DATABASE yet) or an older release
(no V$PDBS / V$DATAGUARD_PROCESS) still answers what it can.

state(env) -> {
  "status": None (idle / down) | "STARTED" (nomount) | "MOUNTED" | "OPEN" | "OPEN MIGRATE",
  "instance": name, "version": "19.0.0.0.0", "open_mode": "READ WRITE" | "READ ONLY" | "MOUNTED" | …, "role": "PRIMARY" | "PHYSICAL STANDBY" | …,
  "cdb": True/False/None, "pdbs": n or None, "sessions": n user sessions (not counting this one) or None,
  "users": [[username, n], …] (top 8), "transactions": n active or None, "cluster": True/False/None, "apply": True/False/None (redo apply running)
}
"""
import re

import _orasys

STATE_SQL = _orasys.PRELUDE + """\
SELECT '@@I|'||status||'|'||instance_name||'|'||version FROM v$instance;
SELECT '@@D|'||open_mode||'|'||database_role||'|'||cdb FROM v$database;
SELECT '@@P|'||COUNT(*) FROM v$pdbs WHERE name <> 'PDB$SEED';
SELECT '@@S|'||COUNT(*) FROM v$session WHERE type = 'USER' AND sid <> SYS_CONTEXT('USERENV', 'SID');
SELECT '@@U|'||NVL(username, '?')||'|'||COUNT(*) FROM v$session WHERE type = 'USER' AND sid <> SYS_CONTEXT('USERENV', 'SID') GROUP BY username ORDER BY COUNT(*) DESC FETCH FIRST 8 ROWS ONLY;
SELECT '@@T|'||COUNT(*) FROM v$transaction;
SELECT '@@C|'||UPPER(value) FROM v$parameter WHERE name = 'cluster_database';
SELECT '@@M|'||COUNT(*) FROM v$managed_standby WHERE process LIKE 'MRP%';
SELECT '@@M|'||COUNT(*) FROM v$dataguard_process WHERE name LIKE 'MRP%';
EXIT
"""
# 11g has no CDB column (the @@D query fails there): this plain query is the fallback. FETCH FIRST (12c+) only drops the user list on 11g.
STATE_SQL_11 = _orasys.PRELUDE + "SELECT '@@D|'||open_mode||'|'||database_role||'|NO' FROM v$database;\nEXIT\n"

SHUTDOWN_MODES = ("immediate", "transactional", "normal", "abort")
OPS = ("mount", "open", "open_read_only", "shutdown")


def parse_state(out):
    s = {"status": None, "instance": None, "version": None, "open_mode": None, "role": None, "cdb": None, "pdbs": None,
         "sessions": None, "users": [], "transactions": None, "cluster": None, "apply": None}
    for ln in out.splitlines():
        ln = ln.strip()
        if not ln.startswith("@@"):
            continue
        p = ln[2:].split("|")
        tag, v = p[0], p[1:]
        try:
            if tag == "I" and len(v) >= 3:
                s["status"], s["instance"], s["version"] = v[0].strip() or None, v[1].strip(), v[2].strip()
            elif tag == "D" and len(v) >= 3 and s["open_mode"] is None:
                s["open_mode"], s["role"], s["cdb"] = v[0].strip(), v[1].strip(), v[2].strip().upper() == "YES"
            elif tag == "P":
                s["pdbs"] = int(v[0])
            elif tag == "S":
                s["sessions"] = int(v[0])
            elif tag == "U" and len(v) >= 2:
                s["users"].append([v[0].strip()[:60], int(v[1])])
            elif tag == "T":
                s["transactions"] = int(v[0])
            elif tag == "C":
                s["cluster"] = v[0].strip() == "TRUE"
            elif tag == "M":
                s["apply"] = bool(s["apply"]) or int(v[0]) > 0
        except (ValueError, IndexError):
            continue
    if s["status"] is None:                      # idle instance: nothing else can be true
        for k in ("open_mode", "role", "cdb", "pdbs", "sessions", "transactions", "cluster", "apply"):
            s[k] = None
        s["users"] = []
    return s


def state(env):
    out = _orasys.run_sqlplus(env, STATE_SQL, timeout=45)
    s = parse_state(out)
    if s["status"] in ("MOUNTED", "OPEN", "OPEN MIGRATE") and s["open_mode"] is None:
        s2 = parse_state(_orasys.run_sqlplus(env, STATE_SQL_11, timeout=30))
        s["open_mode"], s["role"], s["cdb"] = s2["open_mode"], s2["role"], False
    return s


def is_standby(s):
    return "STANDBY" in str(s.get("role") or "").upper()


def check(op, mode, s):
    """Is this step allowed from state s? -> (verdict, message). verdict: 'go' | 'noop' | 'refuse'.
    The hub offers only allowed steps; this is the last word on the box itself (the state may have changed since)."""
    st = s.get("status")
    if op not in OPS:
        return "refuse", "unknown step"
    if st is not None and s.get("cluster"):
        return "refuse", "this is a RAC database (cluster_database = TRUE): start and stop it with srvctl, not from one instance"
    if op == "shutdown":
        if mode not in SHUTDOWN_MODES:
            return "refuse", "shutdown mode must be one of: " + ", ".join(SHUTDOWN_MODES)
        if st is None:
            return "noop", "the instance is already down — nothing to do"
        if mode == "normal" and (s.get("sessions") or 0) > 0:
            return "refuse", ("NORMAL waits until every session has logged off and %d user session%s connected; use IMMEDIATE, "
                              "or ask them to log off first" % (s["sessions"], " is" if s["sessions"] == 1 else "s are"))
        if mode == "transactional" and (s.get("transactions") or 0) > 0:
            return "refuse", ("TRANSACTIONAL waits for open transactions and %d %s open; use IMMEDIATE (it rolls them back), "
                              "or wait for them to finish" % (s["transactions"], "is" if s["transactions"] == 1 else "are"))
        return "go", "SHUTDOWN " + mode.upper()
    if st is None:
        return "refuse", "the instance is down — start it first (Start database)"
    if op == "mount":
        if st in ("MOUNTED", "OPEN", "OPEN MIGRATE"):
            return "noop", "the database is already mounted (%s)" % st
        return "go", "ALTER DATABASE MOUNT"
    if st == "STARTED":
        return "refuse", "the instance is in NOMOUNT: mount it first"
    if op == "open":
        if st.startswith("OPEN"):
            return "noop", "the database is already open (%s)" % (s.get("open_mode") or st)
        if is_standby(s):
            return "refuse", "a standby is not opened read write; use Open read only (or a switchover)"
        return "go", "ALTER DATABASE OPEN"
    # open_read_only
    if st.startswith("OPEN"):
        return "noop", "the database is already open (%s)" % (s.get("open_mode") or st)
    if s.get("apply"):
        return "refuse", ("redo apply is running: stop it first (Data Guard). A standby open read only while it applies redo "
                          "is Active Data Guard, a separately licensed option")
    return "go", "ALTER DATABASE OPEN READ ONLY"


def reached(op, s):
    st = s.get("status")
    if op == "shutdown":
        return st is None
    if op == "mount":
        return st in ("MOUNTED", "OPEN", "OPEN MIGRATE")
    if op == "open":
        return bool(st) and st.startswith("OPEN") and "READ WRITE" in str(s.get("open_mode") or "")
    return bool(st) and st.startswith("OPEN") and "READ ONLY" in str(s.get("open_mode") or "")


def first_error(out):
    m = re.findall(r"((?:ORA|SP2)-\d{4,5}[^\n]*)", out or "")
    return m[0][:220] if m else None
