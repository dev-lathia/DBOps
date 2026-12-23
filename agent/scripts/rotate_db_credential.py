#!/usr/bin/env python3
"""rotate_db_credential --dbsid SID [--kind both|ro|wr] [--dry_run true] — WRITE action (SERVER target).   (1.22.0, Phase C2)

Gives the DBOps accounts of ONE database new passwords. Runs as `oracle` via sysdba, on the PRIMARY (open READ WRITE):
a physical standby receives the change through redo ("the standby follows the primary").

For each account (MON, then OPS):
  1. generate a new 28-character password;
  2. write the complete new credential to db_creds/<SID>.json.pending (0600, atomic) — so a crash after step 3 can never
     lose the password the database now has;
  3. ALTER USER ... IDENTIFIED BY ... (CONTAINER=ALL for a common user). If this fails, the .pending file is removed and
     NOTHING has changed (database and file still agree on the old password);
  4. rename .pending over db_creds/<SID>.json (atomic): from the moment step 3 succeeded, the NEW password is the truth;
  5. log in with the new password and read through it. A failed check is reported (the file already holds the password
     the database has, so nothing is rolled back: reverting would need the old password, which PASSWORD_REUSE forbids).
A .pending file left by an interrupted run is resolved first: if its password logs in, it is adopted; otherwise deleted.

Refuses legacy accounts (C##DBOPS_RO/WR, DBOPS_RO/WR): those are migrated first (migrate_db_accounts), never rotated.
Passwords are never printed, logged or sent. Output: one JSON line {ok, rotated:[...], steps:[...]}.
Exit codes: 0 ok, 2 python-oracledb missing, 3 instance not reachable, 4 a step failed.
"""
import copy
import datetime
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _accounts  # noqa: E402
import _cred  # noqa: E402
import _orasys  # noqa: E402
import _secfile  # noqa: E402
from migrate_db_accounts import box_cred, verify_login  # noqa: E402
from provision_database import new_password, parse_results, plsql_block  # noqa: E402


def arg(name, default=None):
    a = sys.argv[1:]
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default


def now():
    return datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")


def main():
    sid = arg("--dbsid")
    which = (arg("--kind", "both") or "both").lower()
    dry = (arg("--dry_run", "false") or "false").lower() == "true"
    out = {"ok": False, "rotated": [], "steps": [], "dry_run": dry}
    steps = out["steps"]
    emit = lambda rc: (sys.stdout.write(json.dumps(out) + "\n"), rc)[1]
    if not _orasys.valid_sid(sid) or which not in ("both", "ro", "wr"):
        steps.append({"name": "input", "status": "error", "detail": "need --dbsid SID and --kind both|ro|wr"})
        return emit(4)
    path = _cred.path_for(sid)
    pending = path + ".pending"

    doc = _cred.load(sid)
    if not doc:
        steps.append({"name": "check", "status": "error", "detail": "no db_creds/%s.json on this server: nothing DBOps-managed to rotate" % sid})
        return emit(4)
    dsn = doc.get("connect_string") or box_cred().get("connect_string") or "localhost:1521/dbops"

    # an interrupted earlier run: adopt its password if it works (the ALTER happened), else discard it
    if os.path.exists(pending):
        try:
            pdoc = _secfile.read_json(pending)
            ok = all(verify_login(pdoc[k]["user"], pdoc[k]["password"], dsn, k)[0] for k in ("ro", "wr") if pdoc.get(k))
        except Exception:
            ok = False
        if ok:
            os.replace(pending, path)
            doc = _cred.load(sid)
            steps.append({"name": "recover", "status": "ok", "detail": "an interrupted rotation had changed the password: its credential was adopted"})
        else:
            os.remove(pending)
            steps.append({"name": "recover", "status": "ok", "detail": "an interrupted rotation had not changed the password: its leftover file was removed"})

    kinds = [k for k in ("ro", "wr") if doc.get(k) and (which == "both" or which == k)]
    if not kinds:
        steps.append({"name": "check", "status": "error", "detail": "no %s account in db_creds/%s.json" % ("" if which == "both" else which, sid)})
        return emit(4)
    for k in kinds:
        kind, legacy = _accounts.kind_of(doc[k]["user"])
        if legacy or not kind:
            steps.append({"name": "check", "status": "error", "detail": "%s is a legacy (or unknown) account name: migrate this database first (migrate_db_accounts), then rotate" % doc[k]["user"]})
            return emit(4)

    try:
        env, _ = _orasys.load_env(sid)
        facts = _orasys.read_facts(env, sid)
    except Exception as e:
        steps.append({"name": "connect", "status": "error", "detail": "sysdba connect failed: " + (str(e).splitlines() or [""])[0]})
        return emit(3)
    if facts["role_raw"] != "PRIMARY" or facts["open_mode"] != "READ WRITE":
        steps.append({"name": "connect", "status": "error", "detail": "%s / %s: rotate on the primary (a standby follows through redo)" % (facts["role"], facts["open_mode"])})
        return emit(4)
    steps.append({"name": "connect", "status": "ok", "detail": "%s, %s, %s" % (facts["cdb_mode"], facts["role"], facts["open_mode"])})

    if dry:
        steps.append({"name": "plan", "status": "ok", "detail": "DRY RUN: would give %s new passwords, verify each login, and update db_creds/%s.json"
                      % (" and ".join(doc[k]["user"] for k in kinds), sid)})
        out["ok"] = True
        return emit(0)

    for k in kinds:
        user = doc[k]["user"]
        ca = " CONTAINER=ALL" if user.startswith("C##") else ""
        pw = new_password()
        new_doc = copy.deepcopy(doc)
        new_doc[k] = dict(doc[k], password=pw, set_at=now())
        try:
            _secfile.write_atomic(pending, new_doc)
        except Exception as e:
            steps.append({"name": "rotate_" + k, "status": "error", "detail": "could not stage the new credential (%s): nothing changed" % e})
            return emit(4)
        res = parse_results(_orasys.run_sqlplus(env, _orasys.PRELUDE + plsql_block([("alter_" + k, 'ALTER USER %s IDENTIFIED BY "%s"%s' % (user, pw, ca))]) + "EXIT\n", timeout=90))
        st, msg = next(((s, m) for lab, s, m in res if lab == "alter_" + k), ("ERR", "no result from sqlplus"))
        if st != "OK":
            try:
                os.remove(pending)
            except OSError:
                pass
            steps.append({"name": "rotate_" + k, "status": "error", "detail": "ALTER USER %s failed: %s — nothing changed for this account" % (user, msg)})
            return emit(4)
        os.replace(pending, path)                       # the database has the new password: so does the file, from now on
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass
        doc = new_doc
        ok, detail = verify_login(user, pw, dsn, k)
        if ok is None:
            steps.append({"name": "rotate_" + k, "status": "warn", "detail": "password changed and stored; login check skipped (%s)" % detail})
        elif not ok:
            steps.append({"name": "rotate_" + k, "status": "error", "detail": "password changed and stored, but the login check failed: %s" % detail})
            out["rotated"].append({"user": user, "set_at": doc[k]["set_at"], "verified": False})
            return emit(4)
        else:
            steps.append({"name": "rotate_" + k, "status": "ok", "detail": "%s: new password set, stored (db_creds/%s.json, 0600) and verified — %s" % (user, sid, detail)})
        out["rotated"].append({"user": user, "set_at": doc[k]["set_at"], "verified": bool(ok)})
    out["ok"] = True
    return emit(0)


if __name__ == "__main__":
    sys.exit(main())
