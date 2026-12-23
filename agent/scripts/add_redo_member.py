#!/usr/bin/env python3
"""add_redo_member --dbsid SID --group N [--dir /path] [--dry-run true|false] — WRITE (structural).
Mirrors an existing redo group into another directory (ALTER DATABASE ADD LOGFILE MEMBER). Under OMF no directory is
needed. Otherwise --dir must be an absolute, existing, writable directory (the file name redo<GROUP>_<n>.log is built
here and must not already exist). DRY RUN unless --dry-run false."""
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _redoadmin as R  # noqa: E402


def main():
    out = R.Out()
    out.dry_run = R.bool_arg("--dry-run", True)
    g = R.int_arg("--group", 1, 100000)
    if g is None:
        out.step("validate", "error", "group must be a positive integer")
        out.emit()
        return 2
    env, f = R.common_checks(out, R.arg("--dbsid"))
    if not env:
        return 3
    if g not in {x["group"] for x in f["groups"]}:
        out.step("validate", "error", "group %d does not exist" % g)
        out.emit()
        return 2
    have = len(f["members"].get(g, []))
    if R.is_omf(f):
        # OMF: no file name — Oracle creates it in the next db_create_online_log_dest_n
        sql = "ALTER DATABASE ADD LOGFILE MEMBER TO GROUP %d;" % g
        where = "OMF location chosen by Oracle"
    else:
        d = (R.arg("--dir") or "").strip().rstrip("/")
        if not d or not R.DIR_RE.match(d) or "'" in d or ".." in d.split("/"):
            out.step("validate", "error", "dir must be an absolute directory path (letters, digits and _ . / + $ # - only)")
            out.emit()
            return 2
        if not os.path.isdir(d) or not os.access(d, os.W_OK):
            out.step("validate", "error", "directory %s does not exist or is not writable by the agent user" % d)
            out.emit()
            return 2
        fn = "%s/redo%02d_%d.log" % (d, g, have + 1)
        if os.path.exists(fn):
            out.step("validate", "error", "%s already exists" % fn)
            out.emit()
            return 2
        sql = "ALTER DATABASE ADD LOGFILE MEMBER '%s' TO GROUP %d;" % (fn, g)
        where = fn
    out.step("plan", "ok", "group %d has %d member(s); add one at %s" % (g, have, where))
    out.plan = [sql]
    if out.dry_run:
        out.step("dry run", "ok", "nothing changed — run again with dry_run=false to apply")
        out.ok = True
        out.emit()
        return 0
    o, errs = R.run_ddl(env, [sql], 120)
    if errs:
        out.step("add member", "error", R.short(errs[0]))
        out.emit()
        return 4
    now = len(R.load_facts(env)["members"].get(g, []))
    out.step("add member", "ok" if now > have else "error", "group %d now has %d member(s)" % (g, now))
    out.ok = now > have
    out.emit()
    return 0 if out.ok else 4


if __name__ == "__main__":
    sys.exit(main())
