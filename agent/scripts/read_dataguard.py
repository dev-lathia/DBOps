#!/usr/bin/env python3
"""read_dataguard --dbsid SID [--logs N] [--logowner OWNER --logtable DR_ALERT_HISTORY] [--days N] — READ action (local sysdba).

Batch 26b (rebuild). The live facts use exactly the queries of the DR monitor TUI (dr_monitor v5) so DBOps and the TUI agree:
  standby : received seq / applied seq (V$ARCHIVED_LOG, same resetlogs + standby_dest filters), V$DATAGUARD_STATS lags, V$MANAGED_STANDBY (MRP/RFS)
  primary : every standby destination (V$ARCHIVE_DEST_STATUS + V$ARCHIVE_DEST): status, archived vs applied seq, gap status, error
            + recent archives (--logs N, default 10, max 100): the last N completed primary logs with completion
              time (DR monitor v5 "Recent Archives" feed — the hub marks each log APPLIED/RECVD/MISSING per
              standby from the standbys' received/applied seq)
Thresholds are v5's: lag warn/crit 5/15 min, gap warn/crit 3/5 logs (gap <= 1 is normal).

Everything above comes from FIXED views, so it works in every instance state — including a physical standby that is only MOUNTED.
The history is the DBA's DR_ALERT_HISTORY (written on the primary by the dgmgrl cron script, owner differs per database, passed in by the
hub). That script inserts a row only when a lag exceeds 15 s, so the history is a record of lag EPISODES, not a continuous trend.
It is a user table, so on a MOUNTED standby it is reported as not_open rather than read.
1.20.0: V$DATAGUARD_STATS values are only as fresh as TIME_COMPUTED / DATUM_TIME. The standby block now carries
lag_age_s (seconds since the lag was computed) and datum_age_s (seconds since the standby last received data
from the primary, from the transport-lag row), so the UI can say "this lag value is N min old" instead of
showing a stale small lag as healthy. Parsed in SQL with DEFAULT NULL ON CONVERSION ERROR (never fails the read).
No DG commands here (transport/switchover/failover are a later tier). Output: ONE json document; no raw datetime.
"""
import os
import re
import sys

AGE = "ROUND((SYSDATE - TO_DATE(%s DEFAULT NULL ON CONVERSION ERROR, 'MM/DD/YYYY HH24:MI:SS')) * 86400)"
from _syssql import arg, entry, ident_arg, mask, need_instance, num, parse, row, sql_run

LAG_WARN_S, LAG_CRIT_S = 5 * 60, 15 * 60          # v5: TRANSPORT_/APPLY_LAG_WARNING=5, _CRITICAL=15 (minutes)
GAP_WARN, GAP_CRIT = 3, 5                          # v5: ARCHIVE_GAP_WARNING=3, _CRITICAL=5 (log sequences)
HIST_COLS = ["SRNO", "DB_NAME", "DR_STATUS", "GAP", "APPLY_RATE_MB", "TRANSPORT_LAG_SEC", "APPLY_LAG_SEC", "FULL_APPLY_RATE", "FULL_TRANSPORT_LAG", "FULL_APPLY_LAG"]
TS_CANDIDATES = ["ENTDATE", "ENT_DATE", "ENTRY_DATE", "ALERT_TIME", "ALERT_DATE", "INSERT_TIME", "LOG_TIME", "EVENT_TIME", "CREATED", "CREATED_ON", "DATE_TIME"]
TONE_RANK = {"ok": 0, "unknown": 0, "warn": 1, "crit": 2}


def parse_lag_s(v):
    """V$DATAGUARD_STATS value '+00 00:00:02' (INTERVAL DAY TO SECOND) -> seconds; None for N/A / empty."""
    m = re.match(r"^\s*[+-]?(\d+)\s+(\d+):(\d+):(\d+)", v or "")
    return int(m.group(1)) * 86400 + int(m.group(2)) * 3600 + int(m.group(3)) * 60 + int(m.group(4)) if m else None


def lag_tone(s):
    return "unknown" if s is None else "crit" if s >= LAG_CRIT_S else "warn" if s >= LAG_WARN_S else "ok"


