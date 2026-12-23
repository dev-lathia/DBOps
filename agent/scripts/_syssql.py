"""_syssql.py — shared plumbing for the batch-24 READ actions that use LOCAL `sqlplus / as sysdba` (bequeath).

Why bequeath for these: they read dictionary / V$ facts and the DBA's own log tables (e.g. ADMINDBA.BACKUP_DETAILS), whose OWNER
differs per database. Bequeath sees every owner, needs no grants and works whatever the instance state — the same precedent as
PDB discovery. Nothing here accepts SQL from outside: statements are fixed text; the only spliced values are identifiers that
were validated against a strict pattern (SID, PDB name, owner, table).

Output convention: every result row is printed as  @@TAG~|~f1~|~f2 ...  (printable ASCII delimiter, one row per line,
newlines inside values removed) and parsed back here.
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _orasys  # noqa: E402

SEP = "~|~"
IDENT_RE = re.compile(r"^[A-Z][A-Z0-9_$#]{0,127}$")
PRELUDE = ("SET HEADING OFF FEEDBACK OFF PAGESIZE 0 LINESIZE 32767 TRIMSPOOL ON TRIMOUT ON TAB OFF VERIFY OFF ECHO OFF "
           "LONG 32767 SERVEROUTPUT OFF\nWHENEVER SQLERROR CONTINUE\n")
SECRET_RE = re.compile(r"password|passwd|pwd\s*=", re.I)

# ATP mode (DEV hand-edit, adopted by Batch 66): with --atp the same reads run over the hub's ATP connection instead of / as sysdba.
_ATP_SPEC = None

def _set_atp_spec(spec):
    global _ATP_SPEC
    _ATP_SPEC = spec

def _atp_exec(body, container=None, timeout=120):
    import os as _os
    sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))   # Batch 66: _dbread sits next to this file (no hard-coded install path)
    import _dbread
    conn = _dbread.atp_connect(_ATP_SPEC)
    cur = conn.cursor()
    out_lines = []
    try:
        if container:
            if not IDENT_RE.fullmatch(container):
                raise ValueError("invalid container name")
            try:
                cur.execute("ALTER SESSION SET CONTAINER = " + container)
            except Exception as e:
                out_lines.append(str(e).splitlines()[0][:200])
        for stmt in body.split(";"):
            st = stmt.strip()
            if not st or st.upper() == "EXIT":
                continue
            try:
                cur.execute(st)
                for r in cur.fetchall():
                    out_lines.append(str(r[0]))
            except Exception as e:
                out_lines.append(str(e).splitlines()[0][:200])
    finally:
        try:
            conn.close()
        except Exception:
            pass
    return ("\n".join(out_lines) + "\n") if out_lines else ""



def arg(name):
    a = sys.argv[1:]
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else None


def ident_arg(name, required=True):
    """A validated Oracle identifier from argv (upper-cased). Exits 2 on anything unusual."""
    v = arg(name)
    if v is None:
        if required:
            sys.stderr.write("missing %s\n" % name)
            sys.exit(2)
        return None
    v = v.strip().upper()
    if not IDENT_RE.fullmatch(v):
        sys.stderr.write("invalid %s value\n" % name)
        sys.exit(2)
    return v


def clean(expr):
    """SQL text: a column/expression made single-line, NULL-safe and string-typed."""
    return "REPLACE(REPLACE(NVL(TO_CHAR(%s),' '),CHR(10),' '),CHR(13),' ')" % expr


NL = "~NL~"


def clean_nl(expr):
    """Like clean() but keeps line breaks (as a marker) — for multi-line text such as an alert-log context block."""
    return "REPLACE(REPLACE(NVL(TO_CHAR(%s),' '),CHR(13),''),CHR(10),'%s')" % (expr, NL)


def row_nl(tag, *exprs):
    return "'@@%s'||'%s'||%s" % (tag, SEP, ("||'%s'||" % SEP).join(clean_nl(e) for e in exprs))


def unnl(v):
    return (v or "").replace(NL, "\n").strip()


MASKS = [(re.compile(r"(?i)(identified\s+by\s+)(\"[^\"]*\"|\S+)"), r"\1***"), (re.compile(r"(?i)\b(password|passwd|pwd)\s*=\s*\S+"), r"\1=***")]


def mask(text):
    """Hide anything that looks like a credential (alert logs / DBA notes can contain DDL or connect strings)."""
    for rx, rep in MASKS:
        text = rx.sub(rep, text)
    return text


def row(tag, *exprs):
    """SQL select-list item that prints one parseable row."""
    return "'@@%s'||'%s'||%s" % (tag, SEP, ("||'%s'||" % SEP).join(clean(e) for e in exprs))


def sql_run(env, sid, body, container=None, timeout=120):
    """Run a SQL body as SYSDBA on the local instance (optionally inside a PDB). Returns stdout text."""
    if _ATP_SPEC is not None:
        return _atp_exec(body, container=container, timeout=timeout)
    pre = PRELUDE
    if container:
        if not IDENT_RE.fullmatch(container):
            raise ValueError("invalid container name")
        pre += "ALTER SESSION SET CONTAINER = %s;\n" % container
    return _orasys.run_sqlplus(env, pre + body + "\nEXIT\n", timeout=timeout)


def parse(out):
    """-> (rows_by_tag {tag: [[fields...], ...]}, ora_errors [first line of each ORA-/SP2- message])."""
    rows, errs = {}, []
    for ln in out.splitlines():
        if ln.startswith("@@"):
            parts = ln[2:].split(SEP)
            rows.setdefault(parts[0], []).append([p.strip() for p in parts[1:]])
        else:
            m = re.match(r"\s*((ORA|SP2|PLS)-\d+.*)", ln)
            if m:
                errs.append(m.group(1)[:200])
    return rows, errs


def num(v):
    try:
        return float(v) if v not in ("", None) and "." in str(v) else int(v)
    except Exception:
        return None


def hms_to_s(v):
    """'HH:MM:SS' -> seconds (None when it is not that shape — the source column is free text)."""
    m = re.fullmatch(r"\s*(\d+):(\d{1,2}):(\d{1,2})\s*", v or "")
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3)) if m else None


def entry(tag, fn):
    """Common main(): parse --dbsid, load env, run fn(env, sid, container), print ONE json document.
    Exit codes follow the other read actions: 2 bad argument, 3 cannot reach the instance, 4 query failed.
    With --atp (spec on stdin) the reads run over the ATP connection (see _atp_exec); used only by the hub for ATP databases."""
    if "--atp" in sys.argv:
        try:
            _spec = json.load(sys.stdin)
        except Exception as _e:
            sys.stderr.write(tag + ": bad --atp spec on stdin: " + str(_e) + "\n")
            return 2
        _set_atp_spec(_spec)
        pdb = ident_arg("--pdb", required=False)
        _env = {"ORACLE_HOME": os.environ.get("ORACLE_HOME", "")}
        try:
            res = fn(_env, "ATP", pdb)
        except NotOpen:
            res = {"state": "not_open", "available": False, "tag": tag, "message": "database not open"}
        except Exception as _e:
            res = {"available": False, "state": "no_credential", "tag": tag, "message": str(_e).splitlines()[0][:300]}
        print(json.dumps(res))
        return 0
    sid = arg("--dbsid")
    if not _orasys.valid_sid(sid):
        sys.stderr.write("%s: missing or invalid --dbsid\n" % tag)
        return 2
    pdb = ident_arg("--pdb", required=False)
    try:
        env, _src = _orasys.load_env(sid)
    except ValueError as e:
        sys.stderr.write("%s: %s\n" % (tag, e))
        return 3
    try:
        res = fn(env, sid, pdb)
    except NotOpen:
        res = {"state": "not_open", "available": False, "tag": tag,
               "message": "The database is mounted but not open (a standby in recovery?) — this view reads user tables, which need an open database."}
    except ValueError as e:
        sys.stderr.write("%s: %s\n" % (tag, e))
        return 3
    except Exception as e:  # noqa: BLE001
        sys.stderr.write("%s: %s\n" % (tag, str(e).splitlines()[0][:200] if str(e) else type(e).__name__))
        return 4
    sys.stdout.write(json.dumps(res) + "\n")
    return 0


class NotOpen(Exception):
    """The database is only MOUNTED/NOMOUNT (e.g. a physical standby in recovery): user tables cannot be read. A real STATE, not a failure —
    entry() turns it into {"state":"not_open", ...} with exit 0 so the UI shows a calm note instead of a red ORA-01219."""


def need_instance(out):
    """Raise a clean ValueError when the instance is down / unreachable; NotOpen when it is up but not open (ORA-01219 / ORA-01109)."""
    if re.search(r"ORA-01219|ORA-01109", out, re.I) and "@@" not in out:
        raise NotOpen("database not open")
    if re.search(r"ORA-01034|ORA-27101|idle instance|ORA-12162|ORA-01012", out, re.I) and "@@" not in out:
        raise ValueError("instance is not running or not reachable locally")
