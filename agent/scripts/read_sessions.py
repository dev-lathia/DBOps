#!/usr/bin/env python3
"""read_sessions — READ action. Live session picture for one database:
  summary (user sessions only; background counted separately), active sessions with SQL text,
  long-running statements, a real blocking TREE (root blocker -> blocked -> blocked-by-those),
  undo / temp / PGA per session. Every optional section is fail-soft: if the monitoring account
  cannot read a view, that section is [] and a note lands in "warnings" (the UI shows it).
Fixed SELECTs only; SQL text is truncated to 3000 chars per statement to bound the payload.

Activity (1.20.0): V$SESSION.EVENT keeps the LAST wait event even after the session went back on
CPU, so EVENT alone mislabels CPU work as waiting. STATE decides: only STATE = 'WAITING' means the
session is waiting *now*; anything else ('WAITED KNOWN TIME', 'WAITED SHORT TIME', ...) means ON CPU.
Each session row therefore carries: state, wait_class, activity ('ON CPU' or the event), wait_sec
(current wait, or time on CPU since the last wait, from the *_MICRO columns; SECONDS_IN_WAIT is
deprecated) and last_wait_event. summary.activity counts ACTIVE user sessions by class, with Idle
kept apart so it never shows up as "waiting on".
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


# Shared select list for "what is this session doing" (used by the active, long-running and
# blocking queries). Column order must match ACT_COLS.
ACT_SQL = """s.state, s.wait_class, s.event,
             ROUND(CASE WHEN s.state = 'WAITING' THEN s.wait_time_micro
                        ELSE s.time_since_last_wait_micro END / 1e6, 1)"""
ACT_COLS = ["state", "wait_class", "event", "wait_sec"]


def activity(r):
    """Derive the display activity from STATE. Mutates and returns the row."""
    waiting = r.get("state") == "WAITING"
    r["last_wait_event"] = r.get("event")
    r["on_cpu"] = not waiting
    r["activity"] = r.get("event") if waiting else "ON CPU"
    if not waiting:
        r["wait_class"] = None               # the class belongs to the previous wait, not to now
    r["seconds_in_wait"] = r.get("wait_sec")  # kept for older UIs; now "seconds in the current state"
    return r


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
    # Batch 66 (DEV hand-edit, refined): OS user + login time. On ATP (CLOUD_SERVICE set) the server clock is UTC, so the time is sent
    # as ISO UTC with 'Z' and the browser shows it in the viewer's local time; on-premises it stays the server's local time, like every other time.
    if HAS_SQL:
        act = rows(cur, """SELECT s.sid, s.serial#, s.username, s.osuser, s.machine, s.program, s.sql_id,
                                  s.blocking_session, s.final_blocking_session, %s,
                                  CASE WHEN SYS_CONTEXT('USERENV', 'CLOUD_SERVICE') IS NOT NULL
                                       THEN TO_CHAR(s.logon_time, 'YYYY-MM-DD"T"HH24:MI:SS') || 'Z'
                                       ELSE TO_CHAR(s.logon_time, 'YYYY-MM-DD HH24:MI:SS') END,
                                  ROUND(s.last_call_et), SUBSTR(q.sql_text, 1, %d)
                           FROM V$SESSION s LEFT JOIN V$SQL q
                             ON q.sql_id = s.sql_id AND q.child_number = s.sql_child_number
                           WHERE s.type = 'USER' AND s.username IS NOT NULL AND s.status = 'ACTIVE'
                           ORDER BY s.last_call_et DESC FETCH FIRST 100 ROWS ONLY""" % (ACT_SQL, SQLCHARS),
                   ["sid", "serial", "username", "osuser", "machine", "program", "sql_id", "blocking_session",
                    "final_blocking_session"] + ACT_COLS + ["login_at", "elapsed_sec", "sql_text"])
    else:
        act = rows(cur, """SELECT s.sid, s.serial#, s.username, s.osuser, s.machine, s.program, s.sql_id,
                                  s.blocking_session, s.final_blocking_session, %s,
                                  CASE WHEN SYS_CONTEXT('USERENV', 'CLOUD_SERVICE') IS NOT NULL
                                       THEN TO_CHAR(s.logon_time, 'YYYY-MM-DD"T"HH24:MI:SS') || 'Z'
                                       ELSE TO_CHAR(s.logon_time, 'YYYY-MM-DD HH24:MI:SS') END,
                                  ROUND(s.last_call_et), NULL AS sql_text
                           FROM V$SESSION s
                           WHERE s.type = 'USER' AND s.username IS NOT NULL AND s.status = 'ACTIVE'
                           ORDER BY s.last_call_et DESC FETCH FIRST 100 ROWS ONLY""" % ACT_SQL,
                   ["sid", "serial", "username", "osuser", "machine", "program", "sql_id", "blocking_session",
                    "final_blocking_session"] + ACT_COLS + ["login_at", "elapsed_sec", "sql_text"])
    act = [activity(r) for r in act]

    # Activity mix over ALL active user sessions (not only the 100 listed): ON CPU or the wait class.
    mix = soft(cur, w, "activity mix", """
        SELECT CASE WHEN state = 'WAITING' THEN wait_class ELSE 'ON CPU' END, COUNT(*)
        FROM V$SESSION WHERE type = 'USER' AND username IS NOT NULL AND status = 'ACTIVE'
        GROUP BY CASE WHEN state = 'WAITING' THEN wait_class ELSE 'ON CPU' END
        ORDER BY 2 DESC""", ["class", "sessions"])

    longrun = soft(cur, w, "long-running statements", (
        """SELECT s.sid, s.serial#, s.sql_id, s.username, ROUND(s.last_call_et), %s, SUBSTR(q.sql_text, 1, %d)
           FROM V$SESSION s LEFT JOIN V$SQL q
             ON q.sql_id = s.sql_id AND q.child_number = s.sql_child_number
           WHERE s.type = 'USER' AND s.status = 'ACTIVE' AND s.sql_id IS NOT NULL AND s.last_call_et >= 60
           ORDER BY s.last_call_et DESC FETCH FIRST 30 ROWS ONLY""" % (ACT_SQL, SQLCHARS)) if HAS_SQL else (
        """SELECT s.sid, s.serial#, s.sql_id, s.username, ROUND(s.last_call_et), %s, NULL AS sql_text
           FROM V$SESSION s
           WHERE s.type = 'USER' AND s.status = 'ACTIVE' AND s.sql_id IS NOT NULL AND s.last_call_et >= 60
           ORDER BY s.last_call_et DESC FETCH FIRST 30 ROWS ONLY""" % ACT_SQL),
        ["sid", "serial", "sql_id", "username", "elapsed_sec"] + ACT_COLS + ["sql_text"])
    longrun = [activity(r) for r in longrun]

    # blocking tree: every session that is blocked or is a blocker
    bl = soft(cur, w, "blocking sessions", (
        """SELECT s.sid, s.serial#, s.username, s.program, %s, s.sql_id,
                  s.blocking_session, s.final_blocking_session, s.status, SUBSTR(q.sql_text, 1, 300)
           FROM V$SESSION s LEFT JOIN V$SQL q
             ON q.sql_id = NVL(s.sql_id, s.prev_sql_id) AND q.child_number = 0
           WHERE s.blocking_session IS NOT NULL
              OR s.sid IN (SELECT blocking_session FROM V$SESSION WHERE blocking_session IS NOT NULL)""" % ACT_SQL) if HAS_SQL else (
        """SELECT s.sid, s.serial#, s.username, s.program, %s, s.sql_id,
                  s.blocking_session, s.final_blocking_session, s.status, NULL AS sql_text
           FROM V$SESSION s
           WHERE s.blocking_session IS NOT NULL
              OR s.sid IN (SELECT blocking_session FROM V$SESSION WHERE blocking_session IS NOT NULL)""" % ACT_SQL),
        ["sid", "serial", "username", "program"] + ACT_COLS + ["sql_id",
         "blocking_session", "final_blocking_session", "status", "sql_text"])
    nodes = {int(r["sid"]): activity(r) for r in bl}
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

    oncpu = sum(int(m["sessions"] or 0) for m in mix if m["class"] == "ON CPU")
    idle = sum(int(m["sessions"] or 0) for m in mix if m["class"] == "Idle")
    allm = sum(int(m["sessions"] or 0) for m in mix)
    return {"summary": {"total": total, "active": active, "inactive": max(total - active, 0), "background": bg,
                        "on_cpu": oncpu, "waiting": max(allm - oncpu - idle, 0), "idle_wait": idle,
                        "activity": [{"class": m["class"] or "Other", "sessions": int(m["sessions"] or 0)}
                                     for m in mix]},
            "active": act, "longRunning": longrun, "blockingTree": tree,
            "undo": undo, "temp": temp, "pga": pga, "warnings": w}



if __name__ == "__main__":
    sys.exit(run("read_sessions", go))
