#!/usr/bin/env python3
"""kill_session — DBOps Phase 4 WRITE action.

Invoked by the agent with STRUCTURED arguments only (subprocess.run([...]),
never a shell string). Kills a single Oracle session by (sid, serial#) using the
WRITE-CAPABLE local credential — a SEPARATE file from the read-only monitoring
credential (principle #1: read and write always use separate credentials; this
script deliberately does NOT reuse db_credential.json).

Credential file: DBOPS_DB_WRITE_CRED_FILE (falls back to the same path only if
the env is unset AND the file exists; the agent sets the env explicitly). The
write credential must carry ALTER SYSTEM (or the kill-session capability) —
granted at provisioning, not here.

Usage (as the agent runs it):
    python3 kill_session.py --sid 1234 --serial 5678

Exit code 0 on success, non-zero + message on stderr on failure.
"""
import argparse, json, os, sys

# SEPARATE write credential (principle #1). Never the read-only monitoring cred.
DB_WRITE_CRED_FILE = os.environ.get("DBOPS_DB_WRITE_CRED_FILE", "")
if not DB_WRITE_CRED_FILE:
    # fall back to the conventional name next to this script
    DB_WRITE_CRED_FILE = os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "db_write_credential.json")


def main():
    ap = argparse.ArgumentParser(description="Kill an Oracle session (DBOps WRITE action)")
    ap.add_argument("--sid", type=int, required=True, help="v$session.sid of the session to kill")
    ap.add_argument("--serial", type=int, required=True, help="v$session.serial# of the session to kill")
    ap.add_argument("--dbsid", default=None, help="registry SID: use this database's own write account (db_creds/<SID>.json)")
    ap.add_argument("--dsn", default=None, help="host:port/service of this database (this server only)")
    args = ap.parse_args()

    # Validate inputs are sane positive integers before anything else.
    if args.sid <= 0 or args.serial <= 0:
        sys.stderr.write("kill_session: sid and serial must be positive integers\n")
        return 2

    per = None
    if args.dbsid:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import _cred
        per = _cred.load(args.dbsid)
    if per and per.get("wr"):
        user, pw = per["wr"]["user"], per["wr"]["password"]
        dsn = None
        if args.dsn:
            from _dbread import dsn_arg
            dsn = dsn_arg()                               # validated: must be THIS server
        dsn = dsn or per.get("connect_string") or "localhost:1521/" + args.dbsid
    elif not os.path.exists(DB_WRITE_CRED_FILE):
        sys.stderr.write("kill_session: write credential file not found: %s "
                         "(principle #1: write actions use a SEPARATE credential, "
                         "not the read-only monitoring db_credential.json)\n" % DB_WRITE_CRED_FILE)
        return 2

    if not (per and per.get("wr")):
        try:
            import _secfile                                  # 1.21.0: owner + 0600 enforced
            cred = _secfile.read_json(DB_WRITE_CRED_FILE)
            user, pw = cred["user"], cred["password"]
            dsn = cred.get("connect_string", "localhost:1523/dbops")
        except Exception as e:
            sys.stderr.write("kill_session: cannot read write credential: %s\n" % e)
            return 2

    try:
        import oracledb
    except Exception as e:
        sys.stderr.write("kill_session: python-oracledb not available: %s\n" % e)
        return 2

    conn = None
    try:
        conn = oracledb.connect(user=user, password=pw, dsn=dsn)
    except Exception as e:
        sys.stderr.write("kill_session: connect failed with write credential: %s\n" % e)
        return 3

    try:
        cur = conn.cursor()
        # Pre-check: does the session exist? (helps distinguish "already gone"
        # from a real failure).
        cur.execute(
            "SELECT COUNT(*) FROM v$session WHERE sid = :sid AND serial# = :serial",
            {"sid": args.sid, "serial": args.serial},
        )
        cnt = cur.fetchone()[0]
        if cnt == 0:
            print("kill_session: session (sid=%d, serial=%d) not found (already gone?)" % (args.sid, args.serial))
            return 0
        # The kill. ALTER SYSTEM KILL SESSION takes a 'sid, serial' STRING literal
        # (you cannot bind variables into the session spec). sid and serial were
        # validated above as positive integers, so interpolating them is injection-
        # safe — there is no user-controlled text, only two ints.
        stmt = "ALTER SYSTEM KILL SESSION '%d, %d' IMMEDIATE" % (args.sid, args.serial)
        try:
            cur.execute(stmt)
            conn.commit()
        except Exception as ke:
            # In python-oracledb thin mode, a SUCCESSFUL "KILL SESSION ... IMMEDIATE"
            # surfaces ORA-00031 ("session marked for kill", error code 31) on the
            # issuing connection, often wrapped as DPY-4011 (connection dropped) —
            # because the kill tears down the target and the thin connection loses
            # its session. That is SUCCESS, not failure. Treat code 31 / the
            # resulting not-connected state as a good kill; only a genuinely
            # different error (no ALTER SYSTEM, bad sid, etc.) is a real failure.
            code = None
            err0 = ke.args[0] if getattr(ke, "args", None) else None
            code = getattr(err0, "code", None)
            msg = str(ke)
            if code == 31 or "ORA-00031" in msg or "session marked for kill" in msg:
                print("kill_session: OK — KILL SESSION confirmed (ORA-00031) for sid=%d serial=%d" % (args.sid, args.serial))
                # connection is already dead in thin mode; just close defensively
                try:
                    if conn is not None: conn.close()
                except Exception:
                    pass
                return 0
            sys.stderr.write("kill_session: kill failed: %s\n" % msg)
            return 4
        print("kill_session: OK — sent KILL SESSION for sid=%d serial=%d" % (args.sid, args.serial))
    finally:
        if conn is not None:
            try: conn.close()
            except Exception: pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
