"""_redoadmin.py — shared helpers for the batch-20 redo / archivelog WRITE actions.

Same privileged path as startup_database: `sqlplus / as sysdba` (bequeath) as the `oracle` OS user, SID taken from
the hub registry and checked against oratab (see _orasys). Nothing free-form reaches SQL: numbers are int()-parsed,
the only strings that get spliced (a directory for a new redo member, file names built here) are regex-validated,
and every path the script uses for an EXISTING member comes from V$LOGFILE, not from the caller.

Every structural action defaults to a DRY RUN (--dry-run absent or true) that checks everything and returns the
exact statements it WOULD run; it only changes the database when --dry-run false is passed explicitly.
Output (one JSON line): {ok, dry_run, noop, steps:[{name,status,detail}], plan:[...], ...extra}
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _orasys  # noqa: E402

DIR_RE = re.compile(r"^/[A-Za-z0-9_./+$#\-]{1,400}$")
ORA_RE = re.compile(r"((?:ORA|RMAN|SP2)-\d{4,5}[^\n\r]*)")


def arg(name, default=None):
    a = sys.argv[1:]
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default


def int_arg(name, lo, hi):
    v = arg(name)
    try:
        n = int(str(v).strip())
    except Exception:
        return None
    return n if lo <= n <= hi else None


def bool_arg(name, default):
    v = arg(name)
    if v is None or str(v).strip() == "":
        return default
    return str(v).strip().lower() in ("true", "1", "yes")


class Out:
    def __init__(self):
        self.steps, self.plan, self.extra = [], [], {}
        self.ok, self.noop, self.dry_run = False, False, True

    def step(self, name, status, detail):
        self.steps.append({"name": name, "status": status, "detail": detail})

    def emit(self):
        d = {"ok": self.ok, "dry_run": self.dry_run, "noop": self.noop, "steps": self.steps, "plan": self.plan}
        d.update(self.extra)
        sys.stdout.write(json.dumps(d) + "\n")


def tagged(out_text, tag):
    """Lines '@@TAG|a|b|c' -> list of [a,b,c]."""
    res = []
    for ln in out_text.splitlines():
        if ln.startswith("@@" + tag + "|"):
            res.append([x.strip() for x in ln.split("|")[1:]])
    return res


FACTS_SQL = _orasys.PRELUDE + """\
SELECT '@@D|'||d.database_role||'|'||d.log_mode||'|'||d.open_mode||'|'||d.name FROM v$database d;
SELECT '@@I|'||i.status||'|'||i.thread#||'|'||i.instance_name FROM v$instance i;
SELECT '@@G|'||l.group#||'|'||l.thread#||'|'||l.bytes||'|'||l.members||'|'||l.status||'|'||l.archived FROM v$log l ORDER BY l.group#;
SELECT '@@M|'||f.group#||'|'||f.member||'|'||f.status||'|'||NVL(f.is_recovery_dest_file,'NO') FROM v$logfile f WHERE f.type='ONLINE' ORDER BY f.group#, f.member;
SELECT '@@P|'||name||'|'||NVL(value,'') FROM v$parameter WHERE name IN ('db_create_online_log_dest_1','db_create_online_log_dest_2','db_create_online_log_dest_3','db_create_file_dest','db_recovery_file_dest','db_recovery_file_dest_size');
SELECT '@@F|'||NVL(space_limit,0)||'|'||NVL(space_used,0)||'|'||NVL(space_reclaimable,0) FROM v$recovery_file_dest;
EXIT
"""


def load_facts(env):
    txt = _orasys.run_sqlplus(env, FACTS_SQL, timeout=40)
    f = {"raw": txt, "role": None, "log_mode": None, "open_mode": None, "db": None, "inst_status": None, "thread": 1,
         "groups": [], "members": {}, "params": {}, "fra": None}
    for r in tagged(txt, "D"):
        if len(r) >= 4:
            f["role"], f["log_mode"], f["open_mode"], f["db"] = r[0], r[1], r[2], r[3]
    for r in tagged(txt, "I"):
        if len(r) >= 3:
            f["inst_status"] = r[0]
            try:
                f["thread"] = int(r[1])
            except Exception:
                pass
    for r in tagged(txt, "G"):
        if len(r) >= 6:
            f["groups"].append({"group": int(r[0]), "thread": int(r[1]), "bytes": int(r[2]), "members": int(r[3]),
                                "status": r[4], "archived": r[5]})
    for r in tagged(txt, "M"):
        if len(r) >= 4:
            f["members"].setdefault(int(r[0]), []).append({"path": r[1], "status": r[2], "rdest": r[3] == "YES"})
    for r in tagged(txt, "P"):
        if len(r) >= 2:
            f["params"][r[0]] = r[1]
    for r in tagged(txt, "F"):
        if len(r) >= 3:
            f["fra"] = {"limit": int(r[0]), "used": int(r[1]), "reclaimable": int(r[2])}
    return f


def is_omf(f):
    p = f["params"]
    if any(p.get("db_create_online_log_dest_%d" % i) for i in (1, 2, 3)) or p.get("db_create_file_dest"):
        mem = [m for ms in f["members"].values() for m in ms]
        return bool(mem) and all("/o1_mf_" in m["path"] or m["rdest"] for m in mem)
    return False


def member_dirs(f, group=None):
    """Distinct directories of the existing online members (of one group, or of the highest-numbered one)."""
    g = group if group is not None else (max(f["members"]) if f["members"] else None)
    seen, dirs = set(), []
    for m in f["members"].get(g, []):
        d = os.path.dirname(m["path"])
        if d not in seen:
            seen.add(d)
            dirs.append(d)
    return dirs


def common_checks(out, sid, need_primary=True, need_open=True, need_archivelog=False):
    """Environment + state prechecks shared by every action. Returns (env, facts) or (None, None) after emitting."""
    try:
        env, src = _orasys.load_env(sid)
    except ValueError as e:
        out.step("environment", "error", str(e))
        out.emit()
        return None, None
    out.step("environment", "ok", "ORACLE_HOME %s (from %s)" % (env["ORACLE_HOME"], src))
    try:
        f = load_facts(env)
    except Exception as e:
        out.step("precheck", "error", "could not query the instance: %s" % ((str(e).splitlines() or [""])[0]))
        out.emit()
        return None, None
    if not f["role"]:
        out.step("precheck", "error", "instance %s is not reachable as SYSDBA (is it up?): %s" % (sid, (ORA_RE.findall(f["raw"]) or ["no answer"])[0][:160]))
        out.emit()
        return None, None
    out.step("precheck", "ok", "%s · %s · %s · %s" % (f["db"], f["role"], f["open_mode"], f["log_mode"]))
    if need_primary and f["role"] != "PRIMARY":
        out.step("role", "error", "this action runs on a PRIMARY database only (this one is %s)" % f["role"])
        out.emit()
        return None, None
    if need_open and "READ WRITE" not in (f["open_mode"] or ""):
        out.step("state", "error", "database must be open READ WRITE (is %s)" % f["open_mode"])
        out.emit()
        return None, None
    if need_archivelog and f["log_mode"] != "ARCHIVELOG":
        out.step("log mode", "error", "database is in NOARCHIVELOG mode — nothing is archived")
        out.emit()
        return None, None
    return env, f


def run_ddl(env, statements, timeout=120):
    """Run statements (each ends with ';'); returns (output, [errors])."""
    sql = _orasys.PRELUDE.replace("HEADING OFF FEEDBACK OFF", "HEADING OFF FEEDBACK ON") + "\n".join(statements) + "\nEXIT\n"
    out = _orasys.run_sqlplus(env, sql, timeout=timeout)
    return out, ORA_RE.findall(out)


def short(msg):
    return (msg or "")[:200]
