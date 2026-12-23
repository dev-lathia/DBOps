#!/usr/bin/env python3
"""instance_control --dbsid SID --op mount|open|open_read_only|shutdown [--shutdown-mode immediate|transactional|normal|abort]
WRITE action (DATABASE target). Batch 81, feature plan 6.6. The hub fills the SID from the registry, checks the permission
(abort = admins), the PROD typed name and opens the planned-downtime window; this script is the last check on the box.

Steps for a RUNNING instance (startup_database.py still starts one that is down):
  mount            NOMOUNT -> MOUNT            ALTER DATABASE MOUNT
  open             MOUNT   -> OPEN (primary)   ALTER DATABASE OPEN
  open_read_only   MOUNT   -> OPEN READ ONLY   ALTER DATABASE OPEN READ ONLY   (refused while redo apply runs: Active Data Guard is licensed)
  shutdown         any     -> down             SHUTDOWN IMMEDIATE | TRANSACTIONAL | NORMAL | ABORT
NORMAL is refused while user sessions are connected, TRANSACTIONAL while transactions are open (both would otherwise wait
without end). RAC (cluster_database = TRUE) is refused: srvctl's job. The words are fixed; nothing free-form reaches sqlplus.

Output (one JSON line): {ok, noop, op, mode, command, steps:[{name,status,detail}], before:{state}, after:{state}}
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _orasys  # noqa: E402
import _instctl  # noqa: E402

COMMANDS = {"mount": "ALTER DATABASE MOUNT", "open": "ALTER DATABASE OPEN", "open_read_only": "ALTER DATABASE OPEN READ ONLY"}


def arg(name, default=None):
    a = sys.argv[1:]
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default


def main():
    steps = []
    op = (arg("--op") or "").lower()
    mode = (arg("--shutdown-mode") or ("immediate" if op == "shutdown" else "")).lower()
    result = {"ok": False, "noop": False, "op": op, "mode": mode or None, "steps": steps}
    emit = lambda: sys.stdout.write(json.dumps(result) + "\n")
    if op not in _instctl.OPS:
        steps.append({"name": "validate", "status": "error", "detail": "op must be one of: " + ", ".join(_instctl.OPS)})
        emit()
        return 2
    if op == "shutdown" and mode not in _instctl.SHUTDOWN_MODES:
        steps.append({"name": "validate", "status": "error", "detail": "shutdown mode must be one of: " + ", ".join(_instctl.SHUTDOWN_MODES)})
        emit()
        return 2
    try:
        env, src = _orasys.load_env(arg("--dbsid"))
    except ValueError as e:
        steps.append({"name": "environment", "status": "error", "detail": str(e)})
        emit()
        return 3
    steps.append({"name": "environment", "status": "ok", "detail": "ORACLE_HOME %s (from %s)" % (env["ORACLE_HOME"], src)})

    before = _instctl.state(env)
    result["before"] = before
    verdict, msg = _instctl.check(op, mode, before)
    if verdict == "noop":
        steps.append({"name": "precheck", "status": "ok", "detail": msg})
        result.update({"ok": True, "noop": True, "after": before})
        emit()
        return 0
    if verdict == "refuse":
        steps.append({"name": "precheck", "status": "error", "detail": msg})
        emit()
        return 5
    cmd = msg if op == "shutdown" else COMMANDS[op]
    result["command"] = cmd
    steps.append({"name": "precheck", "status": "ok", "detail": "instance is %s%s — running: %s" % (
        before.get("status"), (" / " + before["open_mode"]) if before.get("open_mode") else "", cmd)})

    sql = _orasys.PRELUDE.replace("HEADING OFF FEEDBACK OFF", "HEADING OFF FEEDBACK ON") + cmd + ";\nEXIT\n"
    try:
        out = _orasys.run_sqlplus(env, sql, timeout=190)
    except Exception as e:
        steps.append({"name": op, "status": "error", "detail": "sqlplus failed or timed out (%s); check the instance on the server before trying again"
                      % ((str(e).splitlines() or [""])[0][:160])})
        try:
            result["after"] = _instctl.state(env)
        except Exception:
            pass
        emit()
        return 4
    after = _instctl.state(env)
    result["after"] = after
    if _instctl.reached(op, after):
        steps.append({"name": op, "status": "ok", "detail": "instance %s is now %s" % (
            before.get("instance") or arg("--dbsid"), "down" if after.get("status") is None else after["status"] + ((" / " + after["open_mode"]) if after.get("open_mode") else ""))})
        result["ok"] = True
        emit()
        return 0
    steps.append({"name": op, "status": "error", "detail": _instctl.first_error(out) or "the instance did not reach the requested state"})
    emit()
    return 4


if __name__ == "__main__":
    sys.exit(main())
