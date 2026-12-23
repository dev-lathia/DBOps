#!/usr/bin/env python3
"""deprovision_database --dbsid SID — WRITE action (SERVER target). The symmetric counterpart of provision.

Drops ONLY the accounts DBOps itself created, identified by (a) the fixed platform names — never taken from
input — AND (b) the DBOps profile marker, so a pre-existing user that merely shares a name is never touched.
Sessions of those users are killed first (DROP USER fails on a connected user). Idempotent: already gone = ok.
A standby / unreachable instance is reported, not an error — the hub still removes its registry rows.
Also deletes this server's db_creds/<SID>.json. Output: one JSON line {ok, steps:[...]}."""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _accounts  # noqa: E402
import _cred  # noqa: E402
import _orasys  # noqa: E402
from provision_database import plsql_block, parse_results  # noqa: E402


# Batch 69: the "kill every session of this user" block, shared by the root and the per-PDB drop
KILL_TMPL = "BEGIN FOR s IN (SELECT sid, serial# FROM v$session WHERE username = '%s') LOOP BEGIN EXECUTE IMMEDIATE 'ALTER SYSTEM KILL SESSION ''' || s.sid || ',' || s.serial# || ''' IMMEDIATE'; EXCEPTION WHEN OTHERS THEN NULL; END; END LOOP; END;"


def arg(name):
    a = sys.argv[1:]
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else None


