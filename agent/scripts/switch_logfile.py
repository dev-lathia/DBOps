#!/usr/bin/env python3
"""switch_logfile --dbsid SID — WRITE action (DATABASE target). ALTER SYSTEM SWITCH LOGFILE on a PRIMARY.
Reports the CURRENT group before and after, so the result is visible, not assumed. Low risk: always safe to run."""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _redoadmin as R  # noqa: E402


def cur(f):
    c = [g for g in f["groups"] if g["status"] == "CURRENT"]
    return ("group %d (thread %d)" % (c[0]["group"], c[0]["thread"])) if c else "unknown"


def main():
    out = R.Out()
    out.dry_run = False
    env, f = R.common_checks(out, R.arg("--dbsid"))
    if not env:
        return 3
    before = cur(f)
    o, errs = R.run_ddl(env, ["ALTER SYSTEM SWITCH LOGFILE;"], 60)
    if errs:
        out.step("switch", "error", R.short(errs[0]))
        out.emit()
        return 4
    after = cur(R.load_facts(env))
    out.step("switch", "ok", "CURRENT redo log moved from %s to %s" % (before, after))
    out.ok = True
    out.emit()
    return 0


if __name__ == "__main__":
    sys.exit(main())
