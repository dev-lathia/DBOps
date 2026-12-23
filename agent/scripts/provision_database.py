#!/usr/bin/env python3
"""provision_database --dbsid SID [--with_write true|false] — WRITE action (SERVER target).

Creates the platform's two database accounts (principle #1: read and write are ALWAYS separate) and grants
each exactly the fixed view/privilege set the agent's read_* scripts / kill_session use. Runs as `oracle`
via local `sqlplus / as sysdba`, so it works with no existing credential.

  Non-CDB : DBOPS_RO / DBOPS_WR (local users), profile DBOPS_SVC
  CDB     : C##DBOPS_RO / C##DBOPS_WR (COMMON users, CONTAINER=ALL, incl. SET CONTAINER), profile C##DBOPS_SVC
  Standby / not PRIMARY-READ WRITE: CANNOT create users -> registered-only, clear note, nothing attempted.

Passwords are generated HERE, written to db_creds/<SID>.json (0600) on this server, and never printed,
returned, logged or sent to the hub. Idempotent:
  user missing                      -> create
  user ours (profile marker) + creds-> reuse untouched
  user ours, creds file missing     -> rotate password (ALTER USER) so we hold a working one
  user exists but NOT ours          -> left strictly alone (reported); DBOps will not manage it
Output (always one JSON line): {ok, managed, steps:[{name,status,detail}], ro_user, wr_user, ...}"""
import json
import os
import re
import secrets
import string
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _cred  # noqa: E402
import _orasys  # noqa: E402

RO_VIEWS = [  # exactly what the read_* scripts and the telemetry loop select from (SYS.V_$… names — the V$… synonyms are NOT grantable)
    # instance / database identity and state
    "V_$INSTANCE", "V_$DATABASE", "V_$PARAMETER", "V_$PDBS", "V_$CONTAINERS", "V_$DATAFILE", "V_$TEMPFILE", "V_$CONTROLFILE",
    # sessions, SQL, transactions, memory
    "V_$SESSION", "V_$SQL", "V_$SQLAREA", "V_$SESSION_LONGOPS", "V_$TRANSACTION", "V_$PROCESS", "V_$OPEN_CURSOR",
    "V_$SORT_SEGMENT", "V_$SORT_USAGE", "V_$LOCK", "V_$LOCKED_OBJECT", "V_$PGASTAT", "V_$SGAINFO", "V_$SYSSTAT", "V_$OSSTAT",
    # redo / archive / recovery / backup
    "V_$LOG", "V_$LOGFILE", "V_$LOG_HISTORY", "V_$ARCHIVED_LOG", "V_$ARCHIVE_DEST", "V_$ARCHIVE_DEST_STATUS", "V_$RECOVERY_FILE_DEST",
    "V_$RECOVERY_AREA_USAGE", "V_$FLASHBACK_DATABASE_LOG", "V_$RMAN_BACKUP_JOB_DETAILS", "V_$BACKUP_SET", "V_$BACKUP_DATAFILE",
    # Data Guard
    "V_$DATAGUARD_STATS", "V_$DATAGUARD_STATUS", "V_$MANAGED_STANDBY", "V_$STANDBY_LOG", "V_$ARCHIVE_GAP",
    # dictionary
    "DBA_USERS", "DBA_OBJECTS", "DBA_SEGMENTS", "DBA_EXTENTS", "DBA_DATA_FILES", "DBA_TEMP_FILES", "DBA_TEMP_FREE_SPACE", "DBA_FREE_SPACE",
    "DBA_TABLESPACES", "DBA_INDEXES", "DBA_IND_COLUMNS", "DBA_TABLES", "DBA_TAB_PARTITIONS", "DBA_LOBS", "DBA_CONSTRAINTS", "DBA_DEPENDENCIES",
    "DBA_TRIGGERS", "DBA_MVIEWS", "DBA_SYNONYMS", "DBA_SEQUENCES", "DBA_RECYCLEBIN", "DBA_DB_LINKS", "DBA_PROFILES",
    "DBA_SCHEDULER_JOBS", "DBA_ROLE_PRIVS", "DBA_SYS_PRIVS", "DBA_TAB_PRIVS", "DBA_DIRECTORIES",
]
WR_VIEWS = ["V_$SESSION", "V_$PROCESS"]


def arg(name, default=None):
    a = sys.argv[1:]
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default


