"""_backupstat.py — ONE definition of the RMAN backup facts, used by BOTH the periodic collector (dbops_agent collect_db ->
CUR_RMAN_STATUS / MET_RMAN_JOBS -> alerts) and the on-demand Backups tab (read_backups).

Source: V$RMAN_BACKUP_JOB_DETAILS (granted to the monitoring account since migration 021). All ages are computed INSIDE the
database (SYSDATE - end_time, in hours) so no time-zone or clock guess is ever made here or on the hub.
A job counts as a SUCCESS when STATUS is COMPLETED or COMPLETED WITH WARNINGS; FAILED and COMPLETED WITH ERRORS are 'bad'.
Unknown is None: a database that has never been backed up has jobs_90d == 0 (not an error); an unreadable view -> None."""

OK = "status IN ('COMPLETED','COMPLETED WITH WARNINGS')"
BAD = "(status LIKE 'FAILED%' OR status = 'COMPLETED WITH ERRORS')"
DB_TYPES = "('DB FULL','DB INCR')"


def _age(cond):
    return "ROUND((SYSDATE - MAX(CASE WHEN %s THEN end_time END)) * 24, 1)" % cond


def _num(v):
    return None if v is None else float(v)


def _i(v):
    return int(max(1, min(int(v), 100000)))


def summary(cur):
    """Backup health: ages (h) of the last good DB / FULL / INCR / ARCHIVELOG backup, failures and warnings in 7 days,
    running jobs, jobs in 90 days, and the latest job (type, status, age)."""
    r = cur.execute(
        "SELECT " + ", ".join([
            _age("input_type IN %s AND %s" % (DB_TYPES, OK)),
            _age("input_type = 'DB FULL' AND " + OK),
            _age("input_type = 'DB INCR' AND " + OK),
            _age("input_type = 'ARCHIVELOG' AND " + OK),
            "SUM(CASE WHEN %s AND start_time > SYSDATE - 7 THEN 1 ELSE 0 END)" % BAD,
            "SUM(CASE WHEN status = 'COMPLETED WITH WARNINGS' AND start_time > SYSDATE - 7 THEN 1 ELSE 0 END)",
            "SUM(CASE WHEN status LIKE 'RUNNING%' THEN 1 ELSE 0 END)",
            "COUNT(*)"]) +
        " FROM v$rman_backup_job_details WHERE start_time > SYSDATE - 90").fetchall()
    if not r:
        return None
    db_ok, full_ok, incr_ok, arch_ok, failed, warned, running, total = r[0]
    last = None
    lj = cur.execute(
        "SELECT * FROM (SELECT input_type, status, ROUND((SYSDATE - NVL(end_time, start_time)) * 24, 1), session_key "
        "FROM v$rman_backup_job_details WHERE start_time > SYSDATE - 90 ORDER BY start_time DESC) WHERE ROWNUM = 1").fetchall()
    if lj:
        last = {"type": lj[0][0], "status": lj[0][1], "age_h": _num(lj[0][2]), "session_key": lj[0][3]}
    return {"jobs_90d": int(total or 0), "db_ok_h": _num(db_ok), "full_ok_h": _num(full_ok), "incr_ok_h": _num(incr_ok),
            "arch_ok_h": _num(arch_ok), "failed_7d": int(failed or 0), "warned_7d": int(warned or 0), "running": int(running or 0),
            "last": last}


def recent_jobs(cur, days=3, limit=50):
    """Jobs started in the last `days` days (newest first, at most `limit`). Ages, not timestamps (see module doc)."""
    rows = cur.execute(
        "SELECT * FROM (SELECT session_key, input_type, status, ROUND((SYSDATE - start_time) * 24, 3), "
        "ROUND(NVL(elapsed_seconds, (SYSDATE - start_time) * 86400)), ROUND(NVL(input_bytes,0) / 1073741824, 3), "
        "ROUND(NVL(output_bytes,0) / 1073741824, 3), output_device_type "
        "FROM v$rman_backup_job_details WHERE start_time > SYSDATE - %d ORDER BY start_time DESC) WHERE ROWNUM <= %d" % (_i(days), _i(limit))).fetchall()
    return [{"session_key": int(r[0]), "type": r[1], "status": r[2], "start_age_h": _num(r[3]), "elapsed_s": int(r[4] or 0),
             "input_gb": _num(r[5]), "output_gb": _num(r[6]), "device": r[7]} for r in rows]


def collect(cur):
    """Collector payload: the summary plus the recent jobs (hub stores each job once). None when unreadable."""
    s = summary(cur)
    if s is None:
        return None
    s["jobs"] = recent_jobs(cur, 3, 50)
    return s
