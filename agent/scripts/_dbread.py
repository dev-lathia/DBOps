"""_dbread.py — shared helper for DBOps READ actions (read_*.py).

Every read action:
  * connects to the LOCAL database with the READ-ONLY monitoring credential
    (db_credential.json via DBOPS_DB_CRED_FILE) — never the write credential;
  * runs a fixed, hard-coded SELECT set (no caller-supplied SQL, no parameters);
  * prints ONE JSON document on stdout (the hub parses it and hands it to the UI).
Exit codes: 0 ok, 2 credential/driver problem, 3 connect failed, 4 query failed.
"""
import json
import os
import sys

DB_CRED_FILE = os.environ.get(
    "DBOPS_DB_CRED_FILE",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "db_credential.json"),
)


def pdb_arg():
    """Optional `--pdb NAME` (passed by the agent from the job's parameters). Strictly validated:
    it is spliced into ALTER SESSION SET CONTAINER, which cannot take a bind variable."""
    import re
    a = sys.argv[1:]
    if "--pdb" not in a:
        return None
    i = a.index("--pdb")
    v = a[i + 1].strip().upper() if i + 1 < len(a) else ""
    if not re.fullmatch(r"[A-Z][A-Z0-9_$#]{0,127}", v):
        sys.stderr.write("invalid --pdb value\n")
        sys.exit(2)
    return v


def dsn_arg():
    """Optional `--dsn host:port/service` from the registry (per-database connect string). It is only
    honoured when the host is THIS machine, so a registry edit can never make the agent send the
    monitoring password to another host."""
    import re
    import socket
    a = sys.argv[1:]
    if "--dsn" not in a:
        return None
    i = a.index("--dsn")
    v = a[i + 1].strip() if i + 1 < len(a) else ""
    m = re.fullmatch(r"([A-Za-z0-9_.\-]+):(\d{1,5})/([A-Za-z0-9_.$#\-]+)", v)
    if not m:
        sys.stderr.write("invalid --dsn value\n")
        sys.exit(2)
    host = m.group(1).lower()
    local = {"localhost", "127.0.0.1", socket.gethostname().lower(), socket.getfqdn().lower()}
    try:
        local.add(socket.gethostbyname(socket.gethostname()))
    except Exception:
        pass
    try:                                    # the per-box credential's connect string always points at THIS machine
        local.add(re.match(r"^([^:/]+)", _box_cred().get("connect_string", "")).group(1).lower())
    except Exception:
        pass
    if host not in local:
        sys.stderr.write("--dsn host %s is not this server; refusing to send credentials\n" % host)
        sys.exit(2)
    return v


def dbsid_arg():
    """Optional `--dbsid SID` (hub-supplied from the registry): selects this database's own read account
    from db_creds/<SID>.json. Strictly validated; unknown / missing file -> per-box credential as before."""
    a = sys.argv[1:]
    if "--dbsid" not in a:
        return None
    i = a.index("--dbsid")
    v = a[i + 1].strip() if i + 1 < len(a) else ""
    import _cred
    if _cred.path_for(v) is None:
        sys.stderr.write("invalid --dbsid value\n")
        sys.exit(2)
    return v


_thick_init_done = False
_THICK_HOME_CANDIDATES = [
    "/u01/app/oracle/product/26ai/db_1",
    "/u01/app/oracle/product/23.8/dbhome_1",
    "/u01/app/oracle/product/19c/db_1",
    "/opt/oracle/instantclient_21_8",
    "/opt/oracle/instantclient_19_26",
]


def _oracle_home_for_thick():
    """Return a usable Oracle Home (with libclntsh.so) for Thick mode, or None. Prefers $ORACLE_HOME,
    then known install paths. This uses an EXISTING Oracle Home — no client is installed here."""
    cand = os.environ.get("ORACLE_HOME")
    if cand and os.path.exists(os.path.join(cand, "lib", "libclntsh.so")):
        return cand
    for c in _THICK_HOME_CANDIDATES:
        if os.path.exists(os.path.join(c, "lib", "libclntsh.so")):
            return c
    return None


