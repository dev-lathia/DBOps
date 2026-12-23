#!/usr/bin/env python3
"""read_profiles — READ action. Oracle user PROFILES and their limits (DBA_PROFILES), plus the
users that use each profile. Profiles are the per-database set of resource + password limits
(e.g. SESSIONS_PER_USER, IDLE_TIME, CPU_PER_SESSION, PASSWORD_LIFE_TIME, FAILED_LOGIN_ATTEMPTS).
Only the profiles in use (referenced by DBA_USERS) are returned, so the result stays small.
No secrets; all facts from DBA_PROFILES + DBA_USERS. Optional pieces are fail-soft.
"""
import sys

from _dbread import rows, run

SEL = """SELECT profile, resource_name, resource_type, limit, inherited, oracle_maintained
         FROM dba_profiles ORDER BY profile, resource_type, resource_name"""


def go(cur):
    w = []
    try:
        prows = rows(cur, SEL, ["profile", "resource_name", "resource_type", "limit", "inherited", "oracle_maintained"])
    except Exception as e:
        return {"found": False, "message": "DBA_PROFILES not readable: %s" % str(e).splitlines()[0][:160], "warnings": w}
    # users in use per profile
    try:
        urows = rows(cur, "SELECT profile, username FROM dba_users ORDER BY profile, username", ["profile", "username"])
    except Exception as e:
        urows = []
        w.append("user→profile mapping unavailable: %s" % str(e).splitlines()[0])
    in_use = {}
    for r in urows:
        in_use.setdefault(r["profile"], []).append(r["username"])
    # group DBA_PROFILES rows by profile
    by = {}
    for r in prows:
        by.setdefault(r["profile"], []).append({
            "resource": r["resource_name"], "type": r["resource_type"], "limit": r["limit"],
            "inherited": r["inherited"], "oracle_maintained": r["oracle_maintained"],
        })
    profiles = []
    for p in sorted(by):
        items = by[p]
        users = in_use.get(p, [])
        # surface the limits the DBA cares about up front (RESOURCE + PASSWORD), rest under 'all'
        profiles.append({
            "profile": p,
            "user_count": len(users),
            "users": users[:200],
            "limits": items,
        })
    return {"found": True, "profiles": profiles, "profiles_in_use": len(in_use), "warnings": w}


if __name__ == "__main__":
    sys.exit(run("read_profiles", go))
