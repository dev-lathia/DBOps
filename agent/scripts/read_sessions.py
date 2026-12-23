#!/usr/bin/env python3
"""read_sessions — READ action. Live session picture for one database:
  summary (user sessions only; background counted separately), active sessions with SQL text,
  long-running statements, a real blocking TREE (root blocker -> blocked -> blocked-by-those),
  undo / temp / PGA per session. Every optional section is fail-soft: if the monitoring account
  cannot read a view, that section is [] and a note lands in "warnings" (the UI shows it).
Fixed SELECTs only; SQL text is truncated to 3000 chars per statement to bound the payload.
"""
import sys
from _dbread import rows, run

SQLCHARS = 3000


def soft(cur, warnings, label, sql, cols):
    try:
        return rows(cur, sql, cols)
    except Exception as e:
        warnings.append("%s unavailable: %s" % (label, str(e).splitlines()[0]))
        return []


def build_tree(nodes):
    """nodes: {sid: dict(+blocking_session)}. Returns list of root dicts with nested 'blocked'."""
    kids = {}
    for sid, n in nodes.items():
        b = n.get("blocking_session")
        if b is not None:
            kids.setdefault(int(b), []).append(sid)
    seen = set()

    def conv(sid, path):
        n = dict(nodes.get(sid) or {"sid": sid})
        n.pop("blocking_session", None)
        seen.add(sid)
        n["blocked"] = [conv(k, path | {sid}) for k in sorted(kids.get(sid, [])) if k not in path]
        return n
    # roots: sessions that block others but are not themselves blocked (or not visible)
    roots = [s for s in kids if (nodes.get(s) or {}).get("blocking_session") is None]
    tree = [conv(s, set()) for s in sorted(roots)]
    # pure cycles (A blocks B blocks A) have no root: surface them too
    for s in sorted(kids):
        if s not in seen:
            tree.append(conv(s, set()))
    return tree


def v_sql_ok(cur):
    """Probe whether the monitoring account can read V$SQL (PDB-local 26ai accounts often cannot)."""
    try:
        cur.execute("SELECT 1 FROM V$SQL WHERE ROWNUM <= 1")
        cur.fetchall()
        return True
    except Exception as e:
        return str(e).splitlines()[0]


