"""_alertwatch.py — agent 1.30.0 (Batch 78): the agent watches each local database's alert log.

What it finds, per database, goes into that database's telemetry record (nothing new to authenticate, nothing to poll):
  * "alert_log": new ORA- / TNS- / UDE- / EXP- errors since the last pass, grouped per error code (count, first / last time,
    the first line, two lines of context), after the database's OWN ignore list (ORA_ERROR_IGNORE_LIST, the table the team's
    ORA-alert script already uses) — or, when this database cannot read its own (a mounted standby, no table), the list the hub
    sends (its Data Guard primary's). Ignored lines are only counted. The hub turns each group into an event alert (kind B).
  * "stop_hint": HOW the instance last went down, read from the same log: a clean SHUTDOWN (normal / immediate / transactional),
    a SHUTDOWN ABORT, a crash (instance terminated, often after ORA-00600 / ORA-07445), or a restart with nothing logged before it
    (a server reboot when the host booted after the last log line). The hub shows it on the "database down" alert and on the
    outage review ("clean shutdown — probably planned, please confirm" / "crash — unplanned").
  * "ora_ignore": the rules read from the database's own ignore table (every 10 min while open), so the hub can show them and hand
    them to the database's standbys.

How it reads: the same path rule and safety checks as the Alert log tab's live view (scripts/tail_alert_log.py: V$DIAG_INFO
'Diag Trace' + alert_<name>.log, never a caller-chosen file, symlinks may not leave the trace folder). The path is located with a
local `sqlplus / as sysdba` while the instance runs and REMEMBERED, so the log is still read while the database is down — that is
when the shutdown lines matter. The read position is kept in <agent>/alertwatch_state.json (0600; no secrets in it). A new
database starts at the END of its log (no flood of old errors). A smaller file / a new inode means the log was rotated: the new
file is read from its start. At most 512 KB per pass; beyond that the oldest part is skipped and the record says so.

Delivery: groups wait in the state file until the hub accepted the push that carried them (ack()); a hub outage delays them, it
does not lose them. At most 120 groups wait per database (same code merged). Credential-looking text is masked (_syssql.mask).
"""
import calendar
import json
import os
import re
import sys
import time

from _agent_base import AGENT_HOME, SCRIPTS_DIR, log, _sec  # noqa: F401

STATE_FILE = os.path.join(AGENT_HOME, "alertwatch_state.json")
EVERY_S = 60                 # one pass per database per minute (the DB loop runs more often)
LOCATE_EVERY_S = 600         # re-check the log's path every 10 min while the instance runs
RULES_EVERY_S = 600          # re-read the database's own ignore list every 10 min
MAX_READ = 512 * 1024
MAX_GROUPS = 40              # per pass
MAX_PENDING = 120            # per database, waiting for the hub
LINE_MAX = 300
CTX_LINES = 2

