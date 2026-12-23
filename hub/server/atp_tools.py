#!/usr/bin/env python3
"""atp_tools.py — hub-side helper for Oracle ATP (wallet) databases. Spawned by the hub; never reachable from a browser.

  unzip <zip> <dest>       safely extract a Wallet_*.zip (whitelisted file names only) and list its service aliases
  services <dir>           parse <dir>/tnsnames.ora -> [{alias, host, port, service_name, protocol, descriptor}]
  test                     STDIN {spec}: connect once and return the real database identity (or a classified error)
  collect                  STDIN {spec, database_id}: ONE uniform telemetry record — the SAME collector code the agent uses
                           (dbops_agent._collect_one), so a fact has one definition whether it came from a local agent or ATP
  pack                     STDIN {spec, pack:'resources'|'analysis'}: run a FIXED, named list of SELECT-only monitoring queries on the ATP
                           (each one isolated: a missing grant empties one section, never the page)
  bucket                   STDIN {spec, bucket:{credential_name, location_uri}, limit}: list the backup objects of ONE Object-Storage
                           bucket with DBMS_CLOUD.LIST_OBJECTS (metadata only; a SELECT; nothing is written, nothing is downloaded)

spec = {user, password, dsn (alias or descriptor), config_dir, wallet_location?, wallet_password?, timeout?}
Secrets arrive on STDIN only. Output is ONE JSON line on stdout (exit 0 unless the tool itself crashed).
"""
import json
import os
import re
import stat
import sys
import zipfile

# Batch 66: no hard-coded fallback path; the hub passes DBOPS_AGENT_SRC (its own env). Not set -> stop with a clear message.
AGENT_SRC = os.environ.get("DBOPS_AGENT_SRC") or ""
if not AGENT_SRC:
    sys.stderr.write("atp_tools: DBOPS_AGENT_SRC is not set (hub environment)\n")
    sys.exit(2)
for _p in (os.path.join(AGENT_SRC, "scripts"), AGENT_SRC):
    if os.path.isdir(_p) and _p not in sys.path:
        sys.path.insert(0, _p)

ALLOWED = {"cwallet.sso", "ewallet.p12", "ewallet.pem", "keystore.jks", "truststore.jks", "ojdbc.properties",
           "sqlnet.ora", "tnsnames.ora", "readme", "readme.txt"}
MAX_FILES, MAX_TOTAL = 40, 8 * 1024 * 1024


def out(obj):
    sys.stdout.write(json.dumps(obj, default=str) + "\n")


# ------------------------------------------------------------------ wallet zip
def safe_unzip(zpath, dest):
    """Extract ONLY known wallet files, flat, 0600 in a 0700 dir. Rejects path tricks, oversize and non-wallet zips."""
    try:
        zf = zipfile.ZipFile(zpath)
    except Exception:
        raise ValueError("this is not a valid zip file")
    infos = [i for i in zf.infolist() if not i.is_dir()]
    if len(infos) > MAX_FILES:
        raise ValueError("the zip has too many files to be a wallet")
    if sum(i.file_size for i in infos) > MAX_TOTAL:
        raise ValueError("the zip is too large to be a wallet")
    os.makedirs(dest, mode=0o700, exist_ok=True)
    os.chmod(dest, 0o700)
    written, skipped = [], []
    for i in infos:
        name = i.filename
        base = os.path.basename(name.replace("\\", "/"))
        if name.startswith("/") or ".." in name.replace("\\", "/").split("/"):
            raise ValueError("unsafe path in zip: %r" % name[:60])
        if base.lower() not in ALLOWED:
            skipped.append(base)
            continue
        target = os.path.join(dest, base.lower())
        with zf.open(i) as src, open(target, "wb") as dst:
            dst.write(src.read(MAX_TOTAL + 1))
        os.chmod(target, stat.S_IRUSR | stat.S_IWUSR)
        written.append(base.lower())
    if "tnsnames.ora" not in written:
        raise ValueError("no tnsnames.ora in the zip — this does not look like an Oracle ATP wallet (Wallet_<name>.zip)")
    return written, skipped


# ------------------------------------------------------------------ tnsnames.ora
def _strip_comments(txt):
    return "\n".join(ln.split("#", 1)[0] for ln in txt.splitlines())