def go(cur):
    w = []
    # V$SQL is not readable for PDB-local monitoring accounts (e.g. 26ai). When it is missing,
    # drop the SQL-text join everywhere (core session data still works) and note it once.
    vsql = v_sql_ok(cur)
    HAS_SQL = vsql is True
    if not HAS_SQL:
        w.append("SQL text unavailable (V$SQL not readable by the monitoring account): %s" % vsql)

    s = rows(cur, """SELECT SUM(CASE WHEN type = 'USER' THEN 1 ELSE 0 END),
                            SUM(CASE WHEN type = 'USER' AND status = 'ACTIVE' THEN 1 ELSE 0 END),
                            SUM(CASE WHEN type = 'BACKGROUND' THEN 1 ELSE 0 END)
                     FROM V$SESSION""", ["total", "active", "background"])[0]
    total, active, bg = int(s["total"] or 0), int(s["active"] or 0), int(s["background"] or 0)

    # Active user sessions. SQL text only when V$SQL is readable.
    if HAS_SQL:
        act = rows(cur, """SELECT s.sid, s.serial#, s.username, s.osuser, s.machine, s.program, s.sql_id,
                                  s.blocking_session, s.event, s.seconds_in_wait,
                                  CASE WHEN SYS_CONTEXT('USERENV','CLOUD_SERVICE') IN ('OLTP') THEN TO_CHAR(FROM_TZ(CAST(s.logon_time AS TIMESTAMP), 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') ELSE TO_CHAR(s.logon_time, 'YYYY-MM-DD HH24:MI:SS') END, ROUND(s.last_call_et), SUBSTR(q.sql_text, 1, %d)
                           FROM V$SESSION s LEFT JOIN V$SQL q
                             ON q.sql_id = s.sql_id AND q.child_number = s.sql_child_number
                           WHERE s.type = 'USER' AND s.username IS NOT NULL AND s.status = 'ACTIVE'
                           ORDER BY s.last_call_et DESC FETCH FIRST 100 ROWS ONLY""" % SQLCHARS,
                   ["sid", "serial", "username", "osuser", "machine", "program", "sql_id", "blocking_session",
                    "event", "seconds_in_wait", "login_at", "elapsed_sec", "sql_text"])
    else:
        act = rows(cur, """SELECT s.sid, s.serial#, s.username, s.osuser, s.machine, s.program, s.sql_id,
                                  s.blocking_session, s.event, s.seconds_in_wait,
                                  CASE WHEN SYS_CONTEXT('USERENV','CLOUD_SERVICE') IN ('OLTP') THEN TO_CHAR(FROM_TZ(CAST(s.logon_time AS TIMESTAMP), 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS') ELSE TO_CHAR(s.logon_time, 'YYYY-MM-DD HH24:MI:SS') END, ROUND(s.last_call_et), NULL AS sql_text
                           FROM V$SESSION s
                           WHERE s.type = 'USER' AND s.username IS NOT NULL AND s.status = 'ACTIVE'
                           ORDER BY s.last_call_et DESC FETCH FIRST 100 ROWS ONLY""",
                   ["sid", "serial", "username", "osuser", "machine", "program", "sql_id", "blocking_session",
                    "event", "seconds_in_wait", "login_at", "elapsed_sec", "sql_text"])

    longrun = soft(cur, w, "long-running statements", (
        """SELECT s.sid, s.serial#, s.sql_id, s.username, ROUND(s.last_call_et), s.event, SUBSTR(q.sql_text, 1, %d)
           FROM V$SESSION s LEFT JOIN V$SQL q
             ON q.sql_id = s.sql_id AND q.child_number = s.sql_child_number
           WHERE s.type = 'USER' AND s.status = 'ACTIVE' AND s.sql_id IS NOT NULL AND s.last_call_et >= 60
           ORDER BY s.last_call_et DESC FETCH FIRST 30 ROWS ONLY""" % SQLCHARS) if HAS_SQL else (
        """SELECT s.sid, s.serial#, s.sql_id, s.username, ROUND(s.last_call_et), s.event, NULL AS sql_text
           FROM V$SESSION s
           WHERE s.type = 'USER' AND s.status = 'ACTIVE' AND s.sql_id IS NOT NULL AND s.last_call_et >= 60
           ORDER BY s.last_call_et DESC FETCH FIRST 30 ROWS ONLY"""),
        ["sid", "serial", "sql_id", "username", "elapsed_sec", "event", "sql_text"])

    # blocking tree: every session that is blocked or is a blocker
    bl = soft(cur, w, "blocking sessions", (
        """SELECT s.sid, s.serial#, s.username, s.program, s.event, s.seconds_in_wait, s.sql_id,
                  s.blocking_session, s.status, SUBSTR(q.sql_text, 1, 300)
           FROM V$SESSION s LEFT JOIN V$SQL q
             ON q.sql_id = NVL(s.sql_id, s.prev_sql_id) AND q.child_number = 0
           WHERE s.blocking_session IS NOT NULL
              OR s.sid IN (SELECT blocking_session FROM V$SESSION WHERE blocking_session IS NOT NULL)""") if HAS_SQL else (
        """SELECT s.sid, s.serial#, s.username, s.program, s.event, s.seconds_in_wait, s.sql_id,
                  s.blocking_session, s.status, NULL AS sql_text
           FROM V$SESSION s
           WHERE s.blocking_session IS NOT NULL
              OR s.sid IN (SELECT blocking_session FROM V$SESSION WHERE blocking_session IS NOT NULL)"""),
        ["sid", "serial", "username", "program", "event", "seconds_in_wait", "sql_id",
         "blocking_session", "status", "sql_text"])
    nodes = {int(r["sid"]): r for r in bl}
    tree = build_tree(nodes) if nodes else []

    undo = soft(cur, w, "undo by session", """
        SELECT s.sid, s.serial#, s.username, ROUND(t.used_ublk * TO_NUMBER(p.value) / 1024 / 1024, 2), t.used_urec
        FROM V$TRANSACTION t JOIN V$SESSION s ON s.taddr = t.addr
        CROSS JOIN (SELECT value FROM V$PARAMETER WHERE name = 'db_block_size') p
        ORDER BY t.used_ublk DESC FETCH FIRST 20 ROWS ONLY""",
        ["sid", "serial", "username", "undo_mb", "undo_records"])

    temp = soft(cur, w, "temp usage by session", """
        SELECT s.sid, s.serial#, s.username, u.tablespace, ROUND(u.blocks * TO_NUMBER(p.value) / 1024 / 1024, 2)
        FROM V$TEMPSEG_USAGE u JOIN V$SESSION s ON s.saddr = u.session_addr
        CROSS JOIN (SELECT value FROM V$PARAMETER WHERE name = 'db_block_size') p
        ORDER BY u.blocks DESC FETCH FIRST 20 ROWS ONLY""",
        ["sid", "serial", "username", "tablespace", "temp_mb"])

    pga = soft(cur, w, "PGA by session", """
        SELECT s.sid, s.serial#, s.username, p.spid, ROUND(p.pga_used_mem/1024/1024, 1), ROUND(p.pga_alloc_mem/1024/1024, 1)
        FROM V$PROCESS p JOIN V$SESSION s ON s.paddr = p.addr
        WHERE s.type = 'USER' ORDER BY p.pga_alloc_mem DESC FETCH FIRST 20 ROWS ONLY""",
        ["sid", "serial", "username", "os_pid", "pga_used_mb", "pga_alloc_mb"])

    return {"summary": {"total": total, "active": active, "inactive": max(total - active, 0), "background": bg},
            "active": act, "longRunning": longrun, "blockingTree": tree,
            "undo": undo, "temp": temp, "pga": pga, "warnings": w}



if __name__ == "__main__":
    sys.exit(run("read_sessions", go))
