"""_orasys.py — local, OS-level access to a database for the DBOps onboarding actions.

The agent runs as the `oracle` OS user, so `sqlplus / as sysdba` (bequeath, no listener, no password)
works for OPEN *and* MOUNTED instances. That is the only dependable way to read a database's own
attributes regardless of state, and it is what provisioning needs (CREATE USER / GRANT).

Rules this module enforces:
  * the SID must match a strict pattern AND be an entry in oratab — nothing free-form reaches a process;
  * the environment comes from `oraenv` (correct ORACLE_HOME per SID on multi-home boxes), falling back to
    the oratab home; ORACLE_SID is defaulted to the requested SID when oraenv leaves it empty;
  * sqlplus is run with an argument LIST (never a shell string); SQL goes in on stdin, so passwords never
    appear on a command line or in `ps`.
"""
import os
import re
import socket
import subprocess

SID_RE = re.compile(r"^[A-Za-z0-9_+#.$\-]{1,64}$")


def valid_sid(sid):
    return bool(sid) and bool(SID_RE.match(sid)) and sid not in (".", "..")


def oratab_paths():
    return [p for p in (os.environ.get("ORATAB", ""), "/etc/oratab", "/var/opt/oracle/oratab") if p]


def oratab_sids():
    """All SIDs listed in oratab on this host (order preserved, de-duplicated)."""
    out = []
    for p in oratab_paths():
        if os.path.isfile(p):
            with open(p) as f:
                for ln in f:
                    ln = ln.strip()
                    if not ln or ln.startswith("#"):
                        continue
                    parts = ln.split(":")
                    if len(parts) >= 2 and parts[0].strip() and parts[0].strip() != "*" and parts[0].strip() not in out:
                        out.append(parts[0].strip())
    return out


def oratab_home(sid):
    for p in oratab_paths():
        if os.path.isfile(p):
            with open(p) as f:
                for ln in f:
                    ln = ln.strip()
                    if not ln or ln.startswith("#"):
                        continue
                    parts = ln.split(":")
                    if len(parts) >= 2 and parts[0].strip() == sid:
                        return parts[1].strip()
    return None


def load_env(sid):
    """Returns (env_dict, source). Raises ValueError with a clean message when the SID is unusable."""
    if not valid_sid(sid):
        raise ValueError("invalid SID")
    home = oratab_home(sid)
    if not home:
        raise ValueError("SID %s is not in oratab" % sid)
    env, source = dict(os.environ), "oratab"
    try:
        r = subprocess.run(["bash", "-c", 'ORACLE_SID="$1" ORAENV_ASK=NO . oraenv >/dev/null 2>&1; env -0', "_", sid],
                           stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=15)
        got = {}
        for kv in r.stdout.split(b"\0"):
            if b"=" in kv:
                k, v = kv.split(b"=", 1)
                got[k.decode(errors="replace")] = v.decode(errors="replace")
        h = got.get("ORACLE_HOME", "")
        if r.returncode == 0 and h and os.path.isdir(h):
            for k in ("ORACLE_HOME", "ORACLE_SID", "ORACLE_BASE", "PATH", "LD_LIBRARY_PATH", "TNS_ADMIN"):
                if got.get(k):
                    env[k] = got[k]
            home, source = h, "oraenv"
    except Exception:
        pass
    env["ORACLE_HOME"] = home
    env.setdefault("ORACLE_SID", sid)
    if not env.get("ORACLE_SID"):
        env["ORACLE_SID"] = sid                       # oraenv sometimes leaves it empty on this estate
    if source == "oratab":                            # fallback: build PATH/LD_LIBRARY_PATH by hand
        env["PATH"] = os.path.join(home, "bin") + os.pathsep + env.get("PATH", "")
        env["LD_LIBRARY_PATH"] = os.path.join(home, "lib") + os.pathsep + env.get("LD_LIBRARY_PATH", "")
    if not os.path.isdir(home):
        raise ValueError("ORACLE_HOME %s does not exist" % home)
    if not os.path.isfile(os.path.join(home, "bin", "sqlplus")):
        raise ValueError("sqlplus not found in %s/bin" % home)
    return env, source


