#!/usr/bin/env python3
"""read_alert_history --dbsid SID --logowner O --logtable T [--ignoreowner O2 --ignoretable T2] [--days N] [--dbname X] [--mode list|detail --srno N]
READ action (local sysdba). The HISTORICAL alert-log record: what the monitoring script (v4) logged into <owner>.ORA_ALERT_LOG_DETAILS — already
de-noised at write time by <owner>.ORA_ERROR_IGNORE_LIST. Owners come from the hub's REG_DB_LOGTABLES (they differ per database) and are validated.

  list   : rows in the last N days (newest first, capped), exact per-day and per-code aggregates over the WHOLE range (not just the capped rows),
           the filter facets (database names, servers, roles, PDBs) and the ACTIVE ignore rules (so the live view can mark the same noise).
  detail : one row by SRNO with its full error line, context block (10 lines either side) and DBA remarks.
The time of an entry is ERROR_TIMESTAMP (parsed from the alert log) and, when the script could not detect one, ENT_DATE (when it was logged).
Ages are computed inside the database (SYSDATE) — no raw date ever reaches JSON. Tolerates column drift; credential-looking text is masked."""
import re
import sys

from _syssql import IDENT_RE, arg, entry, ident_arg, mask, need_instance, num, parse, row, row_nl, sql_run, unnl  # noqa: F401

ROW_CAP = 500
COLS = ["SRNO", "SERVER_IP", "DB_NAME", "DB_ROLE", "PDB_NAME", "ALERT_LOG_PATH", "ERROR_TIMESTAMP", "ERROR_OCCURRENCE", "ERROR_CODE", "ERROR_LINE", "CONTEXT_BLOCK", "REMARKS", "ENT_DATE"]


def int_opt(name, default, lo, hi):
    v = arg(name)
    if v is None:
        return default
    if not re.fullmatch(r"\d{1,10}", v):
        sys.stderr.write("invalid %s\n" % name)
        sys.exit(2)
    return max(lo, min(hi, int(v)))


def have_cols(env, sid, pdb, owner, table):
    out = sql_run(env, sid, "SELECT %s FROM dba_tab_columns WHERE owner = '%s' AND table_name = '%s';" % (row("C", "column_name"), owner, table), container=pdb)
    need_instance(out)
    return {r[0] for r in parse(out)[0].get("C", [])}


