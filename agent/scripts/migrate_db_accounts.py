#!/usr/bin/env python3
"""migrate_db_accounts --dbsid SID [--with_write true|false] [--dry_run true] — WRITE action (SERVER target).   (1.21.0, Phase C1)

Moves ONE database from the legacy DBOps accounts (C##DBOPS_RO/WR, DBOPS_RO/WR — passwords that never expire) to the
approved names (C##DBOPS_MON/OPS, DBOPS_PDB_MON/OPS or DBOPS_DB_MON/OPS) on the 180-day profile:

  1. provision the new accounts (provision_database.provision, save=False): legacy users that share the profile name are
     first moved to a *_LEGACY profile with today's unlimited limits;
  2. VERIFY: log in with each new account and read through it (CREATE SESSION + the grants really work);
  3. only then switch db_creds/<SID>.json to the new accounts, atomically (temp file + rename). If the login check
     fails, the file is NOT touched and the agent keeps using the legacy account;
  4. the legacy accounts are left exactly as they are (open, no expiry): another credential may still use them
     (the per-box db_credential.json, a standby server). Retiring them is Phase C2.

Runs as `oracle` via sysdba (like provision_database). Passwords are generated here and never printed, logged or sent.
Must run on the PRIMARY, open READ WRITE (a standby gets the users through redo).
Output: one JSON line {ok, migrated, steps:[{name,status,detail}], ro_user, wr_user, legacy:[...]}.
Exit codes: 0 ok / nothing to do, 2 python-oracledb missing, 3 cannot reach the instance, 4 a step failed.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _accounts  # noqa: E402
import _cred  # noqa: E402
import _orasys  # noqa: E402
import _secfile  # noqa: E402
import provision_database as P  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
BOX_CRED = os.environ.get("DBOPS_DB_CRED_FILE", os.path.join(HERE, "..", "db_credential.json"))


def arg(name, default=None):
    a = sys.argv[1:]
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else default


def box_cred():
    try:
        return _secfile.read_json(BOX_CRED)
    except Exception:
        return {}


def verify_login(user, password, dsn, kind):
    """Log in and read through the account. Returns (ok, detail). Never includes the password."""
    try:
        import oracledb
    except Exception as e:
        return None, "python-oracledb not available: %s" % e
    try:
        conn = oracledb.connect(user=user, password=password, dsn=dsn)
    except Exception as e:
        return False, "login as %s to %s failed: %s" % (user, dsn, (str(e).splitlines() or [""])[0][:200])
    try:
        cur = conn.cursor()
        cur.execute("SELECT COUNT(*) FROM v$session")
        n = cur.fetchone()[0]
        if kind == "ro":
            cur.execute("SELECT COUNT(*) FROM dba_tablespaces")
            cur.fetchone()
        return True, "logged in as %s and read through it (%s sessions visible)" % (user, n)
    except Exception as e:
        return False, "logged in as %s but a read failed (grant missing?): %s" % (user, (str(e).splitlines() or [""])[0][:200])
    finally:
        try:
            conn.close()
        except Exception:
            pass


def main():
    sid = arg("--dbsid")
    dry = (arg("--dry_run", "false") or "false").lower() == "true"
    out = {"ok": False, "migrated": False, "steps": [], "dry_run": dry}
    steps = out["steps"]
    emit = lambda rc: (sys.stdout.write(json.dumps(out) + "\n"), rc)[1]
    if not _orasys.valid_sid(sid):
        steps.append({"name": "input", "status": "error", "detail": "invalid or missing --dbsid"})
        return emit(4)

    creds = _cred.load(sid) or {}
    cur_ro = ((creds.get("ro") or {}).get("user") or "").upper()
    kind, legacy = _accounts.kind_of(cur_ro)
    wa = arg("--with_write")
    with_write = (wa.lower() == "true") if wa else bool(creds.get("wr"))
    out.update({"current_ro_user": cur_ro or None, "with_write": with_write})

    if cur_ro and kind and not legacy:
        steps.append({"name": "check", "status": "ok", "detail": "db_creds/%s.json already uses %s — nothing to migrate" % (sid, cur_ro)})
        out.update({"ok": True, "ro_user": cur_ro})
        return emit(0)
    if not creds:
        steps.append({"name": "check", "status": "ok", "detail": "no db_creds/%s.json yet: the new accounts will be created and the file written "
                      "(the database then stops using the per-box credential)" % sid})
    else:
        steps.append({"name": "check", "status": "ok", "detail": "db_creds/%s.json uses %s (legacy) — will move to the new account names" % (sid, cur_ro or "?")})

    if dry:
        steps.append({"name": "plan", "status": "ok", "detail": "DRY RUN: would create the MON%s account(s) on the 180-day profile, verify a login, then switch "
                      "db_creds/%s.json. Legacy accounts would be left as they are." % ("/OPS" if with_write else "", sid)})
        out["ok"] = True
        return emit(0)

    rc, res, doc = P.provision(sid, with_write, save=False, keep_connect_string=creds.get("connect_string"))
    steps.extend(res.get("steps", []))
    out.update({k: res.get(k) for k in ("mode", "profile", "ro_user", "wr_user", "cdb", "role", "open_mode")})
    if rc != 0:
        return emit(rc)
    if not doc or not doc.get("ro"):
        if res.get("note"):          # standby / read-only: nothing created here
            out["ok"] = True
            return emit(0)
        steps.append({"name": "verify", "status": "error", "detail": "the new monitoring account is not DBOps-managed (a user made by someone else has the name?) — nothing switched"})
        return emit(4)

    dsn = doc.get("connect_string") or box_cred().get("connect_string") or "localhost:1521/dbops"
    for k in ("ro", "wr"):
        slot = doc.get(k)
        if not slot:
            continue
        ok, detail = verify_login(slot["user"], slot["password"], dsn, k)
        if ok is None:
            steps.append({"name": "verify", "status": "error", "detail": detail})
            return emit(2)
        steps.append({"name": "verify_" + k, "status": "ok" if ok else "error", "detail": detail})
        if not ok:
            steps.append({"name": "switch", "status": "skipped", "detail": "db_creds/%s.json NOT changed: the agent keeps using %s. Fix the login problem and run again "
                          "(the new account is reused; its password is reset because it was not stored)." % (sid, cur_ro or "the current credential")})
            return emit(4)

    try:
        _cred.save(sid, doc)
    except Exception as e:
        steps.append({"name": "switch", "status": "error", "detail": "accounts verified but db_creds/%s.json could not be written: %s" % (sid, e)})
        return emit(4)
    steps.append({"name": "switch", "status": "ok", "detail": "db_creds/%s.json now uses %s%s (atomic write, mode 600)" % (
        sid, doc["ro"]["user"] if doc.get("ro") else "-", (" / " + doc["wr"]["user"]) if doc.get("wr") else "")})

    # what is still on the legacy names (left alone on purpose)
    names = _accounts.LEGACY_USERS
    try:
        env, _ = _orasys.load_env(sid)
        q = _orasys.PRELUDE + "".join("SELECT '@@L|%s|'||account_status||'|'||profile FROM dba_users WHERE username = '%s';\n" % (n, n) for n in names) + "EXIT\n"
        legacy_rows = [ln.split("|")[1:] for ln in _orasys.run_sqlplus(env, q, timeout=60).splitlines() if ln.startswith("@@L|")]
    except Exception:
        legacy_rows = []
    out["legacy"] = [{"user": r[0], "status": r[1], "profile": r[2]} for r in legacy_rows if len(r) >= 3]
    box_user = (box_cred().get("user") or "").upper()
    if out["legacy"]:
        steps.append({"name": "legacy", "status": "warn", "detail": "still present, unchanged (no expiry): %s.%s Retired in Phase C2 once nothing uses them." % (
            ", ".join(r["user"] for r in out["legacy"]),
            (" The per-box db_credential.json on this server still uses %s." % box_user) if box_user in names else "")})
    out.update({"ok": True, "migrated": True})
    return emit(0)


if __name__ == "__main__":
    sys.exit(main())
