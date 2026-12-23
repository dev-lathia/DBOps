#!/usr/bin/env python3
"""tail_alert_log --dbsid SID [--pos BYTES] [--kb N] — READ action (local sysdba for the path, then a plain file read). Root only.
The LIVE view of the instance alert log: raw lines, NOT de-noised (the Historical view is the de-noised record). Position-tracked: the caller
passes the byte offset it last saw and gets only what was appended since; a smaller file than the saved offset means the log was rotated.

Path resolution mirrors the monitoring script: V$DIAG_INFO 'Diag Trace' + alert_<lower-case DB name>.log. If that file does not exist the
instance-name variants are tried (alert_<SID>.log) — only when the primary candidate is missing, so behaviour is identical when it works.
Safety: the file is never named by the caller; it must be alert_*.log and resolve (symlinks followed) to inside the diag trace directory.
Only COMPLETE lines are returned (a half-written last line is picked up on the next call). Credential-looking text is masked."""
import os
import re
import sys

from _syssql import IDENT_RE, arg, entry, mask, need_instance, parse, row, sql_run  # noqa: F401

ERR_RE = re.compile(r"(?:ORA|UDE|TNS|EXP)-[0-9]+")
PDB_RE = re.compile(r"^([A-Za-z0-9_$]+)\([0-9]+\):")
NAME_RE = re.compile(r"^alert_[A-Za-z0-9_$#.\-]+\.log$")
FIRST_KB, MAX_KB, MAX_READ, MAX_LINES, MAX_LINE_LEN = 64, 512, 512 * 1024, 4000, 2000


def int_arg(name, default, lo, hi):
    v = arg(name)
    if v is None:
        return default
    if not re.fullmatch(r"\d{1,15}", v):
        sys.stderr.write("invalid %s\n" % name)
        sys.exit(2)
    return max(lo, min(hi, int(v)))


def locate(env, sid):
    out = sql_run(env, sid, "\n".join([
        "SELECT %s FROM v$database;" % row("R", "database_role"),
        "SELECT %s FROM v$diag_info WHERE name = 'Diag Trace';" % row("T", "value"),
        "SELECT %s FROM v$database;" % row("D", "name"),
        "SELECT %s FROM v$instance;" % row("I", "instance_name", "status"),
    ]), timeout=60)
    need_instance(out)
    rows, errs = parse(out)
    trace = (rows.get("T") or [[""]])[0][0].strip()
    if not trace:
        raise RuntimeError(errs[0] if errs else "could not read the diag trace directory from the database")
    inst = (rows.get("I") or [["", ""]])[0]
    return {"role": (rows.get("R") or [[None]])[0][0], "trace": trace, "dbname": (rows.get("D") or [[""]])[0][0].strip(), "inst": inst[0].strip(), "status": inst[1].strip()}


def pick_file(info):
    cands = []
    if info["dbname"]:
        cands.append("alert_%s.log" % info["dbname"].lower())
    if info["inst"]:
        cands += ["alert_%s.log" % info["inst"], "alert_%s.log" % info["inst"].lower()]
    base = info["trace"]
    if not os.path.isabs(base) or "\0" in base:
        raise ValueError("the diag trace path is not usable")
    rbase = os.path.realpath(base)
    for name in dict.fromkeys(cands):
        if not NAME_RE.fullmatch(name):
            continue
        path = os.path.realpath(os.path.join(base, name))
        if os.path.commonpath([rbase, path]) != rbase:
            continue                                   # a symlink pointing out of the trace directory is never followed
        if os.path.isfile(path):
            return path, name
    raise ValueError("alert log not found in %s (looked for: %s)" % (base, ", ".join(dict.fromkeys(cands)) or "nothing"))


def read_new(path, pos, kb):
    size = os.path.getsize(path)
    rotated = gap = False
    if pos is None:
        start = max(0, size - kb * 1024)
    elif pos > size:
        rotated, start = True, max(0, size - kb * 1024)
    else:
        start = pos
    if size - start > MAX_READ:
        start, gap = size - MAX_READ, True
    with open(path, "rb") as f:
        mid_line = False
        if start > 0 and (pos is None or rotated or gap):
            f.seek(start - 1)
            mid_line = f.read(1) != b"\n"
        f.seek(start)
        data = f.read(size - start)
    cut = data.rfind(b"\n")
    if cut < 0:
        return [], start, start, rotated, gap, size        # nothing complete yet: keep the position BEFORE the fragment so it is read whole next time
    complete = data[:cut + 1]
    new_pos = start + len(complete)
    text = complete.decode("utf-8", "replace")
    lines = text.split("\n")[:-1]
    if mid_line and lines:
        lines = lines[1:]                              # we started inside a line: drop the fragment
    return lines, start, new_pos, rotated, gap, size


def go(env, sid, pdb):
    if pdb:
        raise ValueError("the alert log belongs to the instance, not to a PDB")
    pos = int_arg("--pos", None, 0, 2 ** 53) if arg("--pos") is not None else None
    kb = int_arg("--kb", FIRST_KB, 1, MAX_KB)
    info = locate(env, sid)
    path, name = pick_file(info)
    lines, start, new_pos, rotated, gap, size = read_new(path, pos, kb)
    dropped = max(0, len(lines) - MAX_LINES)
    out = []
    for ln in lines[-MAX_LINES:]:
        t = mask(ln.rstrip("\r"))[:MAX_LINE_LEN]
        m = ERR_RE.search(t)
        pm = PDB_RE.match(t.strip())
        out.append({"t": t, "c": m.group(0) if m else None, "p": pm.group(1) if pm else None})
    import time
    return {"file": name, "path": path, "size": size, "pos": new_pos, "start": start, "rotated": rotated, "gap": gap or dropped > 0, "dropped": dropped, "role": info["role"],
            "status": info["status"], "dbname": info["dbname"], "age_s": int(max(0, time.time() - os.path.getmtime(path))), "lines": out}


if __name__ == "__main__":
    sys.exit(entry("tail_alert_log", go))
