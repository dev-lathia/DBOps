#!/usr/bin/env python3
"""verify_database — READ action (DATABASE target): the "first telemetry" check after onboarding. Connects with
this database's own read account (db_creds/<SID>.json, else the per-box credential) and reads one metric.
Output: {ok, user, version, instance_status}. Failure -> exit 3 with the Oracle error (shown in the stepper)."""
import sys
from _dbread import run


def go(cur):
    cur.execute("SELECT instance_name, version, status FROM v$instance")
    i = cur.fetchone()
    cur.execute("SELECT USER FROM dual")
    u = cur.fetchone()[0]
    return {"ok": True, "user": u, "instance": i[0], "version": i[1], "instance_status": i[2]}


if __name__ == "__main__":
    sys.exit(run("verify_database", go))
