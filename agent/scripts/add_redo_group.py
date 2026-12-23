#!/usr/bin/env python3
"""add_redo_group --dbsid SID --size-mb N [--members K] [--dry-run true|false] — WRITE (structural).
Adds one online redo group to the instance's thread. Auto-discovers the layout from the existing groups:
  * OMF (db_create_online_log_dest_n / db_create_file_dest in use): ADD LOGFILE THREAD t SIZE nM — Oracle names the files;
  * otherwise: the same directories the existing members use, new names redo<GROUP>_<i>.log, GROUP = highest + 1.
Members default to what the largest existing group has. DRY RUN unless --dry-run false."""
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _redoadmin as R  # noqa: E402


def main():
    out = R.Out()
    out.dry_run = R.bool_arg("--dry-run", True)
    size = R.int_arg("--size-mb", 16, 102400)
    if size is None:
        out.step("validate", "error", "size_mb must be a whole number between 16 and 102400")
        out.emit()
        return 2
    env, f = R.common_checks(out, R.arg("--dbsid"))
    if not env:
        return 3
    th = f["thread"]
    mine = [g for g in f["groups"] if g["thread"] == th]
    if not mine:
        out.step("layout", "error", "no online redo groups found for thread %d" % th)
        out.emit()
        return 3
    gnum = max(g["group"] for g in f["groups"]) + 1
    tmpl = max(mine, key=lambda g: (g["members"], g["group"]))
    k = R.int_arg("--members", 1, 8) or tmpl["members"]
    omf = R.is_omf(f)
    if omf:
        sql = "ALTER DATABASE ADD LOGFILE THREAD %d GROUP %d SIZE %dM;" % (th, gnum, size)
        layout = "OMF (Oracle chooses the file names)"
    else:
        dirs = R.member_dirs(f, tmpl["group"])
        if not dirs:
            out.step("layout", "error", "cannot discover where existing redo members live")
            out.emit()
            return 3
        if k > len(dirs):
            out.step("validate", "error", "members=%d but only %d distinct directories are in use (%s) — add a member with add_redo_member to a new directory instead" % (k, len(dirs), ", ".join(dirs)))
            out.emit()
            return 2
        files = ["%s/redo%02d_%d.log" % (d, gnum, i + 1) for i, d in enumerate(dirs[:k])]
        bad = [x for x in files if not R.DIR_RE.match(x) or "'" in x]
        clash = [x for x in files if os.path.exists(x)]
        if bad or clash:
            out.step("layout", "error", "unsafe or already-existing file name: %s" % (bad + clash)[0])
            out.emit()
            return 2
        sql = "ALTER DATABASE ADD LOGFILE THREAD %d GROUP %d (%s) SIZE %dM;" % (th, gnum, ", ".join("'%s'" % x for x in files), size)
        layout = "same directories as group %d: %s" % (tmpl["group"], ", ".join(dirs[:k]))
    out.step("plan", "ok", "new group %d in thread %d, %d MB × %d member(s); layout: %s" % (gnum, th, size, k if not omf else tmpl["members"], layout))
    out.plan = [sql]
    if out.dry_run:
        out.step("dry run", "ok", "nothing changed — run again with dry_run=false to apply")
        out.ok = True
        out.emit()
        return 0
    o, errs = R.run_ddl(env, [sql], 120)
    if errs:
        out.step("add group", "error", R.short(errs[0]))
        out.emit()
        return 4
    nf = R.load_facts(env)
    ok = any(g["group"] == gnum for g in nf["groups"])
    out.step("add group", "ok" if ok else "error", "group %d now exists" % gnum if ok else "statement ran but the group is not visible in V$LOG")
    out.ok = ok
    out.emit()
    return 0 if ok else 4


if __name__ == "__main__":
    sys.exit(main())
