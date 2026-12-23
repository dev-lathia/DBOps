#!/usr/bin/env python3
"""read_objects — READ action. Individual objects (not just counts) for user schemas only
(ORACLE_MAINTAINED = 'N'):
  objects : the 500 LARGEST segments (tables/indexes/LOBs/MVs..., partitions rolled up to their
            table/index) PLUS up to 1500 objects that own no segment at all (views, packages, procedures,
            functions, triggers, sequences, synonyms, types, ...) — size is empty for those. Batch 18: before
            this, the main list only ever showed segment types, so every type other than TABLE/INDEX/LOB
            appeared in the "By type" counts but could never be listed.
  invalid : every INVALID object (up to 300) incl. code objects that have no segment
  byOwner : per-owner object count / segment size / invalid count
  byType  : per-type counts
The 500-row cap bounds the payload and the cost of the DBA_SEGMENTS scan on large databases.
"""
import sys
from _dbread import rows, run

MAINT = "(SELECT username FROM dba_users WHERE oracle_maintained = 'N')"


def go(cur):
    w = []
    objs = rows(cur, """
        SELECT * FROM (
          SELECT sg.owner, sg.base_type, sg.segment_name, sg.tablespace_name,
                 ROUND(sg.bytes / 1024 / 1024 / 1024, 3) AS size_gb,
                 o.status, TO_CHAR(o.created, 'YYYY-MM-DD'), TO_CHAR(o.last_ddl_time, 'YYYY-MM-DD HH24:MI')
          FROM (SELECT owner,
                       CASE WHEN segment_type LIKE 'TABLE%%' THEN 'TABLE'
                            WHEN segment_type LIKE 'INDEX%%' THEN 'INDEX'
                            WHEN segment_type LIKE 'LOB%%'   THEN 'LOB'
                            ELSE segment_type END AS base_type,
                       segment_name, MIN(tablespace_name) AS tablespace_name, SUM(bytes) AS bytes
                FROM dba_segments WHERE owner IN %s
                GROUP BY owner,
                         CASE WHEN segment_type LIKE 'TABLE%%' THEN 'TABLE'
                              WHEN segment_type LIKE 'INDEX%%' THEN 'INDEX'
                              WHEN segment_type LIKE 'LOB%%'   THEN 'LOB'
                              ELSE segment_type END, segment_name) sg
          LEFT JOIN (SELECT owner, object_name, object_type, MIN(status) AS status,
                            MIN(created) AS created, MAX(last_ddl_time) AS last_ddl_time
                     FROM dba_objects WHERE owner IN %s GROUP BY owner, object_name, object_type) o
                 ON o.owner = sg.owner AND o.object_name = sg.segment_name AND o.object_type = sg.base_type
          ORDER BY sg.bytes DESC
        ) WHERE ROWNUM <= 500""" % (MAINT, MAINT),
        ["owner", "object_type", "object_name", "tablespace_name", "size_gb", "status", "created", "last_ddl"])

    # objects with no storage of their own (never in DBA_SEGMENTS): capped so the payload stays bounded
    other = rows(cur, """
        SELECT * FROM (SELECT owner, object_type, object_name, CAST(NULL AS VARCHAR2(30)), CAST(NULL AS NUMBER), status,
                              TO_CHAR(created, 'YYYY-MM-DD'), TO_CHAR(last_ddl_time, 'YYYY-MM-DD HH24:MI')
                       FROM dba_objects
                       WHERE owner IN %s AND object_type NOT IN ('TABLE', 'INDEX', 'LOB')
                         AND object_type NOT LIKE '%%PARTITION' AND object_type NOT LIKE '%%SUBPARTITION'
                       ORDER BY owner, object_type, object_name) WHERE ROWNUM <= 1500""" % MAINT,
        ["owner", "object_type", "object_name", "tablespace_name", "size_gb", "status", "created", "last_ddl"])
    seen = set((o["owner"], o["object_type"], o["object_name"]) for o in objs)
    other = [o for o in other if (o["owner"], o["object_type"], o["object_name"]) not in seen]   # CLUSTER etc. already listed as segments

    invalid = rows(cur, """
        SELECT * FROM (SELECT owner, object_type, object_name, 'INVALID',
                              TO_CHAR(created, 'YYYY-MM-DD'), TO_CHAR(last_ddl_time, 'YYYY-MM-DD HH24:MI')
                       FROM dba_objects WHERE status = 'INVALID' AND owner IN %s
                       ORDER BY owner, object_type, object_name) WHERE ROWNUM <= 300""" % MAINT,
        ["owner", "object_type", "object_name", "status", "created", "last_ddl"])

    by_owner = rows(cur, """
        SELECT o.owner, COUNT(*), SUM(CASE WHEN o.status = 'INVALID' THEN 1 ELSE 0 END),
               ROUND(NVL(MAX(s.bytes), 0) / 1024 / 1024 / 1024, 2)
        FROM dba_objects o
        LEFT JOIN (SELECT owner, SUM(bytes) AS bytes FROM dba_segments GROUP BY owner) s ON s.owner = o.owner
        WHERE o.owner IN %s GROUP BY o.owner ORDER BY COUNT(*) DESC""" % MAINT,
        ["owner", "objects", "invalid", "size_gb"])
    by_type = rows(cur, """
        SELECT object_type, COUNT(*), SUM(CASE WHEN status = 'INVALID' THEN 1 ELSE 0 END)
        FROM dba_objects WHERE owner IN %s GROUP BY object_type ORDER BY COUNT(*) DESC""" % MAINT,
        ["object_type", "count", "invalid"])
    return {"objects": objs + other, "invalid": invalid, "byOwner": by_owner, "byType": by_type,
            "truncated": len(objs) >= 500, "truncatedOther": len(other) >= 1500, "warnings": w}


if __name__ == "__main__":
    sys.exit(run("read_objects", go))