def parse_tnsnames(txt):
    """Alias -> descriptor with balanced-paren scanning (works for one-line ADB entries and multi-line hand-edited ones)."""
    txt = _strip_comments(txt)
    out_list, i, n = [], 0, len(txt)
    head = re.compile(r"\s*([A-Za-z0-9_.\-]+)\s*=\s*\(", re.S)
    while i < n:
        m = head.match(txt, i)
        if not m:
            i += 1
            continue
        depth, j = 0, m.end() - 1
        while j < n:
            ch = txt[j]
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0:
                    break
            j += 1
        if depth != 0:
            break
        desc = re.sub(r"\s+", " ", txt[m.end() - 1:j + 1]).strip()
        svc = re.search(r"\(\s*service_name\s*=\s*([^)\s]+)\s*\)", desc, re.I)
        host = re.search(r"\(\s*host\s*=\s*([^)\s]+)\s*\)", desc, re.I)
        port = re.search(r"\(\s*port\s*=\s*(\d+)\s*\)", desc, re.I)
        proto = re.search(r"\(\s*protocol\s*=\s*([^)\s]+)\s*\)", desc, re.I)
        if svc and host:
            out_list.append({"alias": m.group(1), "host": host.group(1), "port": int(port.group(1)) if port else None,
                             "service_name": svc.group(1), "protocol": (proto.group(1).lower() if proto else None), "descriptor": desc})
        i = j + 1
    return out_list


def services(d):
    with open(os.path.join(d, "tnsnames.ora"), "r", errors="replace") as f:
        return parse_tnsnames(f.read())


# ------------------------------------------------------------------ errors
def classify_remote_error(e):
    """-> (kind, instance_status, status, reason). kind is for the UI: unreachable | auth | wallet | alias | other."""
    msg = str(e or "")
    first = (msg.strip().splitlines() or [""])[0][:260]
    low = msg.lower()
    if any(k in msg for k in ("ORA-01017", "ORA-28000", "ORA-28001", "ORA-28002")):
        return "auth", "UNKNOWN", "WARN", "The database user cannot log in (password wrong, account locked or expired). " + first
    if "ORA-28759" in msg or "ORA-29024" in msg or "ORA-29106" in msg or ("wallet" in low and any(k in low for k in ("password", "pem", "ewallet", "invalid", "decrypt", "expired"))):
        return "wallet", "UNKNOWN", "WARN", "Wallet problem — wrong wallet password, expired wallet, or the zip has no ewallet.pem (thin mode needs it for mTLS). " + first
    if any(k in msg for k in ("ORA-12154", "ORA-12514", "ORA-12505", "DPY-4026", "DPY-4027")) and "refused" not in low:
        return "alias", "UNREACHABLE", "CRIT", "The chosen service/alias was not found — pick one from the wallet's own list. " + first
    if any(k in msg for k in ("DPY-6005", "ORA-12170", "ORA-12541", "ORA-12537", "ORA-12543", "ORA-12535")) or any(
            k in low for k in ("timed out", "timeout", "refused", "connection reset", "name or service not known", "getaddrinfo", "network is unreachable", "no route", "errno 110", "errno 111", "errno 113")):
        return "unreachable", "UNREACHABLE", "CRIT", "Cannot reach the ATP endpoint from the hub — check the network / VPC route, firewall or VPN, and DNS. " + first
    return "other", "UNREACHABLE", "CRIT", first or "connect failed"


# ------------------------------------------------------------------ commands
def cmd_test(spec):
    import _dbread
    try:
        conn = _dbread.atp_connect(spec)
    except Exception as e:
        kind, _i, _s, why = classify_remote_error(e)
        return {"ok": False, "kind": kind, "message": why}
    try:
        cur = conn.cursor()
        r = cur.execute("select name, cdb, open_mode, database_role, log_mode from v$database").fetchone()
        v = cur.execute("select version_full, host_name, instance_name from v$instance").fetchone()
        c = cur.execute("select sys_context('USERENV','CON_NAME'), sys_context('USERENV','CON_ID') from dual").fetchone()
        cdb_arch = str(r[1]).upper() == "YES"
        con_id = int(c[1]) if c and c[1] is not None else 0
        return {"ok": True, "identity": {"name": r[0], "open_mode": r[2], "role": r[3], "log_mode": r[4], "version": v[0], "host": v[1],
                                         "instance": v[2], "container_name": c[0],
                                         "type": "NONCDB" if not cdb_arch else ("CDB" if con_id in (0, 1) else "PDB")}}
    except Exception as e:
        return {"ok": False, "kind": "other", "message": "connected, but the identity query failed: " + (str(e).splitlines() or [""])[0][:200]}
    finally:
        try:
            conn.close()
        except Exception:
            pass


