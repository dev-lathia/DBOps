#!/usr/bin/env python3
"""toggle_cron_entry — DBOps Phase 4 WRITE action (SERVER target).

Toggles a cron line's enable/disable state by prefixing or stripping a leading
'# '. A disabled cron line is commented out (cron ignores commented lines).
Structured args; uses the `crontab` binary directly (no shell).

PROD GUARD: enforced by the hub triggerAction (409 for PROD). See add_cron_entry.

Usage:
    python3 toggle_cron_entry.py --cron-line "0 2 * * * /path/to/job.sh"

Exit 0 on success, non-zero + message on failure.
"""
import argparse, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _cronlib


def main():
    ap = argparse.ArgumentParser(description="Toggle a cron line enabled/disabled (DBOps WRITE action)")
    ap.add_argument("--cron-line", required=True, help="the base (uncommented) cron line to toggle")
    args = ap.parse_args()

    line = args.cron_line.strip()
    if not line:
        sys.stderr.write("toggle_cron_entry: empty cron_line\n")
        return 2
    # Defense in depth (the hub validates too): one physical line only. A newline
    # would let a single "line" smuggle extra crontab entries.
    if any(ord(ch) < 32 and ch != "\t" or ord(ch) == 127 for ch in line):
        sys.stderr.write("toggle_cron_entry: cron_line must be a single line without control characters\n")
        return 2

    lines = _cronlib.read("toggle_cron_entry")
    if lines is None:
        return 3
    hits = _cronlib.find(lines, line)
    if not hits:
        # NOT a success: nothing changed. (It used to print OK and exit 0, which the
        # dashboard showed as "Done" while the crontab was untouched.)
        sys.stderr.write("toggle_cron_entry: line not found in the crontab (it may have been edited): %s\n" % line)
        return 5
    idx = hits[0]
    was_on = not _cronlib.is_commented(lines[idx])
    lines[idx] = ("# " + _cronlib.body(lines[idx])) if was_on else _cronlib.body(lines[idx])
    if not _cronlib.write("toggle_cron_entry", lines):
        return 4
    # verify by reading it back — never report success on an unverified write
    after = _cronlib.read("toggle_cron_entry") or []
    ok = [l for l in after if _cronlib.norm(l) == _cronlib.norm(line)]
    if not ok or (_cronlib.is_commented(ok[0]) == was_on) is False:
        sys.stderr.write("toggle_cron_entry: wrote the crontab but the line did not change state on read-back\n")
        return 6
    print("toggle_cron_entry: OK — %s -> %s: %s" % ("enabled" if was_on else "disabled", "disabled" if was_on else "enabled", _cronlib.body(lines[idx])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
