"""_agent_base.py — moved VERBATIM from dbops_agent.py (code reform D4c, agent 1.25.0). dbops_agent.py imports these names back
(the same objects), so the agent behaves exactly as before. Edit the code HERE, not in dbops_agent.py.
Paths, logging and the two loaders every part of the agent shares (secret files, scripts/sql). The paths are the
same as before: AGENT_HOME is the agent's install folder (the folder of dbops_agent.py, the parent of scripts/).
"""
import argparse
import os
import shutil
import socket
import sys
import time
import json
import re
import urllib.request
import urllib.error
import subprocess
import threading
import urllib.parse

AGENT_HOME = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # .../<agent>/scripts/_agent_base.py -> .../<agent>

CRED_FILE = os.environ.get("DBOPS_CRED_FILE", os.path.join(AGENT_HOME, "agent_credential"))
SERVER_ID_FILE = os.path.join(AGENT_HOME, "agent_server_id")
# Phase 2: LOCAL DB monitoring credential — a SEPARATE file from the hub credential.
# Plain password file (architecture doc §4.2: in-place plain password, owned by oracle,
# chmod 600, no wallet). Read ONCE at startup, used locally only, NEVER sent to the
# hub / logged / put in any payload. Format: one JSON object:
#   {"user": "DBOPS_RO", "password": "ro_temp_1", "connect_string": "localhost:1521/dbops"}
DB_CRED_FILE = os.environ.get("DBOPS_DB_CRED_FILE", os.path.join(AGENT_HOME, "db_credential.json"))
# Phase 4: SEPARATE write-capable DB credential (principle #1 — read and write
# always use distinct credentials). kill_session.py reads this. NEVER reuse
# DB_CRED_FILE for write actions.
DB_WRITE_CRED_FILE = os.environ.get("DBOPS_DB_WRITE_CRED_FILE", os.path.join(AGENT_HOME, "db_write_credential.json"))
# Flag: which databases (by REG_DATABASES id) are expected on this host. If empty
# ("0" or unset), the agent treats this as a pure-OS box and never opens a DB
# connection. Set at install time for DB hosts.
DB_IDS_FILE = os.environ.get("DBOPS_DB_IDS_FILE", os.path.join(AGENT_HOME, "db_ids.txt"))
DB_CREDS_DIR = os.path.join(AGENT_HOME, "db_creds")   # <SID>.json, written by provision_database
# Phase 3: job-poll/write-action channel.
# Local action catalog file (JSON): the set of ACT_CATALOG rows this agent is
# synced to. Starts empty; refreshed from the catalog_delta on poll responses.
CATALOG_FILE = os.environ.get("DBOPS_CATALOG_FILE", os.path.join(AGENT_HOME, "action_catalog.json"))
# Base dir holding the action scripts the catalog's script_ref points at (resolved
# locally; the agent only ever runs scripts in this dir by the exact name it has
# locally synced — never an arbitrary path).
SCRIPTS_DIR = os.path.join(AGENT_HOME, "scripts")


def _q(name):
    """A fixed statement from scripts/sql/<name>.sql (code reform D4b, 1.24.0: the collector's SQL lives there,
    verbatim). A missing file raises a clear error; collect_db reports it on the database ("connected, but the
    monitoring queries failed: agent package incomplete …") and the SYSDBA probes return None, as for any failure."""
    if SCRIPTS_DIR not in sys.path:
        sys.path.insert(0, SCRIPTS_DIR)
    import _sql
    try:
        return _sql.load(name)
    except OSError:
        raise RuntimeError("agent package incomplete: scripts/sql/%s.sql missing — update the agent" % name)


def _sec():
    """scripts/_secfile.py (1.21.0): the one reader/writer of secret files (owner + 0600/0700 enforced, atomic writes)."""
    if SCRIPTS_DIR not in sys.path:
        sys.path.insert(0, SCRIPTS_DIR)
    import _secfile
    return _secfile


def log(msg):
    sys.stdout.write("[dbops_agent] %s\n" % msg)
    sys.stdout.flush()