def _pdbs_via_connection(spec):
    """An ATP user CAN see PDBs (unlike a non-SYS user on a local 26ai), so the connection itself is the discovery source."""
    import _dbread
    conn = _dbread.atp_connect(spec)
    try:
        cur = conn.cursor()
        q = ("select p.name, p.con_id, p.open_mode, p.restricted, to_char(p.open_time,'YYYY-MM-DD HH24:MI:SS'), "
             "round(p.total_size/1024/1024/1024,2) from v$pdbs p order by p.con_id")
        return [{"name": r[0], "con_id": int(r[1]), "open_mode": r[2], "restricted": r[3], "open_since": r[4], "size_gb": r[5],
                 "recovery_status": None, "is_seed": r[0] == "PDB$SEED"} for r in cur.execute(q).fetchall()]
    finally:
        conn.close()


def cmd_collect(spec, database_id):
    import _dbread
    import dbops_agent as ag
    try:
        conn = _dbread.atp_connect(spec)
    except Exception as e:
        kind, ist, st, why = classify_remote_error(e)
        return {"database_id": database_id, "status": st, "instance_status": ist, "open_mode": None, "listener_status": "UNKNOWN",
                "uptime": None, "tablespaces": [], "pdbs": None, "error": why, "access": "ATP", "error_kind": kind}
    try:
        rec = ag._collect_one(conn, database_id)          # the ONE definition of identity / size / tablespace facts
    except Exception as e:
        return {"database_id": database_id, "status": "WARN", "instance_status": "UNKNOWN", "open_mode": None, "listener_status": "OK",
                "uptime": None, "tablespaces": [], "pdbs": None, "access": "ATP",
                "error": "connected, but the monitoring queries failed: " + (str(e).splitlines() or [""])[0][:200]}
    if rec.get("container") == "CDB":
        try:
            rec["pdbs"] = _pdbs_via_connection(spec)
        except Exception as e:
            rec["pdbs"] = None
            rec["notes"] = (rec.get("notes") or []) + ["PDB discovery failed: " + (str(e).splitlines() or [""])[0][:140]]
    else:
        rec["pdbs"] = []
    rec["access"] = "ATP"
    return rec


# ------------------------------------------------------------------ Object Storage bucket listing (Batch 30, F-2a)
# SAFETY: ATP is critical. The ONLY statement this command can run is the constant SELECT below. The credential name and the
# location URI come from the hub's registry (CFG_ATP_BUCKETS), are validated here AGAIN against strict patterns (no quote, no
# semicolon, no whitespace can pass), and are bound — not concatenated — unless the database refuses binds in a table-function
# argument, in which case the SAME validated values are inlined as literals (reported back as mode="literal").
BUCKET_CRED_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_$#]{0,127}$")
BUCKET_URI_RE = re.compile(r"^https://[A-Za-z0-9.\-]{3,200}/n/[A-Za-z0-9_\-]{1,100}/b/[A-Za-z0-9_.\-]{1,256}/o/?[A-Za-z0-9_./\-]{0,400}$")
BUCKET_MAX = 20000      # Batch 31b: the bucket browser lists a whole bucket in one read (the per-bucket endpoint still caps at 2000 in the hub)
_BUCKET_COLS = ("object_name, bytes, "
                "TO_CHAR(FROM_TZ(CAST(created AS TIMESTAMP),'UTC') AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS'), "
                "TO_CHAR(FROM_TZ(CAST(last_modified AS TIMESTAMP),'UTC') AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS'), "
                "COUNT(*) OVER (), SUM(bytes) OVER ()")
