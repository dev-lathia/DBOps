#!/usr/bin/env python3
"""read_users — READ action. DBA_USERS with the account-hygiene columns the DBA actually uses:
status, profile, tablespaces, auth type, created, LAST_LOGIN, lock/expiry dates, password-change
date (when this version exposes it), Oracle-maintained flag, DBA-role flag, live session count.
No password hashes are ever selected. Optional pieces are fail-soft.
"""
import sys
from _dbread import rows, run

BASE = ["username", "account_status", "profile", "default_tablespace", "temporary_tablespace",
        "authentication_type", "created", "last_login", "lock_date", "expiry_date", "oracle_maintained"]
SEL = """SELECT username, account_status, profile, default_tablespace, temporary_tablespace,
                authentication_type, TO_CHAR(created, 'YYYY-MM-DD'),
                TO_CHAR(last_login, 'YYYY-MM-DD HH24:MI'), TO_CHAR(lock_date, 'YYYY-MM-DD'),
                TO_CHAR(expiry_date, 'YYYY-MM-DD'), oracle_maintained%s
         FROM dba_users ORDER BY oracle_maintained, username"""


def go(cur):
    w = []
    try:                                   # password_change_date exists on newer releases only
        users = rows(cur, SEL % ", TO_CHAR(password_change_date, 'YYYY-MM-DD')", BASE + ["password_changed"])
    except Exception:
        users = rows(cur, SEL % "", BASE)
        for u in users:
            u["password_changed"] = None
        w.append("password change date not available on this database version")
    dba, sess = set(), {}
    try:
        dba = {r["g"] for r in rows(cur, "SELECT grantee FROM dba_role_privs WHERE granted_role = 'DBA'", ["g"])}
    except Exception as e:
        w.append("DBA-role flag unavailable: %s" % str(e).splitlines()[0])
    try:
        sess = {r["u"]: r["n"] for r in rows(cur, "SELECT username, COUNT(*) FROM v$session WHERE username IS NOT NULL GROUP BY username", ["u", "n"])}
    except Exception as e:
        w.append("session counts unavailable: %s" % str(e).splitlines()[0])
    for u in users:
        u["is_dba"] = u["username"] in dba
        u["sessions"] = int(sess.get(u["username"], 0))
    return {"users": users, "warnings": w}


if __name__ == "__main__":
    sys.exit(run("read_users", go))
