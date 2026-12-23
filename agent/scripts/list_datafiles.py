#!/usr/bin/env python3
"""list_datafiles — DBOps Phase 3 proof-of-concept READ-only action.

Invoked by the agent with STRUCTURED arguments only (subprocess.run([...]), never
a shell string). Connects to the LOCAL database using the same monitoring
credential the agent already holds (db_credential.json, mode 600, read-only
DBOPS_RO-style account) and reports the datafiles.

Usage (as the agent runs it):
    python3 list_datafiles.py --max-rows 500

Exit code 0 on success (data on stdout as lines), non-zero + message on stderr
on failure. The agent captures both and reports them to the hub.
Read-only: this script only SELECTs against DBA_/V$ views; it cannot mutate
anything with the monitoring credential.
"""
import argparse, json, os, sys

# Reuse the agent's local DB credential file (same path convention).
DB_CRED_FILE = os.environ.get(
    "DBOPS_DB_CRED_FILE",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "db_credential.json"),
)


def main():
    ap = argparse.ArgumentParser(description="List datafiles (DBOps proof-of-concept READ action)")
    ap.add_argument("--max-rows", type=int, default=500, help="max datafile rows to return (default 500)")
    args = ap.parse_args()

    try:
        import _secfile                                      # 1.21.0: owner + 0600 enforced
        cred = _secfile.read_json(DB_CRED_FILE)
        user, pw = cred["user"], cred["password"]
        dsn = cred.get("connect_string", "localhost:1523/dbops")
    except Exception as e:
        sys.stderr.write("list_datafiles: cannot read local DB credential: %s\n" % e)
        return 2

    try:
        import oracledb
    except Exception as e:
        sys.stderr.write("list_datafiles: python-oracledb not available: %s\n" % e)
        return 2

    try:
        conn = oracledb.connect(user=user, password=pw, dsn=dsn)
    except Exception as e:
        sys.stderr.write("list_datafiles: connect failed: %s\n" % e)
        return 3

    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT tablespace_name, file_name,
                   ROUND(bytes/1024/1024, 1) AS size_mb,
                   CASE WHEN autoextensible = 'YES' THEN 'YES' ELSE 'NO' END AS autoextensible
            FROM dba_data_files
            ORDER BY tablespace_name, file_name
            FETCH FIRST :n ROWS ONLY
            """,
            {"n": int(args.max_rows)},
        )
        rows = cur.fetchall()
        print("list_datafiles: OK, %d datafile(s)" % len(rows))
        print("tablespace\\tfile_name\\tsize_mb\\tautoextensible")
        for (ts, fn, mb, ae) in rows:
            print("%s\t%s\t%s\t%s" % (ts, fn, mb, ae))
    except Exception as e:
        sys.stderr.write("list_datafiles: query failed: %s\n" % e)
        return 4
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