_BUCKET_TAIL = " ORDER BY created DESC FETCH FIRST :n ROWS ONLY"
BUCKET_SQL_BIND = ("SELECT " + _BUCKET_COLS + " FROM DBMS_CLOUD.LIST_OBJECTS(credential_name => :c, location_uri => :u)" + _BUCKET_TAIL)
BUCKET_SQL_LITERAL = ("SELECT " + _BUCKET_COLS + " FROM DBMS_CLOUD.LIST_OBJECTS(credential_name => '{c}', location_uri => '{u}')" + _BUCKET_TAIL)
# a bind in a table-function argument that this database does not accept -> retry once with the validated literals
_BIND_REFUSED = re.compile(r"ORA-009\d\d|ORA-01745|ORA-01036|PLS-00306|ORA-00907")


def classify_bucket_error(e):
    """-> (kind, message). kind: privilege | credential | not_found | network | other. 'privilege' means the grants are not in place
    yet — the UI shows that as a calm 'pending grants' state, not as a failure."""
    msg = str(e or "")
    first = (msg.strip().splitlines() or [""])[0][:300]
    low = msg.lower()
    no_priv = ("PLS-00201" in msg or "ORA-00942" in msg or "ORA-01031" in msg or ("ORA-06550" in msg and "dbms_cloud" in low))
    if no_priv:
        return "privilege", "This database user cannot run DBMS_CLOUD.LIST_OBJECTS yet (EXECUTE on DBMS_CLOUD is not granted). " + first
    if any(k in msg for k in ("ORA-20401", "ORA-20402", "ORA-20403")) or "authorization failed" in low:
        return "credential", "Object Storage rejected the credential (name wrong, key expired, or no access to this bucket). " + first
    if "ORA-20404" in msg or "object not found" in low or ("bucket" in low and "not found" in low):
        return "not_found", "The bucket or its location URI was not found. " + first
    if any(k in msg for k in ("ORA-24247", "ORA-29273", "ORA-29024", "ORA-12545", "ORA-12170", "DPY-6005")) or any(k in low for k in ("timed out", "network access denied", "certificate")):
        return "network", "The database could not reach Object Storage (network ACL, certificate or connectivity). " + first
    return "other", first or "the bucket listing failed"


def cmd_bucket(req):
    import _dbread
    spec, b = req.get("spec"), req.get("bucket") or {}
    cred, uri = str(b.get("credential_name") or ""), str(b.get("location_uri") or "")
    if not BUCKET_CRED_RE.match(cred):
        return {"ok": False, "kind": "other", "message": "the credential name in the bucket registry is not valid"}
    if not BUCKET_URI_RE.match(uri):
        return {"ok": False, "kind": "other", "message": "the location URI in the bucket registry is not a valid Object Storage URL"}
    try:
        n = int(req.get("limit") or 500)
    except Exception:
        n = 500
    n = max(1, min(n, BUCKET_MAX))
    for sql in (BUCKET_SQL_BIND, BUCKET_SQL_LITERAL):      # the only statements this command can ever execute
        assert sql.lstrip().upper().startswith("SELECT") and ";" not in sql
    try:
        conn = _dbread.atp_connect(spec)
    except Exception as e:
        kind, _i, _s, why = classify_remote_error(e)
        return {"ok": False, "kind": kind, "message": why}
    try:
        try:
            conn.call_timeout = 60000                        # never hold a critical ATP session longer than a minute
        except Exception:
            pass
        cur = conn.cursor()
        mode = "bind"
        try:
            rows = cur.execute(BUCKET_SQL_BIND, {"c": cred, "u": uri, "n": n}).fetchall()
        except Exception as e:
            if not _BIND_REFUSED.search(str(e)):
                raise
            mode = "literal"
            rows = cur.execute(BUCKET_SQL_LITERAL.format(c=cred, u=uri), {"n": n}).fetchall()
        total = int(rows[0][4]) if rows else 0
        total_bytes = int(rows[0][5] or 0) if rows else 0
        objs = [{"name": r[0], "bytes": int(r[1] or 0), "created": r[2], "modified": r[3], "is_folder": str(r[0] or "").endswith("/")} for r in rows]
        return {"ok": True, "objects": objs, "returned": len(objs), "total": total, "total_bytes": total_bytes, "truncated": total > len(objs), "mode": mode}
    except Exception as e:
        kind, why = classify_bucket_error(e)
        return {"ok": False, "kind": kind, "message": why, "pending_grants": kind == "privilege"}
    finally:
        try:
            conn.close()
        except Exception:
            pass


