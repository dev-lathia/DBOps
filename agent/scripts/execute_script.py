#!/usr/bin/env python3
"""execute_script — DBOps Phase 4 WRITE action (the "just run it now" action).

Invoked by the agent with STRUCTURED arguments only (subprocess.run([...]),
never a shell string). Runs ONE allow-listed script from the agent's scripts/
directory, by EXACT basename (no path, no traversal — same resolution rule as the
agent's _script_path). This is the architecture-doc §6.4 Jenkins-adjacent action:
a human clicks "run this now" in the dashboard.

LOCAL ALLOW-LIST (hard boundary): script_name MUST exactly match one of the
ALLOWED_SCRIPTS basenames below. Anything else is refused before any execution.
This is the same discipline as the agent's action catalog — a named, pre-approved
set, never an arbitrary path. (Adding a new allowed script = a deliberate change
to this list, not a runtime param.)

DASHBOARD-TRIGGERED TAGGING: the live ACT_RUN_LOG has no `triggered_by` column
(Phase-3 reconciliation). A non-null ACTOR_USER_ID already implies this run came
from the dashboard (a real dashboard user), whereas a future Jenkins-scheduled
run of the same script would have NO actor (NULL) or a service account. To make
the distinction explicit and self-documenting WITHOUT a schema change, the agent
records the job's actor and this script echoes it; the run is further marked by
the action_name itself (`execute_script`) plus the dashboard session in the audit.
(If a real `triggered_by` column is later added, point it at 'dashboard'.)

Usage (as the agent runs it):
    python3 execute_script.py --script-name health_check.py --args "arg1 arg2"

Exit code 0 if the target script succeeded (its stdout on stdout), non-zero on
failure (target's stderr on stderr).
"""
import argparse, os, subprocess, sys

# The agent only ever runs scripts in its own scripts/ dir.
SCRIPTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)))

# LOCAL ALLOW-LIST: exact basenames permitted for execute_script. This is the
# hard boundary — a job's script_name must match one of these, else refuse.
# (No path separators, no dotfiles, no shell.)
ALLOWED_SCRIPTS = [
    "health_check.py",
    # add other pre-approved, safe, idempotent scripts here as needed
]


def resolve_allowed(script_name):
    """Return the absolute path if script_name is an allowed basename (and the
    file exists), else None. Reuses the agent's traversal-safe rules: basename
    only, no separators, no dotfiles, must live under SCRIPTS_DIR."""
    if not script_name or script_name not in ALLOWED_SCRIPTS:
        return None
    if ("\\" in script_name) or ("/" in script_name) or script_name.startswith("."):
        return None
    p = os.path.join(SCRIPTS_DIR, script_name)
    if os.path.dirname(os.path.abspath(p)) != os.path.abspath(SCRIPTS_DIR):
        return None
    if not os.path.isfile(p):
        return None
    return p


def main():
    ap = argparse.ArgumentParser(description="Run an allow-listed script now (DBOps WRITE action)")
    ap.add_argument("--script-name", required=True, help="basename of an allow-listed script")
    ap.add_argument("--args", default="", help="optional extra args to pass (space-separated, passed as argv items)")
    ap.add_argument("--timeout", type=int, default=60, help="max seconds for the target script (default 60)")
    args = ap.parse_args()

    path = resolve_allowed(args.script_name)
    if path is None:
        sys.stderr.write("execute_script: refused — script_name %r is not in the local allow-list "
                         "(allowed: %s). No arbitrary paths.\n"
                         % (args.script_name, ", ".join(ALLOWED_SCRIPTS)))
        return 2

    # Build the argv list: interpreter, script path, then any extra args as
    # SEPARATE items (shlex.split on the args string — never a shell).
    argv = [sys.executable, path]
    if args.args:
        try:
            import shlex
            argv.extend(shlex.split(args.args))
        except Exception as e:
            sys.stderr.write("execute_script: bad --args (could not tokenize): %s\n" % e)
            return 2

    try:
        proc = subprocess.run(argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              timeout=max(5, args.timeout), check=False)
    except subprocess.TimeoutExpired:
        sys.stderr.write("execute_script: target script timed out after %ds\n" % args.timeout)
        return 3
    except Exception as e:
        sys.stderr.write("execute_script: failed to start target script: %s\n" % e)
        return 3

    # Pass the target's stdout/stderr through verbatim so the hub captures them.
    out = (proc.stdout or b"").decode(errors="replace")
    err = (proc.stderr or b"").decode(errors="replace")
    if out: sys.stdout.write(out)
    if err: sys.stderr.write(err)
    if proc.returncode != 0:
        sys.stderr.write("execute_script: target %s exited %d\n" % (args.script_name, proc.returncode))
        return proc.returncode
    print("execute_script: OK — ran %s (exit 0)" % args.script_name)
    return 0


if __name__ == "__main__":
    sys.exit(main())