def run_sqlplus(env, sql, timeout=120):
    """Run SQL as SYSDBA on the local instance. Returns decoded stdout (stderr merged)."""
    sqlplus = os.path.join(env["ORACLE_HOME"], "bin", "sqlplus")
    p = subprocess.run([sqlplus, "-S", "-L", "/", "as", "sysdba"], input=sql.encode(), stdout=subprocess.PIPE,
                       stderr=subprocess.STDOUT, env=env, timeout=timeout)
    return p.stdout.decode(errors="replace")


PRELUDE = "SET HEADING OFF FEEDBACK OFF PAGESIZE 0 LINESIZE 1000 TRIMSPOOL ON VERIFY OFF ECHO OFF SERVEROUTPUT ON SIZE UNLIMITED\nWHENEVER SQLERROR CONTINUE\n"

FACTS_SQL = PRELUDE + """\
SELECT '@@I|'||i.instance_name||'|'||i.version||'|'||i.status FROM v$instance i;
SELECT '@@V|'||version_full FROM v$instance;
SELECT '@@D|'||d.name||'|'||d.cdb||'|'||d.database_role||'|'||d.open_mode||'|'||d.log_mode FROM v$database d;
SELECT '@@P|'||name FROM v$pdbs WHERE name <> 'PDB$SEED' ORDER BY con_id;
SELECT '@@C|'||value FROM v$parameter WHERE name = 'common_user_data_dictionary';
EXIT
"""


def version_label(full):
    try:
        maj, mnr = [int(x) for x in (full.split(".") + ["0"])[:2]]
    except Exception:
        return full
    if maj == 23:
        return "26ai" if mnr >= 26 else "23ai"
    return "%dc" % maj


def read_facts(env, sid):
    """DB type/state from the instance's own V$ views. Raises ValueError('could not read V$ ...') cleanly."""
    out = run_sqlplus(env, FACTS_SQL, timeout=60)
    rows = {"I": None, "V": None, "D": None, "C": None, "P": []}
    for ln in out.splitlines():
        if not ln.startswith("@@"):
            continue
        parts = ln[2:].split("|")
        tag = parts[0]
        if tag in ("I", "V", "D", "C"):
            rows[tag] = parts[1:]
        elif tag == "P" and len(parts) > 1:
            rows["P"].append(parts[1])
    if not rows["I"] or not rows["D"]:
        why = "instance is not running" if re.search(r"ORA-01034|ORA-27101|idle instance|ORA-12162|not available", out, re.I) else "no data returned"
        raise ValueError("could not read V$ for %s (%s)" % (sid, why))
    inst_name, version, status = rows["I"][0], rows["I"][1], rows["I"][2]
    if inst_name.lower() != sid.lower():
        raise ValueError("connected to instance %s, not %s — check oratab / ORACLE_SID" % (inst_name, sid))
    full = (rows["V"][0] if rows["V"] and rows["V"][0].strip() else version)
    name, cdb, role, open_mode, log_mode = rows["D"][:5]
    return {"instance_name": inst_name, "instance_status": status, "version": version_label(full), "version_full": full,
            "db_name": name, "cdb": cdb == "YES", "cdb_mode": "CDB" if cdb == "YES" else "Non-CDB", "role_raw": role,
            "role": {"PRIMARY": "Primary", "PHYSICAL STANDBY": "Physical Standby", "SNAPSHOT STANDBY": "Snapshot"}.get(role, role.title()),
            "open_mode": open_mode, "log_mode": log_mode, "pdbs": rows["P"],
            "common_user_dict": (rows["C"][0].strip().upper() == "TRUE") if rows["C"] and rows["C"][0].strip() else True}


def box_ip(cred_file):
    """This machine's real IP. Taken from the monitoring credential's own connect string host (that credential
    always points at this box); never localhost — the 1521 listener is bound to the real address."""
    import json
    loop = {"localhost", "127.0.0.1", "::1", ""}
    try:
        host = re.match(r"^([^:/]+)", json.load(open(cred_file)).get("connect_string", "")).group(1)
        if host.lower() not in loop and not host.startswith("127."):
            return host
    except Exception:
        pass
    for name in (socket.getfqdn(), socket.gethostname()):
        try:
            ip = socket.gethostbyname(name)
            if ip and not ip.startswith("127."):
                return ip
        except Exception:
            continue
    return "localhost"


