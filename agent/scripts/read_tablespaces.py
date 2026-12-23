#!/usr/bin/env python3
"""read_tablespaces — READ action. Master tablespace report (from the DBA's own monitoring
query) with per-datafile detail, plus temp tablespaces. One JSON document:
  {"tablespaces":[{ts_name, contents, status, allocated_gb, free_allocated_gb, used_gb,
                   max_extendable_gb, free_extendable_gb, pct_used, pct_used_of_max, pct_free,
                   autoextensible_status, non_extensible_files, datafiles:[...]}], "warnings":[...]}

Note on max/free-extendable: DBA_DATA_FILES.MAXBYTES is 0 for files that are NOT autoextensible,
so a naive SUM(maxbytes) under-counts and free_extendable can go negative. Here a file's
effective max is GREATEST(bytes, maxbytes) when autoextensible, and just BYTES otherwise.

1.20.0:
  * UNDO: "allocated minus free" counts EXPIRED undo extents as used, but Oracle reuses them at
    once. For UNDO tablespaces used_gb is now ACTIVE + UNEXPIRED (DBA_UNDO_EXTENTS), with the split
    in "undo": {active_gb, unexpired_gb, expired_gb, retention_s, tuned_retention_s}; the old figure
    stays as allocated_used_gb. Only UNDO rows change: the collector and alerts cover PERMANENT
    tablespaces only, so the tab and the alerts still agree.
  * Recycle bin: recyclebin_gb per tablespace (DBA_RECYCLEBIN.SPACE x block size). Information
    only: that space counts as used (as Oracle reports it) and is freed by PURGE or under pressure.
  * Datafile "Next (MB)" uses the tablespace's block size (was db_block_size).

1.23.0 (D4a, roadmap B5): the per-tablespace space facts come from scripts/sql/tablespace_usage.sql — the SAME
statement the db collector uses for CUR_TABLESPACE_STATUS and the alerts — so the tab and the collector can no longer
drift. The statement returns exact bytes; the GB figures are rounded here exactly as Oracle's ROUND(x, 2) did before
(decimal arithmetic, half away from zero), so the tab shows the same numbers.
"""
import sys
from decimal import Decimal, ROUND_HALF_UP
from _dbread import rows, run
from _sql import load

GB = "1024/1024/1024"
_GIB = Decimal(1073741824)


def _gb(nbytes):
    """Bytes -> GB rounded to 2 places EXACTLY as Oracle's ROUND(bytes/1024/1024/1024, 2) (decimal, half away from
    zero), returned the way the driver returned that NUMBER (int when whole, float otherwise)."""
    v = (Decimal(str(nbytes)) / _GIB).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return int(v) if v == v.to_integral_value() else float(v)


def _usage(cur):
    """The shared facts (scripts/sql/tablespace_usage.sql), shaped as this tab always showed them."""
    out = []
    for r in rows(cur, load("tablespace_usage"), ["ts_name", "contents", "status", "alloc_b", "free_b", "max_b", "n_yes", "n_all"]):
        alloc, free, n_yes, n_all = int(r["alloc_b"] or 0), int(r["free_b"] or 0), int(r["n_yes"] or 0), int(r["n_all"] or 0)
        out.append({"ts_name": r["ts_name"], "contents": r["contents"], "status": r["status"],
                    "allocated_gb": _gb(alloc), "free_allocated_gb": _gb(free), "used_gb": _gb(alloc - free),
                    "max_extendable_gb": _gb(int(r["max_b"] or 0)),
                    "autoextensible_status": "YES" if n_yes == n_all else ("NO" if n_yes == 0 else "MIXED"),
                    "non_extensible_files": n_all - n_yes, "datafile_count": n_all})
    return out