def gap_tone(g):
    """v5: 0/1 normal, <=3 yellow, >5 red, 4..5 yellow."""
    return "unknown" if g is None else "ok" if g <= 1 else "crit" if g > GAP_CRIT else "warn"


def worst(*tones):
    return max(tones, key=lambda t: TONE_RANK.get(t, 0)) if tones else "unknown"


def _int(v, dflt, lo, hi):
    try:
        return max(lo, min(int(v), hi))
    except (TypeError, ValueError):
        return dflt


def live_facts(env, sid):
    out = sql_run(env, sid, "SELECT %s FROM v$database;" % row("F", "database_role", "open_mode", "protection_mode", "switchover_status", "db_unique_name",
                                                              "name", "dataguard_broker", "force_logging", "resetlogs_change#",
                                                              "dbid", "primary_db_unique_name", "flashback_on"))   # 1.29.0: group key, primary, readiness
    need_instance(out)
    f = (parse(out)[0].get("F") or [[None] * 12])[0] + [None] * 12
    # Which primary is THIS database in a DR group with? Use the broker (works on both primary and standby,
    # since either member's broker knows the whole group). `dgmgrl -silent SHOW CONFIGURATION` lists each member
    # with its role; the one tagged "Primary database" is the group's primary. Empty when not a broker member.
    pri = None
    if (f[6] or '').upper() in ('ENABLED', 'YES', 'ON'):     # 1.29.0: f[6] is DATAGUARD_BROKER (f[5] was DB_NAME, so the broker was never asked)
        try:
            import subprocess as _sp
            dgmgrl = os.path.join(env["ORACLE_HOME"], "bin", "dgmgrl")
            if os.path.exists(dgmgrl):
                p = _sp.run([dgmgrl, "-silent", "/", "as", "sysdba"], input=b"SHOW CONFIGURATION;\n",
                            stdout=_sp.PIPE, stderr=_sp.STDOUT, env=env, timeout=25)
                txt = p.stdout.decode(errors="replace")
                for ln in txt.splitlines():
                    s = ln.strip()
                    if "primary database" in s.lower() and "-" in s:
                        pri = s.split("-", 1)[0].strip()
                        break
        except Exception:
            pri = None
    return {"role": f[0], "open_mode": f[1], "protection_mode": f[2], "switchover_status": f[3], "db_unique_name": f[4], "db_name": f[5], "broker": f[6], "force_logging": f[7], "primary_unique_name": pri,
            "dbid": f[9] or None, "primary_db_unique_name": f[10] or None, "flashback_on": f[11] or None}, f[8]


def dg_config(env, sid):
    """1.29.0 (Batch 72): Oracle's own member list of this Data Guard configuration (V$DATAGUARD_CONFIG, a fixed view: works on a
    MOUNTED standby). 12c+: who sends redo to whom (PARENT_DBUN) and each member's role; older versions: names only."""
    out = sql_run(env, sid, "SELECT %s FROM v$dataguard_config;" % row("G", "db_unique_name", "parent_dbun", "dest_role"))
    rows, errs = parse(out)
    if errs and not rows.get("G"):
        out = sql_run(env, sid, "SELECT %s FROM v$dataguard_config;" % row("G", "db_unique_name"))
        rows, errs = parse(out)
    members = []
    for r in rows.get("G", []):
        name = (r[0] if r else "") or ""
        if not name:
            continue
        members.append({"db_unique_name": name.upper(), "parent": ((r[1] if len(r) > 1 else "") or "").upper() or None,
                        "dest_role": ((r[2] if len(r) > 2 else "") or "").upper() or None})
    return members


def redo_logs(env, sid):
    """1.29.0: online redo groups and standby redo logs per thread (switchover readiness: Oracle's rule of thumb is one more
    standby redo log than online groups, per thread). Fixed views only."""
    out = sql_run(env, sid, "SELECT %s FROM v$log GROUP BY thread#;\nSELECT %s FROM v$standby_log GROUP BY thread#;"
                  % (row("O", "thread#", "COUNT(*)"), row("S", "thread#", "COUNT(*)")))
    rows, _errs = parse(out)
    online = {num(r[0]): num(r[1]) for r in rows.get("O", []) if len(r) >= 2}
    stby = {num(r[0]): num(r[1]) for r in rows.get("S", []) if len(r) >= 2}
    return [{"thread": t, "online_groups": online.get(t), "standby_logs": stby.get(t, 0)} for t in sorted(k for k in online if k is not None)]