def _init_thick_oracledb():
    """Enable python-oracledb THICK mode once per process, using an existing Oracle Home's client lib.
    Thick mode can read the SSO auto-login wallet (cwallet.sso) with NO password — exactly how SQL Developer
    and sqlplus connect to ADB without a wallet password. Returns True on success."""
    global _thick_init_done
    if _thick_init_done:
        return True
    home = _oracle_home_for_thick()
    if not home:
        return False
    os.environ.setdefault("ORACLE_HOME", home)
    os.environ.setdefault("ORACLE_BASE", home.rsplit("/product", 1)[0])
    os.environ["PATH"] = home + "/bin:" + os.environ.get("PATH", "")
    try:
        import oracledb
        oracledb.init_oracle_client(lib_dir=os.path.join(home, "lib"))
        _thick_init_done = True
        return True
    except Exception:
        return False


def _parse_tns_descriptor(txt, alias):
    """Return the balanced `(description=...)` text for `alias` in a tnsnames.ora body, or None.
    Handles the single-line ADB entries and hand-edited multi-line ones."""
    import re
    m = re.search(r"(?im)^\s*" + re.escape(alias) + r"\s*=\s*", txt)
    if not m:
        return None
    i = m.end()
    depth = 0
    for j in range(i, len(txt)):
        ch = txt[j]
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return re.sub(r"\s+", " ", txt[i:j + 1]).strip()
    return None


def _inject_wallet_dir(desc, wallet_dir):
    """Return desc with the security clause rebuilt as
    (security=(MY_WALLET_DIRECTORY=\"<dir>/\")<existing inner groups>). MY_WALLET_DIRECTORY is its own
    paren group — the OCI TNS parser rejects unparen'd security params, so this mirrors the form OCI puts
    in its own working tnsnames entries."""
    import re
    m = re.search(r"(?i)\(security=\(", desc)
    if not m:
        return desc.rstrip()[:-1].rstrip() + ")(security=(MY_WALLET_DIRECTORY=\"%s/\"))" % wallet_dir
    start = m.start()                    # "(" of "(security="
    inner_group_open = start + 10        # "(" of the first inner group
    d = 1
    p = inner_group_open
    while p < len(desc):
        if desc[p] == "(":
            d += 1
        elif desc[p] == ")":
            d -= 1
            if d == 0:
                break
        p += 1
    inner_group = desc[inner_group_open:p]          # e.g. "(ssl_server_dn_match=yes)"
    new_sec = '(security=(MY_WALLET_DIRECTORY=\"%s/\")%s)' % (wallet_dir, inner_group)
    return desc[:start] + new_sec + desc[p + 1:]


def _atp_dsn_for_thick(alias, wallet_dir):
    """Build a self-contained Thick-mode DSN for an ADB alias from the wallet's OWN tnsnames.ora:
    resolves the alias to a full descriptor (no global tnsnames.ora lookup) and names the wallet via
    MY_WALLET_DIRECTORY. Strips retry_count/retry_delay so a bad connect fails fast. Returns None if the
    alias is not in the wallet's tnsnames.ora."""
    import re
    tpath = os.path.join(wallet_dir, "tnsnames.ora")
    if not os.path.exists(tpath):
        return None
    with open(tpath, errors="replace") as f:
        desc = _parse_tns_descriptor(f.read(), alias)
    if not desc:
        return None
    desc = re.sub(r"\(retry_count=\d+\)\s*", " ", desc)
    desc = re.sub(r"\(retry_delay=\d+\)\s*", " ", desc).strip()
    return _inject_wallet_dir(desc, wallet_dir)


