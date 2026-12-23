"""_sql.py — the agent's shared SQL folder (code reform D4a, agent 1.23.0).

ONE definition per fact: a statement that more than one part of the agent needs (the collector in dbops_agent.py
and a READ action, or two READ actions) lives in scripts/sql/<name>.sql and every user loads it from here, so a
fix lands everywhere at once (roadmap B5).

Why scripts/sql and not a top-level sql/: the updater already installed on every server (scripts/update_agent.py)
copies only dbops_agent.py and scripts/*. Anything outside scripts/ would never reach an agent that updates itself
from an older version. The hub packages scripts/sql/*.sql (services/install.js packageFileList).

File format: optional header lines starting with "--" (documentation: what the statement is, who uses it); the
header is removed, the rest is the statement exactly as sent to Oracle (trailing whitespace removed). No binds are
spliced in here and no caller-supplied text ever reaches a statement.
"""
import os
import re

SQL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sql")
_NAME = re.compile(r"[a-z][a-z0-9_]{0,63}")
_cache = {}


def load(name):
    """The statement in scripts/sql/<name>.sql. Raises ValueError for a bad name and OSError when the file is
    missing (an agent package without scripts/sql — the callers report that instead of guessing)."""
    if not isinstance(name, str) or not _NAME.fullmatch(name):
        raise ValueError("invalid SQL name: %r" % (name,))
    if name not in _cache:
        with open(os.path.join(SQL_DIR, name + ".sql"), encoding="utf-8") as f:
            lines = f.read().split("\n")
        while lines and lines[0].lstrip().startswith("--"):
            lines.pop(0)
        text = "\n".join(lines).strip()
        if not text:
            raise ValueError("empty SQL file: %s.sql" % name)
        _cache[name] = text
    return _cache[name]
