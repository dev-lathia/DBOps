#!/usr/bin/env python3
"""read_health — READ action. The four 'current state worth always watching' checks from the
precheck script (§1.8), with detail rows for anything non-zero. Scoped to user schemas.
Deliberate fix vs the precheck: unusable indexes are STATUS = 'UNUSABLE' (the precheck's
STATUS <> 'VALID' also counts partitioned-index parents whose status is 'N/A' = false alarms).
"""
import sys
from _dbread import rows, run

MAINT = "(SELECT username FROM dba_users WHERE oracle_maintained = 'N')"


def go(cur):
    w = []

    def part(label, cnt_sql, det_sql, det_cols):
        try:
            n = int(rows(cur, cnt_sql, ["n"])[0]["n"] or 0)
            det = rows(cur, det_sql, det_cols) if n else []
            return {"count": n, "details": det}
        except Exception as e:
            w.append("%s check unavailable: %s" % (label, str(e).splitlines()[0]))
            return {"count": None, "details": []}

    out = {
        "invalid_objects": part("invalid objects",
            "SELECT COUNT(*) FROM dba_objects WHERE status = 'INVALID' AND owner IN %s" % MAINT,
            """SELECT * FROM (SELECT owner, object_type, object_name FROM dba_objects
                              WHERE status = 'INVALID' AND owner IN %s ORDER BY owner, object_type, object_name)
               WHERE ROWNUM <= 25""" % MAINT, ["owner", "object_type", "object_name"]),
        "disabled_triggers": part("disabled triggers",
            "SELECT COUNT(*) FROM dba_triggers WHERE status = 'DISABLED' AND owner IN %s" % MAINT,
            """SELECT * FROM (SELECT owner, trigger_name, table_name FROM dba_triggers
                              WHERE status = 'DISABLED' AND owner IN %s ORDER BY owner, trigger_name)
               WHERE ROWNUM <= 25""" % MAINT, ["owner", "trigger_name", "table_name"]),
        "unusable_indexes": part("unusable indexes",
            "SELECT COUNT(*) FROM dba_indexes WHERE status = 'UNUSABLE' AND owner IN %s" % MAINT,
            """SELECT * FROM (SELECT owner, index_name, table_name FROM dba_indexes
                              WHERE status = 'UNUSABLE' AND owner IN %s ORDER BY owner, index_name)
               WHERE ROWNUM <= 25""" % MAINT, ["owner", "index_name", "table_name"]),
        "failed_jobs": part("scheduler jobs",
            "SELECT COUNT(*) FROM dba_scheduler_jobs WHERE state IN ('FAILED','BROKEN') AND owner IN %s" % MAINT,
            """SELECT * FROM (SELECT owner, job_name, state, TO_CHAR(last_start_date, 'YYYY-MM-DD HH24:MI')
                              FROM dba_scheduler_jobs WHERE state IN ('FAILED','BROKEN') AND owner IN %s
                              ORDER BY owner, job_name) WHERE ROWNUM <= 25""" % MAINT,
            ["owner", "job_name", "state", "last_start"]),
    }
    return {"checks": out, "warnings": w}


if __name__ == "__main__":
    sys.exit(run("read_health", go))
