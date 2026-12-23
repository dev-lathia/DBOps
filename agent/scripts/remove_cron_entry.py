#!/usr/bin/env python3
"""remove_cron_entry — DBOps Phase 4 WRITE action (SERVER target).

Removes a line (exact match) from the current user's crontab. Structured args;
uses the `crontab` binary directly (no shell).

PROD GUARD: enforced by the hub triggerAction (409 for PROD). See add_cron_entry.

Usage:
    python3 remove_cron_entry.py --cron-line "0 2 * * * /path/to/job.sh"

Exit 0 on success (including "not present"), non-zero + message on failure.
"""
import argparse, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _cronlib


def main():
    ap = argparse.ArgumentParser(description="Remove a line from the user crontab (DBOps WRITE action)")
    ap.add_argument("--cron-line", required=True, help="the exact cron line to remove")
    args = ap.parse_args()

    line = args.cron_line.strip()
    if not line:
        sys.stderr.write("remove_cron_entry: empty cron_line\n")
        return 2
    # Defense in depth (the hub validates too): one physical line only. A newline
    # would let a single "line" smuggle extra crontab entries.
    if any(ord(ch) < 32 and ch != "\t" or ord(ch) == 127 for ch in line):
        sys.stderr.write("remove_cron_entry: cron_line must be a single line without control characters\n")
        return 2

    lines = _cronlib.read("remove_cron_entry")
    if lines is None:
        return 3
    hits = set(_cronlib.find(lines, line))
    if not hits:
        sys.stderr.write("remove_cron_entry: line not found in the crontab (it may have been edited): %s\n" % line)
        return 5
    kept = [l for i, l in enumerate(lines) if i not in hits]
    if not _cronlib.write("remove_cron_entry", kept):
        return 4
    after = _cronlib.read("remove_cron_entry") or []
    if _cronlib.find(after, line):
        sys.stderr.write("remove_cron_entry: wrote the crontab but the line is still present on read-back\n")
        return 6
    print("remove_cron_entry: OK — removed %d line(s): %s" % (len(hits), line))
    return 0


if __name__ == "__main__":
    sys.exit(main())
