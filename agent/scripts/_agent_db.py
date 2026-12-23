"""_agent_db.py — moved VERBATIM from dbops_agent.py (code reform D4c, agent 1.25.0). dbops_agent.py imports these names back
(the same objects), so the agent behaves exactly as before. Edit the code HERE, not in dbops_agent.py.
The database collector: credentials, connect / classify, the SYSDBA probes, the per-database record.
"""
import argparse
import os
import shutil
import socket
import sys
import time
import json
import re
import urllib.request
import urllib.error
import subprocess
import threading
import urllib.parse

from _agent_base import DB_CRED_FILE, DB_CREDS_DIR, DB_IDS_FILE, SCRIPTS_DIR, _q, _sec, log  # noqa: F401  (the names the moved code uses)




# ===========================================================================
# Phase 2 — DB-level telemetry (local database only)
# ===========================================================================
def load_db_credential():
    """Read the LOCAL DB monitoring credential (separate from the hub credential).
    Returns a dict {user, password, connect_string} or None if the file is missing
    or unreadable. Read once at startup; the value never leaves this process."""
    if not os.path.exists(DB_CRED_FILE):
        return None
    try:
        cfg = _sec().read_json(DB_CRED_FILE)            # 1.21.0: refused (None) when it cannot be made private
        if not cfg.get("user") or not cfg.get("password"):
            return None
        return cfg
    except Exception as e:
        log("db credential file not used: %s" % e)
        return None


def load_expected_db_ids():
    """Return the list of REG_DATABASES ids expected on this host (from the
    install-time config). Empty list => pure-OS box, never connect to a DB."""
    if not os.path.exists(DB_IDS_FILE):
        return []
    try:
        with open(DB_IDS_FILE) as f:
            txt = f.read().strip()
        if not txt or txt == "0":
            return []
        return [int(x) for x in txt.replace(",", " ").split()]
    except Exception as e:
        log("db ids file unreadable: %s" % e)
        return []


def _r1(v):
    return None if v is None else round(v, 1)


def _per_db_ro(sid):
    """(user, password, connect_string|None) from db_creds/<SID>.json, or None -> use the per-box credential."""
    if not sid:
        return None
    try:
        d = _sec().read_json(os.path.join(DB_CREDS_DIR, sid + ".json"))   # 1.21.0: owner + 0600 (and db_creds/ 0700)
        ro = d.get("ro")
        if ro and ro.get("user") and ro.get("password"):
            return ro["user"], ro["password"], d.get("connect_string")
    except Exception:
        pass
    return None


def _local_dsn_ok(dsn):
    """A registry-supplied connect string is only honoured for THIS host (never ship the monitoring
    password to another machine because of a registry edit)."""
    import re
    import socket
    m = re.fullmatch(r"([A-Za-z0-9_.\-]+):(\d{1,5})/([A-Za-z0-9_.$#\-]+)", dsn or "")
    if not m:
        return False
    local = {"localhost", "127.0.0.1", socket.gethostname().lower(), socket.getfqdn().lower()}
    try:
        local.add(socket.gethostbyname(socket.gethostname()))
    except Exception:
        pass
    try:                                   # the per-box credential's connect string always points at THIS machine
        cs = (load_db_credential() or {}).get("connect_string", "")
        local.add(re.match(r"^([^:/]+)", cs).group(1).lower())
    except Exception:
        pass
    return m.group(1).lower() in local


def _pmon_running(sid):
    """True/False if an `ora_pmon_<SID>` process exists on this host (cheap /proc scan, no subprocess);
    None when we cannot tell (no SID, or /proc unreadable). Used to tell 'instance down' from 'listener down'."""
    if not sid:
        return None
    want = ("ora_pmon_" + sid).lower()
    try:
        for pid in os.listdir("/proc"):
            if not pid.isdigit():
                continue
            try:
                with open("/proc/%s/cmdline" % pid, "rb") as f:
                    cmd = f.read().replace(b"\0", b" ").decode(errors="replace").strip().lower()
            except Exception:
                continue
            if cmd == want or cmd.endswith("/" + want):
                return True
        return False
    except Exception:
        return None


