#!/usr/bin/env python3
"""startup_database --dbsid SID [--mode open|mount|nomount] — WRITE action (SERVER target).

Starts an instance that is DOWN, as the `oracle` OS user via local `sqlplus / as sysdba` (bequeath: no
listener, no password — exactly what a DBA would type on the box). Refuses to touch an instance that is
already running (reports it, changes nothing). The SID must be an oratab entry (see _orasys); the mode is
one of three fixed words, never free text. Nothing secret is involved, nothing is returned but a short log.

Output (one JSON line): {ok, noop, steps:[{name,status,detail}], instance_status, open_mode, role}
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _orasys  # noqa: E402

MODES = {"open": "STARTUP", "mount": "STARTUP MOUNT", "nomount": "STARTUP NOMOUNT"}
STATE_SQL = _orasys.PRELUDE + "SELECT '@@S|'||status||'|'||database_status FROM v$instance;\nEXIT\n"


def arg(name, default=None):
    a = sys.argv[1:]
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default


def instance_state(env):
    """(status, raw_output). status is None when the instance is idle/down."""
    out = _orasys.run_sqlplus(env, STATE_SQL, timeout=40)
    for ln in out.splitlines():
        if ln.startswith("@@S|"):
            return ln.split("|")[1], out
    return None, out


def main():
    steps = []
    result = {"ok": False, "noop": False, "steps": steps}
    emit = lambda: sys.stdout.write(json.dumps(result) + "\n")
    sid = arg("--dbsid")
    mode = (arg("--mode", "open") or "open").lower()
    if mode not in MODES:
        steps.append({"name": "validate", "status": "error", "detail": "mode must be one of: open, mount, nomount"})
        emit()
        return 2
    try:
        env, src = _orasys.load_env(sid)
    except ValueError as e:
        steps.append({"name": "environment", "status": "error", "detail": str(e)})
        emit()
        return 3
    steps.append({"name": "environment", "status": "ok", "detail": "ORACLE_HOME %s (from %s)" % (env["ORACLE_HOME"], src)})

    st, _ = instance_state(env)
    if st is not None:
        steps.append({"name": "precheck", "status": "ok", "detail": "instance %s is already running (%s) — nothing to do" % (sid, st)})
        result.update({"ok": True, "noop": True, "instance_status": st})
        emit()
        return 0
    steps.append({"name": "precheck", "status": "ok", "detail": "instance is down (idle) — starting with: %s" % MODES[mode]})

    sql = _orasys.PRELUDE.replace("HEADING OFF FEEDBACK OFF", "HEADING OFF FEEDBACK ON") + MODES[mode] + ";\nEXIT\n"
    try:
        out = _orasys.run_sqlplus(env, sql, timeout=170)
    except Exception as e:
        steps.append({"name": "startup", "status": "error", "detail": "sqlplus failed or timed out: %s" % ((str(e).splitlines() or [""])[0])})
        emit()
        return 4
    errs = re.findall(r"(ORA-\d{5}[^\n]*)", out)
    st2, _ = instance_state(env)
    want_open = mode == "open"
    # re-read the final state with the real views
    q = _orasys.PRELUDE + "SELECT '@@F|'||i.status||'|'||d.open_mode||'|'||d.database_role FROM v$instance i, v$database d;\nEXIT\n"
    fo = _orasys.run_sqlplus(env, q, timeout=40)
    m = re.search(r"@@F\|([^|]*)\|([^|]*)\|([^\n\r]*)", fo)
    if m:
        result.update({"instance_status": m.group(1).strip(), "open_mode": m.group(2).strip(), "role": m.group(3).strip()})
    elif st2:
        result["instance_status"] = st2
    good = st2 is not None and (not want_open or (m and m.group(1).strip() == "OPEN") or (m and "STANDBY" in m.group(3).upper() and m.group(1).strip() in ("MOUNTED", "OPEN")))
    if good:
        steps.append({"name": "startup", "status": "ok", "detail": "instance %s is now %s%s" % (sid, result.get("instance_status", st2), " / " + result["open_mode"] if result.get("open_mode") else "")})
        result["ok"] = True
        emit()
        return 0
    steps.append({"name": "startup", "status": "error", "detail": (errs[0][:200] if errs else "instance did not reach the requested state")})
    emit()
    return 4


if __name__ == "__main__":
    sys.exit(main())
