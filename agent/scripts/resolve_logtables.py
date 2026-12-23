#!/usr/bin/env python3
"""resolve_logtables --dbsid SID [--pdb NAME] — READ action (local sysdba). Finds, for THIS database, which schema owns each of the
DBA's own operational log tables. The table NAMES are constant across the estate; the OWNER differs per database
(ADMINDBA here, DBADMIN there, ...), so nothing may hard-code it — the hub stores what this reports in REG_DB_LOGTABLES and every
later read uses the stored owner.table for that database.

Per known table the answer is one of:
  RESOLVED   — exactly one non-Oracle-maintained owner has it
  AMBIGUOUS  — several owners have it; one is chosen (the one that holds data first, then alphabetical) and all are listed
  NOT_FOUND  — no owner has it in this database/container (this is NOT the same as 'exists but empty': has_data tells that apart)
"""
import sys

from _syssql import IDENT_RE, entry, need_instance, parse, row, sql_run

KNOWN = ["BACKUP_DETAILS", "ORA_ALERT_LOG_DETAILS", "ORA_ERROR_IGNORE_LIST", "DR_ALERT_HISTORY", "DOWNTIME_DETAILS", "DB_HEARTBEAT"]


def go(env, sid, pdb):
    names = ",".join("'%s'" % k for k in KNOWN)
    out = sql_run(env, sid, """
SELECT %s FROM dba_tables t JOIN dba_users u ON u.username = t.owner
 WHERE u.oracle_maintained = 'N' AND t.table_name IN (%s) ORDER BY t.table_name, t.owner;
""" % (row("T", "t.table_name", "t.owner"), names), container=pdb)
    need_instance(out)
    rows, errs = parse(out)
    warnings = []
    found = {}
    for name, owner in rows.get("T", []):
        if IDENT_RE.fullmatch(name) and IDENT_RE.fullmatch(owner):
            found.setdefault(name, []).append(owner)
        else:
            warnings.append("skipped %s.%s (unusual identifier)" % (owner, name))
    if not rows.get("T") and errs:
        raise RuntimeError(errs[0])

    # has-data probe for every candidate (one cheap statement each; identifiers were validated above)
    probes = ["SELECT %s FROM %s.%s WHERE ROWNUM <= 1;" % (row("D", "'%s'" % n, "'%s'" % o, "'1'"), o, n) for n, os_ in found.items() for o in os_]
    has = {}
    if probes:
        out2 = sql_run(env, sid, "\n".join(probes), container=pdb)
        r2, _e2 = parse(out2)
        has = {(n, o): True for n, o, _x in r2.get("D", [])}

    tables = []
    for k in KNOWN:
        owners = sorted(found.get(k, []), key=lambda o: (not has.get((k, o)), o))
        if not owners:
            tables.append({"kind": k, "resolved": False, "status": "NOT_FOUND", "owner": None, "table": None, "has_data": None, "candidates": []})
            continue
        tables.append({"kind": k, "resolved": True, "status": "RESOLVED" if len(owners) == 1 else "AMBIGUOUS", "owner": owners[0], "table": k,
                       "has_data": bool(has.get((k, owners[0]))), "candidates": owners})
        if len(owners) > 1:
            warnings.append("%s exists under several owners (%s) — using %s" % (k, ", ".join(owners), owners[0]))
    return {"pdb": pdb, "tables": tables, "warnings": warnings}


if __name__ == "__main__":
    sys.exit(entry("resolve_logtables", go))
