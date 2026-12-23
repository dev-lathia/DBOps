#!/usr/bin/env python3
"""read_backups — READ action (CDB / non-CDB root; the hub refuses PDBs and ATP). RMAN backup picture from
V$RMAN_BACKUP_JOB_DETAILS, auto-discovered (nothing to configure):
  * summary  — same numbers the collector stores and the alerts use (shared _backupstat);
  * jobs     — the last 40 jobs: session, type, status, start/end, elapsed, input/output size, device, compression;
  * by_type  — last 30 days grouped by input type and status (your precheck 2.15, windowed);
  * fra      — Fast Recovery Area use (context for 'backups piling up').
Thresholds and the resulting alerts live in ONE place (the hub alert engine); this script only reports facts."""
import sys
from _dbread import rows, run
import _backupstat
from _archstat import fra_info

GB = 1024 ** 3


def go(cur):
    w = []

    def safe(label, fn):
        try:
            return fn()
        except Exception as e:
            w.append("%s not shown: %s" % (label, str(e).splitlines()[0][:160]))
            return None
    db = safe("database", lambda: (rows(cur, "SELECT log_mode, database_role, open_mode, name FROM v$database", ["log_mode", "role", "open_mode", "name"]) or [None])[0])
    res = {"db": db, "warnings": w}
    res["summary"] = safe("backup summary", lambda: _backupstat.summary(cur))
    res["jobs"] = safe("backup jobs", lambda: rows(cur, """
        SELECT * FROM (SELECT session_key, input_type, status, TO_CHAR(start_time,'YYYY-MM-DD HH24:MI:SS'),
               TO_CHAR(end_time,'YYYY-MM-DD HH24:MI:SS'), ROUND(NVL(elapsed_seconds, (SYSDATE - start_time) * 86400)),
               ROUND(NVL(input_bytes,0)/1073741824, 2), ROUND(NVL(output_bytes,0)/1073741824, 2), output_device_type,
               ROUND(NVL(compression_ratio,0), 1)
          FROM v$rman_backup_job_details ORDER BY start_time DESC) WHERE ROWNUM <= 40""",
        ["session_key", "type", "status", "start", "end", "elapsed_s", "input_gb", "output_gb", "device", "compression"])) or []
    res["by_type"] = safe("30-day summary", lambda: rows(cur, """
        SELECT input_type, status, COUNT(*), ROUND(NVL(SUM(output_bytes),0)/1073741824, 2), ROUND(NVL(AVG(elapsed_seconds),0))
        FROM v$rman_backup_job_details WHERE start_time > SYSDATE - 30 GROUP BY input_type, status ORDER BY input_type, status""",
        ["type", "status", "jobs", "output_gb", "avg_elapsed_s"])) or []
    res["fra"] = safe("FRA", lambda: fra_info(cur))
    return res


if __name__ == "__main__":
    sys.exit(run("read_backups", go))