def go(cur):
    warnings = []
    ts = _usage(cur)

    files = {}
    try:
        for r in rows(cur, """
            SELECT df.tablespace_name, df.file_id, df.file_name,
                   ROUND(df.bytes / %(gb)s, 2),
                   ROUND(CASE WHEN df.autoextensible = 'YES' THEN GREATEST(df.maxbytes, df.bytes) ELSE df.bytes END / %(gb)s, 2),
                   df.autoextensible,
                   ROUND(df.increment_by * tsb.block_size / 1024 / 1024),
                   df.online_status,
                   ROUND(NVL(ff.free_bytes, 0) / %(gb)s, 2)
            FROM dba_data_files df
            JOIN dba_tablespaces tsb ON tsb.tablespace_name = df.tablespace_name
            LEFT JOIN (SELECT file_id, SUM(bytes) AS free_bytes FROM dba_free_space GROUP BY file_id) ff
                   ON ff.file_id = df.file_id
            ORDER BY df.tablespace_name, df.file_id""" % {"gb": GB},
            ["ts", "file_id", "path", "size_gb", "max_gb", "autoextensible", "next_mb", "status", "free_gb"]):
            files.setdefault(r["ts"], []).append(
                {"file_id": r["file_id"], "path": r["path"], "size_gb": r["size_gb"], "max_gb": r["max_gb"],
                 "autoextensible": r["autoextensible"] == "YES", "next_mb": r["next_mb"],
                 "status": r["status"], "free_gb": r["free_gb"]})
    except Exception as e:                      # v$parameter not readable etc.: fall back to a simpler query
        warnings.append("datafile detail limited: %s" % str(e).splitlines()[0])
        for r in rows(cur, """SELECT tablespace_name, file_id, file_name, ROUND(bytes/%(gb)s, 2),
                                     ROUND(CASE WHEN autoextensible='YES' THEN GREATEST(maxbytes,bytes) ELSE bytes END/%(gb)s, 2),
                                     autoextensible, online_status
                              FROM dba_data_files ORDER BY tablespace_name, file_id""" % {"gb": GB},
                      ["ts", "file_id", "path", "size_gb", "max_gb", "autoextensible", "status"]):
            files.setdefault(r["ts"], []).append(
                {"file_id": r["file_id"], "path": r["path"], "size_gb": r["size_gb"], "max_gb": r["max_gb"],
                 "autoextensible": r["autoextensible"] == "YES", "next_mb": None, "status": r["status"], "free_gb": None})

    # UNDO split by extent status (fail-soft)
    undo = {}
    try:
        for r in rows(cur, """SELECT tablespace_name,
                                     ROUND(SUM(CASE WHEN status = 'ACTIVE' THEN bytes ELSE 0 END) / %(gb)s, 2),
                                     ROUND(SUM(CASE WHEN status = 'UNEXPIRED' THEN bytes ELSE 0 END) / %(gb)s, 2),
                                     ROUND(SUM(CASE WHEN status = 'EXPIRED' THEN bytes ELSE 0 END) / %(gb)s, 2)
                              FROM dba_undo_extents GROUP BY tablespace_name""" % {"gb": GB},
                          ["ts", "active_gb", "unexpired_gb", "expired_gb"]):
            undo[r["ts"]] = r
        ret = rows(cur, "SELECT TO_NUMBER(value) FROM v$parameter WHERE name = 'undo_retention'", ["v"])
        tuned = rows(cur, """SELECT MAX(tuned_undoretention) FROM v$undostat
                             WHERE end_time >= SYSDATE - 1/24""", ["v"])
        for u in undo.values():
            u["retention_s"] = ret[0]["v"] if ret else None
            u["tuned_retention_s"] = tuned[0]["v"] if tuned else None
    except Exception as e:
        warnings.append("undo breakdown unavailable: %s" % str(e).splitlines()[0])

    # recycle bin space per tablespace (fail-soft; SPACE is in blocks of that tablespace)
    rbin = {}
    try:
        for r in rows(cur, """SELECT r.ts_name, ROUND(SUM(r.space * t.block_size) / %(gb)s, 3), COUNT(*)
                              FROM dba_recyclebin r JOIN dba_tablespaces t ON t.tablespace_name = r.ts_name
                              GROUP BY r.ts_name""" % {"gb": GB}, ["ts", "gb", "objects"]):
            rbin[r["ts"]] = r
    except Exception as e:
        warnings.append("recycle bin size unavailable: %s" % str(e).splitlines()[0])

    out = []
    for t in ts:
        alloc = t["allocated_gb"] or 0
        used = t["used_gb"] or 0
        u = undo.get(t["ts_name"]) if t["contents"] == "UNDO" else None
        if u:
            t["allocated_used_gb"] = t["used_gb"]
            used = round((u["active_gb"] or 0) + (u["unexpired_gb"] or 0), 2)
            t["used_gb"] = used
            t["free_allocated_gb"] = round(max(alloc - used, 0), 2)
            t["undo"] = {k: u[k] for k in ("active_gb", "unexpired_gb", "expired_gb", "retention_s", "tuned_retention_s")}
        rb = rbin.get(t["ts_name"])
        if rb:
            t["recyclebin_gb"] = rb["gb"]
            t["recyclebin_objects"] = rb["objects"]
        mx = t["max_extendable_gb"] or alloc
        t["free_extendable_gb"] = round(max(mx - used, 0), 2)
        t["pct_used"] = round(used / alloc * 100, 2) if alloc else None          # of what is allocated now
        t["pct_free"] = round(100 - t["pct_used"], 2) if t["pct_used"] is not None else None
        t["pct_used_of_max"] = round(used / mx * 100, 2) if mx else None          # of what it could grow to
        t["datafiles"] = files.get(t["ts_name"], [])
        t["kind"] = "PERMANENT" if t["contents"] == "PERMANENT" else t["contents"]
        out.append(t)

    # temp tablespaces (not in DBA_DATA_FILES)
    try:
        for r in rows(cur, """
            SELECT f.tablespace_name, ROUND(f.tablespace_size/%(gb)s, 2), ROUND(f.allocated_space/%(gb)s, 2),
                   ROUND(f.free_space/%(gb)s, 2)
            FROM dba_temp_free_space f ORDER BY f.tablespace_name""" % {"gb": GB},
            ["ts_name", "allocated_gb", "alloc_used_gb", "free_allocated_gb"]):
            tf = rows(cur, """SELECT file_name, ROUND(bytes/%(gb)s, 2),
                                     ROUND(CASE WHEN autoextensible='YES' THEN GREATEST(maxbytes,bytes) ELSE bytes END/%(gb)s, 2),
                                     autoextensible, status, file_id
                              FROM dba_temp_files WHERE tablespace_name = '%(n)s' ORDER BY file_id""" % {"gb": GB, "n": r["ts_name"].replace("'", "")},
                      ["path", "size_gb", "max_gb", "autoextensible", "status", "file_id"])
            mx = sum((x["max_gb"] or 0) for x in tf) or r["allocated_gb"]
            used = round((r["allocated_gb"] or 0) - (r["free_allocated_gb"] or 0), 2)
            ae = {x["autoextensible"] for x in tf}
            out.append({"ts_name": r["ts_name"], "contents": "TEMPORARY", "kind": "TEMPORARY", "status": "ONLINE",
                        "allocated_gb": r["allocated_gb"], "free_allocated_gb": r["free_allocated_gb"], "used_gb": used,
                        "max_extendable_gb": mx, "free_extendable_gb": round(max(mx - used, 0), 2),
                        "pct_used": round(used / r["allocated_gb"] * 100, 2) if r["allocated_gb"] else None,
                        "pct_free": None, "pct_used_of_max": round(used / mx * 100, 2) if mx else None,
                        "autoextensible_status": "YES" if ae == {"YES"} else ("NO" if ae == {"NO"} else "MIXED"),
                        "non_extensible_files": sum(1 for x in tf if x["autoextensible"] == "NO"),
                        "datafile_count": len(tf),
                        "datafiles": [{"file_id": x["file_id"], "path": x["path"], "size_gb": x["size_gb"], "max_gb": x["max_gb"],
                                       "autoextensible": x["autoextensible"] == "YES", "next_mb": None,
                                       "status": x["status"], "free_gb": None} for x in tf]})
            out[-1]["pct_free"] = round(100 - out[-1]["pct_used"], 2) if out[-1]["pct_used"] is not None else None
    except Exception as e:
        warnings.append("temp tablespaces not shown: %s" % str(e).splitlines()[0])
    return {"tablespaces": out, "warnings": warnings}


if __name__ == "__main__":
    sys.exit(run("read_tablespaces", go))
