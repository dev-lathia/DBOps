"""_archstat.py — ONE definition of the archivelog / FRA / redo numbers, used by BOTH the periodic collector (dbops_agent
collect_db -> CUR_ARCH_STATUS / MET_ARCH_RAW -> alerts) and the on-demand Archivelog tab (read_archivelog), so the tab, the
alerts and the status dots can never disagree about, say, how full the FRA is.

Everything takes an open cursor of the least-privilege monitoring account (V_$ grants from migration 021). Each block
degrades on its own: a missing grant gives None for that block and a note, never an exception. Unknown is None, not 0."""
GB = 1024 ** 3

# local, non-deleted archived logs, one row per (thread, sequence) even when archived to several local destinations
LOCAL = """(SELECT thread# th, sequence# seq, MAX(blocks*block_size) bytes, MIN(first_time) ft, MAX(completion_time) ct,
                   MAX(NVL(backup_count,0)) bc, MIN(name) name
              FROM v$archived_log WHERE deleted='NO' AND standby_dest='NO' GROUP BY thread#, sequence#)"""


def _rows(cur, sql):
    return cur.execute(sql).fetchall()


def _ts(v):
    """datetime -> 'YYYY-MM-DD HH:MM:SS' (JSON-safe; the collector serialises this whole block to JSON). None -> None."""
    if v is None:
        return None
    if isinstance(v, str):
        return v
    return v.strftime("%Y-%m-%d %H:%M:%S")


def fra_info(cur):
    """Fast Recovery Area: limit / used / reclaimable / pct. None when no FRA is configured."""
    r = _rows(cur, "SELECT name, space_limit, space_used, space_reclaimable, number_of_files FROM v$recovery_file_dest")
    if not r:
        return None
    loc, lim, used, rec, files = r[0]
    lim, used, rec = float(lim or 0), float(used or 0), float(rec or 0)
    return {"location": loc, "files": files,
            "limit_gb": round(lim / GB, 2), "used_gb": round(used / GB, 2), "reclaimable_gb": round(rec / GB, 2),
            "free_gb": round(max(lim - used, 0) / GB, 2),
            "pct_used": round(used / lim * 100, 1) if lim else None,
            "pct_used_after_reclaim": round((used - rec) / lim * 100, 1) if lim else None}


def inventory(cur):
    r = _rows(cur, "SELECT COUNT(*), NVL(SUM(bytes),0), MIN(ct), MAX(ct), SUM(CASE WHEN bc >= 1 THEN 1 ELSE 0 END), "
                   "NVL(SUM(CASE WHEN bc >= 1 THEN bytes ELSE 0 END),0) FROM " + LOCAL)
    if not r:
        return None
    n, b, old, new, bk, bkb = r[0]
    n, b, bk, bkb = int(n or 0), float(b or 0), int(bk or 0), float(bkb or 0)
    return {"count": n, "total_gb": round(b / GB, 3), "oldest": _ts(old), "newest": _ts(new), "backed_up": bk,
            "not_backed_up": n - bk, "not_backed_up_gb": round((b - bkb) / GB, 3)}


def redo_summary(cur, archiving):
    """Cheap redo facts: group counts per thread, un-multiplexed groups, INACTIVE-but-unarchived groups (archiver stuck),
    switches in the last 24 h and the average interval."""
    out = {}
    g = _rows(cur, "SELECT thread#, COUNT(*), SUM(CASE WHEN members < 2 THEN 1 ELSE 0 END) FROM v$log GROUP BY thread#")
    out["groups"] = int(sum(x[1] for x in g)) if g else 0
    out["min_groups_per_thread"] = int(min(x[1] for x in g)) if g else None
    out["single_member_groups"] = int(sum(x[2] or 0 for x in g)) if g else 0
    if archiving:
        r = _rows(cur, "SELECT COUNT(*) FROM v$log WHERE status = 'INACTIVE' AND archived = 'NO'")
        out["unarchived_inactive"] = int(r[0][0]) if r else 0
    else:
        out["unarchived_inactive"] = 0
    r = _rows(cur, "SELECT COUNT(*) FROM v$log_history WHERE first_time > SYSDATE - 1")
    n = int(r[0][0]) if r else 0
    out["switches_24h"] = n
    out["avg_interval_min"] = round(1440.0 / n, 1) if n else None
    return out


def dest_errors(cur):
    r = _rows(cur, "SELECT COUNT(*) FROM v$archive_dest WHERE status <> 'INACTIVE' AND error IS NOT NULL")
    return int(r[0][0]) if r else 0


def summary(cur, archiving):
    """Collector payload. {fra, inventory, redo, dest_errors, notes}; any block None if unreadable."""
    notes = []

    def safe(label, fn):
        try:
            return fn()
        except Exception as e:
            notes.append("%s: %s" % (label, str(e).splitlines()[0][:120]))
            return None
    inv = safe("archived logs", lambda: inventory(cur)) if archiving else None
    return {"archiving": bool(archiving), "fra": safe("FRA", lambda: fra_info(cur)), "inventory": inv,
            "redo": safe("redo", lambda: redo_summary(cur, archiving)),
            "dest_errors": safe("archive destinations", lambda: dest_errors(cur)) if archiving else 0,
            "notes": notes}


def fold_status(db_status, arch, warn=85.0, crit=95.0):
    """The database status dot must reflect a FRA that is about to stall archiving (same thresholds as tablespaces).
    Only ever raises the status (OK -> WARN -> CRIT), never lowers it."""
    pct = ((arch or {}).get("fra") or {}).get("pct_used")
    order = {"OK": 0, "WARN": 1, "CRIT": 2}
    new = "CRIT" if (pct is not None and pct >= crit) else "WARN" if (pct is not None and pct >= warn) else "OK"
    return new if order.get(new, 0) > order.get(db_status, 0) else db_status
