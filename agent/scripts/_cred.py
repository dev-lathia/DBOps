"""_cred.py — per-database credentials that live ONLY on this server (never sent to the hub).

db_creds/<SID>.json (dir 0700, files 0600, owned by oracle):
  {"sid": "...", "ro": {"user": "...", "password": "..."}, "wr": {"user": "...", "password": "..."} | null}
Written by provision_database, removed by deprovision_database, read by the read_* scripts / kill_session /
the agent's telemetry loop. When no per-database file exists everything falls back to the per-box
db_credential.json / db_write_credential.json exactly as before.
"""
import json
import os
import re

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
        with open(p) as f:
            return json.load(f)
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
    fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(data, f)
    os.chmod(p, 0o600)


def remove(sid):
    p = path_for(sid)
    if p and os.path.isfile(p):
        os.remove(p)
        return True
    return False

