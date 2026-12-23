#!/usr/bin/env python3
"""list_cron_entries — READ action (SERVER target). Prints this user's crontab as JSON:
{"entries":[{"line":..., "enabled":bool}]}. Read-only: runs `crontab -l` only."""
import json
import re
import subprocess
import sys


_NAMES = r"(?:sun|mon|tue|wed|thu|fri|sat|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)"
_FIELD = re.compile(r"^(?:[0-9*/,\-]+|%s(?:[-,]%s)*)$" % (_NAMES, _NAMES), re.I)


def main():
    try:
        p = subprocess.run(["crontab", "-l"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10)
    except Exception as e:
        sys.stderr.write("list_cron_entries: crontab not runnable: %s\n" % e)
        return 2
    out = p.stdout.decode(errors="replace")
    if p.returncode != 0 and "no crontab" not in p.stderr.decode(errors="replace").lower():
        sys.stderr.write("list_cron_entries: crontab -l failed: %s\n" % p.stderr.decode(errors="replace").strip())
        return 3
    entries = []
    for ln in out.splitlines():
        s = ln.strip()
        if not s:
            continue
        if s.startswith("#"):
            body = s.lstrip("#").strip()
            # a disabled job is a commented-out schedule line; plain comments are skipped
            parts = body.split(None, 5)
            if len(parts) == 6 and all(_FIELD.match(x) for x in parts[:5]):
                entries.append({"line": body, "enabled": False})
            elif len(parts) >= 2 and parts[0].lower() in ("@reboot", "@yearly", "@annually", "@monthly", "@weekly", "@daily", "@midnight", "@hourly"):
                entries.append({"line": body, "enabled": False})
            continue
        entries.append({"line": s, "enabled": True})
    sys.stdout.write(json.dumps({"entries": entries}) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
