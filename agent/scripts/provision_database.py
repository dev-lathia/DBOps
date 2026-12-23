#!/usr/bin/env python3
"""provision_database --dbsid SID [--with_write true|false] — WRITE action (SERVER target).

Creates the platform's two database accounts (principle #1: read and write are ALWAYS separate) and grants
each exactly the fixed view/privilege set the agent's read_* scripts / kill_session use. Runs as `oracle`
via local `sqlplus / as sysdba`, so it works with no existing credential.

  Names come from _accounts.py (1.21.0, approved naming):
  CDB     : C##DBOPS_MON / C##DBOPS_OPS (COMMON users, CONTAINER=ALL, incl. SET CONTAINER), profile C##DBOPS_SVC
  CDB without common users : DBOPS_PDB_MON / DBOPS_PDB_OPS, profile DBOPS_PDB_SVC
  Non-CDB : DBOPS_DB_MON / DBOPS_DB_OPS, profile DBOPS_DB_SVC
  Profile: passwords expire after 180 days (14-day grace), 10 failed logins lock for 1 hour (rotation = Phase C2).
  Legacy accounts (C##DBOPS_RO/WR, DBOPS_RO/WR) on the shared profile are first moved to *_LEGACY (no expiry).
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
import _accounts  # noqa: E402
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


def _now():
    import datetime
    return datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------------------------------------------------------------------------------------------------------------------
# Batch 69 (agent 1.28.0): a CDB that REFUSES common users. Oracle allows no local user in the CDB root, so the local
# accounts (DBOPS_PDB_MON / DBOPS_PDB_OPS, profile DBOPS_PDB_SVC) are created INSIDE EACH OPEN READ WRITE PDB, with the
# SAME password in every PDB: the agent's one credential then logs in to each PDB's own service directly (_dbread).
# The root keeps no DBOps account (its instance-level views are read by the agent's local SYSDBA reads).
# A PDB opened or created later gets its accounts the next time Provision runs (the same password is reused).
# ---------------------------------------------------------------------------------------------------------------------
_IDENT = re.compile(r"[A-Za-z][A-Za-z0-9_$#]{0,127}")


def _pdbs_by_mode(env):
    q = _orasys.PRELUDE + "SELECT '@@Q|'||name||'|'||open_mode FROM v$pdbs WHERE name <> 'PDB$SEED' ORDER BY con_id;\nEXIT\n"
    rw, other = [], []
    for ln in _orasys.run_sqlplus(env, q, timeout=60).splitlines():
        if not ln.startswith("@@Q|"):
            continue
        parts = ln[4:].split("|", 1)
        name, mode = parts[0].strip(), (parts[1].strip() if len(parts) > 1 else "")
        if not _IDENT.fullmatch(name):
            continue
        (rw if mode == "READ WRITE" else other).append(name)
    return rw, other


def provision_local_pdbs(sid, env, M, with_write, creds, steps, result, save=True, keep_connect_string=None):
    ro, wr, prof = M["mon"], M["ops"], M["profile"]
    rw, other = _pdbs_by_mode(env)
    if not rw:
        steps.append({"name": "pdb_accounts", "status": "error",
                      "detail": "this CDB refuses common users, so DBOps accounts must live in the PDBs, but no PDB is open READ WRITE%s"
                      % ((" (not read-write: " + ", ".join(other) + ")") if other else "")})
        return 4, result, None
    kinds = [("ro", ro, RO_VIEWS, [])] + ([("wr", wr, WR_VIEWS, ["ALTER SYSTEM"])] if with_write else [])
    new_cred, plan = {}, {}
    for kind, user, _v, _e in kinds:                    # one password per account, the same in every PDB
        slot = creds.get(kind) or {}
        if creds.get("mode") == "local" and slot.get("user") == user and slot.get("password"):
            new_cred[kind], plan[kind] = slot, "reused"
        else:
            new_cred[kind], plan[kind] = {"user": user, "password": new_password(), "set_at": _now()}, "created"
    done, broken, foreign, applied, failed = [], [], [], 0, []
    for pdb in rw:
        q = _orasys.PRELUDE + "ALTER SESSION SET CONTAINER = %s;\n" % pdb + \
            "".join("SELECT '@@E|%s|'||profile FROM dba_users WHERE username = '%s';\n" % (u, u) for _k, u, _v, _e in kinds) + \
            "SELECT '@@F|%s' FROM dba_profiles WHERE profile = '%s' AND ROWNUM = 1;\nEXIT\n" % (prof, prof)
        out = _orasys.run_sqlplus(env, q, timeout=60)
        exists = {ln.split("|")[1]: ln.split("|")[2] for ln in out.splitlines() if ln.startswith("@@E|")}
        has_prof = any(ln.startswith("@@F|") for ln in out.splitlines())
        stmts = [("profile", ("ALTER PROFILE %s LIMIT %s" if has_prof else "CREATE PROFILE %s LIMIT %s") % (prof, _accounts.PROFILE_LIMITS))]
        for kind, user, views, extra in kinds:
            if user in exists and exists[user] != prof:
                foreign.append("%s in %s" % (user, pdb))   # someone else's same-named user: never touched
                continue
            pw = new_cred[kind]["password"]
            stmts.append(("create_" + kind, ("ALTER USER %s IDENTIFIED BY \"%s\" ACCOUNT UNLOCK" % (user, pw)) if user in exists
                          else ("CREATE USER %s IDENTIFIED BY \"%s\" PROFILE %s" % (user, pw, prof))))
            for g in ["CREATE SESSION"] + extra:
                stmts.append(("grant:%s:%s" % (kind, g), "GRANT %s TO %s" % (g, user)))
            for v in views:
                stmts.append(("grant:%s:%s" % (kind, v), "GRANT SELECT ON SYS.%s TO %s" % (v, user)))
        res = parse_results(_orasys.run_sqlplus(env, _orasys.PRELUDE + "ALTER SESSION SET CONTAINER = %s;\n" % pdb + plsql_block(stmts) + "EXIT\n", timeout=240))
        got = {label: (st, msg) for label, st, msg in res}
        hard = [(l, got.get(l, ("ERR", "no result"))[1]) for l, _ in stmts
                if (l == "profile" or l.startswith("create_")) and got.get(l, ("ERR",))[0] != "OK"]
        if hard:
            broken.append("%s (%s)" % (pdb, "; ".join("%s: %s" % h for h in hard)[:200]))
            continue
        for l, _ in stmts:
            if got.get(l, ("ERR",))[0] == "OK":
                applied += 1
            elif l.startswith("grant:"):
                failed.append("%s/%s" % (pdb, l.split(":", 2)[-1]))
        done.append(pdb)
    if not done:
        steps.append({"name": "pdb_accounts", "status": "error", "detail": "no PDB could get the DBOps accounts: " + "; ".join(broken)})
        return 4, result, None
    detail = "%s%s created/updated in %d PDB(s): %s" % (ro, (" and " + wr) if with_write else "", len(done), ", ".join(done))
    if other:
        detail += "; not open read-write (run Provision again once open): " + ", ".join(other)
    if broken:
        detail += "; FAILED in: " + "; ".join(broken)
    steps.append({"name": "pdb_accounts", "status": "warn" if (broken or other) else "ok", "detail": detail})
    steps.append({"name": "root", "status": "warn", "detail": "this CDB refuses common users, so the CDB root has no DBOps account (Oracle allows no "
                  "local user in the root); its instance-level views are read by the agent's local SYSDBA reads"})
    if foreign:
        steps.append({"name": "foreign", "status": "warn", "detail": "left untouched (not created by DBOps): " + ", ".join(foreign)})
    if failed:
        steps.append({"name": "grants", "status": "warn", "detail": "%d grant(s) not applied (view absent in this version?): %s" % (len(failed), ", ".join(failed[:6]))})
    steps.append({"name": "profile", "status": "ok", "detail": "%s in each PDB: passwords expire after 180 days (14-day grace), 10 failed logins lock for 1 hour" % prof})
    cred_doc = {"sid": sid, "mode": "local", "profile": prof, "ro": new_cred.get("ro"), "wr": new_cred.get("wr"), "pdbs": done,
                "connect_string": keep_connect_string if keep_connect_string is not None else creds.get("connect_string")}
    if save:
        try:
            _cred.save(sid, cred_doc)
            steps.append({"name": "credentials", "status": "ok", "detail": "stored on this server only (db_creds/%s.json, mode 600); never sent to the hub" % sid})
        except Exception as e:
            steps.append({"name": "credentials", "status": "error", "detail": "accounts exist but the local credential file could not be written: %s" % e})
            return 4, result, None
    result.update({"ok": True, "managed": True, "grants_applied": applied, "grants_failed": len(failed), "ro_user": ro,
                   "wr_user": wr if with_write else None, "plan": plan, "pdbs": done})
    return 0, result, cred_doc


def provision(sid, with_write=True, save=True, keep_connect_string=None):
    """Create / reuse the DBOps accounts for one database. Returns (rc, result, new_cred).
    save=False: the caller (migrate_db_accounts) verifies a login before it stores the credential itself."""
    steps = []
    result = {"ok": False, "managed": False, "steps": steps}
    try:
        env, src = _orasys.load_env(sid)
        facts = _orasys.read_facts(env, sid)
    except ValueError as e:
        steps.append({"name": "connect", "status": "error", "detail": str(e)})
        return 3, result, None
    except Exception as e:
        steps.append({"name": "connect", "status": "error", "detail": "sysdba connect failed: " + (str(e).splitlines() or [""])[0]})
        return 3, result, None
    cdb = facts["cdb"]
    if cdb:
        common_ok, probe_detail = common_objects_ok(env)
    else:
        common_ok, probe_detail = False, "non-CDB (local accounts)"
    use_common = cdb and common_ok                        # only common users when the CDB actually accepts them
    mode = _accounts.mode_for(cdb, common_ok)
    M = _accounts.MODES[mode]
    steps.append({"name": "connect", "status": "ok", "detail": "%s, %s, %s, %s (environment from %s)%s" % (
        facts["cdb_mode"], facts["role"], facts["open_mode"], facts["version"], src,
        "" if common_ok or not cdb else " — common objects rejected (%s): using local accounts" % probe_detail)})
    result.update({"cdb": cdb, "role": facts["role"], "open_mode": facts["open_mode"],
                   "common_user_dict": common_ok, "probe": probe_detail, "mode": mode})

    if facts["role_raw"] != "PRIMARY" or facts["open_mode"] != "READ WRITE":
        why = "%s / %s is read-only" % (facts["role"], facts["open_mode"])
        steps.append({"name": "read_user", "status": "skipped", "detail": why + " — cannot create users here; the account is created on the primary"})
        steps.append({"name": "write_user", "status": "skipped", "detail": why})
        result.update({"ok": True, "managed": False, "note": "standby/read-only: registered without provisioning"})
        return 0, result, None

    ro, wr, prof = M["mon"], M["ops"], M["profile"]
    lprof = M["legacy_profile"]
    ca = " CONTAINER=ALL" if use_common else ""
    result.update({"ro_user": ro, "wr_user": wr if with_write else None, "profile": prof})
    if cdb and not common_ok:                             # Batch 69: local accounts go into each PDB, never the root
        return provision_local_pdbs(sid, env, M, with_write, _cred.load(sid) or {}, steps, result, save, keep_connect_string)

    # who exists already (new AND legacy names), with which profile; do the profiles exist?
    names = [ro, wr, M["legacy"]["mon"], M["legacy"]["ops"]]
    q = _orasys.PRELUDE + "".join("SELECT '@@E|%s|'||profile FROM dba_users WHERE username = '%s';\n" % (n, n) for n in names) + \
        "".join("SELECT '@@F|%s' FROM dba_profiles WHERE profile = '%s' AND ROWNUM = 1;\n" % (p, p) for p in (prof, lprof)) + "EXIT\n"
    out = _orasys.run_sqlplus(env, q, timeout=60)
    exists = {ln.split("|")[1]: ln.split("|")[2] for ln in out.splitlines() if ln.startswith("@@E|")}
    profiles = {ln.split("|")[1] for ln in out.splitlines() if ln.startswith("@@F|")}
    creds = _cred.load(sid) or {}

    # 1) Legacy users still on the shared profile name (C##DBOPS_SVC) move to the *_LEGACY profile FIRST, with the same
    #    unlimited limits they have today, so step 2 can never make a legacy password expire. Run on its own: if any of
    #    it fails, nothing else runs.
    pre = []
    legacy_on_shared = [u for u in (M["legacy"]["mon"], M["legacy"]["ops"]) if exists.get(u) == prof]
    if legacy_on_shared:
        if lprof not in profiles:
            pre.append(("legacy_profile", "CREATE PROFILE %s LIMIT %s%s" % (lprof, _accounts.LEGACY_LIMITS, ca)))
        for u in legacy_on_shared:
            pre.append(("legacy_move:%s" % u, "ALTER USER %s PROFILE %s%s" % (u, lprof, ca)))
    if pre:
        res = parse_results(_orasys.run_sqlplus(env, _orasys.PRELUDE + plsql_block(pre) + "EXIT\n", timeout=120))
        got = {label: (st, msg) for label, st, msg in res}
        bad = [(l, got.get(l, ("ERR", "no result"))[1]) for l, _ in pre if got.get(l, ("ERR",))[0] != "OK"]
        if bad:
            steps.append({"name": "profile", "status": "error", "detail": "could not move legacy accounts to %s first (%s) — nothing else was changed"
                          % (lprof, "; ".join("%s: %s" % b for b in bad))})
            return 4, result, None
        steps.append({"name": "legacy_profile", "status": "ok", "detail": "%s moved to %s (unchanged limits: no expiry) before %s got the new limits"
                      % (", ".join(legacy_on_shared), lprof, prof)})
        for u in legacy_on_shared:
            exists[u] = lprof

    # 2) The profile for the new accounts: 180-day passwords, 10 failed logins.
    plan, stmts, new_cred, foreign, local_grants = {}, [], {"sid": sid}, [], []
    if prof not in profiles:
        stmts.append(("profile", "CREATE PROFILE %s LIMIT %s%s" % (prof, _accounts.PROFILE_LIMITS, ca)))
    else:
        stmts.append(("profile", "ALTER PROFILE %s LIMIT %s%s" % (prof, _accounts.PROFILE_LIMITS, ca)))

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
            new_cred[kind] = {"user": user, "password": pw, "set_at": _now()}
            verb = ("ALTER USER %s IDENTIFIED BY \"%s\"%s" % (user, pw, ca)) if user in exists else \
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
                return 4, result, None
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

    def say(kind, name):
        user = ro if kind == "ro" else wr
        p = plan.get(kind)
        if p == "foreign":
            steps.append({"name": name, "status": "warn", "detail": "%s already exists and was not created by DBOps — left untouched. DBOps will use the per-server credential for this database instead." % user})
        else:
            steps.append({"name": name, "status": "ok", "detail": "%s %s%s" % (user, {"created": "created", "reused": "already provisioned (kept)", "rotated": "existed — password reset (no local credential found)"}[p],
                                                                               ", common user in every container" if use_common else "")})
    say("ro", "read_user")
    if with_write:
        say("wr", "write_user")
    else:
        steps.append({"name": "write_user", "status": "skipped", "detail": "monitoring-only database: no write account requested"})
    if failed:
        steps.append({"name": "grants", "status": "warn", "detail": "%d grant(s) not applied (view absent in this version?): %s" % (len(failed), ", ".join(failed[:6]))})
    steps.append({"name": "profile", "status": "ok", "detail": "%s: passwords expire after 180 days (14-day grace), 10 failed logins lock for 1 hour" % prof})

    cred_doc = None
    if "ro" in new_cred or "wr" in new_cred:
        cred_doc = {"sid": sid, "mode": mode, "profile": prof, "ro": new_cred.get("ro"), "wr": new_cred.get("wr"),
                    "connect_string": keep_connect_string if keep_connect_string is not None else creds.get("connect_string")}
        if save:
            try:
                _cred.save(sid, cred_doc)
                steps.append({"name": "credentials", "status": "ok", "detail": "stored on this server only (db_creds/%s.json, mode 600); never sent to the hub" % sid})
            except Exception as e:
                steps.append({"name": "credentials", "status": "error", "detail": "accounts exist but the local credential file could not be written: %s" % e})
                return 4, result, None
    result.update({"ok": True, "managed": any(v != "foreign" for v in plan.values()),     # true if DBOps owns at least one account (so removal knows to drop it)
                   "grants_applied": applied, "grants_failed": len(failed), "ro_user": ro if plan.get("ro") != "foreign" else None,
                   "wr_user": (wr if plan.get("wr") not in (None, "foreign") else None), "plan": plan})
    return 0, result, cred_doc


def main():
    sid = arg("--dbsid")
    with_write = (arg("--with_write", "true") or "true").lower() != "false"
    rc, result, _ = provision(sid, with_write, save=True)
    sys.stdout.write(json.dumps(result) + "\n")
    return rc


if __name__ == "__main__":
    sys.exit(main())
