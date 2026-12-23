#!/usr/bin/env python3
"""archive_current --dbsid SID — WRITE action. ALTER SYSTEM ARCHIVE LOG CURRENT (switches AND waits until the
just-closed log is archived). ARCHIVELOG mode + PRIMARY only. Low risk."""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _redoadmin as R  # noqa: E402


def main():
    out = R.Out()
    out.dry_run = False
    env, f = R.common_checks(out, R.arg("--dbsid"), need_archivelog=True)
    if not env:
        return 3
    o, errs = R.run_ddl(env, ["ALTER SYSTEM ARCHIVE LOG CURRENT;"], 120)
    if errs:
        out.step("archive", "error", R.short(errs[0]))
        out.emit()
        return 4
    out.step("archive", "ok", "current redo log switched and archived")
    out.ok = True
    out.emit()
    return 0


if __name__ == "__main__":
    sys.exit(main())
