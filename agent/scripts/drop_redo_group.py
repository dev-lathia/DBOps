#!/usr/bin/env python3
"""drop_redo_group --dbsid SID --group N [--dry-run true|false] — WRITE (structural, destructive).
Refuses unless: PRIMARY, group exists, status INACTIVE (never CURRENT / ACTIVE — checkpoint or switch first), already
ARCHIVED when the database is in ARCHIVELOG mode, and at least 2 groups would remain in its thread (Oracle's minimum;
the DBOps rule is stricter: it warns below 3). Without OMF Oracle leaves the files on disk — they are listed in the
result, DBOps never deletes OS files. DRY RUN unless --dry-run false."""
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
    row = next((x for x in f["groups"] if x["group"] == g), None)
    if not row:
        out.step("validate", "error", "group %d does not exist" % g)
        out.emit()
        return 2
    if row["status"] != "INACTIVE":
        hint = "run a log switch and/or a checkpoint first" if row["status"] in ("ACTIVE", "CURRENT") else "wait until it is INACTIVE"
        out.step("status", "error", "group %d is %s — only INACTIVE groups can be dropped (%s)" % (g, row["status"], hint))
        out.emit()
        return 2
    if f["log_mode"] == "ARCHIVELOG" and row["archived"] != "YES":
        out.step("archived", "error", "group %d has NOT been archived yet — dropping it would lose redo" % g)
        out.emit()
        return 2
    left = sum(1 for x in f["groups"] if x["thread"] == row["thread"]) - 1
    if left < 2:
        out.step("minimum", "error", "dropping group %d would leave %d group(s) in thread %d — Oracle needs at least 2" % (g, left, row["thread"]))
        out.emit()
        return 2
    files = [m["path"] for m in f["members"].get(g, [])]
    out.step("status", "ok", "group %d is INACTIVE%s; %d group(s) remain in thread %d" % (g, " and archived" if f["log_mode"] == "ARCHIVELOG" else "", left, row["thread"]))
    if left < 3:
        out.step("advice", "warn", "only %d groups would remain — 3 or more is the usual safe minimum" % left)
    out.plan = ["ALTER DATABASE DROP LOGFILE GROUP %d;" % g]
    out.extra["files"] = files
    if out.dry_run:
        out.step("dry run", "ok", "nothing changed — would drop group %d (%d member file(s))" % (g, len(files)))
        out.ok = True
        out.emit()
        return 0
    o, errs = R.run_ddl(env, out.plan, 120)
    if errs:
        out.step("drop group", "error", R.short(errs[0]))
        out.emit()
        return 4
    gone = all(x["group"] != g for x in R.load_facts(env)["groups"])
    omf = R.is_omf(f)
    out.step("drop group", "ok" if gone else "error",
             ("group %d dropped" % g) + ("" if (not gone or omf) else "; the member files are still on disk and can be removed by the DBA: " + ", ".join(files)))
    out.ok = gone
    out.emit()
    return 0 if gone else 4


if __name__ == "__main__":
    sys.exit(main())