def new_password():
    al = string.ascii_letters + string.digits
    while True:
        p = secrets.choice(string.ascii_uppercase) + "".join(secrets.choice(al) for _ in range(27))
        if any(c.islower() for c in p) and any(c.isdigit() for c in p):
            return p


def common_objects_ok(env):
    """Probe whether this CDB accepts common (C##) objects. Some CDBs (common_user_data_dictionary=FALSE,
    or 26ai quirks) reject common DDL. We test by attempting a throwaway common profile and dropping it.
    Returns (True/False, detail)."""
    sql = _orasys.PRELUDE + "BEGIN EXECUTE IMMEDIATE 'CREATE PROFILE C##DBOPS_PROBE LIMIT PASSWORD_LIFE_TIME UNLIMITED'; " \
        "EXECUTE IMMEDIATE 'DROP PROFILE C##DBOPS_PROBE'; DBMS_OUTPUT.PUT_LINE('@@PROBE|OK'); " \
        "EXCEPTION WHEN OTHERS THEN DBMS_OUTPUT.PUT_LINE('@@PROBE|ERR|' || REPLACE(SUBSTR(SQLERRM,1,120), CHR(10), ' ')); END;\n/\nEXIT\n"
    out = _orasys.run_sqlplus(env, sql, timeout=30)
    for ln in out.splitlines():
        if ln.startswith("@@PROBE|OK"):
            return True, "common objects supported"
        if ln.startswith("@@PROBE|ERR"):
            return False, ln.split("|", 2)[2]
    # couldn't tell -> be conservative: assume common OK (most CDBs allow it)
    return True, "probe inconclusive; assuming common"


def plsql_block(stmts):
    """stmts = [(label, sql)] -> anonymous block printing @@S|OK|label / @@S|ERR|label|ORA-… per statement.
    Labels never contain secrets (CREATE/ALTER USER text, which does, is only inside the EXECUTE IMMEDIATE string)."""
    q = lambda s: s.replace("'", "''")
    body = []
    for label, sql in stmts:
        body.append("  BEGIN EXECUTE IMMEDIATE '%s'; DBMS_OUTPUT.PUT_LINE('@@S|OK|%s');\n"
                    "  EXCEPTION WHEN OTHERS THEN DBMS_OUTPUT.PUT_LINE('@@S|ERR|%s|'||REPLACE(SUBSTR(SQLERRM,1,160),CHR(10),' ')); END;" % (q(sql), q(label), q(label)))
    return "BEGIN\n" + "\n".join(body) + "\nEND;\n/\n"


def parse_results(out):
    res = []
    for ln in out.splitlines():
        if ln.startswith("@@S|"):
            p = ln.split("|", 3)
            res.append((p[2], p[1], p[3] if len(p) > 3 else ""))      # (label, status, message)
    return res


