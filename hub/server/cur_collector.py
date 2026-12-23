#!/usr/bin/env python3
"""
DBOps collector - gathers current-state metrics into CUR_* tables.
Reads: OS (os_collector.py, local host) + Oracle V$/DBA_ views (as DBOPS_RO, thin).
Writes: MERGE (upsert) into CUR_* (one row per target, latest + collected_at).
Run: python3 cur_collector.py
"""
import json, sys, os, subprocess

DB = {
    "user": os.environ.get("DBOPS_RO_USER", "DBOPS_RO"),
    "password": os.environ.get("DBOPS_RO_PWD"),   # required - no baked-in default
    "connectString": os.environ.get("DBOPS_CONN", "127.0.0.1:1523/dbops"),
    "thin": True,
}
if not DB["password"]:
    sys.exit("cur_collector: set DBOPS_RO_PWD (no default password is built in)")
HERE = os.path.dirname(os.path.abspath(__file__))
OS_COLLECTOR = os.path.join(HERE, "os_collector.py")

def log(m):
    sys.stdout.write(m + "\n"); sys.stdout.flush()

def run_os():
    try:
        out = subprocess.run([sys.executable, OS_COLLECTOR], capture_output=True, text=True, timeout=20)
        return json.loads(out.stdout)
    except Exception as e:
        log("[warn] OS collector failed: %s" % e)
        return None

def f(v):
    """coerce to float/None"""
    if v is None: return None
    try: return float(v)
    except: return None

def status_for(cpu, mem, disk):
    vals = [x for x in (cpu, mem, disk) if x is not None]
    if not vals: return "UNKNOWN"
    mx = max(vals)
    if mx > 90: return "CRIT"
    if mx > 75: return "WARN"
    return "OK"

def upsert(cur, table, key_cols, key_vals, cols, vals):
    """Upsert into table: UPDATE if key exists else INSERT. cols/vals parallel lists."""
    # all binds keyed by COLUMN NAME (key cols + data cols)
    binds = {}
    for k,v in zip(key_cols, key_vals): binds[k] = v
    for c,v in zip(cols, vals): binds[c] = v
    where = " AND ".join(f"{k}=:{k}" for k in key_cols)
    keybinds = {k: binds[k] for k in key_cols}
    n = cur.execute(f"select count(*) from {table} where {where}", keybinds).fetchone()[0]
    if n:
        sets = ", ".join(f"{c}=:{c}" for c in cols)
        cur.execute(f"update {table} set {sets} where {where}", binds)
    else:
        allcols = key_cols + cols
        cur.execute(f"insert into {table} ({', '.join(allcols)}) values ({', '.join(':'+c for c in allcols)})", binds)

def collect(conn):
    cur = conn.cursor()
    # DSN service 'dbops' already lands in the PDB - no set container needed

    # ---- servers ----
    servers = cur.execute("select id, hostname, os from dbops_admin.reg_servers").fetchall()
    osdata = run_os()
    for (sid, hostname, osname) in servers:
        if osdata:
            cpu = f(osdata.get("cpu_pct"))
            mem = f((osdata.get("memory") or {}).get("used_pct"))
            mem_used_gb = f((osdata.get("memory") or {}).get("used_gb"))
            mem_total_gb = f((osdata.get("memory") or {}).get("total_gb"))
            load = osdata.get("load_avg") or [0,0,0]
            disks = osdata.get("disks") or []
            root_pct = next((f(d.get("used_pct")) for d in disks if d.get("mount")=="/"), None)
            u01_pct = next((f(d.get("used_pct")) for d in disks if d.get("mount")=="/u01"), None)
            uptime = osdata.get("uptime")
            st = status_for(cpu, mem, max([x for x in (root_pct,u01_pct) if x is not None] or [None]))
        else:
            cpu=mem=mem_used_gb=mem_total_gb=root_pct=u01_pct=None; load=[0,0,0]; uptime=None; st="UNKNOWN"
        scol = ["hostname","os","cpu_pct","mem_used_pct","mem_used_gb","mem_total_gb",
                "load_avg_1m","load_avg_5m","load_avg_15m","disk_root_pct","disk_u01_pct","uptime","status"]
        svals = [hostname, osname, cpu, mem, mem_used_gb, mem_total_gb,
                 f(load[0]) if len(load)>0 else None, f(load[1]) if len(load)>1 else None, f(load[2]) if len(load)>2 else None,
                 root_pct, u01_pct, uptime, st]
        upsert(cur, "dbops_admin.cur_server_status", ["server_id"], [sid], scol, svals)
    log("[ok] CUR_SERVER_STATUS: %d server(s)" % len(servers))

    # ---- databases ----
    dbs = cur.execute("select id, db_name, server_id from dbops_admin.reg_databases").fetchall()
    try:
        vdb = cur.execute("select name, open_mode, log_mode from v$database").fetchone()
        vinst = cur.execute("select status, database_status from v$instance").fetchone()
        db_name, open_mode, log_mode, inst_status = vdb[0], vdb[1], vdb[2], vinst[0]
    except Exception as e:
        log("[warn] v$database read failed: %s" % e); db_name=open_mode=log_mode=inst_status=None
    try:
        ts_rows = cur.execute("""
            select d.tablespace_name,
                   max(t.contents) ts_type,
                   round(sum(d.bytes)/1048576,1) size_mb
            from dba_data_files d
            left join dba_tablespaces t on t.tablespace_name=d.tablespace_name
            group by d.tablespace_name
            order by d.tablespace_name
        """).fetchall()
    except Exception as e:
        log("[warn] tablespace query failed: %s" % e); ts_rows=[]
    try:
        sess = {r[0]: r[1] for r in cur.execute("select status, count(*) from v$session group by status").fetchall()}
    except Exception as e:
        log("[warn] v$session query failed: %s" % e); sess={}

    import datetime
    now = datetime.datetime.now()
    for (dbid, dbname, server_id) in dbs:
        if db_name and db_name.lower()==(dbname or "").lower():
            st = "OK" if inst_status=="OPEN" else "WARN"
            upsert(cur, "dbops_admin.cur_db_status", ["db_id"], [dbid],
                   ["db_name","instance_status","open_mode","log_mode","status"],
                   [dbname, inst_status, open_mode, log_mode, st])
            for (tsname, tstype, sizemb) in ts_rows:
                # free-space not readable by DBOPS_RO -> used_pct/autoext left null for now
                tst = "OK"
                upsert(cur, "dbops_admin.cur_tablespace_status", ["db_id","ts_name"], [dbid, tsname],
                       ["ts_type","size_mb","status"],
                       [tstype, f(sizemb), tst])
            total=sum(sess.values()); active=sess.get("ACTIVE",0); inactive=sess.get("INACTIVE",0)
            upsert(cur, "dbops_admin.cur_session_status", ["db_id"], [dbid],
                   ["total_sessions","active_sessions","inactive_sessions","status"],
                   [total, active, inactive, "OK"])
        else:
            upsert(cur, "dbops_admin.cur_db_status", ["db_id"], [dbid],
                   ["db_name","status"], [dbname, "UNKNOWN"])
    log("[ok] CUR_DB/TABLESPACE/SESSION: %d db(s), connected=%s" % (len(dbs), db_name))

def main():
    import oracledb
    conn = oracledb.connect(user=DB["user"], password=DB["password"], dsn=DB["connectString"])
    try:
        collect(conn); conn.commit(); log("[ok] commit complete")
    finally:
        conn.close()

if __name__ == "__main__":
    main()
