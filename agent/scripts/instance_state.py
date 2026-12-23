#!/usr/bin/env python3
"""instance_state --dbsid SID — READ action (DATABASE target; the hub fills the SID from the registry). Batch 81.

What the start / stop dialog needs to know right now: is the instance up, mounted or open, its role, CDB and PDB count,
connected user sessions (and by whom), open transactions, RAC, redo apply. Read through local `sqlplus / as sysdba`
(see _instctl), so it answers for a NOMOUNT or MOUNTED instance too. Changes nothing.

Output (one JSON line): {ok, state:{…}} or {ok:false, error}
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _orasys  # noqa: E402
import _instctl  # noqa: E402


def arg(name, default=None):
    a = sys.argv[1:]
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default


def main():
    try:
        env, _src = _orasys.load_env(arg("--dbsid"))
    except ValueError as e:
        sys.stdout.write(json.dumps({"ok": False, "error": str(e)}) + "\n")
        return 3
    try:
        s = _instctl.state(env)
    except Exception as e:   # sqlplus missing / timed out
        sys.stdout.write(json.dumps({"ok": False, "error": "could not read the instance: %s" % ((str(e).splitlines() or [""])[0][:200])}) + "\n")
        return 4
    sys.stdout.write(json.dumps({"ok": True, "state": s}) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
