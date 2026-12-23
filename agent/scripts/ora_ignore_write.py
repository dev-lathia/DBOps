#!/usr/bin/env python3
"""ora_ignore_write --dbsid SID --owner OWNER --table TABLE --changes JSON — WRITE action (local sysdba). Batch 78b, feature plan D13.

Changes rows of a database's OWN ORA-error ignore table (the team's ORA_ERROR_IGNORE_LIST: ERROR_CODE, DB_ROLE, ENABLE, optional SRNO and
ERROR_INFO). The table stays the one source of truth; DBOps only sends changes. The hub fills --owner / --table / --dbsid from its registry
(REG_DB_LOGTABLES / REG_DATABASES), never from a person; they are re-validated here as identifiers.

Why local sysdba: the agent already READS this table that way (scripts/_alertwatch.py), the owner differs per database, and no DBOps
account needs a grant on the team's table. Nothing here accepts SQL: the statements are fixed text; the only spliced values are the
validated identifiers and the change values, which are checked against strict patterns (code, role, Y/N) or quoted (the note).

--changes: a JSON list, one item per change, at most 200:
    ["s", code, role, "Y"|"N", note]   set: update the rule's ENABLE / ERROR_INFO, or insert it when the table has no such rule
    ["d", code, role]                  del: delete the rule if it is there
  A rule is identified by ERROR_CODE + DB_ROLE (compared trimmed and upper-cased), exactly as the ORA-alert script reads it.
  Both kinds are safe to repeat. All changes run in ONE PL/SQL block: either every change is saved (one COMMIT) or none is (ROLLBACK).

Refuses (nothing written) when: the database is not open READ WRITE as a PRIMARY (a standby uses its primary's list), the table lacks
ERROR_CODE / DB_ROLE / ENABLE, or it has another NOT NULL column without a default (an insert would fail; say which).

Prints ONE JSON line: {"ok": true, "applied": n, "before": n, "after": n, "rules": [...]} (the table re-read after the commit).
Exit codes: 0 done, 2 bad argument, 3 cannot reach the instance, 4 refused or failed (message on stderr; nothing was written).
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _orasys  # noqa: E402
import _syssql  # noqa: E402

TAG = "ora_ignore_write"
CODE_RE = re.compile(r"^(ORA|TNS|UDE|EXP)-[0-9]{1,5}$")
ROLES = ("COMMON", "PRIMARY", "STANDBY")
MAX_CHANGES = 200
MAX_CHARS = 30000
INFO_MAX = 200
CTRL_RE = re.compile(r"[\x00-\x1f\x7f]")


class Refused(Exception):
    pass


def parse_changes(text):
    """The --changes value -> [("s", code, role, en, info) | ("d", code, role)]. Raises ValueError on anything unexpected."""
    if not text or len(text) > MAX_CHARS:
        raise ValueError("--changes is empty or longer than %d characters" % MAX_CHARS)
    try:
        items = json.loads(text)
    except ValueError:
        raise ValueError("--changes is not JSON")
    if not isinstance(items, list) or not items or len(items) > MAX_CHANGES:
        raise ValueError("--changes must be a list of 1 to %d changes" % MAX_CHANGES)
    out = []
    for it in items:
        if not isinstance(it, list) or len(it) < 3 or it[0] not in ("s", "d"):
            raise ValueError("a change must be [\"s\", code, role, Y|N, note] or [\"d\", code, role]")
        code, role = str(it[1]).strip().upper(), str(it[2]).strip().upper()
        if not CODE_RE.match(code):
            raise ValueError("invalid error code %r" % code[:20])
        if role not in ROLES:
            raise ValueError("invalid role %r" % role[:20])
        if it[0] == "d":
            out.append(("d", code, role))
            continue
        if len(it) != 5 or it[3] not in ("Y", "N"):
            raise ValueError("a set change needs Y or N and a note")
        info = it[4] if isinstance(it[4], str) else ""
        if len(info) > INFO_MAX or CTRL_RE.search(info):
            raise ValueError("a note must be at most %d printable characters" % INFO_MAX)
        out.append(("s", code, role, it[3], info.strip()))
    return out


def q(s):
    """A SQL string literal (single quotes doubled). Only used for validated values and the note (printable text, <= 200 chars)."""
    return "'" + str(s).replace("'", "''") + "'"


def plsql(owner, table, cols, changes):
    """The one PL/SQL block that applies every change (or none). cols = {COLUMN: {"nullable", "identity", "has_default", "len"}}."""
    t = "%s.%s" % (owner, table)
    has_info, has_srno = "ERROR_INFO" in cols, "SRNO" in cols and not cols["SRNO"]["identity"]
    info_len = cols["ERROR_INFO"]["len"] if has_info else 0
    key = "UPPER(TRIM(ERROR_CODE)) = %s AND UPPER(TRIM(DB_ROLE)) = %s"
    lines = ["SET SERVEROUTPUT ON SIZE UNLIMITED", "SET DEFINE OFF", "DECLARE", "  n NUMBER := 0;", "  s NUMBER;", "BEGIN"]
    for c in changes:
        k = key % (q(c[1]), q(c[2]))
        if c[0] == "d":
            lines.append("  DELETE FROM %s WHERE %s; n := n + SQL%%ROWCOUNT;" % (t, k))
            continue
        info = q(c[4][:info_len]) if has_info and c[4] else "NULL"
        upd = "ENABLE = %s%s" % (q(c[3]), (", ERROR_INFO = SUBSTRB(%s, 1, %d)" % (info, info_len)) if has_info else "")
        icols, ivals = ["ERROR_CODE", "DB_ROLE", "ENABLE"], [q(c[1]), q(c[2]), q(c[3])]
        if has_info:
            icols.append("ERROR_INFO"); ivals.append("SUBSTRB(%s, 1, %d)" % (info, info_len))
        pre = ""
        if has_srno:
            icols.insert(0, "SRNO"); ivals.insert(0, "s")
            pre = "SELECT NVL(MAX(SRNO), 0) + 1 INTO s FROM %s; " % t
        lines.append("  UPDATE %s SET %s WHERE %s; n := n + SQL%%ROWCOUNT;" % (t, upd, k))
        lines.append("  IF SQL%%ROWCOUNT = 0 THEN %sINSERT INTO %s (%s) VALUES (%s); n := n + 1; END IF;" % (pre, t, ", ".join(icols), ", ".join(ivals)))
    lines += ["  COMMIT;", "  DBMS_OUTPUT.PUT_LINE('@@N' || '%s' || n);" % _syssql.SEP,
              "EXCEPTION WHEN OTHERS THEN ROLLBACK; DBMS_OUTPUT.PUT_LINE('@@E' || '%s' || REPLACE(SQLERRM, CHR(10), ' '));" % _syssql.SEP, "END;", "/"]
    for ln in lines:
        if len(ln) > 2400:      # SQL*Plus refuses input lines over 2499 characters
            raise ValueError("a change is too long for SQL*Plus")
    return "\n".join(lines) + "\n"


def table_columns(env, sid, owner, table):
    out = _syssql.sql_run(env, sid, "SELECT %s FROM dba_tab_columns WHERE owner = '%s' AND table_name = '%s';" % (
        _syssql.row("C", "column_name", "nullable", "identity_column", "NVL(default_length, 0)", "char_length", "data_length"), owner, table), timeout=40)
    _syssql.need_instance(out)
    cols = {}
    for r in _syssql.parse(out)[0].get("C", []):
        clen = _syssql.num(r[4]) or 0
        cols[r[0]] = {"nullable": r[1] == "Y", "identity": r[2] == "YES", "has_default": (_syssql.num(r[3]) or 0) > 0, "len": int(clen or _syssql.num(r[5]) or 200)}
    return cols


def check(env, sid, owner, table):
    out = _syssql.sql_run(env, sid, "SELECT %s FROM v$database;" % _syssql.row("D", "database_role", "open_mode"), timeout=40)
    _syssql.need_instance(out)
    d = (_syssql.parse(out)[0].get("D") or [[None, None]])[0]
    if d[0] != "PRIMARY" or d[1] != "READ WRITE":
        raise Refused("the database is %s / %s: only a primary open READ WRITE can be changed (a standby uses its primary's list)" % (d[0], d[1]))
    cols = table_columns(env, sid, owner, table)
    if not cols:
        raise Refused("%s.%s does not exist" % (owner, table))
    if not {"ERROR_CODE", "DB_ROLE", "ENABLE"} <= set(cols):
        raise Refused("%s.%s lacks ERROR_CODE / DB_ROLE / ENABLE" % (owner, table))
    ours = {"ERROR_CODE", "DB_ROLE", "ENABLE", "ERROR_INFO", "SRNO"}
    blocking = sorted(c for c, v in cols.items() if c not in ours and not v["nullable"] and not v["has_default"] and not v["identity"])
    if blocking:
        raise Refused("%s.%s has required column(s) DBOps does not fill: %s" % (owner, table, ", ".join(blocking)))
    return cols


def main(argv=None):
    a = sys.argv[1:] if argv is None else argv
    sys.argv = [sys.argv[0]] + a
    sid = _syssql.arg("--dbsid")
    if not _orasys.valid_sid(sid):
        sys.stderr.write("%s: missing or invalid --dbsid\n" % TAG)
        return 2
    owner, table = _syssql.ident_arg("--owner"), _syssql.ident_arg("--table")
    if "IGNORE" not in table:
        sys.stderr.write("%s: %s is not an ignore table\n" % (TAG, table))
        return 2
    try:
        changes = parse_changes(_syssql.arg("--changes"))
    except ValueError as e:
        sys.stderr.write("%s: %s\n" % (TAG, e))
        return 2
    try:
        env, _src = _orasys.load_env(sid)
    except ValueError as e:
        sys.stderr.write("%s: %s\n" % (TAG, e))
        return 3
    import _alertwatch
    try:
        cols = check(env, sid, owner, table)
        before = _alertwatch._own_rules(sid, owner, table)
        out = _syssql.sql_run(env, sid, plsql(owner, table, cols, changes), timeout=90)
        _syssql.need_instance(out)
        got = _syssql.parse(out)[0]
        if got.get("E"):
            raise Refused("nothing was written: " + _syssql.mask(got["E"][0][0])[:300])
        if not got.get("N"):
            errs = [ln for ln in out.splitlines() if re.match(r"\s*(ORA|SP2|PLS)-\d+", ln)]
            raise Refused("nothing was written: " + (_syssql.mask(errs[0])[:300] if errs else "the change block did not report back"))
        applied = _syssql.num(got["N"][0][0]) or 0
        after = _alertwatch._own_rules(sid, owner, table)
    except Refused as e:
        sys.stderr.write("%s: %s\n" % (TAG, e))
        return 4
    except Exception as e:
        sys.stderr.write("%s: %s\n" % (TAG, str(e).splitlines()[0][:300] if str(e) else type(e).__name__))
        return 4
    print(json.dumps({"ok": True, "applied": applied, "before": len(before), "after": len(after), "rules": after}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