ERR_RE = re.compile(r"(?:ORA|UDE|TNS|EXP)-[0-9]+")                    # the same family as the Alert log tab (tail_alert_log.ERR_RE)
PDB_RE = re.compile(r"^([A-Za-z0-9_$]+)\([0-9]+\):")
ISO_TS = re.compile(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?\s*$")
OLD_TS = re.compile(r"^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) +(\d{1,2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})\s*$")
MONTHS = {m: i + 1 for i, m in enumerate("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split())}
SHUT_RE = re.compile(r"Shutting down (?:ORACLE )?instance \((normal|immediate|transactional|abort)\)", re.I)
DONE_RE = re.compile(r"Instance shutdown complete", re.I)
TERM_RE = re.compile(r"Instance terminated by [A-Za-z0-9_]+|terminating the instance due to [^,;]{0,80}|Instance termination failed", re.I)
START_RE = re.compile(r"Starting ORACLE instance", re.I)
FATAL_RE = re.compile(r"ORA-(00600|07445|04031|00470|00471|00472|00474|00494|27102)\b")

_STATE = None


# ---------------------------------------------------------------------------------------------------------------- pure helpers
def ts_of(line):
    """Epoch seconds of an alert-log timestamp line, else None. ISO lines carry their offset; the old format is host-local time."""
    s = line.strip()
    m = ISO_TS.match(s)
    if m:
        y, mo, d, h, mi, se, off = m.groups()
        t = calendar.timegm((int(y), int(mo), int(d), int(h), int(mi), int(se), 0, 0, 0))
        if off and off != "Z":
            sign = 1 if off[0] == "+" else -1
            hh, mm = int(off[1:3]), int(off[-2:])
            t -= sign * (hh * 3600 + mm * 60)
        elif not off:
            t = time.mktime((int(y), int(mo), int(d), int(h), int(mi), int(se), 0, 0, -1))
        return t
    m = OLD_TS.match(s)
    if m:
        mon, d, h, mi, se, y = m.groups()
        return time.mktime((int(y), MONTHS[mon], int(d), int(h), int(mi), int(se), 0, 0, -1))
    return None


def iso(t):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t)) if t else None


def _mask(text):
    try:
        if SCRIPTS_DIR not in sys.path:
            sys.path.insert(0, SCRIPTS_DIR)
        import _syssql
        return _syssql.mask(text)
    except Exception:
        return re.sub(r"(?i)(identified\s+by\s+)\S+", r"\1***", text)


def matcher(rules, role):
    """The ORA-alert script's rule, the same as the Alert log tab (web AlertLogTab.alertIgnoreMatcher): a line is ignored when an
    ACTIVE code is followed by a non-digit or the line end; COMMON applies everywhere, PRIMARY / STANDBY by the database's role;
    codes are literal text. -> fn(line) -> the matching rule's code, or None."""
    rl = "STANDBY" if "STANDBY" in str(role or "").upper() else "PRIMARY"
    act = [r for r in (rules or []) if r.get("enabled") and r.get("code") and str(r.get("role", "")).upper() in ("COMMON", rl)]
    if not act:
        return lambda line: None
    codes = sorted({str(r["code"]) for r in act}, key=len, reverse=True)
    rx = re.compile("(" + "|".join(re.escape(c) for c in codes) + ")([^0-9]|$)")

    def m(line):
        x = rx.search(line)
        return x.group(1) if x else None
    return m


def scan(lines, wst, is_ignored, now=None):
    """Read complete alert-log lines (oldest first) into error groups and shutdown facts. `wst` is this database's watch state
    (updated in place: last log time, last start, the open stop record). -> (groups {code: g}, ignored {code: n}, hint_changed)."""
    now = now or time.time()
    groups, ignored, changed = {}, {}, False
    cur_ts = wst.get("last_ts")
    prev_ts = wst.get("prev_ts")            # the timestamp before the current one (the last activity before a start)
    stop = wst.get("stop_open")            # the stop being written right now (not yet followed by a start)
    recent_fatal = None
    n = len(lines)
    for i, raw in enumerate(lines):
        line = raw.rstrip("\r")
        t = ts_of(line)
        if t is not None:
            prev_ts, cur_ts = cur_ts, t
            continue
        if not line.strip():
            continue
        # ---- how did it stop? -----------------------------------------------------------------------------------------
        sm = SHUT_RE.search(line)
        if sm:
            mode = sm.group(1).lower()
            stop = {"kind": "abort" if mode == "abort" else "clean", "mode": mode, "at": iso(cur_ts), "complete": False,
                    "evidence": _mask(line.strip())[:LINE_MAX]}
        elif DONE_RE.search(line) and stop and stop.get("kind") == "clean":
            stop["complete"] = True
        elif TERM_RE.search(line):
            if not stop or stop.get("kind") not in ("abort",):
                ev = _mask(line.strip())[:LINE_MAX]
                stop = {"kind": "crash", "mode": None, "at": iso(cur_ts), "complete": False,
                        "evidence": (recent_fatal + " → " + ev)[:LINE_MAX] if recent_fatal else ev}
        elif START_RE.search(line):
            if stop:
                wst["stop"] = dict(stop, started=iso(cur_ts))
            else:
                # restarted with no shutdown or termination logged before it: the host went away (reboot / power) or the log was cut
                boot = _boot_time()
                before = prev_ts
                kind = "reboot" if (boot and before and boot > before) else "unknown"
                wst["stop"] = {"kind": kind, "mode": None, "at": iso(before), "complete": False, "started": iso(cur_ts),
                               "evidence": ("the server restarted (boot %s) without a shutdown in the alert log" % iso(boot)) if kind == "reboot"
                               else "no shutdown or termination recorded in the alert log before this start"}
            stop, changed = None, True
            wst["last_start"] = iso(cur_ts)
        fm = FATAL_RE.search(line)
        if fm:
            recent_fatal = "ORA-" + fm.group(1)
        # ---- errors -------------------------------------------------------------------------------------------------------
        em = ERR_RE.search(line)
        if not em:
            continue
        code = em.group(0)
        hit = is_ignored(line)
        if hit:
            ignored[hit] = ignored.get(hit, 0) + 1
            continue
        g = groups.get(code)
        if g is None:
            if len(groups) >= MAX_GROUPS:
                ignored["(over %d codes in one pass)" % MAX_GROUPS] = ignored.get("(over %d codes in one pass)" % MAX_GROUPS, 0) + 1
                continue
            ctx = [l.rstrip("\r").strip() for l in lines[i + 1:i + 1 + CTX_LINES] if l.strip() and ts_of(l) is None]
            pm = PDB_RE.match(line.strip())
            g = groups[code] = {"code": code, "n": 0, "first": iso(cur_ts), "last": iso(cur_ts), "line": _mask(line.strip())[:LINE_MAX],
                                "context": _mask(" | ".join(ctx))[:LINE_MAX] or None, "pdb": pm.group(1) if pm else None}
        g["n"] += 1
        g["last"] = iso(cur_ts) or g["last"]
    wst["last_ts"], wst["prev_ts"] = cur_ts, prev_ts
    if stop != wst.get("stop_open"):
        changed = True
    wst["stop_open"] = stop
    return groups, ignored, changed


def merge_pending(pending, groups):
    """Add this pass's groups to what still waits for the hub (same code merged), keeping at most MAX_PENDING codes."""
    by = {g["code"]: g for g in pending}
    for g in groups.values():
        p = by.get(g["code"])
        if p:
            p["n"] += g["n"]
            p["last"] = g["last"] or p["last"]
        else:
            by[g["code"]] = dict(g)
    out = list(by.values())
    return out[-MAX_PENDING:]


def hint_of(wst):
    """The stop to report: the one being written now (database still down) or the last completed one."""
    return wst.get("stop_open") or wst.get("stop")


def _boot_time():
    try:
        with open("/proc/stat") as f:
            for ln in f:
                if ln.startswith("btime "):
                    return int(ln.split()[1])
    except Exception:
        return None
    return None


# ------------------------------------------------------------------------------------------------------------------ file reading
def read_from(path, pos, ino):
    """-> (lines, new_pos, new_ino, note). Complete lines only; rotation (new inode / smaller file) restarts at 0."""
    st = os.stat(path)
    note = None
    if pos is None or ino is None:
        return [], st.st_size, st.st_ino, "watching from now"
    if st.st_ino != ino or st.st_size < pos:
        pos, note = 0, "the alert log was rotated; reading the new file"
    start = pos
    if st.st_size - start > MAX_READ:
        start, note = st.st_size - MAX_READ, "more than 512 KB written since the last pass; the oldest part was skipped"
    with open(path, "rb") as f:
        mid = False
        if start > pos:
            f.seek(start - 1)
            mid = f.read(1) != b"\n"
        f.seek(start)
        data = f.read(st.st_size - start)
    cut = data.rfind(b"\n")
    if cut < 0:
        return [], start, st.st_ino, note
    text = data[:cut + 1].decode("utf-8", "replace")
    lines = text.split("\n")[:-1]
    if mid and lines:
        lines = lines[1:]
    return lines, start + cut + 1, st.st_ino, note


def _locate(sid):
    """(path, name) of the alert log, by the Alert log tab's own rule (scripts/tail_alert_log.py). Needs the instance running."""
    if SCRIPTS_DIR not in sys.path:
        sys.path.insert(0, SCRIPTS_DIR)
    import _orasys
    import tail_alert_log
    env, _src = _orasys.load_env(sid)
    info = tail_alert_log.locate(env, sid)
    return tail_alert_log.pick_file(info)


def _own_rules(sid, owner, table):
    """The rules in this database's own ignore table (local sysdba; the database must be open). -> list or raises."""
    if SCRIPTS_DIR not in sys.path:
        sys.path.insert(0, SCRIPTS_DIR)
    import _orasys
    import _syssql
    env, _src = _orasys.load_env(sid)
    have = _syssql.sql_run(env, sid, "SELECT %s FROM dba_tab_columns WHERE owner = '%s' AND table_name = '%s';"
                           % (_syssql.row("C", "column_name"), owner, table), timeout=40)
    _syssql.need_instance(have)
    cols = {r[0] for r in _syssql.parse(have)[0].get("C", [])}
    if not {"ERROR_CODE", "DB_ROLE", "ENABLE"} <= cols:
        raise ValueError("%s.%s lacks ERROR_CODE / DB_ROLE / ENABLE" % (owner, table))
    out = _syssql.sql_run(env, sid, "SELECT %s FROM %s.%s ORDER BY DB_ROLE, ERROR_CODE;" % (
        _syssql.row("X", "SRNO" if "SRNO" in cols else "NULL", "ERROR_CODE", "DB_ROLE", "ENABLE",
                    "SUBSTR(%s,1,200)" % ("ERROR_INFO" if "ERROR_INFO" in cols else "NULL")), owner, table), timeout=40)
    _syssql.need_instance(out)
    return [{"srno": _syssql.num(r[0]), "code": r[1], "role": r[2], "enabled": r[3] == "Y", "info": None if r[4] in ("", " ") else r[4]}
            for r in _syssql.parse(out)[0].get("X", [])][:500]


# ------------------------------------------------------------------------------------------------------------------- state file
def _load():
    global _STATE
    if _STATE is None:
        try:
            with open(STATE_FILE) as f:
                _STATE = json.load(f)
            if not isinstance(_STATE, dict):
                _STATE = {}
        except Exception:
            _STATE = {}
    return _STATE


def _save():
    try:
        _sec().write_atomic(STATE_FILE, _STATE or {})
    except Exception as e:
        log("alert-log watch: state not saved: %s" % e)


# --------------------------------------------------------------------------------------------------------- the agent's entry
_SIDS = {}


def _sid_for(did, t):
    """The instance SID of a target: the registry's, else derived from its connect string and this host's oratab (resolve_sid)."""
    if t.get("sid"):
        return t["sid"]
    if did in _SIDS:
        return _SIDS[did]
    try:
        from _agent_db import load_db_credential, resolve_sid
        dsn = t.get("dsn") or (load_db_credential() or {}).get("connect_string")
        sid, _how = resolve_sid(None, dsn)
    except Exception:
        sid = None
    _SIDS[did] = sid
    return sid


IDENT = re.compile(r"^[A-Z][A-Z0-9_$#]{0,127}$")


def annotate(records, targets, now=None):
    """Called by the DB loop after collect_all_db(): add alert_log / stop_hint / ora_ignore to the records of the databases this
    host can watch. Returns the SIDs whose waiting groups went out with this push (pass them to ack() when the hub said 200)."""
    now = now or time.time()
    st = _load()
    sent = []
    by_id = {int(t["id"]): t for t in (targets or []) if t.get("id") is not None}
    dirty = False
    for rec in records or []:
        try:
            did = int(rec.get("database_id"))
        except Exception:
            continue
        t = by_id.get(did) or {}
        if rec.get("container") == "PDB" or t.get("atp"):
            continue                                    # the alert log belongs to the instance: watched on the CDB / non-CDB record
        sid = _sid_for(did, t)
        if not sid:
            continue
        w = st.setdefault(sid, {})
        if w.get("did") not in (None, did):
            if rec.get("container") not in ("CDB", "NONCDB"):
                continue                               # another database of this SID owns the log (e.g. a PDB registered on its own)
        if rec.get("container") in ("CDB", "NONCDB"):
            w["did"] = did
        elif w.get("did") is None:
            continue                                   # never seen this database up: cannot tell whose log it is yet
        out = {"watching": False}
        running = str(rec.get("instance_status") or "").upper() in ("OPEN", "MOUNTED", "STARTED")
        try:
            if running and (not w.get("path") or now - (w.get("located_at") or 0) > LOCATE_EVERY_S):
                path, name = _locate(sid)
                if path != w.get("path"):
                    w["pos"], w["ino"] = None, None
                w.update({"path": path, "file": name, "located_at": now})
                dirty = True
            if w.get("path") and now - (w.get("pass_at") or 0) >= EVERY_S:
                w["pass_at"] = now
                ign = t.get("ignore") or {}
                own_ok = running and str(rec.get("open_mode") or "").upper().startswith("READ") and IDENT.match(ign.get("owner") or "") and IDENT.match(ign.get("table") or "")
                if own_ok and now - (w.get("rules_at") or 0) > RULES_EVERY_S:
                    try:
                        w["rules"], w["rules_from"], w["rules_err"] = _own_rules(sid, ign["owner"], ign["table"]), "own:%s.%s" % (ign["owner"], ign["table"]), None
                        rec["ora_ignore"] = {"owner": ign["owner"], "table": ign["table"], "rules": w["rules"]}
                    except Exception as e:
                        w["rules_err"] = str(e).splitlines()[0][:200] if str(e) else "could not read the ignore list"
                        rec["ora_ignore"] = {"owner": ign["owner"], "table": ign["table"], "error": w["rules_err"]}
                    w["rules_at"] = now
                rules, src = w.get("rules"), w.get("rules_from")
                if not (src or "").startswith("own:") and isinstance(t.get("ignore_rules"), list):
                    rules, src = t["ignore_rules"], "hub:" + str(t.get("ignore_from") or "primary")[:80]   # the hub's copy (e.g. the primary's)
                lines, pos, ino, note = read_from(w["path"], w.get("pos"), w.get("ino"))
                groups, ignored, _chg = scan(lines, w, matcher(rules, rec.get("role")), now)
                w["pos"], w["ino"] = pos, ino
                w["pending"] = merge_pending(w.get("pending") or [], groups)
                ig = w.get("ignored") or {}
                for k, v in ignored.items():
                    ig[k] = ig.get(k, 0) + v
                w["ignored"], w["note"] = ig, note or w.get("note")
                dirty = True
            out = {"watching": bool(w.get("path")), "file": w.get("file"), "rules_from": w.get("rules_from") if (w.get("rules_from") or "").startswith("own:")
                   else ("hub:" + str(t.get("ignore_from") or "primary")[:80] if isinstance(t.get("ignore_rules"), list) else "none"),
                   "rules_error": w.get("rules_err"), "note": w.get("note")}
        except Exception as e:
            out = {"watching": False, "error": (str(e).splitlines() or ["alert log not readable"])[0][:200]}
        if w.get("pending"):
            out["events"] = list(w["pending"])
            sent.append(sid)
        if w.get("ignored"):
            out["ignored"] = dict(w["ignored"])
            if sid not in sent:
                sent.append(sid)
        rec["alert_log"] = out
        h = hint_of(w)
        if h:
            rec["stop_hint"] = h
    if dirty:
        _save()
    return sent


def ack(sids):
    """The hub accepted the push: drop what it carried (waiting groups, ignored counts, the one-off note)."""
    st = _load()
    for sid in sids or []:
        w = st.get(sid)
        if w:
            w["pending"], w["ignored"], w["note"] = [], {}, None
    if sids:
        _save()