def classify_connect_error(err, sid=None):
    """Turn a failed monitoring connect into a DB state the dashboard can show.
    Returns (instance_status, listener_status, db_status, human_reason). Never raises."""
    msg = str(err or "")
    first = (msg.strip().splitlines() or [""])[0][:300]
    pmon = _pmon_running(sid)
    if any(c in msg for c in ("ORA-01034", "ORA-27101")):
        return "DOWN", "UNKNOWN", "CRIT", "Instance is not running (%s)" % first
    if "ORA-01033" in msg or "ORA-01089" in msg:
        return "STARTING", "UNKNOWN", "WARN", "Instance is starting up or shutting down (%s)" % first
    if any(c in msg for c in ("ORA-01017", "ORA-28000", "ORA-28001", "ORA-28002")):
        return "UNKNOWN", "OK", "WARN", "Monitoring account cannot log in — password wrong, locked or expired (%s)" % first
    refused = "ORA-12541" in msg or "Connection refused" in msg or "DPY-6005" in msg
    if refused:
        if pmon is False:
            return "DOWN", "DOWN", "CRIT", "Instance process is not running and the listener is not answering"
        return "UNREACHABLE", "DOWN", "CRIT", "Listener is not answering (%s)" % first
    if any(c in msg for c in ("ORA-12514", "ORA-12505", "ORA-12528")):
        if pmon is False:
            return "DOWN", "OK", "CRIT", "Instance process is not running (listener is up, service not registered)"
        return "UNREACHABLE", "OK", "CRIT", "Listener does not know the service — instance is down, mounting, or not registered (%s)" % first
    if pmon is False:
        return "DOWN", "UNKNOWN", "CRIT", "Instance process is not running (%s)" % first
    return "UNREACHABLE", "UNKNOWN", "CRIT", first or "connect failed"



# ---- PDB inventory via the LOCAL sysdba (bequeath) path ---------------------------------------------------
# On Oracle 26ai a non-SYS user (even the common monitoring user) sees ZERO rows in V$PDBS / CDB_PDBS, so the
# monitoring connection cannot discover pluggable databases. The agent runs as the `oracle` OS user and
# `sqlplus / as sysdba` can always see them — that is the ONE discovery source for PDBs. Everything downstream
# (tree, counts, headers, PDBs tab, alerts) is fed from this single list. Cached briefly: it spawns sqlplus.
_PDB_CACHE = {}
PDB_TTL_S = 40

def sysdba_pdb_inventory(sid, force=False):
    """-> (list_of_pdb_dicts | None, note). None means 'could not read' (caller keeps the previous knowledge)."""
    now = time.time()
    c = _PDB_CACHE.get(sid)
    if c and not force and now - c[0] < PDB_TTL_S:
        return c[1], c[2]
    try:
        if SCRIPTS_DIR not in sys.path:
            sys.path.insert(0, SCRIPTS_DIR)
        import _orasys
        env, _src = _orasys.load_env(sid)
        # R10: guard the bequeath — read v$instance.name in the same call and reject if the connection
        # resolved to a DIFFERENT instance (oratab miss / ORACLE_SID fallback / wrong env). Without this,
        # the box's primary SID's PDBs were silently stamped onto the requested db_id.
        out = _orasys.run_sqlplus(env, _orasys.PRELUDE + _q("sysdba_pdb_inventory") + "\nEXIT\n", timeout=40)
        if "ORA-00904" in out:       # release without RECOVERY_STATUS
            out = _orasys.run_sqlplus(env, _orasys.PRELUDE + _q("sysdba_pdb_inventory_no_recovery") + "\nEXIT\n", timeout=40)
        inst_name = None
        for _ln in out.splitlines():
            if _ln.startswith("@@I|"):
                inst_name = _ln[4:].strip(); break
        if inst_name and inst_name.lower() != sid.lower():
            note = "instance guard: connected to %s, not %s — PDBs not trusted" % (inst_name, sid)
            _PDB_CACHE[sid] = (time.time(), None, note)
            return None, note
        pdbs = []
        for ln in out.splitlines():
            if not ln.startswith("@@P|"):
                continue
            f = ln.split("|")
            if len(f) < 7:
                continue
            try:
                size = float(f[6]) if f[6].strip() else None
            except ValueError:
                size = None
            pdbs.append({"name": f[1].strip(), "con_id": int(f[2]), "open_mode": f[3].strip(), "restricted": f[4].strip(),
                         "open_since": f[5].strip() or None, "size_gb": size,
                         "recovery_status": (f[7].strip() if len(f) > 7 and f[7].strip() else None),
                         "is_seed": f[1].strip() == "PDB$SEED"})
        if not pdbs and re.search(r"ORA-\d{5}", out):
            note = "sysdba PDB read failed: " + re.search(r"(ORA-\d{5}[^\n]*)", out).group(1)[:140]
            _PDB_CACHE[sid] = (now, None, note)
            return None, note
        _PDB_CACHE[sid] = (now, pdbs, None)
        return pdbs, None
    except Exception as e:
        note = "sysdba PDB read unavailable: %s" % (str(e).splitlines() or [""])[0][:140]
        _PDB_CACHE[sid] = (now, None, note)
        return None, note


