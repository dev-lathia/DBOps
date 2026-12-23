#!/usr/bin/env python3
"""retire_legacy_accounts --dbsid SID [--dry_run true] — WRITE action (SERVER target).   (1.22.0, Phase C2)

LOCKS (never drops) the legacy DBOps accounts of ONE database — C##DBOPS_RO / C##DBOPS_WR or DBOPS_RO / DBOPS_WR —
once nothing uses them any more. Locking is reversible (ALTER USER ... ACCOUNT UNLOCK); dropping stays with
deprovision_database. A legacy account is locked only when ALL of these hold, otherwise it is left as it is and the
reason is reported:
  * it carries a DBOps profile (C##DBOPS_LEGACY / DBOPS_LEGACY, or the old C##DBOPS_SVC / DBOPS_SVC) — never someone else's user;
  * this database's db_creds/<SID>.json no longer uses it (migrate_db_accounts ran);
  * neither per-box credential file on THIS server (db_credential.json, db_write_credential.json) names it;
  * it has no session right now, and its last login (DBA_USERS.LAST_LOGIN) is more than 24 hours ago —
    which also covers other servers (a standby host, another agent tree) that still log in with it.
Runs as `oracle` via sysdba on the PRIMARY (open READ WRITE). Output: one JSON line {ok, locked:[...], kept:[...], steps:[...]}.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _accounts  # noqa: E402
import _cred  # noqa: E402
import _orasys  # noqa: E402
import _secfile  # noqa: E402
from provision_database import parse_results, plsql_block  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
BOX_FILES = [os.environ.get("DBOPS_DB_CRED_FILE", os.path.join(HERE, "..", "db_credential.json")),
             os.environ.get("DBOPS_DB_WRITE_CRED_FILE", os.path.join(HERE, "..", "db_write_credential.json"))]
QUIET_HOURS = 24


def arg(name, default=None):
    a = sys.argv[1:]
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default


def users_in(doc):
    return {((doc.get(k) or {}).get("user") or "").upper() for k in ("ro", "wr")} | {(doc.get("user") or "").upper()}


def main():
    sid = arg("--dbsid")
    dry = (arg("--dry_run", "false") or "false").lower() == "true"
    out = {"ok": False, "locked": [], "kept": [], "steps": [], "dry_run": dry}
    steps = out["steps"]
    emit = lambda rc: (sys.stdout.write(json.dumps(out) + "\n"), rc)[1]
    if not _orasys.valid_sid(sid):
        steps.append({"name": "input", "status": "error", "detail": "invalid or missing --dbsid"})
        return emit(4)

    in_files = users_in(_cred.load(sid) or {})
    if any(_accounts.kind_of(u)[1] for u in in_files if u):
        steps.append({"name": "check", "status": "error", "detail": "db_creds/%s.json still uses a legacy account: run migrate_db_accounts first" % sid})
        return emit(4)
    box_users = set()
    for p in BOX_FILES:
        try:
            box_users |= users_in(_secfile.read_json(p))
        except Exception:
            pass

    try:
        env, _ = _orasys.load_env(sid)
        facts = _orasys.read_facts(env, sid)
    except Exception as e:
        steps.append({"name": "connect", "status": "error", "detail": "sysdba connect failed: " + (str(e).splitlines() or [""])[0]})
        return emit(3)
    if facts["role_raw"] != "PRIMARY" or facts["open_mode"] != "READ WRITE":
        steps.append({"name": "connect", "status": "error", "detail": "%s / %s: run on the primary" % (facts["role"], facts["open_mode"])})
        return emit(4)
    steps.append({"name": "connect", "status": "ok", "detail": "%s, %s, %s" % (facts["cdb_mode"], facts["role"], facts["open_mode"])})

    q = _orasys.PRELUDE + "".join(
        "SELECT '@@U|'||u.username||'|'||u.profile||'|'||u.account_status||'|'||"
        "NVL(TO_CHAR(ROUND((SYSDATE - CAST(u.last_login AS DATE)) * 24)), 'never')||'|'||"
        "(SELECT COUNT(*) FROM v$session s WHERE s.username = u.username) FROM dba_users u WHERE u.username = '%s';\n" % n
        for n in _accounts.LEGACY_USERS) + "EXIT\n"
    rows = [ln.split("|")[1:] for ln in _orasys.run_sqlplus(env, q, timeout=60).splitlines() if ln.startswith("@@U|")]
    if not rows:
        steps.append({"name": "legacy", "status": "ok", "detail": "no legacy DBOps accounts in this database"})
        out["ok"] = True
        return emit(0)

    to_lock = []
    for r in rows:
        if len(r) < 5:
            continue
        user, prof, status, hours, sess = r[0], r[1], r[2], r[3], r[4]
        why = None
        if prof not in _accounts.OUR_PROFILES:
            why = "profile %s is not a DBOps profile (not created by DBOps)" % prof
        elif "LOCKED" in status:
            why = "already locked"
        elif user in box_users:
            why = "a per-box credential file on this server still uses it"
        elif sess.strip() not in ("0", ""):
            why = "%s session(s) connected right now" % sess.strip()
        elif hours != "never" and hours.lstrip("-").isdigit() and int(hours) < QUIET_HOURS:
            why = "last login %s hour(s) ago (another server or agent may still use it)" % hours
        if why:
            out["kept"].append({"user": user, "reason": why})
        else:
            to_lock.append((user, prof))
    for k in out["kept"]:
        steps.append({"name": "keep:" + k["user"], "status": "ok" if k["reason"] == "already locked" else "warn", "detail": k["reason"]})

    if not to_lock:
        steps.append({"name": "lock", "status": "ok", "detail": "nothing to lock"})
        out["ok"] = True
        return emit(0)
    if dry:
        steps.append({"name": "plan", "status": "ok", "detail": "DRY RUN: would lock %s" % ", ".join(u for u, _ in to_lock)})
        out["ok"] = True
        return emit(0)

    stmts = [("lock:" + u, "ALTER USER %s ACCOUNT LOCK%s" % (u, " CONTAINER=ALL" if u.startswith("C##") else "")) for u, _ in to_lock]
    res = {lab: (st, msg) for lab, st, msg in parse_results(_orasys.run_sqlplus(env, _orasys.PRELUDE + plsql_block(stmts) + "EXIT\n", timeout=90))}
    bad = False
    for u, _ in to_lock:
        st, msg = res.get("lock:" + u, ("ERR", "no result"))
        if st == "OK":
            out["locked"].append(u)
            steps.append({"name": "lock:" + u, "status": "ok", "detail": "locked (undo: ALTER USER %s ACCOUNT UNLOCK)" % u})
        else:
            bad = True
            steps.append({"name": "lock:" + u, "status": "error", "detail": msg})
    out["ok"] = not bad
    return emit(4 if bad else 0)


if __name__ == "__main__":
    sys.exit(main())
