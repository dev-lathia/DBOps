#!/usr/bin/env python3
"""add_cron_entry — DBOps Phase 4 WRITE action (SERVER target).

Adds one line to the current user's crontab. Invoked by the agent with STRUCTURED
arguments only. Uses the `crontab` binary directly (subprocess argv, never a
shell) so the cron_line is passed as a single data item, not interpreted.

PROD GUARD: the hub's triggerAction REJECTS crontab-family actions for PROD
targets (409) before this ever runs — but this script also refuses to run if it
detects it is being asked to run in a way that would be inappropriate. (The real
PROD gate is the hub check per §6.4: prod cron is Jenkins' job, not DBOps'.)

Usage:
    python3 add_cron_entry.py --cron-line "0 2 * * * /path/to/job.sh"

Exit 0 on success, non-zero + message on stderr on failure.
"""
import argparse, os, subprocess, sys


def main():
    ap = argparse.ArgumentParser(description="Add a line to the user crontab (DBOps WRITE action)")
    ap.add_argument("--cron-line", required=True, help="the cron line to add")
    args = ap.parse_args()

    line = args.cron_line.strip()
    if not line:
        sys.stderr.write("add_cron_entry: empty cron_line\n")
        return 2
    # Defense in depth (the hub validates too): one physical line only. A newline
    # would let a single "line" smuggle extra crontab entries.
    if any(ord(ch) < 32 and ch != "\t" or ord(ch) == 127 for ch in line):
        sys.stderr.write("add_cron_entry: cron_line must be a single line without control characters\n")
        return 2

    # Current crontab (or empty).
    cur = subprocess.run(["crontab", "-l"], stdout=subprocess.PIPE,
                         stderr=subprocess.PIPE, check=False)
    # rc==1 with "no crontab for <user>" means an empty crontab — that's fine.
    base = (cur.stdout or b"").decode(errors="replace")
    if cur.returncode not in (0, 1):
        sys.stderr.write("add_cron_entry: could not read current crontab: %s\n"
                         % (cur.stderr or b"").decode(errors="replace"))
        return 3

    # Idempotency: if the exact line already exists, do nothing.
    existing = [l for l in base.splitlines() if l.strip()]
    if any(l.strip() == line for l in existing):
        print("add_cron_entry: OK — line already present (no change)")
        return 0

    new_lines = existing + [line]
    new_crontab = "\n".join(new_lines) + "\n"

    # Write it back via the crontab binary, reading the new content from a stdin
    # pipe (not a shell, not a temp file in a user-writable spot).
    proc = subprocess.run(["crontab", "-"], input=new_crontab.encode(),
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if proc.returncode != 0:
        sys.stderr.write("add_cron_entry: failed to write crontab: %s\n"
                         % (proc.stderr or b"").decode(errors="replace"))
        return 4
    print("add_cron_entry: OK — added line: %s" % line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