def go(env, sid, pdb):
    days = _int(arg("--days"), 30, 1, 365)
    logs_n = _int(arg("--logs"), 10, 1, 100)
    facts, reset_id = live_facts(env, sid)
    is_standby = "STANDBY" in (facts["role"] or "").upper()
    rid = re.sub(r"\D", "", reset_id or "") or "0"           # digits only: spliced into SQL below

    body = """
SELECT %(par)s FROM v$parameter WHERE name = 'dg_broker_start';
SELECT %(dest)s FROM v$archive_dest_status s JOIN v$archive_dest d ON d.dest_id = s.dest_id WHERE s.status <> 'INACTIVE' AND d.target = 'STANDBY' ORDER BY s.dest_id;
SELECT %(thr)s FROM v$thread;
SELECT %(st)s FROM v$dataguard_stats;
SELECT %(mrp)s FROM v$managed_standby;
SELECT %(seq)s FROM dual;
""" % {
        "par": row("P", "value"),
        "dest": row("D", "s.dest_id", "d.destination", "d.db_unique_name", "s.status", "s.database_mode", "s.recovery_mode", "s.protection_mode",
                    "s.archived_seq#", "s.applied_seq#", "s.gap_status", "SUBSTR(s.error,1,300)"),
        "thr": row("T", "thread#", "sequence#"),
        "st": row("L", "name", "value", "unit", "time_computed", "datum_time",
                  "%s" % (AGE % "time_computed"), "%s" % (AGE % "datum_time")),
        "mrp": row("M", "process", "status", "thread#", "sequence#", "block#"),
        "seq": row("Q",
                   "(SELECT NVL(MAX(sequence#),0) FROM v$archived_log WHERE dest_id=1 AND resetlogs_change# = %s AND standby_dest='NO')" % rid,
                   "(SELECT NVL(MAX(sequence#),0) FROM v$archived_log WHERE applied IN ('YES','IN-MEMORY') AND resetlogs_change# = %s AND standby_dest='NO')" % rid),
        "rl": row("R", "sequence#", "TO_CHAR(completion_time, 'YYYY-MM-DD HH24:MI:SS')", "name"),
    }
    body += "SELECT %s FROM (SELECT sequence#, completion_time, name FROM v$archived_log WHERE dest_id = 1 AND standby_dest = 'NO' AND resetlogs_change# = %s AND completion_time IS NOT NULL ORDER BY sequence# DESC) WHERE ROWNUM <= %d;\n" % (row("R", "sequence#", "TO_CHAR(completion_time, 'YYYY-MM-DD HH24:MI:SS')", "name"), rid, logs_n)
    rows, errs = parse(sql_run(env, sid, body, timeout=60))

    dg_start = ((rows.get("P") or [[""]])[0][0] or "").upper() == "TRUE"
    dests = []
    for r in rows.get("D", []):
        r = r + [""] * (11 - len(r))
        arch, app = num(r[7]), num(r[8])
        gap = arch - app if arch is not None and app is not None and arch > 0 else None
        status = r[3]
        err = mask(r[10]) if r[10] else None
        tone = worst("crit" if status not in ("VALID",) or err else "ok", gap_tone(gap), "warn" if (r[9] or "").upper() not in ("", "NO GAP") else "ok")
        dests.append({"dest_id": num(r[0]), "destination": r[1] or None, "db_unique_name": r[2] or None, "status": status, "database_mode": r[4], "recovery_mode": r[5],
                      "protection_mode": r[6], "archived_seq": arch, "applied_seq": app, "gap": gap, "gap_status": r[9], "error": err, "tone": tone})
    stats = [{"name": r[0], "value": r[1], "unit": r[2], "computed": r[3], "datum_time": r[4], "seconds": parse_lag_s(r[1]) if "lag" in (r[0] or "") else None,
              "computed_age_s": num(r[5]) if len(r) > 5 else None, "datum_age_s": num(r[6]) if len(r) > 6 else None}
             for r in rows.get("L", []) if len(r) >= 5]
    by = {s["name"]: s for s in stats}
    mrp = [{"process": r[0], "status": r[1], "thread": num(r[2]), "sequence": num(r[3]), "block": num(r[4])} for r in rows.get("M", []) if len(r) >= 5]
    q = (rows.get("Q") or [[None, None]])[0]
    configured = bool(is_standby or dests or dg_start or str(facts.get("broker") or "").upper() == "ENABLED" or stats)
    res = {"configured": configured, "facts": dict(facts, dg_broker_start=dg_start), "is_standby": is_standby,
           "thresholds": {"lag_warn_s": LAG_WARN_S, "lag_crit_s": LAG_CRIT_S, "gap_warn": GAP_WARN, "gap_crit": GAP_CRIT},
           "destinations": dests, "primary_seq": [{"thread": num(r[0]), "sequence": num(r[1])} for r in rows.get("T", [])] if not is_standby else [],
           "recent_archives": [{"seq": num(r[0]), "at": r[1] or None, "name": r[2] or None} for r in rows.get("R", []) if len(r) >= 3 and num(r[0]) is not None] if not is_standby else [],
           "warnings": [mask(e) for e in errs[:3]]}
    try:
        res["dg_config"] = dg_config(env, sid)           # 1.29.0: members for the stored DR group (hub)
        res["redo_logs"] = redo_logs(env, sid)           # 1.29.0: switchover readiness
    except Exception as e:
        res["dg_config"] = []
        res["warnings"].append(mask("dg_config: " + (str(e).splitlines() or [""])[0][:120]))
    if not configured:
        res.update({"state": "not_configured", "overall": "unknown", "standby": None, "history": {"available": False, "state": "not_configured"}})
        return res

    standby = None
    if is_standby:
        rx, app = num(q[0]), num(q[1])
        t_s = parse_lag_s((by.get("transport lag") or {}).get("value"))
        a_s = parse_lag_s((by.get("apply lag") or {}).get("value"))
        agap = rx - app if rx and app is not None and rx > 0 else None
        mrp0 = [m for m in mrp if (m["process"] or "").upper().startswith("MRP")]
        rfs = [m for m in mrp if (m["process"] or "").upper().startswith("RFS")]
        mrp_state = "stopped" if not mrp0 else "applying" if (mrp0[0].get("sequence") or 0) > 0 else "waiting"
        ages = [x for x in ((by.get(k) or {}).get("computed_age_s") for k in ("transport lag", "apply lag")) if x is not None]
        tones = {"transport_lag": lag_tone(t_s), "apply_lag": lag_tone(a_s), "apply_gap": gap_tone(agap), "mrp": "crit" if mrp_state == "stopped" else "ok"}
        standby = {"received_seq": rx, "applied_seq": app, "apply_gap": agap, "transport_lag": (by.get("transport lag") or {}).get("value"), "transport_lag_s": t_s,
                   "apply_lag": (by.get("apply lag") or {}).get("value"), "apply_lag_s": a_s, "mrp_state": mrp_state, "mrp": mrp0[0] if mrp0 else None,
                   "rfs_count": len(rfs), "tones": tones,
                   # freshness of the two lag numbers (None when Oracle gave no parsable time)
                   "lag_age_s": max(ages) if ages else None,
                   "datum_age_s": (by.get("transport lag") or {}).get("datum_age_s")}
        res["overall"] = worst(*tones.values())
    else:
        res["overall"] = worst(*[d["tone"] for d in dests]) if dests else "unknown"
    res["standby"] = standby
    res["state"] = "ok"
    res["history"] = history(env, sid, days)
    return res


