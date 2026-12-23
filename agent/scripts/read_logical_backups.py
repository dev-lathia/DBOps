#!/usr/bin/env python3
"""read_logical_backups --dbsid SID [--pdb NAME] --logowner OWNER --logtable TABLE — READ action (local sysdba).
The Data Pump (expdp) backup history that the daily logical-backup script writes into <owner>.BACKUP_DETAILS. The owner/table come
from the hub's REG_DB_LOGTABLES (resolved per database) and are validated as identifiers here.

Reads only facts; the 3-tier status (Successful / Failed/Warning / Failed) is the script's own and is passed through unchanged.
Tolerates column drift: columns that an older copy of the table lacks come back as null instead of failing the whole read.
Ages are computed inside the database (SYSDATE vs BKP_DATE) so they share one clock and no raw date ever reaches JSON."""
import re
import sys

from _syssql import SECRET_RE, arg, entry, hms_to_s, ident_arg, need_instance, num, parse, row, sql_run  # noqa: F401

COLS = ["SRNO", "BKP_DATE", "DB_NAME", "IP_ADDRESS", "BACKUP_TYPE", "BACKUP_CLASS", "BACKUP_STATUS", "SIZE_MB", "SIZE_GZIP_MB", "TOTAL_DB_SIZE_MB",
        "BKP_START_TIME", "BKP_END_TIME", "BKP_TIME_TAKEN", "ZIP_STATUS", "ZIP_TIME_TAKEN", "SCP_STATUS", "SCP_TIME_TAKEN",
        "SCRIPT_TOTAL_TIME", "ERROR_DETAILS", "ACTIONS_TAKEN"]
REQUIRED = ["BKP_DATE", "BACKUP_CLASS", "BACKUP_STATUS"]