# ------------------------------------------------------------------ ATP monitoring packs (Batch 31, F-2b): Resources + Analysis
# SAFETY: every statement below is a CONSTANT SELECT (checked at import by _check_packs: SELECT/WITH only, no ';', no DML/DDL/PLSQL
# word). Nothing from the hub or the browser is ever spliced into SQL — the hub only names the pack. Each query runs alone, capped to
# PACK_MAX_ROWS rows, inside one session with a call timeout, and a failure only marks THAT section (privilege => "pending grants").
PACK_MAX_ROWS = 200
PACK_BUDGET_S = 120
_OM = "(SELECT username FROM dba_users WHERE oracle_maintained = 'Y')"
PACKS = {
    "resources": [
        {"id": "rsrc_pdb", "title": "Compute allocation & auto-scaling (last samples)", "desc": "V$RSRCPDBMETRIC — allocated CPUs, utilization vs the auto-scale ceiling, CPU / I/O throttling, queued sessions and parallel statements.",
         "sql": "SELECT TO_CHAR(begin_time, 'YYYY-MM-DD HH24:MI:SS') AS sample_time, num_cpus AS allocated_cpus, ROUND(avg_cpu_utilization, 2) AS cpu_util_pct, ROUND(cpu_utilization_limit, 2) AS auto_scale_ceiling_pct, ROUND(cpu_wait_time / 100, 2) AS cpu_throttle_wait_sec, ROUND(avg_io_throttle, 2) AS io_throttle_ms, ROUND(avg_waiting_sessions, 2) AS avg_queued_sessions, ROUND(avg_queued_parallel_stmts, 2) AS queued_px_stmts FROM v$rsrcpdbmetric ORDER BY begin_time DESC FETCH FIRST 5 ROWS ONLY"},
        {"id": "rsrc_mgr", "title": "Consumer groups — CPU, queuing and plan limits", "desc": "V$RSRCMGRMETRIC joined to the active resource plan (DBA_RSRC_PLAN_DIRECTIVES): per-service CPU share and parallel-degree limit.",
         "sql": "SELECT m.consumer_group_name, ROUND(m.cpu_consumed_time / 1000, 2) AS cpu_sec, ROUND(m.cpu_wait_time / 1000, 2) AS cpu_wait_sec, ROUND(m.avg_running_sessions, 2) AS avg_running, ROUND(m.avg_waiting_sessions, 2) AS avg_queued, d.mgmt_p1 AS cpu_share_pct, d.parallel_degree_limit_p1 AS max_dop FROM v$rsrcmgrmetric m LEFT JOIN dba_rsrc_plan_directives d ON m.consumer_group_name = d.group_or_subplan AND d.plan = (SELECT value FROM v$parameter WHERE name = 'resource_manager_plan') ORDER BY m.cpu_consumed_time DESC"},
        {"id": "sess_by_cg", "title": "Sessions by consumer group", "desc": "V$SESSION — which ATP service tier the applications actually connect to, and how many are queued.",
         "sql": "SELECT NVL(resource_consumer_group, 'OTHER') AS consumer_group, COUNT(*) AS total_sessions, SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active_sessions, SUM(CASE WHEN wait_class = 'Scheduler' THEN 1 ELSE 0 END) AS cpu_queued_sessions FROM v$session WHERE type = 'USER' GROUP BY resource_consumer_group ORDER BY active_sessions DESC"},
        {"id": "limits", "title": "Instance limits", "desc": "V$PARAMETER — the limits this database runs under.",
         "sql": "SELECT name, value FROM v$parameter WHERE name IN ('cpu_count', 'sessions', 'processes', 'sga_max_size', 'pga_aggregate_limit', 'resource_manager_plan') ORDER BY name"},
        {"id": "osstat", "title": "CPU and memory the instance sees", "desc": "V$OSSTAT.",
         "sql": "SELECT stat_name, CASE WHEN stat_name = 'PHYSICAL_MEMORY_BYTES' THEN ROUND(value / 1024 / 1024 / 1024, 2) ELSE value END AS value, CASE WHEN stat_name = 'PHYSICAL_MEMORY_BYTES' THEN 'GB' ELSE '' END AS unit FROM v$osstat WHERE stat_name IN ('NUM_CPUS', 'PHYSICAL_MEMORY_BYTES')"},
        {"id": "sga", "title": "SGA", "desc": "V$SGA (MB).", "sql": "SELECT name, ROUND(value / 1024 / 1024, 0) AS mb FROM v$sga"},
        {"id": "pga", "title": "PGA", "desc": "V$PGASTAT (MB).",
         "sql": "SELECT name, ROUND(value / 1024 / 1024, 2) AS mb FROM v$pgastat WHERE unit = 'bytes' AND name IN ('aggregate PGA target parameter', 'total PGA allocated', 'total PGA inuse', 'maximum PGA allocated')"},
        {"id": "storage_quota", "title": "Storage quota vs segments", "desc": "DBA_DATA_FILES maximum size against allocated segment space (DBA_SEGMENTS).",
         "sql": "SELECT df.tablespace_name, ROUND(SUM(df.bytes) / 1024 / 1024 / 1024, 2) AS allocated_gb, ROUND(SUM(df.maxbytes) / 1024 / 1024 / 1024, 2) AS max_quota_gb, ROUND(NVL(seg.used_bytes, 0) / 1024 / 1024 / 1024, 2) AS segments_gb, ROUND((NVL(seg.used_bytes, 0) / NULLIF(SUM(df.maxbytes), 0)) * 100, 2) AS pct_of_quota FROM dba_data_files df LEFT JOIN (SELECT tablespace_name, SUM(bytes) AS used_bytes FROM dba_segments GROUP BY tablespace_name) seg ON df.tablespace_name = seg.tablespace_name GROUP BY df.tablespace_name, seg.used_bytes ORDER BY pct_of_quota DESC NULLS LAST"},
        {"id": "temp", "title": "TEMP in use", "desc": "V$TEMPSEG_USAGE.", "empty": "No TEMP space is in use right now.",
         "sql": "SELECT tablespace_name, ROUND(SUM(blocks * 8192) / 1024 / 1024 / 1024, 2) AS temp_used_gb, COUNT(DISTINCT session_addr) AS active_temp_sessions FROM v$tempseg_usage GROUP BY tablespace_name"},
        {"id": "undo", "title": "UNDO — last 24 hours", "desc": "V$UNDOSTAT: tuned retention, ORA-01555 (snapshot too old) and undo-space errors.",
         "sql": "SELECT ROUND(AVG(tuned_undoretention) / 60, 1) AS avg_tuned_retention_min, SUM(ssolderrcnt) AS ora_01555_count, SUM(nospaceerrcnt) AS undo_space_errors, ROUND(MAX(undoblks * 8192) / 1024 / 1024, 2) AS peak_undo_mb FROM v$undostat WHERE begin_time > SYSDATE - 1"},
        {"id": "client_errors", "title": "Client connection errors — last 24 hours", "desc": "V$CLIENT_ERRORS grouped by error number (failed logins, wallet and network problems).", "empty": "No client errors in the last 24 hours.",
         "sql": "SELECT error_number, COUNT(*) AS occurrences, MAX(TO_CHAR(timestamp, 'YYYY-MM-DD HH24:MI:SS')) AS last_seen, MAX(client_host) AS sample_client_host FROM v$client_errors WHERE timestamp > SYSTIMESTAMP - INTERVAL '24' HOUR GROUP BY error_number ORDER BY occurrences DESC"},
        {"id": "auto_index_exec", "title": "Automatic indexing — executions", "desc": "DBA_AUTO_INDEX_EXECUTIONS (latest 5).", "empty": "No automatic-indexing executions recorded.",
         "sql": "SELECT execution_name, status, TO_CHAR(execution_start, 'YYYY-MM-DD HH24:MI') AS started_at, error_message FROM dba_auto_index_executions ORDER BY execution_start DESC FETCH FIRST 5 ROWS ONLY"},
        {"id": "auto_index_act", "title": "Automatic indexing — index actions", "desc": "DBA_AUTO_INDEX_IND_ACTIONS (latest 10).", "empty": "No automatic-index actions recorded.",
         "sql": "SELECT table_owner, table_name, index_name, command, status, TO_CHAR(start_time, 'YYYY-MM-DD HH24:MI') AS action_time FROM dba_auto_index_ind_actions ORDER BY start_time DESC FETCH FIRST 10 ROWS ONLY"},
        {"id": "cpu_history", "title": "Host CPU % — hourly, last 24 hours", "desc": "DBA_HIST_SYSMETRIC_SUMMARY (AWR history).",
         "sql": "SELECT TO_CHAR(TRUNC(begin_time, 'HH24'), 'YYYY-MM-DD HH24:MI') AS hour_start, ROUND(AVG(average), 2) AS avg_cpu_pct, ROUND(MAX(maxval), 2) AS peak_cpu_pct FROM dba_hist_sysmetric_summary WHERE metric_name = 'Host CPU Utilization (%)' AND begin_time > SYSDATE - 1 GROUP BY TRUNC(begin_time, 'HH24') ORDER BY 1 DESC FETCH FIRST 24 ROWS ONLY"},
    ],
    "analysis": [
        {"id": "seq_near_max", "title": "Sequences nearing their maximum", "desc": "DBA_SEQUENCES — more than 80% of MAX_VALUE used (application schemas only). A sequence that hits its maximum stops inserts.", "empty": "No sequence is above 80% of its maximum.",
         "sql": "SELECT sequence_owner, sequence_name, last_number, max_value, ROUND(last_number / max_value * 100, 2) AS pct_used, cycle_flag FROM dba_sequences WHERE sequence_owner NOT IN " + _OM + " AND max_value > 0 AND last_number / max_value > 0.8 ORDER BY pct_used DESC FETCH FIRST 100 ROWS ONLY"},
        {"id": "tables_no_pk", "title": "Tables without a primary key", "desc": "DBA_TABLES / DBA_CONSTRAINTS (application schemas, heap tables). Biggest first.", "empty": "Every application table has a primary key.",
         "sql": "SELECT t.owner, t.table_name, t.num_rows, t.last_analyzed FROM dba_tables t WHERE t.owner NOT IN " + _OM + " AND t.temporary = 'N' AND t.nested = 'NO' AND t.iot_name IS NULL AND NOT EXISTS (SELECT 1 FROM dba_constraints c WHERE c.owner = t.owner AND c.table_name = t.table_name AND c.constraint_type = 'P') ORDER BY t.num_rows DESC NULLS LAST FETCH FIRST 100 ROWS ONLY"},
        {"id": "reclaim_estimate", "title": "Space-reclaim candidates (estimate)", "desc": "Allocated segment size vs rows x average row length (needs fresh optimizer statistics). Tables over 100 MB with more than 25% estimated waste.", "empty": "No table over 100 MB looks more than 25% wasted.",
         "sql": "SELECT owner, table_name, tablespace_name, allocated_gb, actual_data_gb, ROUND(allocated_gb - actual_data_gb, 2) AS wasted_gb, ROUND((allocated_gb - actual_data_gb) / allocated_gb * 100, 2) AS wasted_pct, num_rows FROM (SELECT ds.owner, ds.segment_name AS table_name, ds.tablespace_name, ROUND(ds.bytes / 1024 / 1024 / 1024, 2) AS allocated_gb, ROUND(dt.avg_row_len * dt.num_rows / 1024 / 1024 / 1024, 2) AS actual_data_gb, dt.num_rows FROM dba_segments ds JOIN dba_tables dt ON ds.owner = dt.owner AND ds.segment_name = dt.table_name WHERE ds.segment_type = 'TABLE' AND ds.owner NOT IN " + _OM + " AND ds.bytes > 100 * 1024 * 1024) WHERE allocated_gb > 0 AND (allocated_gb - actual_data_gb) / allocated_gb > 0.25 ORDER BY wasted_gb DESC FETCH FIRST 20 ROWS ONLY"},
        {"id": "advisor", "title": "Segment Advisor findings", "desc": "DBA_ADVISOR_FINDINGS from the automatic space advisor (best effort).", "empty": "The Segment Advisor has no findings.",
         "sql": "SELECT task_name, type, message FROM dba_advisor_findings WHERE task_name LIKE 'SYS_AUTO_SPCADV%' ORDER BY task_id DESC, finding_id FETCH FIRST 20 ROWS ONLY"},
    ],
}
_FORBIDDEN = re.compile(r"\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|GRANT|REVOKE|TRUNCATE|EXECUTE|BEGIN|COMMIT|ROLLBACK|CALL|LOCK)\b", re.I)


