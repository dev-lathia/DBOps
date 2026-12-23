#!/usr/bin/env python3
"""list_oratab — READ action (SERVER target). Candidate databases from oratab:
  {"entries":[{sid, oracle_home, autostart, home_exists, running, is_asm}], "oratab": "<path>"}
oratab can be stale (decommissioned DBs nobody removed), so this is only a CANDIDATE list;
`detect_database` does the real connection check. `running` = an ora_pmon_<SID> process exists.
Read-only: parses a file and scans /proc."""
import json
import os
import sys

CANDIDATES = [os.environ.get("ORATAB", ""), "/etc/oratab", "/var/opt/oracle/oratab"]


def running_pmons():
    out = set()
    try:
        for pid in os.listdir("/proc"):
            if not pid.isdigit():
                continue
            try:
                with open("/proc/%s/cmdline" % pid, "rb") as f:
                    cl = f.read().split(b"\0")[0].decode(errors="replace")
            except Exception:
                continue
            for pref in ("ora_pmon_", "asm_pmon_"):
                if pref in cl:
                    out.add(cl.split(pref, 1)[1].strip())
    except Exception:
        pass
    return out


def main():
    path = next((p for p in CANDIDATES if p and os.path.isfile(p)), None)
    if not path:
        sys.stderr.write("list_oratab: no oratab found (looked in %s)\n" % ", ".join(c for c in CANDIDATES if c))
        return 3
    pm = running_pmons()
    entries, seen = [], set()
    with open(path) as f:
        for ln in f:
            ln = ln.strip()
            if not ln or ln.startswith("#"):
                continue
            parts = ln.split(":")
            if len(parts) < 2 or not parts[0] or not parts[1] or parts[0] == "*":
                continue
            sid, home = parts[0].strip(), parts[1].strip()
            if sid in seen:
                continue
            seen.add(sid)
            entries.append({"sid": sid, "oracle_home": home,
                            "autostart": (parts[2].strip() if len(parts) > 2 else ""),
                            "home_exists": os.path.isdir(home), "running": sid in pm,
                            "is_asm": sid.startswith("+")})
    sys.stdout.write(json.dumps({"oratab": path, "entries": entries}) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