def main():
    steps, result = [], {"ok": False, "steps": []}
    result["steps"] = steps
    emit = lambda: sys.stdout.write(json.dumps(result) + "\n")
    sid = arg("--dbsid")
    try:
        env, src = _orasys.load_env(sid)
        facts = _orasys.read_facts(env, sid)
    except Exception as e:
        steps.append({"name": "connect", "status": "warn", "detail": "database not reachable locally (%s) — accounts could not be dropped; verify manually" % ((str(e).splitlines() or [""])[0])})
        steps.append({"name": "drop_users", "status": "skipped", "detail": "instance not readable"})
        removed = _cred.remove(sid) if _orasys.valid_sid(sid) else False
        steps.append({"name": "credentials", "status": "ok" if removed else "skipped", "detail": "local credential file removed" if removed else "no local credential file"})
        result["ok"] = True
        emit()
        return 0
    steps.append({"name": "connect", "status": "ok", "detail": "%s, %s, %s" % (facts["cdb_mode"], facts["role"], facts["open_mode"])})
    cdb = facts["cdb"]
    if facts["role_raw"] != "PRIMARY" or facts["open_mode"] != "READ WRITE":
        steps.append({"name": "drop_users", "status": "skipped", "detail": "%s / %s is read-only — nothing was created here, nothing to drop" % (facts["role"], facts["open_mode"])})
        removed = _cred.remove(sid)
        steps.append({"name": "credentials", "status": "ok" if removed else "skipped", "detail": "local credential file removed" if removed else "no local credential file"})
        result["ok"] = True
        emit()
        return 0
    # DBOps created either common (C##) or local accounts depending on the CDB's common_user_data_dictionary.
    # Check BOTH spellings and drop whichever exists with the DBOps profile marker — fixed names, nothing from input.
    # 1.21.0: every DBOps name, new (MON/OPS) and legacy (RO/WR), and every DBOps profile — from _accounts.py.
    profs = list(_accounts.OUR_PROFILES)
    candidates = list(_accounts.ALL_USERS)
    q = _orasys.PRELUDE + "".join("SELECT '@@E|%s|'||profile FROM dba_users WHERE username = '%s';\n" % (n, n) for n in candidates) + "EXIT\n"
    exists = {ln.split("|")[1]: ln.split("|")[2] for ln in _orasys.run_sqlplus(env, q, timeout=60).splitlines() if ln.startswith("@@E|")}
    def is_ours(n):
        return exists.get(n) in profs
    stmts, dropped, skipped, foreign = [], [], [], []
    for n in candidates:
        if n not in exists:
            continue
        if not is_ours(n):
            foreign.append(n)
        else:
            kill = KILL_TMPL % n
            stmts.append(("kill:" + n, kill))
            # common (C##) users: plain DROP USER ... CASCADE removes them from all containers; no CONTAINER=ALL clause (invalid after CASCADE)
            stmts.append(("drop:" + n, "DROP USER %s CASCADE" % n))
            dropped.append(n)
    if stmts:
        res = {l: (st, m) for l, st, m in parse_results(_orasys.run_sqlplus(env, _orasys.PRELUDE + plsql_block(stmts) + "EXIT\n", timeout=240))}
        bad = [(l, m) for l, (st, m) in res.items() if st != "OK" and l.startswith("drop:")]
        if bad:
            steps.append({"name": "drop_users", "status": "error", "detail": "; ".join("%s: %s" % (l[5:], m) for l, m in bad)})
            emit()
            return 4
        # the profile(s) go away once nothing uses them (errors ignored: other users may share it)
        for pf in profs:
            _orasys.run_sqlplus(env, _orasys.PRELUDE + plsql_block([("profile", "DROP PROFILE %s" % pf)]) + "EXIT\n", timeout=60)
    # Batch 69 (agent 1.28.0): a CDB that refuses common users has its DBOps accounts INSIDE each PDB (provision_local_pdbs).
    # Drop them there too — only users carrying a DBOps profile, in PDBs that are open READ WRITE.
    if facts.get("cdb"):
        import re as _re
        local_names = sorted({_accounts.MODES["local"]["mon"], _accounts.MODES["local"]["ops"],
                              _accounts.MODES["local"]["legacy"]["mon"], _accounts.MODES["local"]["legacy"]["ops"]})
        pq = _orasys.PRELUDE + "SELECT '@@Q|'||name FROM v$pdbs WHERE name <> 'PDB$SEED' AND open_mode = 'READ WRITE' ORDER BY con_id;\nEXIT\n"
        pdbs = [ln[4:].strip() for ln in _orasys.run_sqlplus(env, pq, timeout=60).splitlines() if ln.startswith("@@Q|")]
        pdbs = [x for x in pdbs if _re.fullmatch(r"[A-Za-z][A-Za-z0-9_$#]{0,127}", x)]
        for pdb in pdbs:
            sw = _orasys.PRELUDE + "ALTER SESSION SET CONTAINER = %s;\n" % pdb
            q2 = sw + "".join("SELECT '@@E|%s|'||profile FROM dba_users WHERE username = '%s';\n" % (n, n) for n in local_names) + "EXIT\n"
            ex = {ln.split("|")[1]: ln.split("|")[2] for ln in _orasys.run_sqlplus(env, q2, timeout=60).splitlines() if ln.startswith("@@E|")}
            st2 = []
            for n in local_names:
                if n not in ex:
                    continue
                if ex[n] not in profs:
                    foreign.append("%s in %s" % (n, pdb))
                    continue
                st2.append(("kill:" + n, KILL_TMPL % n))
                st2.append(("drop:" + n, "DROP USER %s CASCADE" % n))
            if not st2:
                continue
            res2 = {l: (st, m) for l, st, m in parse_results(_orasys.run_sqlplus(env, sw + plsql_block(st2) + "EXIT\n", timeout=240))}
            for l, _sql in st2:
                if not l.startswith("drop:"):
                    continue
                if res2.get(l, ("ERR",))[0] == "OK":
                    dropped.append("%s in %s" % (l[5:], pdb))
                else:
                    steps.append({"name": "drop_users", "status": "error", "detail": "%s in %s: %s" % (l[5:], pdb, res2.get(l, ("ERR", "no result"))[1])})
                    emit()
                    return 4
            for pf in profs:
                _orasys.run_sqlplus(env, sw + plsql_block([("profile", "DROP PROFILE %s" % pf)]) + "EXIT\n", timeout=60)
    detail = []
    if dropped:
        detail.append("dropped " + ", ".join(dropped))
    if skipped:
        detail.append("already gone: " + ", ".join(skipped))
    if foreign:
        detail.append("NOT dropped (not created by DBOps): " + ", ".join(foreign))
    steps.append({"name": "drop_users", "status": "warn" if foreign else "ok", "detail": "; ".join(detail) or "nothing to drop"})
    removed = _cred.remove(sid)
    steps.append({"name": "credentials", "status": "ok" if removed else "skipped", "detail": "local credential file removed" if removed else "no local credential file"})
    result["ok"] = True
    emit()
    return 0


if __name__ == "__main__":
    sys.exit(main())