def history(env, sid, days):
    """DR_ALERT_HISTORY episodes (user table: needs an OPEN database; written on the primary)."""
    owner, table = ident_arg("--logowner", required=False), ident_arg("--logtable", required=False)
    if not (owner and table):
        return {"available": False, "state": "no_table", "message": "DR_ALERT_HISTORY was not found on this database (the dgmgrl script writes it on the primary)."}
    om = (parse(sql_run(env, sid, "SELECT %s FROM v$database;" % row("O", "open_mode")))[0].get("O") or [[""]])[0][0] or ""
    if not om.upper().startswith("READ"):
        return {"available": False, "state": "not_open", "owner": owner, "table": table,
                "message": "The history is a user table and cannot be read while this database is %s. It is written on the primary." % (om or "not open")}
    out = sql_run(env, sid, "SELECT %s FROM dba_tab_columns WHERE owner = '%s' AND table_name = '%s';" % (row("C", "column_name", "data_type"), owner, table))
    cols = {r[0]: r[1] for r in parse(out)[0].get("C", [])}
    if not cols:
        return {"available": False, "state": "no_table", "owner": owner, "table": table, "message": "%s.%s was not found in this database" % (owner, table)}
    ts = next((c for c in TS_CANDIDATES if c in cols), None) or next((c for c, t in cols.items() if t == "DATE" or t.startswith("TIMESTAMP")), None)

    def col(c):
        return c if c in cols else "NULL"
    when = ts or "NULL"
    order = "%s DESC%s" % (when, ", SRNO DESC" if "SRNO" in cols else "") if ts else ("SRNO DESC" if "SRNO" in cols else "1")
    sql = """
SELECT %(h)s FROM (SELECT t.*, ROW_NUMBER() OVER (ORDER BY %(ord)s) rn FROM %(full)s t%(win)s) t WHERE rn <= 200 ORDER BY rn;
SELECT %(z)s FROM %(full)s;
""" % {"full": "%s.%s" % (owner, table), "ord": order, "win": " WHERE %s > SYSDATE - %d" % (ts, days) if ts else "",
       "h": row("H", *([col(c) for c in HIST_COLS] + ["TO_CHAR(%s,'YYYY-MM-DD HH24:MI:SS')" % ts if ts else "NULL", "ROUND((SYSDATE - %s) * 24, 1)" % ts if ts else "NULL"])),
       "z": row("Z", "COUNT(*)")}
    if ts:
        sql += "SELECT %s FROM %s.%s WHERE %s > SYSDATE - %d GROUP BY TRUNC(%s) ORDER BY TRUNC(%s);\n" % (
            row("A", "TO_CHAR(TRUNC(%s),'YYYY-MM-DD')" % ts, "COUNT(*)", "MAX(%s)" % col("APPLY_LAG_SEC"), "MAX(%s)" % col("TRANSPORT_LAG_SEC"), "MAX(%s)" % col("GAP")),
            owner, table, ts, days, ts, ts)
    rows, errs = parse(sql_run(env, sid, sql, timeout=60))
    if errs and not rows:
        raise RuntimeError(errs[0])
    keys = [c.lower() for c in HIST_COLS] + ["at", "age_h"]
    eps = []
    for r in rows.get("H", []):
        d = {k: (None if v in ("", " ") else v) for k, v in zip(keys, r + [""] * (len(keys) - len(r)))}
        for k in ("srno", "gap", "apply_rate_mb", "transport_lag_sec", "apply_lag_sec", "age_h"):
            d[k] = num(d.get(k))
        eps.append(d)
    daily = [{"day": r[0], "episodes": num(r[1]), "max_apply_lag_s": num(r[2]), "max_transport_lag_s": num(r[3]), "max_gap": num(r[4])} for r in rows.get("A", [])]
    total = (rows.get("Z") or [[None]])[0][0]
    return {"available": True, "state": "ok", "owner": owner, "table": table, "days": days, "timestamp_column": ts, "episodes": eps, "daily": daily,
            "total_rows": num(total), "note": "A row is written only when a lag exceeds 15 s — this is a record of lag episodes, not a continuous trend.",
            "columns_missing": [c for c in HIST_COLS if c not in cols], "warnings": ([errs[0]] if errs else [])}


if __name__ == "__main__":
    sys.exit(entry("read_dataguard", go))
