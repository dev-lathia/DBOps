#!/usr/bin/env python3
"""dg_broker --dbsid SID --command <config|primary|standby|verbose_primary|verbose_standby|validate> [--stby NAME]
            --state <transport-on|transport-off|apply-on|apply-off> [--stby NAME] [--dry-run true|false]
WRITE action (DATABASE target = the PRIMARY, which owns the DG broker). Runs `dgmgrl -silent` as local sysdba
against THIS database's broker — the broker knows the whole DR group, so SHOW/VALIDATE/EDIT reach the remote
standbys without a separate connection (exactly how the DR monitor TUI drives dgmgrl).

Only allowlisted commands are accepted (never a free-text broker string). The standby/primary DB unique names
are read from the broker's own views (V$DATABASE + V$ARCHIVE_DEST), not trusted from the caller.
Views are harmless but still DRY-RUN by default so the plan is shown; writes (transport/apply state) require
--dry-run false. Output: one JSON doc via _redoadmin.Out (steps + plan + the raw dgmgrl output).
"""
import os
import re
import subprocess
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _redoadmin as R          # noqa: E402
import _orasys as _o            # noqa: E402

VIEWS = {"config", "primary", "standby", "verbose_primary", "verbose_standby", "validate"}
STATES = {"transport-on", "transport-off", "apply-on", "apply-off"}
_ID = re.compile(r"^[A-Za-z][A-Za-z0-9_+#.$\-]{0,127}$")


def dg_names(env):
    """-> (primary_name, [standby_names]) from the broker's own views."""
    sql = _o.PRELUDE + (
        "SELECT \'@@P|\'||db_unique_name FROM v$database;\n"
        "SELECT \'@@S|\'||db_unique_name FROM v$archive_dest WHERE target=\'STANDBY\' AND db_unique_name IS NOT NULL ORDER BY dest_id;\n")
    out = _o.run_sqlplus(env, sql, timeout=30)
    p = R.tagged(out, "P")
    s = R.tagged(out, "S")
    return (p[0][0] if p and p[0] else None), [r[0] for r in s if r]


def build_command(view, state, pri, stby, state_name):
    """Return the dgmgrl command string for the requested view/state."""
    if view:
        if view == "config": return "SHOW CONFIGURATION;"
        if view == "primary": return "SHOW DATABASE \'%s\';" % pri
        if view == "standby": return "SHOW DATABASE \'%s\';" % stby
        if view == "verbose_primary": return "SHOW DATABASE VERBOSE \'%s\';" % pri
        if view == "verbose_standby": return "SHOW DATABASE VERBOSE \'%s\';" % stby
        if view == "validate": return "VALIDATE DATABASE \'%s\';" % stby
    if state:
        if state == "transport-on": return "EDIT DATABASE \'%s\' SET STATE=\'TRANSPORT-ON\';" % pri
        if state == "transport-off": return "EDIT DATABASE \'%s\' SET STATE=\'TRANSPORT-OFF\';" % pri
        if state == "apply-on": return "EDIT DATABASE \'%s\' SET STATE=\'APPLY-ON\';" % stby
        if state == "apply-off": return "EDIT DATABASE \'%s\' SET STATE=\'APPLY-OFF\';" % stby
    return None


def main():
    out = R.Out()
    out.dry_run = R.bool_arg("--dry-run", True)
    sid = R.arg("--dbsid")
    view = (R.arg("--command") or "").strip().lower() or None
    state = (R.arg("--state") or "").strip().lower() or None
    want_stby = (R.arg("--stby") or "").strip() or None
    if not sid or not _o.valid_sid(sid):
        out.step("args", "error", "missing or invalid --dbsid"); out.emit(); return 2
    if bool(view) == bool(state):
        out.step("args", "error", "exactly one of --command (view) or --state (write) is required"); out.emit(); return 2
    if view and view not in VIEWS:
        out.step("args", "error", "unknown view: " + view + " (one of " + ", ".join(sorted(VIEWS)) + ")"); out.emit(); return 2
    if state and state not in STATES:
        out.step("args", "error", "unknown state: " + state + " (one of " + ", ".join(sorted(STATES)) + ")"); out.emit(); return 2
    try:
        env, src = _o.load_env(sid)
    except ValueError as e:
        out.step("environment", "error", str(e)); out.emit(); return 3
    out.step("environment", "ok", "ORACLE_HOME %s (from %s)" % (env["ORACLE_HOME"], src))
    # Must be the PRIMARY (the broker owner) — refuse to drive the broker from a standby.
    role_out = _o.run_sqlplus(env, _o.PRELUDE + "SELECT \'@@R|\'||database_role FROM v$database;\n", timeout=30)
    role_rows = R.tagged(role_out, "R")
    role = (role_rows[0][0] if role_rows and role_rows[0] else "").upper()
    if "STANDBY" in role:
        out.step("role", "error", "this database is a STANDBY (role " + role + ") — run the broker from the PRIMARY"); out.emit(); return 4
    pri, stbys = dg_names(env)
    if not pri:
        out.step("names", "error", "could not read the primary DB unique name"); out.emit(); return 4
    if not stbys:
        out.step("names", "warn", "no standby destinations found in V$ARCHIVE_DEST"); out.emit()
    # pick the target standby
    stby = None
    if want_stby:
        for s in stbys:
            if s.upper() == want_stby.upper() or s.upper() == want_stby.upper().replace("_", ""):
                stby = s; break
        if not stby:
            out.step("names", "error", "standby \'" + want_stby + "\' not found (have: " + (", ".join(stbys) or "none") + ")"); out.emit(); return 2
    elif len(stbys) == 1:
        stby = stbys[0]
    elif len(stbys) > 1 and view in ("standby", "verbose_standby", "validate") or state in ("apply-on", "apply-off"):
        out.step("names", "error", "multiple standbys (" + ", ".join(stbys) + ") — pass --stby to choose"); out.emit(); return 2
    elif stbys:
        stby = stbys[0]
    cmd = build_command(view, state, pri, stby, None)
    if not cmd:
        out.step("build", "error", "could not build a broker command"); out.emit(); return 2
    out.plan.append("dgmgrl -silent / as sysdba  →  " + cmd)
    out.step("names", "ok", "primary " + pri + (" · standby " + (stby or "-") if stby else ""))
    if out.dry_run:
        out.step("broker", "ok", "dry run — command staged, not executed")
        out.noop = True
        out.emit(); return 0
    # execute
    dgmgrl = os.path.join(env["ORACLE_HOME"], "bin", "dgmgrl")
    if not os.path.exists(dgmgrl):
        out.step("broker", "error", "dgmgrl not found at " + dgmgrl); out.emit(); return 4
    try:
        p = subprocess.run([dgmgrl, "-silent", "/", "as", "sysdba"], input=cmd.encode(), stdout=subprocess.PIPE,
                           stderr=subprocess.STDOUT, env=env, timeout=60)
        text = p.stdout.decode(errors="replace").strip()
    except Exception as e:
        out.step("broker", "error", str(e)); out.emit(); return 4
    out.step("broker", "ok", "executed")
    out.extra["dgmgrl"] = text
    out.extra["command"] = cmd
    out.ok = True
    out.emit()
    return 0


if __name__ == "__main__":
    sys.exit(main())