def _oratab_homes():
    """Distinct ORACLE_HOME dirs from oratab (a listener may live in a different home than the
    SID it serves, so listener discovery scans every home on the box)."""
    homes = []
    for p in oratab_paths():
        if os.path.isfile(p):
            with open(p) as f:
                for ln in f:
                    ln = ln.strip()
                    if not ln or ln.startswith("#"):
                        continue
                    parts = ln.split(":")
                    if len(parts) >= 2 and parts[1].strip() and parts[1].strip() not in homes:
                        homes.append(parts[1].strip())
    return homes


def _lsnrctl_status(home, env, timeout=25):
    """-> (endpoint_ports [int,...], services [name,...]) from `lsnrctl status` for one home.
    ([],[]) if the home has no lsnrctl or the listener is not reachable."""
    lsnrctl = os.path.join(home, "bin", "lsnrctl")
    if not os.path.isfile(lsnrctl):
        return [], []
    try:
        p = subprocess.run([lsnrctl, "status"], env=env, stdout=subprocess.PIPE,
                           stderr=subprocess.STDOUT, timeout=timeout)
        out = p.stdout.decode("utf-8", "replace") if p.stdout else ""
    except Exception:
        return [], []
    ports = []
    m = re.search(r"Listening Endpoints Summary.*?(?=Services Summary)", out, re.S | re.I)
    block = m.group(0) if m else out
    for pm in re.finditer(r"\(PROTOCOL\s*=\s*tcp\).*?\(PORT\s*=\s*(\d+)\)", block, re.I):
        try:
            ports.append(int(pm.group(1)))
        except Exception:
            pass
    services = [sm.group(1) for sm in re.finditer(r'Service\s+"([^"]+)"\s+has', out)]
    return ports, services


def _parse_listener_ora_ports(text):
    ports = []
    for m in re.finditer(r"\(PROTOCOL\s*=\s*tcp\).*?\(PORT\s*=\s*(\d+)\)", text, re.I):
        try:
            ports.append(int(m.group(1)))
        except Exception:
            pass
    return ports


def listener_ports_for(sid, env, pdbs=(), timeout=25):
    """-> (port int, source str, detail str). The listener PORT that serves `sid` (and its PDB
    services if a CDB). Scans every Oracle home on the box (a listener can live in a different home
    than the SID). Falls back to the SID's own home listener.ora port, then to the default 1521.
    `env` is the SID's own env (used for the lsnrctl subprocess); `pdbs` are the PDB service names."""
    wanted = {sid, sid.lower()}
    for pdb in (pdbs or ()):
        wanted.add(pdb)
        wanted.add(pdb.lower())
    # 1) the live listener (lsnrctl status connects to the box's listener regardless of home —
    #    run once with the first home that has lsnrctl) for a wanted service.
    for home in _oratab_homes():
        if not os.path.isfile(os.path.join(home, "bin", "lsnrctl")):
            continue
        try:
            ports, services = _lsnrctl_status(home, env, timeout=timeout)
        except Exception:
            continue
        if ports:
            svc_l = [s.lower() for s in services]
            if wanted & set(svc_l):
                return ports[0], "listener(service)", home + " lsnrctl advertises the service"
            return ports[0], "listener(port)", home + " lsnrctl box listener (service not named after SID)"
        break
    # 2) the SID's own home listener.ora
    home = env.get("ORACLE_HOME", "")
    tns_admin = env.get("TNS_ADMIN", "")
    cands = ([os.path.join(tns_admin, "listener.ora")] if tns_admin else []) + \
            ([os.path.join(home, "network", "admin", "listener.ora")] if home else [])
    for p in cands:
        if p and os.path.isfile(p):
            try:
                with open(p, errors="replace") as f:
                    ports = _parse_listener_ora_ports(f.read())
                if ports:
                    return ports[0], "listener.ora", p
            except Exception:
                pass
    # 3) default
    return 1521, "default", "no listener.ora/lsnrctl port found; using default 1521"
