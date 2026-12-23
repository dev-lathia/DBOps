#!/usr/bin/env python3
"""read_cron_script — READ action (SERVER target). Shows the script(s) a cron line runs.

  python3 read_cron_script.py --cron-line "0 1 * * * /opt/scripts/rman_full.sh >> /tmp/x.log 2>&1"

Safety rules (this is a file READ, so it is deliberately narrow):
  * the line must EXIST in this user's crontab right now (matched with the same tolerant matcher the
    write actions use) — an arbitrary path can never be requested, only what a cron job really runs;
  * only absolute paths found in the command are considered; each must be a regular, readable,
    non-binary file, outside the system binary directories and never a credential/key/wallet/config path (DENY_PARTS); at most 5 files, 200 KB each;
  * obvious secrets are masked before anything leaves the box (password=..., IDENTIFIED BY ...,
    user/password@db). Masking is best-effort — the hub still gates this read behind manage.crontab
    and every read is audited in ACT_RUN_LOG;
  * nothing is executed, nothing is written.
Output: {"line":..., "files":[{path,size,mtime,content,truncated,redacted,note}], "skipped":[{token,reason}]}
"""
import argparse
import json
import os
import re
import shlex
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _cronlib  # noqa: E402

MAX_FILES = 5
MAX_BYTES = 200 * 1024
SYSTEM_DIRS = ("/bin/", "/sbin/", "/usr/bin/", "/usr/sbin/", "/usr/lib/", "/usr/lib64/", "/lib/", "/lib64/",
               "/usr/local/bin/", "/usr/libexec/", "/proc/", "/sys/", "/dev/", "/etc/shadow", "/etc/gshadow")
# never shown, whatever a cron line points at: system config, SSH keys, wallets and DBOps' own credential stores
DENY_PARTS = ("/etc/", "/.ssh/", "/db_creds/", "/_atp/", "/wallet", "id_rsa", "id_ed25519", ".pem", ".p12", ".jks", "ewallet", "cwallet", "orapw", "/.bash_history", "/.netrc")
MACROS = ("@reboot", "@yearly", "@annually", "@monthly", "@weekly", "@daily", "@midnight", "@hourly")

_SECRET_KV = re.compile(r"(?i)([A-Za-z0-9_.\-]*(?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key))(\s*[=:]\s*)(\"[^\"]*\"|'[^']*'|[^\s;&|]+)")
_IDENT_BY = re.compile(r"(?i)(identified\s+by\s+)(\"[^\"]*\"|'[^']*'|[^\s;]+)")
_USER_PASS_AT = re.compile(r"\b([A-Za-z0-9_$#.\-]+)/([^\s@/'\"]+)@")
_CONNECT = re.compile(r"(?i)(\bconnect\s+[A-Za-z0-9_$#.\-]+/)([^\s@]+)")


def mask(text):
    n = [0]

    def sub_kv(m):
        n[0] += 1
        return m.group(1) + m.group(2) + "********"

    def sub_by(m):
        n[0] += 1
        return m.group(1) + "********"

    def sub_up(m):
        n[0] += 1
        return m.group(1) + "/********@"

    def sub_conn(m):
        n[0] += 1
        return m.group(1) + "********"

    text = _SECRET_KV.sub(sub_kv, text)
    text = _IDENT_BY.sub(sub_by, text)
    text = _CONNECT.sub(sub_conn, text)
    text = _USER_PASS_AT.sub(sub_up, text)
    return text, n[0]


def command_of(line):
    s = line.strip()
    if s.startswith("#"):
        s = s.lstrip("#").strip()
    parts = s.split(None, 1)
    if parts and parts[0].lower() in MACROS:
        return parts[1] if len(parts) > 1 else ""
    parts = s.split(None, 5)
    return parts[5] if len(parts) == 6 else ""


def candidates(cmd):
    try:
        toks = shlex.split(cmd, comments=False, posix=True)
    except ValueError:
        toks = cmd.split()
    out, seen = [], set()
    for t in toks:
        t = t.strip().strip("\"'")
        if t.startswith("~/"):
            t = os.path.expanduser(t)
        # drop redirections like >>/tmp/x.log, 2>/dev/null, and "-opt=/path" style values
        if re.match(r"^\d*>>?", t):
            continue
        if "=" in t and not t.startswith("/"):
            t = t.split("=", 1)[1]
        if t.startswith("/") and t not in seen:
            seen.add(t)
            out.append(t)
    return out


def main():
    ap = argparse.ArgumentParser(description="Show the script behind a cron line (DBOps READ action)")
    ap.add_argument("--cron-line", required=True)
    a = ap.parse_args()
    line = a.cron_line.strip()
    if not line or "\n" in line or "\r" in line or len(line) > 1000:
        sys.stderr.write("read_cron_script: invalid cron line\n")
        return 2
    lines = _cronlib.read("read_cron_script")
    if lines is None:
        return 3
    if not _cronlib.find(lines, line):
        sys.stderr.write("read_cron_script: that line is not in the crontab (it may have just been changed — refresh)\n")
        return 4

    files, skipped = [], []
    for tok in candidates(command_of(line)):
        if len(files) >= MAX_FILES:
            skipped.append({"token": tok, "reason": "limit of %d files reached" % MAX_FILES})
            continue
        real = os.path.realpath(tok)
        if any(real.startswith(d) or real == d.rstrip("/") for d in SYSTEM_DIRS):
            skipped.append({"token": tok, "reason": "system binary/path — not shown"})
            continue
        if any(d in real.lower() or d in tok.lower() for d in DENY_PARTS):
            skipped.append({"token": tok, "reason": "protected path — not shown"})
            continue
        if not os.path.isfile(real):
            skipped.append({"token": tok, "reason": "not a file" if os.path.exists(real) else "does not exist"})
            continue
        try:
            st = os.stat(real)
            with open(real, "rb") as f:
                raw = f.read(MAX_BYTES + 1)
        except PermissionError:
            skipped.append({"token": tok, "reason": "permission denied"})
            continue
        except OSError as e:
            skipped.append({"token": tok, "reason": "cannot read (%s)" % e.strerror})
            continue
        if b"\x00" in raw[:8192]:
            skipped.append({"token": tok, "reason": "binary file"})
            continue
        truncated = len(raw) > MAX_BYTES
        text = raw[:MAX_BYTES].decode("utf-8", errors="replace")
        text, redacted = mask(text)
        files.append({
            "path": tok, "real_path": real if real != tok else None, "size": st.st_size,
            "mtime": time.strftime("%Y-%m-%d %H:%M", time.localtime(st.st_mtime)),
            "lines": text.count("\n") + (0 if text.endswith("\n") or not text else 1),
            "content": text, "truncated": truncated, "redacted": redacted,
        })
    sys.stdout.write(json.dumps({"line": line, "files": files, "skipped": skipped}) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