def _check_packs():
    for name, qs in PACKS.items():
        ids = set()
        for q in qs:
            sql = q["sql"]
            assert re.match(r"^\s*(SELECT|WITH)\b", sql, re.I), q["id"]
            assert ";" not in sql and not _FORBIDDEN.search(sql), q["id"]
            assert sql.count("(") == sql.count(")"), q["id"]
            assert q["id"] not in ids; ids.add(q["id"])


_check_packs()


def classify_pack_error(e):
    msg = str(e or "")
    first = (msg.strip().splitlines() or [""])[0][:300]
    if "ORA-00942" in msg or "ORA-01031" in msg:
        return "privilege", "Not visible to this database user yet (grant pending). " + first
    if "ORA-00904" in msg or "ORA-00979" in msg or "ORA-00933" in msg:
        return "unsupported", "This view or column is not available on this database version. " + first
    if "ORA-01013" in msg or "DPY-4024" in msg or "timed out" in msg.lower():
        return "timeout", "The query took too long and was stopped. " + first
    return "other", first or "the query failed"


def cmd_pack(req):
    import time
    import _dbread
    name = str(req.get("pack") or "")
    if name not in PACKS:
        return {"ok": False, "kind": "other", "message": "unknown monitoring pack"}
    try:
        conn = _dbread.atp_connect(req.get("spec"))
    except Exception as e:
        kind, _i, _s, why = classify_remote_error(e)
        return {"ok": False, "kind": kind, "message": why}
    t0 = time.time(); sections = []
    try:
        try:
            conn.call_timeout = 30000                       # no single query may hold the critical session longer than 30 s
        except Exception:
            pass
        for q in PACKS[name]:
            sec = {"id": q["id"], "title": q["title"], "desc": q.get("desc", ""), "empty": q.get("empty", "No rows.")}
            if time.time() - t0 > PACK_BUDGET_S:
                sec.update(ok=False, kind="skipped", message="Skipped — the time budget for this refresh was used up. Refresh again.")
                sections.append(sec); continue
            try:
                cur = conn.cursor()
                cur.execute(q["sql"])
                cols = [d[0].lower() for d in cur.description]
                rows = cur.fetchmany(PACK_MAX_ROWS + 1)
                sec.update(ok=True, columns=cols, rows=[list(r) for r in rows[:PACK_MAX_ROWS]], truncated=len(rows) > PACK_MAX_ROWS)
            except Exception as e:
                kind, why = classify_pack_error(e)
                sec.update(ok=False, kind=kind, message=why, pending_grants=(kind == "privilege"))
            sections.append(sec)
        return {"ok": True, "pack": name, "sections": sections, "duration_ms": int((time.time() - t0) * 1000)}
    finally:
        try:
            conn.close()
        except Exception:
            pass


def main():
    a = sys.argv[1:]
    if not a:
        sys.stderr.write(__doc__)
        return 2
    c = a[0]
    try:
        if c == "unzip":
            written, skipped = safe_unzip(a[1], a[2])
            svc = services(a[2])
            out({"ok": True, "files": written, "skipped": skipped, "services": svc,
                 "wallet": {"ewallet_pem": "ewallet.pem" in written, "cwallet_sso": "cwallet.sso" in written}})
        elif c == "services":
            out({"ok": True, "services": services(a[1])})
        elif c == "test":
            out(cmd_test(json.loads(sys.stdin.read())))
        elif c == "collect":
            req = json.loads(sys.stdin.read())
            out(cmd_collect(req["spec"], req["database_id"]))
        elif c == "pack":
            out(cmd_pack(json.loads(sys.stdin.read())))
        elif c == "bucket":
            out(cmd_bucket(json.loads(sys.stdin.read())))
        else:
            sys.stderr.write("unknown command\n")
            return 2
    except ValueError as e:
        out({"ok": False, "message": str(e)})
    except Exception as e:
        out({"ok": False, "message": "internal error: %s" % ((str(e).splitlines() or [""])[0][:200])})
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