def go(env, sid, pdb):
    owner, table = ident_arg("--logowner"), ident_arg("--logtable")
    # R6a: paginate the history window. Default keeps the historical 60 as the first page.
    def _int(v, dflt, lo, hi):
        try:
            return max(lo, min(int(v), hi))
        except (TypeError, ValueError):
            return dflt
    limit = _int(arg("--limit"), 60, 1, 500)
    offset = _int(arg("--offset"), 0, 0, 100000)
    since = arg("--since")
    if since is not None and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", since):
        since = None
    win = (" WHERE BKP_DATE >= TO_DATE(%s, %s)" % (chr(39) + since + chr(39), chr(39) + "YYYY-MM-DD" + chr(39))) if since else ""
    full = "%s.%s" % (owner, table)
    # which columns does THIS copy of the table have?
    out = sql_run(env, sid, "SELECT %s FROM dba_tab_columns WHERE owner = '%s' AND table_name = '%s';" % (row("C", "column_name"), owner, table), container=pdb)
    need_instance(out)
    have = {r[0] for r in parse(out)[0].get("C", [])}
    if not have:
        return {"found": False, "owner": owner, "table": table, "message": "%s was not found in this database/container" % full}
    missing = [c for c in REQUIRED if c not in have]
    if missing:
        return {"found": True, "owner": owner, "table": table, "usable": False, "message": "%s lacks required column(s): %s" % (full, ", ".join(missing))}

    def col(c, sub=None):
        if c not in have:
            return "NULL"
        return "SUBSTR(%s,1,%d)" % (c, sub) if sub else c

    cols = {c: col(c, 700 if c == "ERROR_DETAILS" else 300 if c == "ACTIONS_TAKEN" else None) for c in COLS}
    age = "ROUND((SYSDATE - BKP_DATE) * 24, 1)"
    hist_exprs = [cols["SRNO"], "TO_CHAR(BKP_DATE, 'YYYY-MM-DD HH24:MI:SS')", age] + [cols[c] for c in COLS[2:]]
    body = """
SELECT %(hist)s FROM (SELECT t.*, ROW_NUMBER() OVER (ORDER BY BKP_DATE DESC) rn FROM %(full)s t%(win)s) t WHERE rn > %(off)s AND rn <= %(off)s + %(lim)s ORDER BY rn;
SELECT %(last_ok)s FROM %(full)s WHERE BACKUP_STATUS = 'Successful' GROUP BY BACKUP_CLASS;
SELECT %(counts)s FROM %(full)s WHERE BKP_DATE > SYSDATE - 30 GROUP BY BACKUP_CLASS, BACKUP_STATUS;
SELECT %(names)s FROM (SELECT DISTINCT %(dbn)s x FROM %(full)s WHERE ROWNUM <= 200) WHERE ROWNUM <= 50;
SELECT %(tot)s FROM %(full)s%(win)s;
""" % {
        "full": full, "off": offset, "lim": limit, "win": win,
        "hist": row("H", *hist_exprs),
        "last_ok": row("O", "BACKUP_CLASS", "MAX(BKP_DATE)", "ROUND((SYSDATE - MAX(BKP_DATE)) * 24, 1)", "COUNT(*)"),
        "counts": row("K", "BACKUP_CLASS", "BACKUP_STATUS", "COUNT(*)", "ROUND(AVG(%s))" % ("SIZE_MB" if "SIZE_MB" in have else "NULL"),
                      "ROUND(AVG(%s))" % ("SIZE_GZIP_MB" if "SIZE_GZIP_MB" in have else "NULL")),
        "names": row("N", "x"), "dbn": "DB_NAME" if "DB_NAME" in have else "NULL",
        "tot": row("Z", "COUNT(*)", "MIN(BKP_DATE)"),
    }
    out2 = sql_run(env, sid, body, container=pdb, timeout=90)
    rows, errs = parse(out2)
    if errs and not rows:
        raise RuntimeError(errs[0])

    keys = ["srno", "bkp_date", "age_h"] + [c.lower() for c in COLS[2:]]
    hist = []
    for r in rows.get("H", []):
        d = dict(zip(keys, r + [""] * (len(keys) - len(r))))
        d = {k: (None if v == " " or v == "" else v) for k, v in d.items()}
        for k in ("srno", "age_h", "size_mb", "size_gzip_mb", "total_db_size_mb"):
            d[k] = num(d.get(k))
        d["bkp_took_s"] = hms_to_s(d.get("bkp_time_taken"))
        d["script_took_s"] = hms_to_s(d.get("script_total_time"))
        d["errors"] = [e.strip() for e in (d.pop("error_details") or "").split("|") if e.strip()]
        if d.get("actions_taken") and SECRET_RE.search(d["actions_taken"]):
            d["actions_taken"] = "(hidden — looks like it contains a credential)"
        hist.append(d)
    last_ok = {r[0]: {"at": r[1], "age_h": num(r[2]), "count": num(r[3])} for r in rows.get("O", [])}
    classes = sorted({h["backup_class"] for h in hist if h.get("backup_class")} | set(last_ok))
    latest = {}
    for h in hist:                      # hist is newest-first
        latest.setdefault(h.get("backup_class"), h)
    counts = [{"class": r[0], "status": r[1], "jobs": num(r[2]), "avg_size_mb": num(r[3]), "avg_gzip_mb": num(r[4])} for r in rows.get("K", [])]
    tot = (rows.get("Z") or [[None, None]])[0]
    return {"found": True, "usable": True, "owner": owner, "table": table, "pdb": pdb, "since": since, "classes": classes, "latest": latest, "last_ok": last_ok,
            "counts_30d": counts, "history": hist, "db_names": [r[0] for r in rows.get("N", []) if r[0]], "total_rows": num(tot[0]), "oldest": tot[1],
            "limit": limit, "offset": offset, "columns_missing": [c for c in COLS if c not in have], "warnings": ([errs[0]] if errs else [])}


if __name__ == "__main__":
    sys.exit(entry("read_logical_backups", go))