def atp_connect(spec):
    """Remote (hub-side) connection for an Oracle ATP database.

    Preferred (no wallet password): python-oracledb THICK mode using an EXISTING Oracle Home on the hub.
    The ADB alias is resolved to a full descriptor from the wallet's OWN tnsnames.ora, with
    MY_WALLET_DIRECTORY injected, so the wallet is used directly — no global tnsnames.ora entry is needed
    and no wallet password is required (Thick reads the cwallet.sso SSO auto-login wallet). This is exactly
    how SQL Developer / sqlplus connect to ADB without a wallet password.

    Fallback (needs the wallet password): python-oracledb THIN + ewallet.pem + wallet_password. Thin cannot
    read the SSO wallet, so it needs the OCI wallet download password.

    spec = {user, password, dsn (alias or full descriptor), config_dir, wallet_location?,
            wallet_password?, timeout?, prefer? ("thick"|"thin", default "thick")}.
    """
    import oracledb
    cfg = spec["config_dir"]
    wl = spec.get("wallet_location") or cfg
    timeout = float(spec.get("timeout", 15))
    prefer = spec.get("prefer") or os.environ.get("DBOPS_ATP_PREFER", "thick")
    dsn = spec.get("dsn")
    is_alias = bool(dsn) and not dsn.strip().startswith("(")

    thick_ok = _init_thick_oracledb()
    if prefer == "thick" and thick_ok:
        kw = {"user": spec["user"], "password": spec["password"], "tcp_connect_timeout": timeout}
        if is_alias:
            thick_dsn = _atp_dsn_for_thick(dsn.strip(), cfg)
            if thick_dsn:
                kw["dsn"] = thick_dsn            # self-contained descriptor + MY_WALLET_DIRECTORY
            else:
                kw.update({"dsn": dsn, "config_dir": cfg, "wallet_location": wl})
        else:
            # full descriptor supplied: ensure it names the wallet (Thin-style wallet_location also ok)
            kw.update({"dsn": dsn, "wallet_location": wl})
        try:
            return oracledb.connect(**kw)
        except Exception as e:
            if not spec.get("wallet_password"):
                raise

    # Thin fallback (needs ewallet.pem + the OCI wallet password)
    thin_kw = {"user": spec["user"], "password": spec["password"], "config_dir": cfg,
               "tcp_connect_timeout": timeout}
    if is_alias:
        thin_kw["dsn"] = dsn
    else:
        thin_kw["dsn"] = dsn
    if os.path.exists(os.path.join(cfg, "ewallet.pem")):
        thin_kw["wallet_location"] = cfg
    if spec.get("wallet_password"):
        thin_kw["wallet_password"] = spec["wallet_password"]
    return oracledb.connect(**thin_kw)
def atp_mode():
    return "--atp" in sys.argv[1:]


class Unavailable(Exception):
    """A calm, expected reason a read cannot run (no monitoring credential on this host / database not open). run() prints it as
    {"state": <state>, "message": ...} with exit 0 so the UI shows a note + the way to fix it, not a red per-tab error."""
    def __init__(self, state, message):
        super().__init__(message)
        self.state, self.message = state, message


NOT_OPEN_ORA = ("ORA-01033", "ORA-01219", "ORA-12528", "ORA-01109")      # mounted / still opening / listener blocks non-sysdba on a mounted DB


def _box_cred():
    """The per-box db_credential.json through _secfile (1.21.0): owner + mode 0600 enforced. A file that cannot be
    made safe raises OSError, which _connect reports as 'no credential' (never used with loose permissions)."""
    import _secfile
    try:
        return _secfile.read_json(DB_CRED_FILE)
    except _secfile.Unsafe as e:
        raise OSError("credential refused: %s" % e)


