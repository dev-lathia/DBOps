#!/usr/bin/env python3
"""read_redo — READ action. Online + standby redo logs, auto-discovered from V$LOG / V$LOGFILE / V$STANDBY_LOG:
groups with size, members (path, status, OMF/FRA), sequence, status, archived; log-switch history (per hour, last 24 h
and the average interval); the parameters that shape redo; the layout DBOps would reuse for a new group (member
directories / OMF); and plain-language findings (too few groups, un-multiplexed groups, switching too often,
un-archived INACTIVE groups = archiver stuck, unequal sizes)."""
import sys
from _dbread import rows, run


def go(cur):
    w = []

    def safe(label, fn):
        try:
            return fn()
        except Exception as e:
            w.append("%s not shown: %s" % (label, str(e).splitlines()[0][:160]))
            return None

    info = safe("instance", lambda: rows(cur, "SELECT i.thread#, i.instance_name, d.log_mode, d.database_role, d.open_mode "
                                              "FROM v$instance i, v$database d", ["thread", "instance", "log_mode", "role", "open_mode"]))
    info = (info or [{}])[0]
    groups = safe("online redo groups", lambda: rows(cur, """
        SELECT group#, thread#, sequence#, ROUND(bytes/1048576), members, status, archived,
               TO_CHAR(first_time,'YYYY-MM-DD HH24:MI:SS') FROM v$log ORDER BY thread#, group#""",
        ["group", "thread", "sequence", "size_mb", "members", "status", "archived", "first_time"])) or []
    files = safe("redo members", lambda: rows(cur, """
        SELECT group#, member, status, type, NVL(is_recovery_dest_file,'NO') FROM v$logfile ORDER BY group#, member""",
        ["group", "path", "status", "type", "in_fra"])) or []
    by = {}
    for f in files:
        by.setdefault((f["type"], f["group"]), []).append({"path": f["path"], "status": f["status"], "in_fra": f["in_fra"] == "YES"})
    for g in groups:
        g["files"] = by.get(("ONLINE", g["group"]), [])
    sgroups = safe("standby redo groups", lambda: rows(cur, """
        SELECT group#, thread#, sequence#, ROUND(bytes/1048576), status, archived FROM v$standby_log ORDER BY thread#, group#""",
        ["group", "thread", "sequence", "size_mb", "status", "archived"])) or []
    for g in sgroups:
        g["files"] = by.get(("STANDBY", g["group"]), [])

    per_hour = safe("switch history", lambda: rows(cur, """
        SELECT TO_CHAR(TRUNC(first_time,'HH24'),'YYYY-MM-DD HH24:MI'), COUNT(*) FROM v$log_history
        WHERE first_time > SYSDATE - 1 GROUP BY TRUNC(first_time,'HH24') ORDER BY TRUNC(first_time,'HH24')""", ["hour", "switches"])) or []
    last_switch = safe("last switch", lambda: (rows(cur, "SELECT TO_CHAR(MAX(first_time),'YYYY-MM-DD HH24:MI:SS') FROM v$log_history", ["t"]) or [{}])[0].get("t"))
    total24 = sum(x["switches"] for x in per_hour)
    peak = max([x["switches"] for x in per_hour] or [0])
    avg_int = round(24 * 60.0 / total24, 1) if total24 else None
    params = safe("parameters", lambda: {r["name"]: r["value"] for r in rows(cur, """
        SELECT name, value FROM v$parameter WHERE name IN ('log_buffer','archive_lag_target','fast_start_mttr_target',
               'db_create_online_log_dest_1','db_create_online_log_dest_2','db_create_online_log_dest_3','db_create_file_dest',
               'db_recovery_file_dest','log_checkpoint_timeout','log_checkpoints_to_alert')""", ["name", "value"])}) or {}

    omf = bool(files) and all(f["in_fra"] == "YES" or "/o1_mf_" in (f["path"] or "") for f in files if f["type"] == "ONLINE") and \
        any(params.get(k) for k in ("db_create_online_log_dest_1", "db_create_file_dest"))
    dirs = []
    if groups:
        top = max(groups, key=lambda g: (g["members"], g["group"]))
        for f in top["files"]:
            d = f["path"].rsplit("/", 1)[0] if "/" in f["path"] else f["path"]
            if d not in dirs:
                dirs.append(d)
    layout = {"omf": omf, "member_dirs": dirs, "next_group": (max([g["group"] for g in groups] or [0]) + 1),
              "typical_size_mb": (max(groups, key=lambda g: g["size_mb"])["size_mb"] if groups else None),
              "typical_members": (max(g["members"] for g in groups) if groups else None)}

    fi = []
    threads = {}
    for g in groups:
        threads.setdefault(g["thread"], []).append(g)
    for th, gs in threads.items():
        if len(gs) < 3:
            fi.append({"level": "warn", "msg": "Thread %d has only %d redo groups — 3 or more avoids 'checkpoint not complete' / 'cannot allocate new log' waits." % (th, len(gs))})
        if len({g["size_mb"] for g in gs}) > 1:
            fi.append({"level": "info", "msg": "Thread %d groups have different sizes (%s MB) — equal sizes are easier to reason about." % (th, ", ".join(str(int(s)) for s in sorted({g["size_mb"] for g in gs})))})
    single = [g["group"] for g in groups if (g["members"] or 0) < 2]
    if single:
        fi.append({"level": "info", "msg": "Group(s) %s have a single member — no protection against losing that file/disk (multiplexing is recommended)." % ", ".join(str(x) for x in single)})
    if info.get("log_mode") == "ARCHIVELOG":
        stuck = [g["group"] for g in groups if g["status"] == "INACTIVE" and g["archived"] == "NO"]
        if stuck:
            fi.append({"level": "crit", "msg": "Group(s) %s are INACTIVE but NOT archived — the archiver is behind or stuck." % ", ".join(str(x) for x in stuck)})
    if avg_int is not None and avg_int < 10:
        fi.append({"level": "warn", "msg": "Logs switch every %.1f min on average (%d in 24 h, peak %d/h). Aim for roughly 15–30 min — consider larger redo logs." % (avg_int, total24, peak)})
    elif avg_int is not None and avg_int > 120 and not params.get("archive_lag_target"):
        fi.append({"level": "info", "msg": "Logs switch only every %.0f min — fine for load, but a standby then lags that much (see archive_lag_target)." % avg_int})
    if info.get("role") == "PHYSICAL STANDBY" and not sgroups:
        fi.append({"level": "warn", "msg": "This is a standby but has no standby redo logs — real-time apply needs them."})

    return {"info": info, "groups": groups, "standby_groups": sgroups,
            "switches": {"per_hour": per_hour, "last_24h": total24, "peak_per_hour": peak, "avg_interval_min": avg_int, "last_switch": last_switch},
            "params": params, "layout": layout, "findings": fi, "warnings": w}


if __name__ == "__main__":
    sys.exit(run("read_redo", go))