# ---- 26c: a MOUNTED physical standby is a healthy, expected state — not a failed connect --------------------------------
# The monitoring account cannot log in to a database that is only MOUNTED (ORA-12528 / ORA-01033), which used to paint a recovering standby
# CRIT/UNREACHABLE. The local sysdba (bequeath) CAN read the fixed views, so when the normal connect fails we ask THAT before classifying.
# Only PHYSICAL STANDBY + MOUNTED is treated as healthy; any other role/state keeps the existing classification (a mounted PRIMARY is not "fine").
def sysdba_standby_probe(sid):
    """-> dict(instance_status, role, open_mode, startup_time, uptime_h, db_unique_name, host_name, log_mode, version) | None. Never raises."""
    if not sid:
        return None
    try:
        if SCRIPTS_DIR not in sys.path:
            sys.path.insert(0, SCRIPTS_DIR)
        import _orasys
        env, _src = _orasys.load_env(sid)
        out = _orasys.run_sqlplus(env, _orasys.PRELUDE + _q("sysdba_standby_probe") + "\nEXIT\n", timeout=30)
        for ln in out.splitlines():
            if ln.startswith("@@S|"):
                f = (ln.split("|") + [""] * 11)[1:11]
                if f[0].strip().lower() != str(sid).lower():           # same guard as the PDB inventory: never trust a different instance
                    return None
                return {"instance_status": f[1].strip(), "role": f[2].strip(), "open_mode": f[3].strip(), "startup_time": f[4].strip() or None,
                        "uptime_h": int(f[5]) if f[5].strip().isdigit() else None, "db_unique_name": f[6].strip() or None,
                        "host_name": f[7].strip() or None, "log_mode": f[8].strip() or None, "version": f[9].strip() or None}
    except Exception:
        return None
    return None


def mounted_standby_record(did, probe, connect_error):
    """The uniform record for a physical standby that is MOUNTED (recovering): OK, with a note saying why the dashboard has only fixed-view data."""
    why = ("Standby MOUNTED (recovering): the monitoring account cannot log in to a mounted database, so facts are read locally from the fixed views. "
           "Normal and expected for a physical standby — do NOT open it read-write.")
    return {"database_id": did, "status": "OK", "instance_status": probe["instance_status"], "open_mode": probe["open_mode"], "listener_status": "UNKNOWN",
            "uptime": _fmt_uptime(probe["uptime_h"]) if probe.get("uptime_h") is not None else None, "startup_time": probe.get("startup_time"),
            "role": probe["role"], "db_unique_name": probe.get("db_unique_name"), "host_name": probe.get("host_name"), "log_mode": probe.get("log_mode"),
            "version": probe.get("version"), "dg_configured": True, "standby_mounted": True, "tablespaces": [], "pdbs": None, "notes": [why]}


# ---- Batch 78 (agent 1.30.0): block corruption the database knows about (V$DATABASE_BLOCK_CORRUPTION). Read at most every 10 min per
#      database: with the monitoring account when it has the grant, else by the local SYSDBA (collect_db). None = not known (never "0").
_CORR_CACHE = {}
CORR_EVERY_S = 600