def _connect(tag):
    if atp_mode():           # the hub passes the connection spec on STDIN (never on argv, never logged)
        try:
            spec = json.loads(sys.stdin.read())
            conn = atp_connect(spec)
        except SystemExit:
            raise
        except Exception as e:
            sys.stderr.write("%s: connect failed: %s\n" % (tag, e))
            sys.exit(3)
        return conn
    try:
        import _cred
        per = _cred.load(dbsid_arg())
        if per and per.get("ro"):                        # this database's own read-only account (never leaves the box)
            user, pw = per["ro"]["user"], per["ro"]["password"]
            dsn = dsn_arg() or per.get("connect_string") or None
        else:
            cred = _box_cred()
            user, pw = cred["user"], cred["password"]
            dsn = None
        if not dsn:
            dsn = dsn_arg() or _box_cred().get("connect_string", "localhost:1521/dbops")
    except SystemExit:
        raise
    except Exception as e:
        if isinstance(e, (OSError, KeyError, ValueError)):      # file missing / unreadable / malformed: a provisioning gap, not a crash
            raise Unavailable("no_credential", "No monitoring credential on this host (db_credential.json / db_creds/ missing or unreadable). "
                              "Add the read-only account via Admin → Registry → Provision.")
        sys.stderr.write("%s: cannot read local DB credential: %s\n" % (tag, e))
        sys.exit(2)
    try:
        import oracledb
    except Exception as e:
        sys.stderr.write("%s: python-oracledb not available: %s\n" % (tag, e))
        sys.exit(2)
    try:
        conn = oracledb.connect(user=user, password=pw, dsn=dsn)
    except Exception as e:
        if any(c in str(e) for c in NOT_OPEN_ORA):
            raise Unavailable("not_open", "The database is not open for normal logins (mounted / opening — e.g. a standby in recovery). "
                              "Only fixed-view reads that run locally (Data Guard, Instance, Parameters) are available until it opens.")
        sys.stderr.write("%s: connect failed: %s\n" % (tag, e))
        sys.exit(3)
    pdb = pdb_arg()
    if pdb:
        # PDB scope. Preferred: connect DIRECTLY to the PDB's own service. Every open PDB exposes a
        # service named after the PDB (e.g. PDB DEVPSS -> service "devpss"), so we build host:port/<pdb>
        # from this database's root DSN and connect straight into the PDB. This works with the normal
        # common (C##) RO account on ANY CDB (19c and 26ai) and needs no ALTER SESSION SET CONTAINER -
        # which some 19c CDBs refuse even when the grant is present.
        # Fallback (rare: a PDB with no same-named service): reconnect to the CDB root and switch.
        import re as _re
        m = _re.match(r"^([^:/]+):([0-9]+)/", (dsn or ""))
        pdsn = ("%s:%s/%s" % (m.group(1), m.group(2), pdb.lower())) if m else pdb.lower()
        try:
            conn.close()
        except Exception:
            pass
        try:
            conn = oracledb.connect(user=user, password=pw, dsn=pdsn)
            return conn          # already inside the PDB
        except Exception as e:
            sys.stderr.write("%s: direct connect to PDB service %s failed (%s); falling back to SET CONTAINER\n"
                             % (tag, pdsn, str(e).splitlines()[0]))
        # Fallback: reconnect to the CDB root and switch containers
        try:
            conn = oracledb.connect(user=user, password=pw, dsn=dsn)
        except Exception as e:
            sys.stderr.write("%s: cannot reconnect to CDB root for SET CONTAINER: %s\n" % (tag, str(e).splitlines()[0]))
            sys.exit(3)
        try:
            conn.cursor().execute("ALTER SESSION SET CONTAINER = " + pdb)
        except Exception as e:
            msg = str(e).splitlines()[0]
            try:
                c0 = conn.cursor(); c0.execute("SELECT COUNT(*) FROM v$pdbs"); npdb = c0.fetchone()[0]
            except Exception:
                npdb = None
            if "ORA-24964" in msg or "SET CONTAINER" in msg:
                if npdb == 0:
                    detail = ("cannot switch to PDB %s: direct connect to the PDB service also failed, and the "
                              "monitoring account %s cannot see any pluggable database in this CDB (v$pdbs empty) - "
                              "a common user cannot ALTER SESSION SET CONTAINER here. This CDB either has no "
                              "same-named service for the PDB, or container switching for common users is disabled."
                              % (pdb, user))
                else:
                    detail = ("cannot switch to PDB %s (ORA-24964): sees %d PDB(s) but the switch was refused - "
                              "check the PDB is open and the account is valid in it" % (pdb, npdb))
            else:
                detail = "cannot switch to PDB %s: %s" % (pdb, msg)
            sys.stderr.write("%s: %s\n" % (tag, detail))
            try:
                conn.close()
            except Exception:
                pass
            sys.exit(3)
    return conn


def rows(cur, sql, cols):
    """Run sql, return a list of {col: value} dicts (values JSON-safe)."""
    cur.execute(sql)
    out = []
    for r in cur.fetchall():
        out.append({c: _js(v) for c, v in zip(cols, r)})
    return out


def _js(v):
    if v is None or isinstance(v, (int, float, str, bool)):
        return v
    try:
        return float(v)          # Decimal
    except Exception:
        return str(v)


def run(tag, fn):
    """Connect, call fn(cursor) -> JSON-able object, print it. Handles errors/exit codes."""
    try:
        conn = _connect(tag)
    except Unavailable as u:
        sys.stdout.write(json.dumps({"state": u.state, "available": False, "message": u.message}) + "\n")
        return 0
    try:
        cur = conn.cursor()
        try:
            result = fn(cur)
        except Exception as e:
            sys.stderr.write("%s: query failed: %s\n" % (tag, e))
            return 4
        sys.stdout.write(json.dumps(result))
        sys.stdout.write("\n")
        return 0
    finally:
        try:
            conn.close()
        except Exception:
            pass
