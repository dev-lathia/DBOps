"""_cred.py — per-database credentials that live ONLY on this server (never sent to the hub).

db_creds/<SID>.json (dir 0700, files 0600, owned by oracle):
  {"sid": "...", "ro": {"user": "...", "password": "..."}, "wr": {"user": "...", "password": "..."} | null}
Written by provision_database, removed by deprovision_database, read by the read_* scripts / kill_session /
the agent's telemetry loop. When no per-database file exists everything falls back to the per-box
db_credential.json / db_write_credential.json exactly as before.

1.21.0: reads go through _secfile (owner + 0600/0700 enforced, looser modes tightened, unfixable ones refused =
treated as missing, with the reason on stderr); writes are atomic (temp file + rename), so a rotation can never
leave a half-written credential.
"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _secfile  # noqa: E402  (1.21.0: permission checks + atomic writes)

HERE = os.path.dirname(os.path.abspath(__file__))
CREDS_DIR = os.environ.get("DBOPS_DB_CREDS_DIR", os.path.join(HERE, "..", "db_creds"))
_SID = re.compile(r"^[A-Za-z0-9_+#.$\-]{1,64}$")


def path_for(sid):
    if not sid or not _SID.match(sid) or sid in (".", ".."):
        return None
    return os.path.join(CREDS_DIR, sid + ".json")


def load(sid):
    p = path_for(sid)
    if not p or not os.path.isfile(p):
        return None
    try:
        return _secfile.read_json(p)
    except _secfile.Unsafe as e:
        sys.stderr.write("credential refused: %s\n" % e)
        return None
    except Exception:
        return None


def save(sid, data):
    p = path_for(sid)
    if not p:
        raise ValueError("invalid SID")
    os.makedirs(CREDS_DIR, mode=0o700, exist_ok=True)
    try:
        os.chmod(CREDS_DIR, 0o700)
    except Exception:
        pass
    _secfile.write_atomic(p, data)


def remove(sid):
    p = path_for(sid)
    if p and os.path.isfile(p):
        os.remove(p)
        return True
    return False

