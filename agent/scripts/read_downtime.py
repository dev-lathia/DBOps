#!/usr/bin/env python3
"""read_downtime --dbsid SID [--pdb NAME] --logowner OWNER --logtable DOWNTIME_DETAILS [--hbowner OWNER --hbtable DB_HEARTBEAT] [--limit N] — READ action (local sysdba).

Batch 26a. The DBA's own downtime log (written by the startup/shutdown triggers, see downtime_logger_trigger.sql) plus the one-row heartbeat
table (touched every minute by a scheduler job). The owners come from the hub's REG_DB_LOGTABLES (resolved per database, never assumed) and
are re-validated as identifiers here. Nothing is written; the facts come back as-is.

* Instance facts (role / open mode / startup / uptime) come from V$DATABASE + V$INSTANCE — fixed views, they work in every state.
* The two log tables are USER tables: they cannot be read while the database is only MOUNTED (a standby in recovery). In that case this
  returns {"available": false, "state": "not_open"} — a real state the UI can show — instead of an ORA-01219 stack.
* Tolerates column drift (the table on a given box may lack e.g. USERNAME/OS_USER): a missing column comes back as null.
* Every date is TO_CHAR'd and every age is computed inside the database (one clock) — no raw datetime ever reaches the JSON.
"""
import sys

from _syssql import arg, entry, ident_arg, need_instance, num, parse, row, sql_run

HB_ALIVE_S = 180      # heartbeat job runs every minute: <= 3 min = alive
HB_STALE_S = 900      # <= 15 min = stale (job late / DB busy); beyond = silent
HIST_COLS = ["SR_NO", "SHUTDOWN_TIME", "STARTUP_TIME", "DOWNTIME_MIN", "EVENTS", "DESCRIPTION", "COMMENTS", "HOST", "DB_UNIQUE_NAME",
             "CLIENT_PROGRAM_NAME", "INC_NO", "EVENT_DATE", "USERNAME", "OS_USER"]
DATE_COLS = {"SHUTDOWN_TIME", "STARTUP_TIME", "EVENT_DATE"}
TXT_LIMIT = {"DESCRIPTION": 600, "COMMENTS": 600}
REQUIRED = ["SHUTDOWN_TIME", "STARTUP_TIME"]


def _int(v, dflt, lo, hi):
    try:
        return max(lo, min(int(v), hi))
    except (TypeError, ValueError):
        return dflt


def heartbeat_state(age_s):
    if age_s is None:
        return "unknown"
    return "alive" if age_s <= HB_ALIVE_S else "stale" if age_s <= HB_STALE_S else "silent"


def columns_of(env, sid, pdb, owner, table):
    out = sql_run(env, sid, "SELECT %s FROM dba_tab_columns WHERE owner = '%s' AND table_name = '%s';" % (row("C", "column_name"), owner, table), container=pdb)
    need_instance(out)
    return {r[0] for r in parse(out)[0].get("C", [])}