def _corruption_ro(cur, did):
    """-> (dict | None, needs_sysdba). From the cache when fresh."""
    c = _CORR_CACHE.get(did)
    if c and time.time() - c[0] < CORR_EVERY_S:
        return c[1], False
    try:
        r = cur.execute(_q("db_block_corruption")).fetchone()
        v = {"ranges": int(r[0] or 0), "blocks": int(r[1] or 0), "files": int(r[2] or 0), "nologging_blocks": int(r[3] or 0), "via": "monitoring account"}
        _CORR_CACHE[did] = (time.time(), v)
        return v, False
    except Exception as e:
        return None, "ORA-00942" in str(e) or "ORA-01031" in str(e)


def sysdba_corruption(did, sid):
    """The same facts through `sqlplus / as sysdba` (no grant needed, works MOUNTED). Instance-guarded like the PDB read. Never raises."""
    c = _CORR_CACHE.get(did)
    if c and time.time() - c[0] < CORR_EVERY_S:
        return c[1]
    v = None
    try:
        if SCRIPTS_DIR not in sys.path:
            sys.path.insert(0, SCRIPTS_DIR)
        import _orasys
        env, _src = _orasys.load_env(sid)
        out = _orasys.run_sqlplus(env, _orasys.PRELUDE + _q("sysdba_block_corruption") + "\nEXIT\n", timeout=40)
        inst = next((ln[4:].strip() for ln in out.splitlines() if ln.startswith("@@I|")), None)
        if inst and inst.lower() == str(sid).lower():
            for ln in out.splitlines():
                if ln.startswith("@@B|"):
                    f = (ln[4:].split("|") + ["0"] * 4)[:4]
                    v = {"ranges": int(f[0] or 0), "blocks": int(f[1] or 0), "files": int(f[2] or 0), "nologging_blocks": int(f[3] or 0), "via": "local sysdba"}
    except Exception:
        v = None
    _CORR_CACHE[did] = (time.time(), v)
    return v


