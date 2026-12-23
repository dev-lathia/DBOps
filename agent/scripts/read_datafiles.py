#!/usr/bin/env python3
"""read_datafiles — READ action (JSON form of list_datafiles), grouped by tablespace."""
import sys
from _dbread import rows, run


def go(cur):
    r = rows(cur, """SELECT tablespace_name, file_name, ROUND(bytes/1024/1024/1024, 1),
                            CASE WHEN autoextensible = 'YES' THEN 1 ELSE 0 END, status
                     FROM DBA_DATA_FILES ORDER BY tablespace_name, file_name""",
             ["tablespace_name", "path", "size_gb", "autoextensible", "status"])
    by = {}
    for x in r:
        t = by.setdefault(x["tablespace_name"], {"ts_name": x["tablespace_name"], "datafiles": [], "size_gb": 0})
        t["datafiles"].append({"path": x["path"], "size_gb": x["size_gb"],
                               "autoextensible": bool(x["autoextensible"]), "status": x["status"]})
        t["size_gb"] = round(t["size_gb"] + (x["size_gb"] or 0), 1)
    return list(by.values())


if __name__ == "__main__":
    sys.exit(run("read_datafiles", go))