def go(env, sid, pdb):
    owner, table = ident_arg("--logowner"), ident_arg("--logtable")
    hb_owner, hb_table = ident_arg("--hbowner", required=False), ident_arg("--hbtable", required=False)
    limit = _int(arg("--limit"), 200, 1, 1000)

    # 1. instance facts — fixed views, valid in NOMOUNT/MOUNT/OPEN alike
    out = sql_run(env, sid, "SELECT %s FROM v$database d, v$instance i;" % row(
        "F", "d.database_role", "d.open_mode", "i.status", "TO_CHAR(i.startup_time,'YYYY-MM-DD HH24:MI:SS')",
        "ROUND((SYSDATE - i.startup_time) * 86400)", "d.db_unique_name", "i.host_name"), container=pdb)
    need_instance(out)
    f = (parse(out)[0].get("F") or [[None] * 7])[0] + [None] * 7
    facts = {"role": f[0], "open_mode": f[1], "instance_status": f[2], "startup_at": f[3], "uptime_s": num(f[4]), "db_unique_name": f[5], "host": f[6]}
    res = {"found": True, "owner": owner, "table": table, "pdb": pdb, "facts": facts, "limits": {"hb_alive_s": HB_ALIVE_S, "hb_stale_s": HB_STALE_S}}

    # 2. user tables need an OPEN database
    if not str(facts["open_mode"] or "").upper().startswith("READ"):
        res.update({"available": False, "state": "not_open", "history": [], "summary": None, "heartbeat": None,
                    "message": "The downtime log is a user table and cannot be read while this database is %s (role %s). "
                               "Instance facts above are still live." % (facts["open_mode"] or "not open", facts["role"] or "unknown")})
        return res

    have = columns_of(env, sid, pdb, owner, table)
    if not have:
        res.update({"found": False, "available": False, "state": "not_found", "message": "%s.%s was not found in this database/container" % (owner, table)})
        return res
    missing = [c for c in REQUIRED if c not in have]
    if missing:
        res.update({"available": False, "state": "unusable", "message": "%s.%s lacks required column(s): %s" % (owner, table, ", ".join(missing))})
        return res

    def col(c):
        if c not in have:
            return "NULL"
        if c in DATE_COLS:
            return "TO_CHAR(%s,'YYYY-MM-DD HH24:MI:SS')" % c
        return "SUBSTR(%s,1,%d)" % (c, TXT_LIMIT[c]) if c in TXT_LIMIT else c

    when = "COALESCE(%s)" % ", ".join(c for c in ("STARTUP_TIME", "SHUTDOWN_TIME", "EVENT_DATE") if c in have)   # the moment an event belongs to
    full = "%s.%s" % (owner, table)
    sql = """
SELECT %(hist)s FROM (SELECT t.*, ROW_NUMBER() OVER (ORDER BY %(when)s DESC%(sr)s) rn FROM %(full)s t) t WHERE rn <= %(lim)d ORDER BY rn;
SELECT %(kinds)s FROM %(full)s WHERE %(when)s > SYSDATE - 365%(grp)s;
SELECT %(m30)s FROM %(full)s WHERE %(when)s > SYSDATE - 30;
SELECT %(tot)s FROM %(full)s;
""" % {
        "full": full, "when": when, "lim": limit, "sr": ", SR_NO DESC" if "SR_NO" in have else "", "grp": " GROUP BY EVENTS" if "EVENTS" in have else "",
        "hist": row("H", *[col(c) for c in HIST_COLS], "ROUND((SYSDATE - %s) * 24, 1)" % when),
        "kinds": row("K", "EVENTS" if "EVENTS" in have else "NULL", "COUNT(*)", "NVL(SUM(%s),0)" % ("DOWNTIME_MIN" if "DOWNTIME_MIN" in have else "0"),
                     "TO_CHAR(MAX(%s),'YYYY-MM-DD HH24:MI:SS')" % when),
        "m30": row("M", "COUNT(*)", "NVL(SUM(%s),0)" % ("DOWNTIME_MIN" if "DOWNTIME_MIN" in have else "0")),
        "tot": row("Z", "COUNT(*)", "TO_CHAR(MIN(%s),'YYYY-MM-DD HH24:MI:SS')" % when),
    }
    rows, errs = parse(sql_run(env, sid, sql, container=pdb, timeout=90))
    if errs and not rows:
        raise RuntimeError(errs[0])

    keys = [c.lower() for c in HIST_COLS] + ["age_h"]
    hist = []
    for r in rows.get("H", []):
        d = {k: (None if v in ("", " ") else v) for k, v in zip(keys, r + [""] * (len(keys) - len(r)))}
        for k in ("sr_no", "downtime_min", "inc_no", "age_h"):
            d[k] = num(d.get(k))
        d["open"] = bool(d.get("shutdown_time") and not d.get("startup_time"))     # a shutdown with no startup yet (down now, or the startup was never logged)
        hist.append(d)
    by_kind = [{"event": r[0] or "(unclassified)", "count": num(r[1]), "downtime_min": num(r[2]), "last_at": r[3]} for r in rows.get("K", [])]
    m = (rows.get("M") or [[0, 0]])[0]
    z = (rows.get("Z") or [[0, None]])[0]
    summary = {"events_30d": num(m[0]) or 0, "downtime_min_30d": num(m[1]) or 0, "events_365d": sum(k["count"] or 0 for k in by_kind),
               "downtime_min_365d": sum(k["downtime_min"] or 0 for k in by_kind), "by_event": sorted(by_kind, key=lambda k: -(k["count"] or 0)),
               "total_rows": num(z[0]) or 0, "oldest": z[1], "last_event_at": hist[0].get("startup_time") or hist[0].get("shutdown_time") if hist else None}

    # 3. heartbeat (optional table)
    hb = None
    if hb_owner and hb_table:
        hcols = columns_of(env, sid, pdb, hb_owner, hb_table)
        if "BEAT_TIME" in hcols:
            hr, herr = parse(sql_run(env, sid, "SELECT %s FROM %s.%s;" % (row("B", "TO_CHAR(MAX(BEAT_TIME),'YYYY-MM-DD HH24:MI:SS')", "ROUND((SYSDATE - MAX(BEAT_TIME)) * 86400)"), hb_owner, hb_table), container=pdb))
            b = (hr.get("B") or [[None, None]])[0]
            age = num(b[1])
            hb = {"found": True, "owner": hb_owner, "table": hb_table, "last_beat": b[0], "age_s": age, "state": heartbeat_state(age)}
        else:
            hb = {"found": False, "owner": hb_owner, "table": hb_table, "state": "unknown",
                  "message": "%s.%s was not found or has no BEAT_TIME column" % (hb_owner, hb_table)}
    res.update({"available": True, "state": "ok", "history": hist, "summary": summary, "heartbeat": hb, "limit": limit,
                "columns_missing": [c for c in HIST_COLS if c not in have], "warnings": ([errs[0]] if errs else [])})
    return res


if __name__ == "__main__":
    sys.exit(entry("read_downtime", go))
