#!/usr/bin/env python3
"""read_tablespaces — READ action. Master tablespace report (from the DBA's own monitoring
query) with per-datafile detail, plus temp tablespaces. One JSON document:
  {"tablespaces":[{ts_name, contents, status, allocated_gb, free_allocated_gb, used_gb,
                   max_extendable_gb, free_extendable_gb, pct_used, pct_used_of_max, pct_free,
                   autoextensible_status, non_extensible_files, datafiles:[...]}], "warnings":[...]}

Note on max/free-extendable: DBA_DATA_FILES.MAXBYTES is 0 for files that are NOT autoextensible,
so a naive SUM(maxbytes) under-counts and free_extendable can go negative. Here a file's
effective max is GREATEST(bytes, maxbytes) when autoextensible, and just BYTES otherwise.
"""
import sys
from _dbread import rows, run

GB = "1024/1024/1024"


def go(cur):
    warnings = []
    ts = rows(cur, """
        SELECT df.tablespace_name,
               t.contents, t.status,
               ROUND(SUM(df.bytes) / %(gb)s, 2)                                              AS allocated_gb,
               ROUND(NVL(MAX(fs.free_bytes), 0) / %(gb)s, 2)                                 AS free_allocated_gb,
               ROUND((SUM(df.bytes) - NVL(MAX(fs.free_bytes), 0)) / %(gb)s, 2)               AS used_gb,
               ROUND(SUM(CASE WHEN df.autoextensible = 'YES' THEN GREATEST(df.maxbytes, df.bytes)
                              ELSE df.bytes END) / %(gb)s, 2)                                AS max_extendable_gb,
               CASE WHEN MIN(df.autoextensible) = 'YES' AND MAX(df.autoextensible) = 'YES' THEN 'YES'
                    WHEN MIN(df.autoextensible) = 'NO'  AND MAX(df.autoextensible) = 'NO'  THEN 'NO'
                    ELSE 'MIXED' END                                                         AS autoextensible_status,
               SUM(CASE WHEN df.autoextensible = 'NO' THEN 1 ELSE 0 END)                     AS non_extensible_files,
               COUNT(*)                                                                      AS datafile_count
        FROM dba_data_files df
        JOIN dba_tablespaces t ON t.tablespace_name = df.tablespace_name
        LEFT JOIN (SELECT tablespace_name, SUM(bytes) AS free_bytes
                   FROM dba_free_space GROUP BY tablespace_name) fs
               ON fs.tablespace_name = df.tablespace_name
        GROUP BY df.tablespace_name, t.contents, t.status
        ORDER BY df.tablespace_name""" % {"gb": GB},
        ["ts_name", "contents", "status", "allocated_gb", "free_allocated_gb", "used_gb",
         "max_extendable_gb", "autoextensible_status", "non_extensible_files", "datafile_count"])

    files = {}
    try:
        for r in rows(cur, """
            SELECT df.tablespace_name, df.file_id, df.file_name,
                   ROUND(df.bytes / %(gb)s, 2),
                   ROUND(CASE WHEN df.autoextensible = 'YES' THEN GREATEST(df.maxbytes, df.bytes) ELSE df.bytes END / %(gb)s, 2),
                   df.autoextensible,
                   ROUND(df.increment_by * (SELECT TO_NUMBER(value) FROM v$parameter WHERE name = 'db_block_size') / 1024 / 1024),
                   df.online_status,
                   ROUND(NVL(ff.free_bytes, 0) / %(gb)s, 2)
            FROM dba_data_files df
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

    out = []
    for t in ts:
        alloc = t["allocated_gb"] or 0
        used = t["used_gb"] or 0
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
