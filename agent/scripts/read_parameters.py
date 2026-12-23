#!/usr/bin/env python3
"""read_parameters --dbsid SID — READ action (local sysdba; instance level: CDB / non-CDB root). Every documented initialisation
parameter: value, type, default or changed, whether a change needs a restart, whether it is in the spfile, and a short description.
Sources: V$PARAMETER (running values) + V$SPPARAMETER (what the spfile specifies). Values that look like they contain a credential
are hidden. Hidden (underscore) parameters are not listed — Oracle does not expose them in V$PARAMETER."""
import sys

from _syssql import SECRET_RE, entry, need_instance, parse, row, sql_run

TYPES = {"1": "boolean", "2": "string", "3": "integer", "4": "file", "5": "reserved", "6": "big integer"}
CAP = 1500


def go(env, sid, pdb):
    out = sql_run(env, sid, """
SELECT %(i)s FROM v$instance;
SELECT %(p)s FROM v$parameter p LEFT JOIN (SELECT name, MAX(DECODE(isspecified,'TRUE',1,0)) sp FROM v$spparameter GROUP BY name) s ON s.name = p.name ORDER BY p.name;
SELECT %(f)s FROM v$parameter WHERE name = 'spfile';
""" % {"i": row("I", "instance_name"),
       "p": row("P", "p.name", "p.type", "SUBSTR(p.display_value,1,400)", "p.isdefault", "p.ismodified", "p.issys_modifiable", "p.isses_modifiable",
                "p.isbasic", "NVL(s.sp,0)", "SUBSTR(p.description,1,160)"),
       "f": row("F", "SUBSTR(value,1,300)")}, timeout=60)
    need_instance(out)
    rows, errs = parse(out)
    if not rows.get("I"):
        raise RuntimeError(errs[0] if errs else "no data returned")
    params = []
    for r in rows.get("P", [])[:CAP]:
        r = r + [""] * (10 - len(r))
        name, typ, val, isdef, ismod, sysmod, sesmod, basic, insp, desc = r[:10]
        if SECRET_RE.search(val or ""):
            val = "***"
        params.append({"name": name, "type": TYPES.get(typ, typ), "value": "" if val == " " else val, "default": isdef == "TRUE",
                       "modified": ismod if ismod in ("MODIFIED", "SYSTEM_MOD") else None, "restart_required": sysmod == "FALSE",
                       "sys_modifiable": sysmod, "session_modifiable": sesmod == "TRUE", "basic": basic == "TRUE", "in_spfile": insp == "1",
                       "description": "" if desc == " " else desc})
    if not params:
        raise RuntimeError(errs[0] if errs else "no parameters returned")
    sp = (rows.get("F") or [[""]])[0][0].strip()
    return {"instance": rows["I"][0][0], "count": len(params), "truncated": len(rows.get("P", [])) > CAP, "spfile": sp or None, "using_spfile": bool(sp),
            "params": params, "warnings": []}


if __name__ == "__main__":
    sys.exit(entry("read_parameters", go))
