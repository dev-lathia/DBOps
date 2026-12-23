#!/usr/bin/env python3
"""read_archivelog — READ action. Everything about archiving, auto-discovered from the database itself (no registry
input, no paths supplied by anybody):
  log mode / force logging / flashback, archive destinations (V$ARCHIVE_DEST), the Fast Recovery Area and its usage by
  file type, archived-log inventory (count, size, oldest/newest, backed-up / not-yet-backed-up, per-day, last 50),
  hourly switch + volume for the last 24 h, standby apply position (V$ARCHIVE_DEST_STATUS), RMAN deletion policy.
One JSON document; every section degrades to null + a warning when the account cannot see its view."""
import sys
from _dbread import rows, run

GB = 1024 ** 3


def one(cur, sql, cols):
    r = rows(cur, sql, cols)
    return r[0] if r else None


from _archstat import LOCAL, fra_info, inventory   # one definition shared with the periodic collector


def go(cur):
    w = []

    def safe(label, fn):
        try:
            return fn()
        except Exception as e:
            w.append("%s not shown: %s" % (label, str(e).splitlines()[0][:160]))
            return None

    db = safe("database", lambda: one(cur, "SELECT log_mode, force_logging, flashback_on, open_mode, database_role, name FROM v$database",
                                      ["log_mode", "force_logging", "flashback_on", "open_mode", "role", "name"]))
    res = {"db": db, "warnings": w}
    res["archiving"] = (db or {}).get("log_mode") == "ARCHIVELOG"

    res["destinations"] = safe("destinations", lambda: rows(cur, """
        SELECT dest_id, dest_name, status, target, archiver, destination, binding, error
        FROM v$archive_dest WHERE status <> 'INACTIVE' ORDER BY dest_id""",
        ["dest_id", "name", "status", "target", "archiver", "destination", "binding", "error"])) or []
    res["has_standby"] = any((d.get("target") or "") == "STANDBY" for d in res["destinations"])

    def fra():
        f = fra_info(cur)
        if f:
            f["usage"] = safe("FRA usage by type", lambda: rows(cur, """
                SELECT file_type, percent_space_used, percent_space_reclaimable, number_of_files
                FROM v$recovery_area_usage WHERE percent_space_used > 0 OR number_of_files > 0 ORDER BY percent_space_used DESC""",
                ["type", "pct_used", "pct_reclaimable", "files"])) or []
        return f
    res["fra"] = safe("FRA", fra)

    inv = lambda: inventory(cur)
    res["inventory"] = safe("archived log inventory", inv)

    res["by_day"] = safe("per-day volume", lambda: rows(cur, """
        SELECT TO_CHAR(TRUNC(ct), 'YYYY-MM-DD'), COUNT(*), ROUND(SUM(bytes)/%d, 3) FROM %s
        WHERE ct > SYSDATE - 14 GROUP BY TRUNC(ct) ORDER BY TRUNC(ct)""" % (GB, LOCAL), ["day", "logs", "gb"])) or []

    res["recent"] = safe("recent archived logs", lambda: rows(cur, """
        SELECT * FROM (SELECT th, seq, TO_CHAR(ft,'YYYY-MM-DD HH24:MI:SS'), TO_CHAR(ct,'YYYY-MM-DD HH24:MI:SS'),
                              ROUND(bytes/1048576,1), bc, name FROM %s ORDER BY ct DESC, seq DESC) WHERE ROWNUM <= 50""" % LOCAL,
        ["thread", "sequence", "first_time", "completed", "size_mb", "backups", "name"])) or []

    res["per_hour"] = safe("hourly switches", lambda: rows(cur, """
        SELECT TO_CHAR(TRUNC(ct,'HH24'),'YYYY-MM-DD HH24:MI'), COUNT(*), ROUND(SUM(bytes)/1048576,1) FROM %s
        WHERE ct > SYSDATE - 1 GROUP BY TRUNC(ct,'HH24') ORDER BY TRUNC(ct,'HH24')""" % LOCAL, ["hour", "switches", "mb"])) or []
    ph = res["per_hour"]
    res["rate"] = {"logs_24h": sum(x["switches"] for x in ph), "mb_24h": round(sum(x["mb"] for x in ph), 1),
                   "avg_per_hour": round(sum(x["switches"] for x in ph) / 24.0, 2),
                   "peak_per_hour": max([x["switches"] for x in ph] or [0])}

    res["standby_apply"] = safe("standby apply position", lambda: rows(cur, """
        SELECT dest_id, status, type, recovery_mode, archived_seq#, applied_seq#, gap_status, error
        FROM v$archive_dest_status WHERE status <> 'INACTIVE' AND type <> 'LOCAL' ORDER BY dest_id""",
        ["dest_id", "status", "type", "recovery_mode", "archived_seq", "applied_seq", "gap_status", "error"])) or []

    res["deletion_policy"] = safe("RMAN deletion policy (grant V_$RMAN_CONFIGURATION — migration 027b)", lambda: (one(
        cur, "SELECT value FROM v$rman_configuration WHERE name = 'ARCHIVELOG DELETION POLICY'", ["value"]) or {}).get("value"))
    res["params"] = safe("parameters", lambda: {r["name"]: r["value"] for r in rows(cur, """
        SELECT name, value FROM v$parameter WHERE name IN ('log_archive_format','archive_lag_target','log_archive_max_processes',
               'db_recovery_file_dest','db_recovery_file_dest_size','log_archive_dest_1','log_archive_dest_2')""", ["name", "value"])}) or {}

    # findings: short, plain-language, derived only from what was read
    fi = []
    if db and not res["archiving"]:
        fi.append({"level": "crit", "msg": "Database is in NOARCHIVELOG mode — no point-in-time recovery, and no Data Guard shipping."})
    f = res["fra"]
    if f and f["pct_used"] is not None:
        if f["pct_used"] >= 90:
            fi.append({"level": "crit", "msg": "FRA is %.0f%% full (%.1f of %.1f GB) — archiving can stall (ORA-19809/19815)." % (f["pct_used"], f["used_gb"], f["limit_gb"])})
        elif f["pct_used"] >= 80:
            fi.append({"level": "warn", "msg": "FRA is %.0f%% full — plan a purge or raise the size." % f["pct_used"]})
        if (f["reclaimable_gb"] or 0) > 0 and f["pct_used"] >= 80:
            fi.append({"level": "info", "msg": "%.1f GB of the FRA is reclaimable — Oracle frees it automatically under pressure." % f["reclaimable_gb"]})
    inv = res["inventory"]
    if inv and inv["count"] and inv["not_backed_up"] > 0 and res["archiving"]:
        fi.append({"level": "info", "msg": "%d archived log(s) (%.2f GB) have never been backed up — a purge with 'require backup' will skip them." % (inv["not_backed_up"], inv["not_backed_up_gb"])})
    for d in res["destinations"]:
        if d.get("error"):
            fi.append({"level": "crit", "msg": "Destination %s (%s): %s" % (d["dest_id"], d["destination"], d["error"][:120])})
        elif d.get("status") not in ("VALID", None):
            fi.append({"level": "warn", "msg": "Destination %s is %s." % (d["dest_id"], d["status"])})
    for s in res["standby_apply"]:
        if s.get("gap_status") not in (None, "NO GAP") or (s.get("archived_seq") and s.get("applied_seq") is not None and s["archived_seq"] - s["applied_seq"] > 5):
            fi.append({"level": "warn", "msg": "Standby destination %s is behind (archived %s, applied %s, %s)." % (s["dest_id"], s["archived_seq"], s["applied_seq"], s.get("gap_status"))})
    if res["has_standby"] and "STANDBY" not in (res["deletion_policy"] or "").upper():
        fi.append({"level": "warn", "msg": "A standby exists but the RMAN deletion policy is '%s' — purge is blocked until it is set to APPLIED ON ALL STANDBY." % (res["deletion_policy"] or "NONE/unreadable")})
    res["findings"] = fi
    return res


if __name__ == "__main__":
    sys.exit(run("read_archivelog", go))
