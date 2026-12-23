#!/usr/bin/env python3
"""checkpoint_database --dbsid SID — WRITE action. ALTER SYSTEM CHECKPOINT (flushes dirty buffers; turns ACTIVE redo
groups INACTIVE so they can be dropped / reused). PRIMARY, open READ WRITE. Low risk (brief I/O burst)."""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _redoadmin as R  # noqa: E402


def main():
    out = R.Out()
    out.dry_run = False
    env, f = R.common_checks(out, R.arg("--dbsid"))
    if not env:
        return 3
    act = sum(1 for g in f["groups"] if g["status"] == "ACTIVE")
    o, errs = R.run_ddl(env, ["ALTER SYSTEM CHECKPOINT;"], 120)
    if errs:
        out.step("checkpoint", "error", R.short(errs[0]))
        out.emit()
        return 4
    out.step("checkpoint", "ok", "checkpoint complete (%d ACTIVE group(s) before it)" % act)
    out.ok = True
    out.emit()
    return 0


if __name__ == "__main__":
    sys.exit(main())