def main():
    steps = []
    result = {"ok": False, "managed": False, "steps": steps}
    emit = lambda: (sys.stdout.write(json.dumps(result) + "\n"), None)

    sid = arg("--dbsid")
    with_write = (arg("--with_write", "true") or "true").lower() != "false"
    try:
        env, src = _orasys.load_env(sid)
        facts = _orasys.read_facts(env, sid)
    except ValueError as e:
        steps.append({"name": "connect", "status": "error", "detail": str(e)})
        emit()
        return 3
    except Exception as e:
        steps.append({"name": "connect", "status": "error", "detail": "sysdba connect failed: " + (str(e).splitlines() or [""])[0]})
        emit()
        return 3
    cdb = facts["cdb"]
    if cdb:
        common_ok, probe_detail = common_objects_ok(env)
    else:
        common_ok, probe_detail = False, "non-CDB (local accounts)"
    use_common = cdb and common_ok                        # only common users when the CDB actually accepts them
    steps.append({"name": "connect", "status": "ok", "detail": "%s, %s, %s, %s (environment from %s)%s" % (
        facts["cdb_mode"], facts["role"], facts["open_mode"], facts["version"], src,
        "" if common_ok else " — common objects rejected (%s): using local accounts" % probe_detail)})
    result.update({"cdb": cdb, "role": facts["role"], "open_mode": facts["open_mode"],
                   "common_user_dict": common_ok, "probe": probe_detail})

    if facts["role_raw"] != "PRIMARY" or facts["open_mode"] != "READ WRITE":
        why = "%s / %s is read-only" % (facts["role"], facts["open_mode"])
        steps.append({"name": "read_user", "status": "skipped", "detail": why + " — cannot create users here; the account is created on the primary"})
        steps.append({"name": "write_user", "status": "skipped", "detail": why})
        result.update({"ok": True, "managed": False, "note": "standby/read-only: registered without provisioning"})
        emit()
        return 0

    pre = "C##" if use_common else ""
    ro, wr, prof = pre + "DBOPS_RO", pre + "DBOPS_WR", pre + "DBOPS_SVC"
    ca = " CONTAINER=ALL" if use_common else ""
    result.update({"ro_user": ro, "wr_user": wr if with_write else None})

    # who exists already, and is it ours (profile marker)?
    names = [ro] + ([wr] if with_write else [])
    q = _orasys.PRELUDE + "".join("SELECT '@@E|%s|'||profile FROM dba_users WHERE username = '%s';\n" % (n, n) for n in names) + \
        "SELECT '@@F|'||profile FROM dba_profiles WHERE profile = '%s' AND ROWNUM = 1;\nEXIT\n" % prof
    out = _orasys.run_sqlplus(env, q, timeout=60)
    exists = {ln.split("|")[1]: ln.split("|")[2] for ln in out.splitlines() if ln.startswith("@@E|")}
    have_profile = any(ln.startswith("@@F|") for ln in out.splitlines())
    creds = _cred.load(sid) or {}

    plan, stmts, new_cred, foreign, local_grants = {}, [], {"sid": sid}, [], []
    if not have_profile:
        stmts.append(("profile", "CREATE PROFILE %s LIMIT PASSWORD_LIFE_TIME UNLIMITED FAILED_LOGIN_ATTEMPTS UNLIMITED%s" % (prof, ca)))

    def account(kind, user, views, extra_grants):
        slot = creds.get(kind) or {}
        if user in exists and exists[user] != prof:
            plan[kind] = "foreign"
            foreign.append(user)
            return
        if user in exists and slot.get("user") == user and slot.get("password"):
            plan[kind] = "reused"
            new_cred[kind] = slot
        else:
            pw = new_password()
            plan[kind] = "rotated" if user in exists else "created"
            new_cred[kind] = {"user": user, "password": pw}
            verb = ("ALTER USER %s IDENTIFIED BY \"%s\"" % (user, pw)) if user in exists else \
                   ("CREATE USER %s IDENTIFIED BY \"%s\" PROFILE %s%s" % (user, pw, prof, ca))
            stmts.append(("create_" + kind, verb))
        for g in ["CREATE SESSION"] + (["SET CONTAINER"] if use_common else []) + extra_grants:
            stmts.append(("grant:%s:%s" % (kind, g), "GRANT %s TO %s%s" % (g, user, ca)))
            if g != "SET CONTAINER":
                local_grants.append(("grant:%s:%s" % (kind, g), "GRANT %s TO %s" % (g, user)))
        for v in views:
            stmts.append(("grant:%s:%s" % (kind, v), "GRANT SELECT ON SYS.%s TO %s%s" % (v, user, ca)))
            local_grants.append(("grant:%s:%s" % (kind, v), "GRANT SELECT ON SYS.%s TO %s" % (v, user)))

    account("ro", ro, RO_VIEWS, [])
    if with_write:
        account("wr", wr, WR_VIEWS, ["ALTER SYSTEM"])

    applied, failed = 0, []
    if stmts:
        res = parse_results(_orasys.run_sqlplus(env, _orasys.PRELUDE + plsql_block(stmts) + "EXIT\n", timeout=240))
        got = {label: (st, msg) for label, st, msg in res}
        for label, sql in stmts:
            st, msg = got.get(label, ("ERR", "no result (sqlplus output cut short)"))
            if st == "OK":
                applied += 1
            elif label.startswith("create_") or label == "profile":
                steps.append({"name": "read_user" if label == "create_ro" else "write_user" if label == "create_wr" else "profile", "status": "error", "detail": msg})
                result["steps"] = steps
                emit()
                return 4
            else:
                failed.append("%s (%s)" % (label.split(":", 2)[-1], msg.split(":")[0]))

    # CDB: common grants do not always reach every PDB (seen on 26ai). Verify in each open PDB and grant
    # locally where the common grant did not land. PDB names come from V$PDBS and are re-validated here.
    if use_common and stmts and any(v != "foreign" for v in plan.values()):
        pq = _orasys.PRELUDE + "SELECT '@@Q|'||name FROM v$pdbs WHERE name <> 'PDB$SEED' AND open_mode IN ('READ WRITE','READ ONLY') ORDER BY con_id;\nEXIT\n"
        open_pdbs = [ln[4:] for ln in _orasys.run_sqlplus(env, pq, timeout=60).splitlines() if ln.startswith("@@Q|")]
        open_pdbs = [x for x in open_pdbs if re.fullmatch(r"[A-Za-z][A-Za-z0-9_$#]{0,127}", x)]
        fixed, checked = [], 0
        probe_user = ro if plan.get("ro") != "foreign" else wr
        mine = [(l, q) for l, q in local_grants if l.startswith("grant:ro:" if probe_user == ro else "grant:wr:")]
        for pdb in open_pdbs:
            chk = _orasys.PRELUDE + "ALTER SESSION SET CONTAINER = %s;\nSELECT '@@C|'||COUNT(*) FROM dba_tab_privs WHERE grantee = '%s';\nEXIT\n" % (pdb, probe_user)
            m = re.search(r"@@C\|(\d+)", _orasys.run_sqlplus(env, chk, timeout=60))
            checked += 1
            have = int(m.group(1)) if m else 0
            if have < max(1, len([1 for l, _ in mine if "V_$" in l or "DBA_" in l]) // 2):
                _orasys.run_sqlplus(env, _orasys.PRELUDE + "ALTER SESSION SET CONTAINER = %s;\n" % pdb + plsql_block(local_grants) + "EXIT\n", timeout=240)
                fixed.append(pdb)
        if checked:
            steps.append({"name": "pdb_grants", "status": "ok", "detail": "verified in %d open PDB(s)%s" % (checked, "; re-granted locally in " + ", ".join(fixed) if fixed else " — common grants present everywhere")})

    def say(kind, name, label):
        user = ro if kind == "ro" else wr
        p = plan.get(kind)
        if p == "foreign":
            steps.append({"name": name, "status": "warn", "detail": "%s already exists and was not created by DBOps — left untouched. DBOps will use the per-server credential for this database instead." % user})
        else:
            steps.append({"name": name, "status": "ok", "detail": "%s %s%s" % (user, {"created": "created", "reused": "already provisioned (kept)", "rotated": "existed — password reset (no local credential found)"}[p],
                                                                               ", common user in every container" if cdb else "")})
    if cdb and not common_ok:
        steps.append({"name": "pdb_grants", "status": "warn",
                      "detail": "CDB does not allow common users (common_user_data_dictionary=FALSE) — local RO/WR created in the root only. PDB telemetry needs per-PDB accounts; PDBs were not auto-provisioned."})
    say("ro", "read_user", "read")
    if with_write:
        say("wr", "write_user", "write")
    else:
        steps.append({"name": "write_user", "status": "skipped", "detail": "monitoring-only database: no write account requested"})
    if failed:
        steps.append({"name": "grants", "status": "warn", "detail": "%d grant(s) not applied (view absent in this version?): %s" % (len(failed), ", ".join(failed[:6]))})

    if "ro" in new_cred or "wr" in new_cred:
        try:
            _cred.save(sid, {"sid": sid, "ro": new_cred.get("ro"), "wr": new_cred.get("wr"), "connect_string": creds.get("connect_string")})
            steps.append({"name": "credentials", "status": "ok", "detail": "stored on this server only (db_creds/%s.json, mode 600); never sent to the hub" % sid})
        except Exception as e:
            steps.append({"name": "credentials", "status": "error", "detail": "accounts exist but the local credential file could not be written: %s" % e})
            emit()
            return 4
    result.update({"ok": True, "managed": any(v != "foreign" for v in plan.values()),     # true if DBOps owns at least one account (so removal knows to drop it)
                    "grants_applied": applied, "grants_failed": len(failed), "ro_user": ro if plan.get("ro") != "foreign" else None,
                   "wr_user": (wr if plan.get("wr") not in (None, "foreign") else None)})
    emit()
    return 0


if __name__ == "__main__":
    sys.exit(main())
