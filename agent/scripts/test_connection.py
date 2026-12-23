#!/usr/bin/env python3
"""test_connection --service NAME — READ action (SERVER target). Compulsory pre-Add connectivity test.

Verifies, over the network as a throw-away probe login, that THIS box's listener actually serves
the given service (the SID, or a manually-entered service name). No account is created and nothing
is written to the registry — it only proves the listener serves the service + the box is up.
  * A random-password probe that reaches the DB (ORA-01017 / ORA-28000 / ORA-01033 ...) -> ok: true
  * Listener not serving it (ORA-12514 / DPY-6005 / timeout)                            -> ok: false
If the service also matches an oratab SID, the full identity (name / type / version / open_mode /
role) is read locally via a sysdba bequeath so the UI can show "Connected — this is the real
database" exactly like the ATP flow. Otherwise only the reachability result is returned.
Output: { ok, service, dsn?, identity?: {name,type,version,open_mode,role}, error?, kind? }
Exit 0 on a clean result (ok true OR false — a *known* not-serving is a valid answer, not a fault);
exit 3 only when we genuinely cannot tell (python-oracledb missing)."""
import json
import os
import re
import secrets
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _orasys  # noqa: E402
from _dbread import DB_CRED_FILE  # noqa: E402

PORT = 1521
REACHED = re.compile(r"ORA-01017|ORA-28000|ORA-01033|ORA-28001|ORA-01045|invalid username/password", re.I)
# A service name is the same charset the UI already allows for the manual box.
SERVICE_RE = re.compile(r"^[A-Za-z0-9_.$#\-]{1,64}$")


def arg(name):
    a = sys.argv[1:]
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else None


def reachable(dsn):
    """(True|False|None, detail). None = cannot tell (python-oracledb missing)."""
    try:
        import oracledb
    except Exception:
        return None, "python-oracledb not available"
    try:
        oracledb.connect(user="dbops_probe", password=secrets.token_hex(8), dsn=dsn, tcp_connect_timeout=6)
        return True, ""
    except Exception as e:
        msg = str(e)
        if REACHED.search(msg):
            return True, msg.splitlines()[0][:120]
        return False, msg.splitlines()[0][:120]


def main():
    service = arg("--service")
    if not service or not SERVICE_RE.match(service):
        sys.stderr.write("test_connection: missing or invalid --service\n")
        return 2
    ip = _orasys.box_ip(DB_CRED_FILE)
    # Candidate ports: the live listener port (any home), else the default 1521. We do NOT need a
    # specific SID here — the service is what we're testing — so take the box's listener port if we
    # can read it, otherwise fall back to 1521. lsnrctl across homes is cheap and shared.
    ports = [PORT]
    try:
        homes = _orasys._oratab_homes()
        for home in homes:
            if not os.path.isfile(os.path.join(home, "bin", "lsnrctl")):
                continue
            try:
                env = {"ORACLE_HOME": home, "ORACLE_SID": ""}
                p, _src, _detail = _orasys.listener_ports_for(service, env, pdbs=(), timeout=12)
                if p and p not in ports:
                    ports.insert(0, p)
                break
            except Exception:
                continue
    except Exception:
        pass
    tried = []
    ok = False
    dsn = None
    detail = ""
    cannot_tell = False
    for pnum in ports:
        d = "%s:%d/%s" % (ip, pnum, service)
        r, dt = reachable(d)
        tried.append({"port": pnum, "dsn": d, "detail": (dt or "")[:120]})
        if r is None:
            cannot_tell = True
            detail = dt or detail
            break
        if r is True:
            ok = True
            dsn = d
            break
        detail = dt or detail
    # Identity: if the service is an oratab SID, read the real facts locally (sysdba bequeath).
    identity = None
    if ok:
        try:
            env, _src = _orasys.load_env(service)
            facts = _orasys.read_facts(env, service)
            identity = {
                "name": facts.get("db_name"), "type": facts.get("cdb_mode"),
                "version": facts.get("version"), "version_full": facts.get("version_full"),
                "open_mode": facts.get("open_mode"), "role": facts.get("role"),
                "instance_status": facts.get("instance_status"),
            }
        except Exception:
            identity = None  # not a local SID (e.g. a PDB/alias service) — reachability is the answer
    out = {"ok": ok, "service": service, "box_ip": ip}
    if ok:
        out["dsn"] = dsn
        if identity:
            out["identity"] = identity
    else:
        out["kind"] = "not_served" if tried else "unknown"
        if detail:
            out["error"] = detail
        if tried:
            out["tried"] = tried[-1].get("dsn")
            out["ports_tried"] = tried
    if cannot_tell and not ok:
        out["kind"] = "cannot_tell"
    sys.stdout.write(json.dumps(out) + "\n")
    return 0 if (ok or out.get("kind") == "not_served") else 3


if __name__ == "__main__":
    sys.exit(main())
