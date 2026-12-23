#!/usr/bin/env python3
"""dbops_maint.py — planned downtime from the server itself (agent 1.30.0, Batch 78; feature plan 1.3, way 3).

A DBA's patch script registers its own downtime, so nobody has to remember the DBOps page:

    <agent>/scripts/dbops_maint.py start  --db PRODCDB --for 2h --reason "OS patch"
    <agent>/scripts/dbops_maint.py stop   --db PRODCDB
    <agent>/scripts/dbops_maint.py start  --server --for 90m --reason "kernel update"     # every database on this server
    <agent>/scripts/dbops_maint.py status [--db PRODCDB | --server]

(Optional short name: `ln -s <agent>/scripts/dbops_maint.py ~/bin/dbops-maint`.)

How: the command uses THIS server's agent identity (the agent's own credential file, readable only by the agent's user — run it as
that user, normally oracle) and asks the hub to open or end a window, exactly like "Start maintenance now" on the database page.
The hub accepts only databases registered on this server, 5 minutes to 24 hours, with a reason; the window shows "by command
(oracle@host)" in DBOps and in the audit log. During the window alerts are still recorded but send no email / Chat message and
leave no outage review. Nothing is stored here.

--for: 2h · 90m · 1h30m · a plain number = minutes.   --json: print the hub's answer as JSON (for scripts).   --hub URL: override.
Exit codes: 0 done · 1 the hub refused (the reason is printed) · 2 wrong arguments · 3 hub not reachable · 4 this server's agent is
not enrolled / its credential is not readable by this user. It never waits more than 15 seconds.
"""
import argparse
import getpass
import json
import os
import re
import socket
import sys
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

TIMEOUT = 15
DB_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_$#.\-]{0,63}$")


def minutes(text):
    """'2h' / '90m' / '1h30m' / '45' -> minutes, or None."""
    t = str(text or "").strip().lower()
    if re.fullmatch(r"\d{1,4}", t):
        return int(t)
    m = re.fullmatch(r"(?:(\d{1,2})h)?\s*(?:(\d{1,4})m(?:in)?)?", t)
    if not m or not (m.group(1) or m.group(2)):
        return None
    return int(m.group(1) or 0) * 60 + int(m.group(2) or 0)


def parse(argv):
    ap = argparse.ArgumentParser(prog="dbops_maint.py", description="Planned downtime in DBOps, from this server.")
    ap.add_argument("action", choices=["start", "stop", "status"])
    who = ap.add_mutually_exclusive_group()
    who.add_argument("--db", help="database name as registered in DBOps (DB name, unique name or SID)")
    who.add_argument("--server", action="store_true", help="the whole server (all its databases)")
    ap.add_argument("--for", dest="dur", help="how long: 2h, 90m, 1h30m, or minutes (start only; 5 min to 24 h)")
    ap.add_argument("--reason", help="why (start only, required)")
    ap.add_argument("--hub", help="hub address (default: the one this server's agent uses)")
    ap.add_argument("--json", action="store_true", help="print the hub's answer as JSON")
    a = ap.parse_args(argv)
    if a.action in ("start", "stop") and not (a.db or a.server):
        ap.error("say which: --db NAME or --server")
    if a.db and not DB_RE.match(a.db):
        ap.error("--db: not a database name")
    if a.action == "start":
        m = minutes(a.dur)
        if m is None:
            ap.error("--for: say how long, e.g. --for 2h or --for 90m")
        if not 5 <= m <= 1440:
            ap.error("--for: 5 minutes to 24 hours")
        if not a.reason or len(a.reason.strip()) < 3:
            ap.error('--reason: say why, e.g. --reason "OS patch"')
        a.minutes = m
    else:
        a.minutes = None
    return a


def identity():
    """(server_id, credential, hub) of this server's agent, or raises SystemExit(4)."""
    try:
        from _agent_base import AGENT_HOME, CRED_FILE, SERVER_ID_FILE, _sec
        cred = _sec().read_text(CRED_FILE).strip()
        with open(SERVER_ID_FILE) as f:
            sid = int(f.read().strip())
    except Exception as e:
        sys.stderr.write("dbops_maint: this server's agent identity is not readable by %s (%s). Run it as the agent's user (normally oracle).\n"
                         % (getpass.getuser(), str(e).splitlines()[0][:160] if str(e) else type(e).__name__))
        raise SystemExit(4)
    hub = None
    try:
        with open(os.path.join(AGENT_HOME, "agent_hub.json")) as f:
            hub = json.load(f).get("hub")
    except Exception:
        hub = os.environ.get("DBOPS_HUB")
    return sid, cred, hub


def main(argv=None):
    a = parse(sys.argv[1:] if argv is None else argv)
    sid, cred, hub = identity()
    hub = a.hub or hub
    if not hub or not re.match(r"^https?://", hub):
        sys.stderr.write("dbops_maint: hub address unknown — pass --hub http://<hub>:<port> (the agent writes agent_hub.json when it starts)\n")
        return 2
    body = {"server_id": sid, "credential": cred, "action": a.action, "scope": "SERVER" if a.server else ("DATABASE" if a.db else None),
            "db": a.db, "minutes": a.minutes, "reason": (a.reason or "").strip()[:280] or None,
            "by": ("%s@%s" % (getpass.getuser(), socket.gethostname()))[:100]}
    req = urllib.request.Request(hub.rstrip("/") + "/api/agent/maintenance", data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            code, out = r.status, json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        try:
            code, out = e.code, json.loads(e.read().decode() or "{}")
        except Exception:
            code, out = e.code, {"error": "HTTP %s" % e.code}
    except Exception as e:
        sys.stderr.write("dbops_maint: the hub (%s) is not reachable: %s\n" % (hub, str(e)[:160]))
        return 3
    if a.json:
        print(json.dumps(out))
    elif code == 200:
        for line in out.get("lines") or [out.get("message") or "OK"]:
            print(line)
    else:
        sys.stderr.write("dbops_maint: refused: %s\n" % (out.get("error") or "HTTP %s" % code))
    if code == 200:
        return 0
    return 4 if code == 401 else 1


if __name__ == "__main__":
    sys.exit(main())
