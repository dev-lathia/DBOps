#!/usr/bin/env python3
"""set_fra_size --dbsid SID --size-gb N [--dry-run true|false] — WRITE (structural).
ALTER SYSTEM SET db_recovery_file_dest_size = NG SCOPE=BOTH. Refuses when no FRA is configured or when N is below what
the FRA currently uses. Warns (does not refuse) when N would exceed the free space of a filesystem FRA location.
DRY RUN unless --dry-run false."""
import os
import shutil
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _redoadmin as R  # noqa: E402

GB = 1024 ** 3


def main():
    out = R.Out()
    out.dry_run = R.bool_arg("--dry-run", True)
    n = R.int_arg("--size-gb", 1, 1048576)
    if n is None:
        out.step("validate", "error", "size_gb must be a whole number of GB (1 or more)")
        out.emit()
        return 2
    env, f = R.common_checks(out, R.arg("--dbsid"), need_primary=False, need_open=False)
    if not env:
        return 3
    loc = f["params"].get("db_recovery_file_dest", "")
    if not loc or not f["fra"]:
        out.step("fra", "error", "no Fast Recovery Area is configured (db_recovery_file_dest is empty)")
        out.emit()
        return 2
    cur, used = f["fra"]["limit"], f["fra"]["used"]
    out.step("fra", "ok", "location %s · limit %.1f GB · used %.1f GB" % (loc, cur / GB, used / GB))
    if n * GB < used:
        out.step("size", "error", "%d GB is below what the FRA already uses (%.1f GB) — purge archivelogs first" % (n, used / GB))
        out.emit()
        return 2
    if n * GB < used * 1.1:
        out.step("size", "warn", "only %.0f%% headroom over current use — Oracle may raise ORA-19809 / pause archiving soon" % ((n * GB / used - 1) * 100 if used else 0))
    if not loc.startswith("+") and os.path.isdir(loc):
        try:
            free = shutil.disk_usage(loc).free
            if n * GB - used > free:
                out.step("disk", "warn", "the filesystem has %.1f GB free but this limit allows %.1f GB more to be written" % (free / GB, (n * GB - used) / GB))
        except Exception:
            pass
    out.plan = ["ALTER SYSTEM SET db_recovery_file_dest_size = %dG SCOPE=BOTH;" % n]
    if out.dry_run:
        out.step("dry run", "ok", "nothing changed — would set the limit from %.1f GB to %d GB" % (cur / GB, n))
        out.ok = True
        out.emit()
        return 0
    o, errs = R.run_ddl(env, out.plan, 60)
    if errs:
        out.step("set size", "error", R.short(errs[0]))
        out.emit()
        return 4
    now = R.load_facts(env)["fra"]
    ok = bool(now) and now["limit"] == n * GB
    out.step("set size", "ok" if ok else "error", "FRA limit is now %.1f GB" % ((now or {}).get("limit", 0) / GB))
    out.ok = ok
    out.emit()
    return 0 if ok else 4


if __name__ == "__main__":
    sys.exit(main())
