#!/usr/bin/env python3
"""detect_database --sid SID — READ action (SERVER target). Fills in the Add Database form.

Settled design (brief §4): the SID IS the service. No service-name detection, no lsnrctl, no tnsnames.
  1. SID must match the strict pattern AND be in oratab.
  2. `oraenv` -> the SID's own ORACLE_HOME (oratab fallback); ORACLE_SID defaulted to the SID.
  3. Local `sqlplus / as sysdba` read of V$INSTANCE / V$DATABASE / V$PDBS — works for OPEN *and* MOUNTED
     (a Data Guard standby) and needs no listener and no password. Type/state only.
  4. connect_string = <this box's real IP>:1521/<SID>   (never localhost; 1521 only).
  5. Reachability: a real TCP+listener attempt on that string with a throw-away probe login.
        ORA-01017 / ORA-28000 / ORA-01033 (reached the DB) -> connectable: true
        DPY-6005 / DPY-6001 / ORA-12514 / timeout          -> connectable: false, tried: <string>
     (a DG standby served as <sid>pri lands here; the UI then asks for the service name.)
Not-running / unreadable SID -> exit 3 with a one-line message, no traceback.
Output: {sid, oracle_home, env_source, db_name, version, version_full, cdb_mode, role, open_mode, log_mode,
         instance_status, pdbs[], box_ip, connect_string, connectable, tried?}"""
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
        return True, ""                                     # (cannot happen with a random password; harmless)
    except Exception as e:
        msg = str(e)
        if REACHED.search(msg):
            return True, msg.splitlines()[0][:120]
        return False, msg.splitlines()[0][:120]


def main():
    sid = arg("--sid")
    if not _orasys.valid_sid(sid):
        sys.stderr.write("detect_database: missing or invalid --sid\n")
        return 2
    try:
        env, src = _orasys.load_env(sid)
        facts = _orasys.read_facts(env, sid)
    except ValueError as e:
        sys.stderr.write("detect_database: %s\n" % e)
        return 3
    except Exception as e:
        sys.stderr.write("detect_database: could not read V$ for %s (%s)\n" % (sid, str(e).splitlines()[0] if str(e) else type(e).__name__))
        return 3
    ip = _orasys.box_ip(DB_CRED_FILE)
    # Discover the listener port from this home (listener.ora, else lsnrctl status) so a non-default
    # port is used correctly. Fallback chain: [discovered, 1521] — try each until one connects.
    ports0, port_src, port_detail = _orasys.listener_ports_for(sid, env, pdbs=facts.get("pdbs", ()))
    ports = [ports0] if ports0 else []
    cands = []
    for pnum in ([ports[0]] if ports else []) + [PORT]:
        if pnum not in cands:
            cands.append(pnum)
    tried = []
    connectable = False
    chosen = None
    for pnum in cands:
        d = "%s:%d/%s" % (ip, pnum, sid)
        ok, detail = reachable(d)
        tried.append({"port": pnum, "dsn": d, "detail": (detail or "")[:120]})
        if ok is True:
            connectable = True
            chosen = d
            break
    dsn = chosen or (tried[0]["dsn"] if tried else "%s:%d/%s" % (ip, PORT, sid))
    out = {"sid": sid, "oracle_home": env["ORACLE_HOME"], "env_source": src, "box_ip": ip, "connect_string": dsn,
           "connectable": connectable, "listener_port": (ports[0] if ports else PORT), "listener_port_source": port_src}
    if port_detail:
        out["listener_port_detail"] = port_detail[:200]
    if tried:
        out["ports_tried"] = tried
    out.update({k: facts[k] for k in ("db_name", "version", "version_full", "cdb_mode", "role", "open_mode", "log_mode", "instance_status", "pdbs")})
    if not connectable:
        out["tried"] = dsn
        if tried:
            out["tried_detail"] = tried[-1].get("detail") or ""
    sys.stdout.write(json.dumps(out) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())