#!/usr/bin/env python3
"""read_instance --dbsid SID — READ action (local sysdba; CDB / non-CDB root, not PDB, not ATP). Memory at a glance:
SGA and PGA targets, what is actually in use, the SGA breakdown (buffer cache, shared pool, large pool, java pool, streams pool,
log buffer, fixed SGA), automatic-memory mode, and the server-RAM safety check used by the SGA/PGA resize procedure
(warn above 75 % of physical RAM, critical above 95 %). View only — resizing is a separate, later action.
Sources: V$PARAMETER, V$SGA_DYNAMIC_COMPONENTS, V$SGAINFO, V$PGASTAT, V$OSSTAT, V$INSTANCE."""
import sys

from _syssql import entry, need_instance, num, parse, row, sql_run

PARAMS = ["sga_target", "sga_max_size", "pga_aggregate_target", "pga_aggregate_limit", "memory_target", "memory_max_target", "db_cache_size",
          "shared_pool_size", "large_pool_size", "java_pool_size", "streams_pool_size", "log_buffer", "use_large_pages", "inmemory_size",
          "processes", "sessions", "db_block_size"]
PGA_STATS = ["aggregate PGA target parameter", "aggregate PGA auto target", "total PGA inuse", "total PGA allocated", "maximum PGA allocated",
             "total freeable PGA memory", "cache hit percentage", "over allocation count", "process count"]
WARN_PCT, CRIT_PCT = 75, 95                     # the resize procedure's own limits (sga_pga_oci_calc.sh)


def go(env, sid, pdb):
    pl = ",".join("'%s'" % p for p in PARAMS)
    gl = ",".join("'%s'" % p for p in PGA_STATS)
    out = sql_run(env, sid, """
SELECT %(i)s FROM v$instance;
SELECT %(p)s FROM v$parameter WHERE name IN (%(pl)s);
SELECT %(c)s FROM v$sga_dynamic_components;
SELECT %(s)s FROM v$sgainfo;
SELECT %(g)s FROM v$pgastat WHERE name IN (%(gl)s);
SELECT %(o)s FROM v$osstat WHERE stat_name IN ('PHYSICAL_MEMORY_BYTES','NUM_CPUS','FREE_MEMORY_BYTES');
""" % {"i": row("I", "instance_name", "status", "version"), "p": row("P", "name", "value"), "pl": pl,
       "c": row("C", "component", "current_size", "min_size", "max_size", "oper_count", "last_oper_type", "last_oper_mode"),
       "s": row("S", "name", "bytes", "resizeable"), "g": row("G", "name", "value", "unit"), "gl": gl, "o": row("O", "stat_name", "value")}, timeout=60)
    need_instance(out)
    rows, errs = parse(out)
    warnings = []
    if not rows.get("I"):
        raise RuntimeError(errs[0] if errs else "no data returned")
    for tag, label in (("P", "parameters"), ("C", "SGA components"), ("S", "SGA info"), ("G", "PGA statistics"), ("O", "OS statistics")):
        if not rows.get(tag):
            warnings.append("%s not available" % label)

    par = {r[0]: num(r[1]) if r[1].lstrip("-").isdigit() else r[1] for r in rows.get("P", [])}
    comps = [{"component": r[0], "current": num(r[1]), "min": num(r[2]), "max": num(r[3]), "ops": num(r[4]), "last_op": r[5] if r[5] != " " else None,
              "last_mode": r[6] if r[6] != " " else None} for r in rows.get("C", []) if num(r[1])]
    info = {r[0]: {"bytes": num(r[1]), "resizeable": r[2]} for r in rows.get("S", [])}
    pga = {r[0]: {"value": num(r[1]), "unit": r[2]} for r in rows.get("G", [])}
    osr = {r[0]: num(r[1]) for r in rows.get("O", [])}

    def p(n):
        v = par.get(n)
        return v if isinstance(v, (int, float)) else None
    mem_t, sga_t = p("memory_target"), p("sga_target")
    mode = "AMM" if (mem_t or 0) > 0 else "ASMM" if (sga_t or 0) > 0 else "MANUAL"
    sga_max = (info.get("Maximum SGA Size") or {}).get("bytes") or p("sga_max_size")
    sga_free = (info.get("Free SGA Memory Available") or {}).get("bytes")
    sga_used = (sga_max - sga_free) if (sga_max is not None and sga_free is not None) else None
    pga_t = p("pga_aggregate_target")
    pga_limit = p("pga_aggregate_limit")
    ram = osr.get("PHYSICAL_MEMORY_BYTES")
    # what the instance is PLANNED to take from the server: AMM = memory_target; otherwise SGA ceiling + PGA target
    planned = mem_t if mode == "AMM" else ((sga_max or sga_t or 0) + (pga_t or 0)) or None
    check = {"planned_bytes": planned, "ram_bytes": ram, "pct": None, "level": "unknown", "warn_pct": WARN_PCT, "crit_pct": CRIT_PCT}
    if planned and ram:
        check["pct"] = round(planned * 100.0 / ram, 1)
        check["level"] = "crit" if check["pct"] > CRIT_PCT else "warn" if check["pct"] > WARN_PCT else "ok"
    breakdown = []
    for label, key in (("Buffer cache", "Buffer Cache Size"), ("Shared pool", "Shared Pool Size"), ("Large pool", "Large Pool Size"), ("Java pool", "Java Pool Size"),
                       ("Streams pool", "Streams Pool Size"), ("Log buffer", "Redo Buffers"), ("Fixed SGA", "Fixed SGA Size")):
        b = (info.get(key) or {}).get("bytes")
        if b:
            breakdown.append({"label": label, "bytes": b})
    return {"instance": dict(zip(["name", "status", "version"], rows["I"][0])), "mode": mode, "params": par,
            "sga": {"target": sga_t, "max": sga_max, "in_use": sga_used, "free": sga_free, "breakdown": breakdown, "components": comps,
                    "granule": (info.get("Granule Size") or {}).get("bytes")},
            "pga": {"target": pga_t, "limit": pga_limit, "limit_ratio": round(pga_limit / pga_t, 2) if pga_t and pga_limit else None,
                    "in_use": (pga.get("total PGA inuse") or {}).get("value"), "allocated": (pga.get("total PGA allocated") or {}).get("value"),
                    "max_allocated": (pga.get("maximum PGA allocated") or {}).get("value"), "freeable": (pga.get("total freeable PGA memory") or {}).get("value"),
                    "cache_hit_pct": (pga.get("cache hit percentage") or {}).get("value"), "over_allocations": (pga.get("over allocation count") or {}).get("value"),
                    "processes": (pga.get("process count") or {}).get("value")},
            "os": {"ram_bytes": ram, "cpus": osr.get("NUM_CPUS"), "free_bytes": osr.get("FREE_MEMORY_BYTES")}, "ram_check": check, "warnings": warnings}


if __name__ == "__main__":
    sys.exit(entry("read_instance", go))