def go(env, sid, pdb):
    owner, table = ident_arg("--logowner"), ident_arg("--logtable")
    ig_owner, ig_table = ident_arg("--ignoreowner", required=False), ident_arg("--ignoretable", required=False)
    dbname = ident_arg("--dbname", required=False)
    mode = arg("--mode") or "list"
    if mode not in ("list", "detail"):
        raise ValueError("unknown --mode")
    days = int_opt("--days", 14, 1, 365)
    full = "%s.%s" % (owner, table)
    have = have_cols(env, sid, pdb, owner, table)
    if not have:
        return {"found": False, "owner": owner, "table": table, "message": "%s was not found in this database/container" % full}
    if "ERROR_CODE" not in have or not ({"ERROR_TIMESTAMP", "ENT_DATE"} & have):
        return {"found": True, "usable": False, "owner": owner, "table": table, "message": "%s lacks ERROR_CODE or a timestamp column" % full}
    when = "NVL(ERROR_TIMESTAMP, ENT_DATE)" if {"ERROR_TIMESTAMP", "ENT_DATE"} <= have else ("ERROR_TIMESTAMP" if "ERROR_TIMESTAMP" in have else "ENT_DATE")

    def c(col, sub=None):
        return "NULL" if col not in have else ("SUBSTR(%s,1,%d)" % (col, sub) if sub else col)
    base = "(SELECT t.*, %s w FROM %s t)" % (when, full)

    if mode == "detail":
        srno = int_opt("--srno", None, 1, 10 ** 10)
        if srno is None or "SRNO" not in have:
            raise ValueError("--srno is required")
        out = sql_run(env, sid, "SELECT %s FROM %s WHERE SRNO = %d;" % (
            row_nl("E", "SRNO", "TO_CHAR(w,'YYYY-MM-DD HH24:MI:SS')", c("SERVER_IP"), c("DB_NAME"), c("DB_ROLE"), c("PDB_NAME"), c("ALERT_LOG_PATH"), c("ERROR_OCCURRENCE"), c("ERROR_CODE"),
                   c("ERROR_LINE", 4000), c("CONTEXT_BLOCK", 4000), c("REMARKS", 4000)), base, srno), container=pdb, timeout=60)
        need_instance(out)
        r = (parse(out)[0].get("E") or [None])[0]
        if not r:
            return {"found": True, "usable": True, "detail": None, "owner": owner, "table": table}
        r = r + [""] * (12 - len(r))
        keys = ["srno", "at", "server_ip", "db_name", "db_role", "pdb_name", "path", "occurrences", "code", "line", "context", "remarks"]
        d = {k: (mask(unnl(v)) if k in ("line", "context", "remarks") else (unnl(v) or None)) for k, v in zip(keys, r)}
        d["srno"], d["occurrences"] = num(d["srno"]), num(d["occurrences"])
        return {"found": True, "usable": True, "owner": owner, "table": table, "detail": d}

    where = "w >= SYSDATE - %d" % days
    scope = where + (" AND UPPER(%s) = '%s'" % (c("DB_NAME"), dbname) if dbname and "DB_NAME" in have else "")
    occ = "NVL(%s,1)" % ("ERROR_OCCURRENCE" if "ERROR_OCCURRENCE" in have else "NULL")
    stm = [
        "SELECT %s FROM (SELECT x.*, ROW_NUMBER() OVER (ORDER BY w DESC, %s DESC) rn FROM %s x WHERE %s) WHERE rn <= %d ORDER BY rn;" % (
            row("H", c("SRNO"), "TO_CHAR(w,'YYYY-MM-DD HH24:MI:SS')", "ROUND((SYSDATE - w) * 24, 1)", c("SERVER_IP"), c("DB_NAME"), c("DB_ROLE"), c("PDB_NAME"), occ, c("ERROR_CODE"), c("ERROR_LINE", 300), c("REMARKS", 200)),
            "SRNO" if "SRNO" in have else "w", base, scope, ROW_CAP),
        "SELECT %s FROM %s WHERE %s GROUP BY TRUNC(w) ORDER BY TRUNC(w);" % (row("D", "TO_CHAR(TRUNC(w),'YYYY-MM-DD')", "COUNT(*)", "SUM(%s)" % occ), base, scope),
        "SELECT %s FROM (SELECT %s FROM %s WHERE %s GROUP BY ERROR_CODE ORDER BY SUM(%s) DESC) WHERE ROWNUM <= 40;" % (
            row("K", "k1", "k2", "k3", "k4", "k5"), "ERROR_CODE k1, COUNT(*) k2, SUM(%s) k3, TO_CHAR(MAX(w),'YYYY-MM-DD HH24:MI:SS') k4, ROUND((SYSDATE - MAX(w)) * 24, 1) k5" % occ, base, scope, occ),
        "SELECT %s FROM %s WHERE %s;" % (row("Z", "COUNT(*)", "SUM(%s)" % occ, "TO_CHAR(MAX(w),'YYYY-MM-DD HH24:MI:SS')", "ROUND((SYSDATE - MAX(w)) * 24, 1)"), base, scope),
        "SELECT %s FROM %s;" % (row("T", "COUNT(*)", "TO_CHAR(MIN(w),'YYYY-MM-DD')"), base),
        "SELECT %s FROM v$database;" % row("R", "database_role", "name"),
    ]
    for tag, col in (("N", "DB_NAME"), ("S", "SERVER_IP"), ("O", "DB_ROLE"), ("P", "PDB_NAME")):
        if col in have:
            stm.append("SELECT %s FROM (SELECT DISTINCT %s v FROM %s WHERE %s AND %s IS NOT NULL) WHERE ROWNUM <= 50;" % (row(tag, "v"), col, base, where, col))
    out = sql_run(env, sid, "\n".join(stm), container=pdb, timeout=90)
    need_instance(out)
    rows, errs = parse(out)
    if errs and not rows.get("Z"):
        raise RuntimeError(errs[0])

    keys = ["srno", "at", "age_h", "server_ip", "db_name", "db_role", "pdb_name", "occurrences", "code", "line", "remarks"]
    items = []
    for r in rows.get("H", []):
        d = dict(zip(keys, r + [""] * (len(keys) - len(r))))
        d = {k: (None if v in ("", " ") else v) for k, v in d.items()}
        d["srno"], d["age_h"], d["occurrences"] = num(d["srno"]), num(d["age_h"]), num(d["occurrences"])
        d["line"], d["remarks"] = mask(d["line"] or ""), mask(d["remarks"] or "") or None
        items.append(d)
    z = (rows.get("Z") or [[0, 0, None, None]])[0]
    t = (rows.get("T") or [[0, None]])[0]
    role = (rows.get("R") or [[None, None]])[0]

    rules, rules_msg = [], None
    if ig_owner and ig_table:
        igc = have_cols(env, sid, pdb, ig_owner, ig_table)
        if {"ERROR_CODE", "DB_ROLE", "ENABLE"} <= igc:
            o2 = sql_run(env, sid, "SELECT %s FROM %s.%s ORDER BY DB_ROLE, ERROR_CODE;" % (row("X", "SRNO" if "SRNO" in igc else "NULL", "ERROR_CODE", "DB_ROLE", "ENABLE", "SUBSTR(%s,1,200)" % ("ERROR_INFO" if "ERROR_INFO" in igc else "NULL")), ig_owner, ig_table), container=pdb, timeout=60)
            rules = [{"srno": num(r[0]), "code": r[1], "role": r[2], "enabled": r[3] == "Y", "info": None if r[4] == " " else r[4]} for r in parse(o2)[0].get("X", [])]
        else:
            rules_msg = "%s.%s lacks ERROR_CODE / DB_ROLE / ENABLE" % (ig_owner, ig_table)
    return {"found": True, "usable": True, "owner": owner, "table": table, "days": days, "dbname": dbname, "db_role": role[0], "db_name": role[1],
            "rows": items, "truncated": num(z[0]) is not None and num(z[0]) > len(items), "range_rows": num(z[0]), "range_occurrences": num(z[1]), "last_at": z[2], "last_age_h": num(z[3]),
            "table_rows": num(t[0]), "oldest": t[1],
            "by_day": [{"day": r[0], "rows": num(r[1]), "occurrences": num(r[2])} for r in rows.get("D", [])],
            "by_code": [{"code": r[0], "rows": num(r[1]), "occurrences": num(r[2]), "last_at": r[3], "last_age_h": num(r[4])} for r in rows.get("K", [])],
            "names": [r[0] for r in rows.get("N", [])], "servers": [r[0] for r in rows.get("S", [])], "roles": [r[0] for r in rows.get("O", [])], "pdbs": [r[0] for r in rows.get("P", [])],
            "rules": rules, "rules_message": rules_msg, "columns_missing": [x for x in COLS if x not in have], "warnings": ([errs[0]] if errs else [])}


if __name__ == "__main__":
    sys.exit(entry("read_alert_history", go))
