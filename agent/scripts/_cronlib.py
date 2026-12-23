"""_cronlib.py — shared crontab helpers for the cron WRITE actions.

Matching is deliberately tolerant (same idea as the old Node page, which matched on the
schedule fields): a line is identified by its text with any leading '#' marks and runs of
whitespace ignored, so '0 1 * * * x', '# 0 1 * * * x', '#0 1 * * * x' and tab-separated
variants all refer to the SAME job.
"""
import re
import subprocess
import sys


def norm(s):
    """Canonical form for matching: no leading '#'/spaces, single-spaced."""
    return re.sub(r"\s+", " ", s.strip().lstrip("#").strip())


def is_commented(s):
    return s.strip().startswith("#")


def body(s):
    """The job text with the comment marker removed but original inner spacing kept."""
    return s.strip().lstrip("#").strip()


def read(tag):
    p = subprocess.run(["crontab", "-l"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    err = (p.stderr or b"").decode(errors="replace")
    if p.returncode != 0 and "no crontab" not in err.lower():
        sys.stderr.write("%s: could not read current crontab: %s\n" % (tag, err.strip()))
        return None
    return (p.stdout or b"").decode(errors="replace").splitlines()


def write(tag, lines):
    text = "\n".join(lines)
    if text.strip():
        text += "\n"
    p = subprocess.run(["crontab", "-"], input=text.encode(), stdout=subprocess.PIPE,
                       stderr=subprocess.PIPE, check=False)
    if p.returncode != 0:
        sys.stderr.write("%s: failed to write crontab: %s\n" % (tag, (p.stderr or b"").decode(errors="replace").strip()))
        return False
    return True


def find(lines, wanted):
    """Indexes of lines whose normalized text equals the wanted line's."""
    w = norm(wanted)
    return [i for i, l in enumerate(lines) if l.strip() and norm(l) == w]