def _fmt_uptime(hours):
    h = int(hours or 0)
    return "%dd %dh" % (h // 24, h % 24)


_ACCT_LAST = {}          # database id -> time the DBOps accounts were last reported (hourly is enough: expiry moves in days)


def _dbops_accounts(cur, did, me):
    """1.21.0: state of every DBOps account in this database (new MON/OPS and legacy RO/WR names, fixed list from
    _accounts.py): status, profile, created, password expiry, lock date. No secrets. Reported at most hourly per
    database; None = not due this cycle (the hub then keeps the last report). A failed read returns None too."""
    now = time.time()
    if now - _ACCT_LAST.get(did, 0) < 3600:
        return None
    try:
        if SCRIPTS_DIR not in sys.path:
            sys.path.insert(0, SCRIPTS_DIR)
        import _accounts
        names = ",".join("'%s'" % n for n in _accounts.ALL_USERS)        # fixed constants, never input
        rows = cur.execute(
            "SELECT username, account_status, profile, TO_CHAR(created, 'YYYY-MM-DD HH24:MI:SS'), "
            "TO_CHAR(expiry_date, 'YYYY-MM-DD HH24:MI:SS'), TO_CHAR(lock_date, 'YYYY-MM-DD HH24:MI:SS') "
            "FROM dba_users WHERE username IN (%s) ORDER BY username" % names).fetchall()
    except Exception as e:
        log("database id %s: DBOps account check skipped: %s" % (did, (str(e).splitlines() or [""])[0][:160]))
        return None
    _ACCT_LAST[did] = now
    out = []
    for r in rows:
        kind, legacy = _accounts.kind_of(r[0])
        out.append({"username": r[0], "account_status": r[1], "profile": r[2], "created": r[3], "expiry_date": r[4],
                    "lock_date": r[5], "kind": kind, "legacy": legacy, "in_use": (me or "").upper() == r[0]})
    return out


def _annotate_accounts(accounts, sid):
    """1.22.0: mark the accounts this server's db_creds/<SID>.json holds as in use (MON and OPS), with the time their
    password was last set by DBOps (set_at; no secrets). The hub derives the next rotation date from it."""
    if not accounts or not sid:
        return accounts
    try:
        doc = _sec().read_json(os.path.join(DB_CREDS_DIR, sid + ".json"))
    except Exception:
        return accounts
    held = {}
    for k in ("ro", "wr"):
        slot = doc.get(k) or {}
        if slot.get("user"):
            held[str(slot["user"]).upper()] = slot.get("set_at")
    for a in accounts:
        u = str(a.get("username") or "").upper()
        if u in held:
            a["in_use"] = True
            a["pw_set_at"] = held[u]
    return accounts


def _collect_one(conn, did):
    """Collect identity + instance status + CDB/PDB inventory + per-tablespace metrics from ONE open
    connection for REG_DATABASES id `did`. Read-only (monitoring account). Closes the connection.
    Every optional block (PDBs, sizes, free space) degrades on its own: a missing grant never loses the
    whole record, it just leaves that field null (and is reported in `notes`)."""
    notes = []
    try:
        cur = conn.cursor()

        def one(sql, default=None):
            try:
                return cur.execute(sql).fetchone()
            except Exception as e:
                notes.append("%s: %s" % (sql.split(" from ")[-1].split()[0], str(e).splitlines()[0][:120]))
                return default

        # 26c: is Data Guard configured here? (standby role, or an active STANDBY destination). None = cannot tell (no grant) -> the UI keeps the tab.
        dg_configured = None
        try:
            _r = cur.execute(_q("db_dataguard_probe")).fetchone()
            dg_configured = bool(_r and (int(_r[0] or 0) > 0 or "STANDBY" in str(_r[1] or "").upper()))
        except Exception:
            dg_configured = None

        # --- identity / state (V$DATABASE + V$INSTANCE are always granted) ---
        vdb = cur.execute(_q("db_identity")).fetchone()
        inst = cur.execute(_q("db_instance")).fetchone()
        try:
            ver = cur.execute(_q("db_version_full")).fetchone()
            version = (ver[0] if ver and ver[0] else inst[3])
        except Exception:
            version = inst[3]
        instance_status = inst[0] if inst else "UNKNOWN"
        open_mode = vdb[1] if vdb else "UNKNOWN"
        cdb_arch = bool(vdb and str(vdb[4]).upper() == "YES")
        cr = one(_q("db_container_id"))
        try:
            con_id = int(cr[0]) if cr and cr[0] is not None else 0
        except (TypeError, ValueError):
            con_id = 0
        # NONCDB: plain database.  CDB: connected to CDB$ROOT.  PDB: connected to a pluggable database (its own facts only).
        container = "NONCDB" if not cdb_arch else ("CDB" if con_id in (0, 1) else "PDB")
        is_cdb = container == "CDB"

        # --- total size: datafiles + tempfiles + online redo (CDB-wide when V$ views are visible) ---
        size_gb = None
        r = one(_q("db_total_size"))
        if r and r[0] is not None:
            size_gb = round(float(r[0]) / 1024 / 1024 / 1024, 2)

        # --- container kind: the PDB list is NOT read here. On 26ai the monitoring user is blind to V$PDBS, and a
        #     second (RO) feed for the same fact would disagree with the sysdba one. collect_db() owns it (CDB branch).
        pdbs = []

        # --- tablespaces: REAL fullness = (allocated - free) / max-extendable, from DBA_FREE_SPACE ---
        # per file the ceiling is MAXBYTES when autoextensible else BYTES; used = allocated - free.
        # 1.23.0 (D4a, B5): ONE definition of these facts, shared with the Tablespaces tab: scripts/sql/tablespace_usage.sql
        # (every tablespace with its CONTENTS; the collector keeps PERMANENT, as before).
        ts_rows = []
        mode = "skipped"
        try:
            if SCRIPTS_DIR not in sys.path:
                sys.path.insert(0, SCRIPTS_DIR)
            import _sql
            ts_sql, ts_sql_df = _sql.load("tablespace_usage"), _sql.load("tablespace_usage_datafile_only")
        except Exception as e:     # an agent package without scripts/sql: report it, never guess
            ts_sql = None
            notes.append("tablespace SQL not found (scripts/sql — update the agent): %s" % str(e).splitlines()[0][:100])
        if ts_sql is None:
            pass
        elif not str(open_mode or "").upper().startswith("READ"):
            notes.append("database is %s — tablespace data not readable" % (open_mode or instance_status))
        else:
          try:
            ts_rows = [r for r in cur.execute(ts_sql).fetchall() if r[1] == "PERMANENT"]
            mode = "free_space"
          except Exception as e:
            notes.append("DBA_FREE_SPACE not readable (grant SELECT ON SYS.DBA_FREE_SPACE): %s" % str(e).splitlines()[0][:100])
            mode = "datafile_only"
            ts_rows = [r for r in cur.execute(ts_sql_df).fetchall() if r[1] == "PERMANENT"]

        tablespaces, worst = [], 0.0
        for (tname, _contents, _status, alloc_b, free_b, max_b, n_yes, n_all) in ts_rows:
            alloc_b, free_b, max_b = float(alloc_b or 0), float(free_b or 0), float(max_b or 0)
            used_b = max(alloc_b - free_b, 0.0)
            ceiling = max_b if max_b > 0 else alloc_b
            upct = round(used_b / ceiling * 100, 1) if ceiling > 0 else None
            if mode != "free_space":
                upct = None          # without free-space data a percentage would be fiction — send null, not a guess
            if upct is not None and upct > worst:
                worst = upct
            tablespaces.append({
                "name": tname, "used_pct": upct,
                "free_gb": round(max(ceiling - used_b, 0) / 1024 ** 3, 1) if mode == "free_space" else None,
                "total_gb": round(ceiling / 1024 ** 3, 1),
                "used_mb": round(used_b / 1024 ** 2, 1) if mode == "free_space" else None,
                "size_mb": round(alloc_b / 1024 ** 2, 1),
                "autoextend": "YES" if n_yes == n_all else ("NO" if not n_yes else "MIXED"),
            })

        # --- archivelog / FRA / redo health (batch 21): ONE shared definition (scripts/_archstat.py), also used by the
        #     Archivelog tab. Instance-level, so not for a PDB connection. Unreadable => None (+ a note), never a guess.
        archive = None
        if container != "PDB":
            try:
                if SCRIPTS_DIR not in sys.path:
                    sys.path.insert(0, SCRIPTS_DIR)
                import _archstat
                archive = _archstat.summary(cur, (vdb[2] if vdb else None) == "ARCHIVELOG")
                a_notes = archive.pop("notes", [])
                if not any(archive.get(k) is not None for k in ("fra", "inventory", "redo")):
                    archive = None            # completely blind (e.g. ATP, or no grants): no data, and no noise in the status text
                else:
                    for n in a_notes[:2]:
                        notes.append("archive: " + n)
            except Exception as e:
                notes.append("archive: %s" % str(e).splitlines()[0][:120])

        # --- RMAN backup health (batch 22): ONE shared definition (scripts/_backupstat.py), also used by the Backups tab.
        backup = None
        if container != "PDB":
            try:
                if SCRIPTS_DIR not in sys.path:
                    sys.path.insert(0, SCRIPTS_DIR)
                import _backupstat
                backup = _backupstat.collect(cur)
            except Exception as e:
                if "ORA-00942" not in str(e):          # a missing view/grant (or ATP) is silent; anything else is worth a note
                    notes.append("backup: %s" % str(e).splitlines()[0][:120])

        # --- block corruption (Batch 78): instance-wide, so not for a PDB connection ---
        corruption, corr_sysdba = (None, False)
        if container != "PDB":
            corruption, corr_sysdba = _corruption_ro(cur, did)

        role_u = str(vdb[3] if vdb else "").upper()
        if instance_status == "MOUNTED" and "STANDBY" in role_u:
            db_status = "OK"                      # a mounted physical standby is its normal state, not a fault
        elif instance_status != "OPEN":
            db_status = "CRIT"
        elif worst >= 95:
            db_status = "CRIT"
        elif worst >= 85:
            db_status = "WARN"
        else:
            db_status = "OK"
        if archive is not None and db_status != "CRIT" and instance_status == "OPEN":
            try:
                db_status = _archstat.fold_status(db_status, archive)    # a FRA about to stall archiving colours the dot
            except Exception:
                pass

        accounts = _dbops_accounts(cur, did, getattr(conn, "username", None))
        return {
            "database_id": did, "status": db_status, "archive": archive, "backup": backup,
            "dbops_accounts": accounts,
            "instance_status": instance_status, "open_mode": open_mode,
            "listener_status": "OK",                       # we just connected through it
            "uptime": _fmt_uptime(inst[5]) if inst else None,
            "startup_time": inst[4].strftime("%Y-%m-%d %H:%M:%S") if inst and inst[4] else None,
            "dg_configured": dg_configured, "log_mode": vdb[2] if vdb else None, "role": vdb[3] if vdb else None,
            "version": version, "cdb": is_cdb, "container": container, "db_unique_name": vdb[6] if vdb else None,
            "host_name": inst[6] if inst else None, "size_gb": size_gb,
            "pdbs": pdbs, "tablespaces": tablespaces,
            "corruption": corruption, "_corr_sysdba": corr_sysdba,
            "notes": notes[:6],
        }
    finally:
        conn.close()


def _service_from_dsn(dsn):
    m = re.fullmatch(r"(?://)?[A-Za-z0-9_.\-]+(?::\d{1,5})?/([A-Za-z0-9_.$#\-]+)", str(dsn or "").strip())
    return m.group(1) if m else None


def resolve_sid(sid, dsn):
    """The CDB's SID for the local bequeath read. Registry value wins (the hub already sends it); when it is empty the
    agent derives it from the connect string's SERVICE matched against THIS host's oratab (case-insensitive, domain
    suffix ignored). Only a real oratab entry is ever returned — never a guess.  -> (sid | None, how)."""
    if sid:
        return sid, "registry"
    svc = _service_from_dsn(dsn)
    if not svc:
        return None, "no connect-string service to derive a SID from"
    try:
        if SCRIPTS_DIR not in sys.path:
            sys.path.insert(0, SCRIPTS_DIR)
        import _orasys
        known = _orasys.oratab_sids()
    except Exception:
        return None, "oratab not readable on this host"
    for cand in (svc, svc.split(".")[0]):
        for k in known:
            if k.lower() == cand.lower():
                return k, "derived from oratab (service %s)" % svc
    return None, "service %s matches no oratab entry" % svc


def collect_db(target, db_cred=None):
    """ONE collector, ONE uniform record, for ONE target (REG_DATABASES id). The type only switches which fields are
    filled:  CDB -> identity/ts + PDB list (local sysdba bequeath, the only path that can see PDBs on 26ai);
             NON-CDB and PDB targets -> identity/ts, pdbs = [] and NO bequeath at all.
    Never raises: an unreachable database is REPORTED (status CRIT, instance_status DOWN/...), not skipped.
    target = {"id", "dsn" (None = the per-box connect string), "sid"}."""
    import oracledb  # imported here so a missing module can't break OS telemetry
    db_cred = db_cred or load_db_credential()
    did, dsn, sid = target["id"], target.get("dsn"), target.get("sid")
    per = _per_db_ro(sid)      # this database's OWN read-only account when DBOps provisioned one
    # A credential is either this database's provisioned per-DB account OR the box-level credential.
    # A box installed "pure-OS" that later had a database added via DBOps has the per-DB cred but NO box
    # level db_credential.json - that must still collect, so only error when BOTH are missing.
    if db_cred is None and per is None:
        # 26c: a provisioning gap is REPORTED (config card in the UI), never a crash. A MOUNTED physical standby needs no credential to be seen as healthy.
        pr = sysdba_standby_probe(sid)
        if pr and "PHYSICAL STANDBY" in pr["role"].upper() and pr["open_mode"].upper() == "MOUNTED":
            return mounted_standby_record(did, pr, None)
        return {"database_id": did, "status": "WARN", "instance_status": "UNKNOWN", "open_mode": None, "listener_status": "UNKNOWN", "uptime": None,
                "tablespaces": [], "pdbs": None,
                "config_gap": "No monitoring credential on this host — add the read-only account via Admin → Registry → Provision"}
    if dsn and not _local_dsn_ok(dsn):
        log("database %s: connect string %r is not this host - refused" % (did, dsn))
        return {"database_id": did, "status": "WARN", "instance_status": "UNKNOWN", "open_mode": None,
                "listener_status": "UNKNOWN", "uptime": None, "tablespaces": [], "pdbs": None,
                "error": "connect string %s is not this host - refused" % dsn}
    box_dsn = (db_cred or {}).get("connect_string")
    eff_dsn = dsn or (per[2] if per and per[2] else None) or box_dsn or "localhost:1521/dbops"
    try:
        user, pw = (per[0], per[1]) if per else (db_cred["user"], db_cred["password"])
        conn = oracledb.connect(user=user, password=pw, dsn=eff_dsn)
    except Exception as e:
        rsid, _how = resolve_sid(sid, eff_dsn)
        if any(c in str(e) for c in ("ORA-12528", "ORA-01033", "ORA-12514", "ORA-12505", "ORA-01219")):       # only the "not open for normal logins" family
            pr = sysdba_standby_probe(rsid)
            if pr and "PHYSICAL STANDBY" in pr["role"].upper() and pr["open_mode"].upper() == "MOUNTED":
                rec = mounted_standby_record(did, pr, e)
                rec["corruption"] = sysdba_corruption(did, rsid)      # Batch 78: a mounted standby can carry corrupt blocks too
                return rec
        ist, lst, st, why = classify_connect_error(e, rsid)
        log("database id %s unreachable: %s -> %s" % (did, (str(e).splitlines() or [""])[0][:160], ist))
        return {"database_id": did, "status": st, "instance_status": ist, "open_mode": None,
                "listener_status": lst, "uptime": None, "tablespaces": [], "pdbs": None, "error": why}
    try:
        rec = _collect_one(conn, did)
        if rec.get("dbops_accounts"):
            _annotate_accounts(rec["dbops_accounts"], sid)
    except Exception as e:
        log("db telemetry query failed for database id %s: %s" % (did, e))
        return {"database_id": did, "status": "WARN", "instance_status": "UNKNOWN", "open_mode": None,
                "listener_status": "OK", "uptime": None, "tablespaces": [], "pdbs": None,
                "error": "connected, but the monitoring queries failed: %s" % (str(e).splitlines() or [""])[0][:200]}

    # ---- Batch 78: block corruption through the local SYSDBA when the monitoring account has no grant ----
    if rec.pop("_corr_sysdba", False) and rec.get("corruption") is None:
        rsid, _how = resolve_sid(sid, eff_dsn)
        if rsid:
            rec["corruption"] = sysdba_corruption(did, rsid)

    # ---- type switch (the ONLY place the type matters) ----
    if rec.get("container") == "CDB":
        rsid, how = resolve_sid(sid, eff_dsn)
        if not rsid:
            rec["pdbs"] = None                         # unknown, never "0 PDBs"
            rec["config_gap"] = "SID unknown for this CDB (%s) — set it in Admin → Registry so PDBs can be discovered" % how
        elif str(rec.get("instance_status")).upper() in ("OPEN", "MOUNTED"):
            inv, note = sysdba_pdb_inventory(rsid)
            if inv is not None:
                rec["pdbs"] = inv
            else:
                rec["pdbs"] = None                     # failed read = unknown; the hub keeps its last good inventory
                rec["notes"] = (rec.get("notes") or []) + [note or "PDB discovery failed"]
        else:
            rec["pdbs"] = None
    else:
        rec["pdbs"] = []                               # NON-CDB / PDB target: no PDB dimension, no bequeath
    return rec


def collect_all_db(targets):
    """Fan-out only: the single collect_db() once per target at the ONE shared db cadence (so every database's CUR_* row
    refreshes together). One target failing never blocks the others. Returns the 'databases' list for the payload.
    The box-level credential may be None (a pure-OS box that later got DBOps-provisioned databases); each target then
    falls back to its OWN per-DB credential inside collect_db. Only a target with NEITHER credential errors out."""
    db_cred = load_db_credential()
    out = []
    for t in targets:
        try:
            out.append(collect_db(t, db_cred))
        except Exception as e:
            log("collect_db crashed for database id %s: %s" % (t.get("id"), e))
            out.append({"database_id": t.get("id"), "status": "WARN", "instance_status": "UNKNOWN", "open_mode": None,
                        "listener_status": "UNKNOWN", "uptime": None, "tablespaces": [], "pdbs": None,
                        "error": "collector error: %s" % (str(e).splitlines() or [""])[0][:200]})
    return out
