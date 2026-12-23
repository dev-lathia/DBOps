#!/usr/bin/env python3
"""read_relations --dbsid SID [--pdb NAME] --mode object|tablespace|database [--owner O --object N] [--tablespace T] — READ action (local sysdba).

Batch 27 Part B. ONE shared read behind every "Map" button: the IMMEDIATE neighbourhood (ring 1) of one focus entity as a small read-only
graph {nodes, edges}. The UI re-calls it with a neighbour as the new focus to "drill" — that is the lazy expand; nothing is ever walked recursively here.

  object     : a table / view / package / ... — depends on, used by (DBA_DEPENDENCIES), granted to (DBA_TAB_PRIVS: users + roles), schema + tablespace
               it lives in, indexes (with their columns and kind), partition count, FK parents / children (DBA_CONSTRAINTS).
               1.26.0 (Batch 64, roadmap F-7): + its primary key / unique / check constraints (DBA_CONSTRAINTS; the NOT NULL checks Oracle
               names itself are left out) with their columns and state, the triggers ON it (DBA_TRIGGERS; listed once, here, not again under
               "used by"), and the sequences behind its identity columns (DBA_TAB_IDENTITY_COLS, 12c+; on an older release that one query is
               skipped silently).
  tablespace : its datafiles (DBA_DATA_FILES / DBA_TEMP_FILES), the schemas that own segments in it (top 15 by size) and its 10 largest segments.
  principal  : a user or role — default / temporary tablespace and profile, quotas, roles granted, what it owns (by type + its 10 largest tables),
               privilege counts and, for a role, who holds it (users + roles).
  database   : root/non-CDB -> PDBs, tablespaces, Data Guard peers (V$ARCHIVE_DEST_STATUS / V$DATAGUARD_CONFIG), listeners (parameters).
               with --pdb  -> that PDB: tablespaces (+ datafile counts) and its non-Oracle users.
Everything is capped (500 nodes / 2000 edges; per-group caps shown as truncated). Identifiers are validated; SQL text is fixed. Nothing is changed.
A database that is only MOUNTED answers {"state":"not_open"} (the dictionary needs an open database) — not an error.
"""
import sys

from _syssql import arg, entry, ident_arg, need_instance, num, parse, row, sql_run

NODE_CAP, EDGE_CAP = 500, 2000
GROUP_CAP = 150          # per relation group (used-by, granted-to, ...): the rest is counted, not drawn
SEG_TYPES = ("TABLE", "TABLE PARTITION", "TABLE SUBPARTITION", "INDEX", "INDEX PARTITION", "INDEX SUBPARTITION", "LOBSEGMENT", "LOBINDEX")


class Graph:
    def __init__(self):
        self.nodes, self.edges, self.counts, self.truncated, self._e = {}, [], {}, {}, set()

    def node(self, nid, ntype, name, **meta):
        if nid not in self.nodes:
            if len(self.nodes) >= NODE_CAP:
                self.truncated["nodes"] = True
                return False
            self.nodes[nid] = dict({"id": nid, "type": ntype, "name": name}, **{k: v for k, v in meta.items() if v not in (None, "")})
        return True

    def edge(self, a, b, kind):
        if a not in self.nodes or b not in self.nodes or (a, b, kind) in self._e:
            return
        if len(self.edges) >= EDGE_CAP:
            self.truncated["edges"] = True
            return
        self._e.add((a, b, kind)); self.edges.append({"from": a, "to": b, "kind": kind})
        self.counts[kind] = self.counts.get(kind, 0) + 1

    def group(self, kind, rows, make, link):
        """Add up to GROUP_CAP rows of one relation group; remember if the group was cut."""
        rows = list(rows)
        if len(rows) > GROUP_CAP:
            self.truncated[kind] = True          # 'more than GROUP_CAP' (the query fetched cap+1) — the UI says "+ more"
            rows = rows[:GROUP_CAP]
        for r in rows:
            nid = make(r)
            if nid:
                link(nid, r)


def capped(sql_select, cap=GROUP_CAP):
    """Fetch cap+1 rows so the caller can tell 'exactly cap' from 'more than cap'."""
    return "SELECT * FROM (%s) WHERE ROWNUM <= %d" % (sql_select, cap + 1)


def oid(owner, name):
    return "OBJ:%s.%s" % (owner, name)


CONS_KIND = {"P": "PRIMARY KEY", "U": "UNIQUE", "C": "CHECK"}


def _at(r, i):
    """Field i of a parsed row, or None (a row from an older script / a blank value)."""
    return r[i] if len(r) > i and r[i] not in ("", None) else None


def _drop_identity_gap(out, errs):
    """1.26.0: DBA_TAB_IDENTITY_COLS does not exist before 12c. Its query is bracketed by @@MK1 / @@MK2; an ORA-00942 printed between
    the two markers is that missing view (an older release), not a problem worth a warning — every other error is kept."""
    a, b = out.find("@@MK1"), out.find("@@MK2")
    if a < 0 or b < a or "ORA-00942" not in out[a:b]:
        return errs
    dropped = False
    keep = []
    for e in errs:
        if not dropped and e.startswith("ORA-00942"):
            seg = out[a:b]
            if e[:60] in seg:
                dropped = True
                continue
        keep.append(e)
    return keep


def do_object(env, sid, pdb, g):
    owner, name = ident_arg("--owner"), ident_arg("--object")
    o, n = owner, name
    body = """
SELECT %(o)s FROM dba_objects WHERE owner = '%(O)s' AND object_name = '%(N)s' AND object_type NOT IN ('PACKAGE BODY','TYPE BODY','INDEX PARTITION','TABLE PARTITION','TABLE SUBPARTITION','INDEX SUBPARTITION','LOB') AND ROWNUM = 1;
SELECT %(t)s FROM dba_tables WHERE owner = '%(O)s' AND table_name = '%(N)s';
%(d)s;
SELECT %(dsys)s FROM dba_dependencies WHERE owner = '%(O)s' AND name = '%(N)s' AND referenced_owner IN ('SYS','PUBLIC');
%(u)s;
%(gr)s;
%(ix)s;
SELECT %(pc)s FROM dba_tab_partitions WHERE table_owner = '%(O)s' AND table_name = '%(N)s';
%(fp)s;
%(fc)s;
%(cn)s;
%(tr)s;
SELECT '@@MK1' FROM dual;
SELECT %(sq)s FROM dba_tab_identity_cols WHERE owner = '%(O)s' AND table_name = '%(N)s';
SELECT '@@MK2' FROM dual;
""" % {
        "O": o, "N": n,
        "o": row("O", "object_type", "status", "TO_CHAR(last_ddl_time,'YYYY-MM-DD HH24:MI:SS')"),
        "t": row("T", "tablespace_name", "partitioned", "num_rows"),
        "d": "SELECT %s FROM (%s)" % (row("D", "referenced_owner", "referenced_name", "referenced_type"),
             capped("SELECT DISTINCT referenced_owner, referenced_name, referenced_type FROM dba_dependencies WHERE owner = '%s' AND name = '%s' AND referenced_owner NOT IN ('SYS','PUBLIC') ORDER BY 1, 2" % (o, n))),
        "dsys": row("Y", "COUNT(DISTINCT referenced_name)"),
        "u": "SELECT %s FROM (%s)" % (row("U", "owner", "name", "type"),
             capped("SELECT DISTINCT owner, name, type FROM dba_dependencies WHERE referenced_owner = '%s' AND referenced_name = '%s' AND NOT (owner = '%s' AND name = '%s') ORDER BY 1, 2" % (o, n, o, n))),
        "gr": "SELECT %s FROM (%s)" % (row("G", "grantee", "privilege", "grantable", "kind"),
              capped("SELECT p.grantee, p.privilege, p.grantable, CASE WHEN r.role IS NOT NULL THEN 'ROLE' ELSE 'USER' END kind FROM dba_tab_privs p LEFT JOIN dba_roles r ON r.role = p.grantee WHERE p.owner = '%s' AND p.table_name = '%s' ORDER BY 1, 2" % (o, n), cap=2000)),
        "ix": "SELECT %s FROM (%s)" % (row("I", "owner", "index_name", "status", "uniqueness", "index_type", "cols"),
              capped("SELECT i.owner, i.index_name, i.status, i.uniqueness, i.index_type, (SELECT LISTAGG(ic.column_name, ', ') WITHIN GROUP (ORDER BY ic.column_position) "
                     "FROM dba_ind_columns ic WHERE ic.index_owner = i.owner AND ic.index_name = i.index_name AND ic.column_position <= 8) cols "
                     "FROM dba_indexes i WHERE i.table_owner = '%s' AND i.table_name = '%s' ORDER BY 2" % (o, n))),
        "pc": row("P", "COUNT(*)"),
        "fp": "SELECT %s FROM (%s)" % (row("FP", "powner", "ptable", "cname"),
              capped("SELECT DISTINCT p.owner powner, p.table_name ptable, c.constraint_name cname FROM dba_constraints c JOIN dba_constraints p ON p.owner = c.r_owner AND p.constraint_name = c.r_constraint_name WHERE c.constraint_type = 'R' AND c.owner = '%s' AND c.table_name = '%s'" % (o, n))),
        "fc": "SELECT %s FROM (%s)" % (row("FC", "cowner", "ctable", "cname"),
              capped("SELECT DISTINCT c.owner cowner, c.table_name ctable, c.constraint_name cname FROM dba_constraints c WHERE c.constraint_type = 'R' AND (c.r_owner, c.r_constraint_name) IN (SELECT owner, constraint_name FROM dba_constraints WHERE owner = '%s' AND table_name = '%s' AND constraint_type IN ('P','U'))" % (o, n))),
        # 1.26.0 (F-7): constraints (P / U / named checks), triggers on it, identity sequences
        "cn": "SELECT %s FROM (%s)" % (row("C", "constraint_name", "constraint_type", "status", "validated", "cols"),
              capped("SELECT c.constraint_name, c.constraint_type, c.status, c.validated, (SELECT LISTAGG(cc.column_name, ', ') WITHIN GROUP (ORDER BY cc.position) "
                     "FROM dba_cons_columns cc WHERE cc.owner = c.owner AND cc.constraint_name = c.constraint_name AND NVL(cc.position, 1) <= 8) cols "
                     "FROM dba_constraints c WHERE c.owner = '%s' AND c.table_name = '%s' AND (c.constraint_type IN ('P','U') OR (c.constraint_type = 'C' AND c.generated = 'USER NAME')) "
                     "ORDER BY DECODE(c.constraint_type, 'P', 1, 'U', 2, 3), 1" % (o, n))),
        "tr": "SELECT %s FROM (%s)" % (row("TR", "owner", "trigger_name", "trigger_type", "triggering_event", "status"),
              capped("SELECT owner, trigger_name, trigger_type, triggering_event, status FROM dba_triggers WHERE table_owner = '%s' AND table_name = '%s' ORDER BY 2" % (o, n))),
        "sq": row("S", "column_name", "sequence_name"),
    }
    out = sql_run(env, sid, body, container=pdb, timeout=90)
    need_instance(out)
    rows, errs = parse(out)
    errs = _drop_identity_gap(out, errs)
    info = (rows.get("O") or [None])[0]
    focus = oid(owner, name)
    if not info:
        return {"found": False, "message": "%s.%s was not found in this %s." % (owner, name, "PDB" if pdb else "database"), "warnings": errs[:3]}
    g.node(focus, (info[0] or "OBJECT").upper(), "%s.%s" % (owner, name), status=info[1], last_ddl=info[2], focus=True)
    def has(tag):
        return rows.get(tag, [])

    # where it lives: schema (+ tablespace for storage objects) (+ PDB)
    g.node("SCHEMA:" + owner, "SCHEMA", owner); g.edge(focus, "SCHEMA:" + owner, "part_of")
    t = (has("T") or [None])[0]
    if t and t[0]:
        g.node("TS:" + t[0], "TABLESPACE", t[0]); g.edge(focus, "TS:" + t[0], "part_of")
        g.nodes[focus].update({"partitioned": t[1], "num_rows": num(t[2])})
    if pdb:
        g.node("PDB:" + pdb, "PDB", pdb); g.edge("SCHEMA:" + owner, "PDB:" + pdb, "part_of")
    # depends on / used by
    g.group("depends_on", has("D"), lambda r: (oid(r[0], r[1]) if g.node(oid(r[0], r[1]), (r[2] or "OBJECT").upper(), "%s.%s" % (r[0], r[1])) else None), lambda nid, r: g.edge(focus, nid, "depends_on"))
    trig = {(r[0], r[1]) for r in has("TR")}     # 1.26.0: a trigger ON this object is listed once, under "trigger"
    g.group("used_by", [r for r in has("U") if not ((r[2] or "").upper() == "TRIGGER" and (r[0], r[1]) in trig)],
            lambda r: (oid(r[0], r[1]) if g.node(oid(r[0], r[1]), (r[2] or "OBJECT").upper(), "%s.%s" % (r[0], r[1])) else None), lambda nid, r: g.edge(nid, focus, "used_by"))
    sysn = num((has("Y") or [[0]])[0][0]) or 0
    # granted to: one node per grantee, privileges aggregated
    by_grantee = {}
    for r in has("G"):
        d = by_grantee.setdefault(r[0], {"kind": r[3] or "USER", "privs": []})
        d["privs"].append(r[1] + (" (grantable)" if (r[2] or "").upper() == "YES" else ""))
    gl = sorted(by_grantee.items())
    if len(gl) > GROUP_CAP:
        g.truncated["granted_to"] = len(gl) - GROUP_CAP; gl = gl[:GROUP_CAP]
    for gname, d in gl:
        nid = "%s:%s" % (d["kind"], gname)
        if g.node(nid, d["kind"], gname, privileges=", ".join(sorted(d["privs"]))[:200]):
            g.edge(focus, nid, "granted_to")
    g.group("index", has("I"), lambda r: ("OBJ:%s.%s" % (r[0], r[1]) if g.node("OBJ:%s.%s" % (r[0], r[1]), "INDEX", "%s.%s" % (r[0], r[1]), status=r[2], unique=r[3],
                                                                             index_type=_at(r, 4), columns=_at(r, 5)) else None), lambda nid, r: g.edge(focus, nid, "index"))
    # 1.26.0 (F-7): constraints, triggers, identity sequences
    g.group("constraint", has("C"), lambda r: ("CONS:%s.%s" % (owner, r[0]) if g.node("CONS:%s.%s" % (owner, r[0]), "CONSTRAINT", r[0], kind=CONS_KIND.get(r[1], r[1]),
                                                                                         status=r[2], validated=r[3], columns=_at(r, 4)) else None), lambda nid, r: g.edge(focus, nid, "constraint"))
    g.group("trigger", has("TR"), lambda r: (oid(r[0], r[1]) if g.node(oid(r[0], r[1]), "TRIGGER", "%s.%s" % (r[0], r[1]), timing=r[2], event=r[3], status=r[4]) else None),
            lambda nid, r: g.edge(focus, nid, "trigger"))
    g.group("sequence", has("S"), lambda r: (oid(owner, r[1]) if r[1] and g.node(oid(owner, r[1]), "SEQUENCE", "%s.%s" % (owner, r[1]), column=r[0], identity="YES") else None),
            lambda nid, r: g.edge(focus, nid, "sequence"))
    pc = num((has("P") or [[0]])[0][0]) or 0
    if pc:
        g.node("PARTS:" + focus, "PARTITIONS", "%d partition%s" % (pc, "" if pc == 1 else "s")); g.edge(focus, "PARTS:" + focus, "partitions")
    g.group("fk_parent", has("FP"), lambda r: (oid(r[0], r[1]) if g.node(oid(r[0], r[1]), "TABLE", "%s.%s" % (r[0], r[1])) else None), lambda nid, r: g.edge(focus, nid, "fk_parent"))
    g.group("fk_child", has("FC"), lambda r: (oid(r[0], r[1]) if g.node(oid(r[0], r[1]), "TABLE", "%s.%s" % (r[0], r[1])) else None), lambda nid, r: g.edge(nid, focus, "fk_child"))
    return {"found": True, "focus": {"id": focus, "type": g.nodes[focus]["type"], "name": g.nodes[focus]["name"], "owner": owner, "object": name},
            "hidden_sys_refs": sysn, "warnings": errs[:3]}


def do_tablespace(env, sid, pdb, g):
    ts = ident_arg("--tablespace")
    body = """
SELECT %(s)s FROM dba_tablespaces WHERE tablespace_name = '%(T)s';
SELECT %(df)s FROM (%(dfq)s);
SELECT %(ow)s FROM (SELECT owner, ROUND(SUM(bytes)/1024/1024/1024,2) gb, COUNT(*) n FROM dba_segments WHERE tablespace_name = '%(T)s' GROUP BY owner ORDER BY SUM(bytes) DESC) WHERE ROWNUM <= 16;
SELECT %(sg)s FROM (SELECT owner, segment_name, segment_type, ROUND(SUM(bytes)/1024/1024/1024,3) gb FROM dba_segments WHERE tablespace_name = '%(T)s' AND segment_type IN (%(types)s) GROUP BY owner, segment_name, segment_type ORDER BY SUM(bytes) DESC) WHERE ROWNUM <= 10;
""" % {"T": ts, "s": row("S", "status", "contents", "bigfile"),
       "df": row("F", "file_name", "gb", "auto"),
       "dfq": capped("SELECT file_name, ROUND(bytes/1024/1024/1024,2) gb, autoextensible auto FROM dba_data_files WHERE tablespace_name = '%s' UNION ALL SELECT file_name, ROUND(bytes/1024/1024/1024,2), autoextensible FROM dba_temp_files WHERE tablespace_name = '%s'" % (ts, ts), cap=200),
       "ow": row("W", "owner", "gb", "n"), "sg": row("X", "owner", "segment_name", "segment_type", "gb"),
       "types": ",".join("'%s'" % t for t in SEG_TYPES)}
    out = sql_run(env, sid, body, container=pdb, timeout=90)
    need_instance(out)
    rows, errs = parse(out)
    info = (rows.get("S") or [None])[0]
    if not info:
        return {"found": False, "message": "Tablespace %s was not found." % ts, "warnings": errs[:3]}
    focus = "TS:" + ts
    g.node(focus, "TABLESPACE", ts, status=info[0], contents=info[1], bigfile=info[2], focus=True)
    if pdb:
        g.node("PDB:" + pdb, "PDB", pdb); g.edge(focus, "PDB:" + pdb, "part_of")
    g.group("datafile", rows.get("F", []), lambda r: ("DF:" + r[0] if g.node("DF:" + r[0], "DATAFILE", r[0].rsplit("/", 1)[-1], path=r[0], gb=num(r[1]), autoextend=r[2]) else None), lambda nid, r: g.edge(focus, nid, "contains"))
    g.group("owner", rows.get("W", []), lambda r: ("SCHEMA:" + r[0] if g.node("SCHEMA:" + r[0], "SCHEMA", r[0], gb=num(r[1]), segments=num(r[2])) else None), lambda nid, r: g.edge(focus, nid, "holds"))
    g.group("segment", rows.get("X", []), lambda r: (oid(r[0], r[1]) if g.node(oid(r[0], r[1]), r[2].split(" ")[0] if r[2] else "OBJECT", "%s.%s" % (r[0], r[1]), gb=num(r[3])) else None), lambda nid, r: g.edge(focus, nid, "largest"))
    return {"found": True, "focus": {"id": focus, "type": "TABLESPACE", "name": ts, "tablespace": ts}, "warnings": errs[:3]}


def do_principal(env, sid, pdb, g):
    name = ident_arg("--principal")
    body = """
SELECT %(u)s FROM dba_users WHERE username = '%(N)s';
SELECT %(r)s FROM dba_roles WHERE role = '%(N)s';
%(gr)s;
%(qu)s;
SELECT %(ow)s FROM (SELECT object_type, COUNT(*) n, SUM(CASE WHEN status <> 'VALID' THEN 1 ELSE 0 END) bad FROM dba_objects WHERE owner = '%(N)s' GROUP BY object_type ORDER BY 2 DESC) WHERE ROWNUM <= 30;
SELECT %(tp)s FROM (SELECT segment_name, ROUND(SUM(bytes)/1024/1024/1024,3) gb FROM dba_segments WHERE owner = '%(N)s' AND segment_type IN ('TABLE','TABLE PARTITION','TABLE SUBPARTITION') GROUP BY segment_name ORDER BY SUM(bytes) DESC) WHERE ROWNUM <= 10;
SELECT %(sp)s FROM dba_sys_privs WHERE grantee = '%(N)s';
SELECT %(op)s FROM dba_tab_privs WHERE grantee = '%(N)s';
%(mb)s;
""" % {"N": name, "u": row("U", "account_status", "default_tablespace", "temporary_tablespace", "profile"), "r": row("R", "role"),
       "gr": "SELECT %s FROM (%s)" % (row("G", "granted_role", "admin_option", "default_role"), capped("SELECT granted_role, admin_option, default_role FROM dba_role_privs WHERE grantee = '%s' ORDER BY 1" % name)),
       "qu": "SELECT %s FROM (%s)" % (row("Q", "tablespace_name", "gb", "max_gb"), capped("SELECT tablespace_name, ROUND(bytes/1024/1024/1024,2) gb, CASE WHEN max_bytes = -1 THEN -1 ELSE ROUND(max_bytes/1024/1024/1024,2) END max_gb FROM dba_ts_quotas WHERE username = '%s' ORDER BY 1" % name)),
       "ow": row("W", "object_type", "n", "bad"), "tp": row("T", "segment_name", "gb"), "sp": row("S", "COUNT(*)"), "op": row("P", "COUNT(*)"),
       "mb": "SELECT %s FROM (%s)" % (row("M", "grantee", "admin_option", "kind"), capped("SELECT p.grantee, p.admin_option, CASE WHEN r.role IS NOT NULL THEN 'ROLE' ELSE 'USER' END kind FROM dba_role_privs p LEFT JOIN dba_roles r ON r.role = p.grantee WHERE p.granted_role = '%s' ORDER BY 1" % name))}
    out = sql_run(env, sid, body, container=pdb, timeout=90)
    need_instance(out)
    rows, errs = parse(out)
    u = (rows.get("U") or [None])[0]
    is_role = bool(rows.get("R"))
    if not u and not is_role:
        return {"found": False, "message": "%s is not a user or role in this %s." % (name, "PDB" if pdb else "database"), "warnings": errs[:3]}
    kind = "USER" if u else "ROLE"
    focus = "%s:%s" % (kind, name)
    g.node(focus, kind, name, status=(u[0] if u else None), focus=True)
    if u:
        if u[1]:
            g.node("TS:" + u[1], "TABLESPACE", u[1], note="default tablespace"); g.edge(focus, "TS:" + u[1], "storage")
        if u[2]:
            g.node("TS:" + u[2], "TABLESPACE", u[2], note="temporary tablespace"); g.edge(focus, "TS:" + u[2], "storage")
        if u[3]:
            g.node("PROFILE:" + u[3], "PROFILE", u[3]); g.edge(focus, "PROFILE:" + u[3], "storage")
    g.group("has_role", rows.get("G", []), lambda r: ("ROLE:" + r[0] if g.node("ROLE:" + r[0], "ROLE", r[0], admin=r[1], default=r[2]) else None), lambda nid, r: g.edge(focus, nid, "has_role"))
    g.group("quota", rows.get("Q", []), lambda r: ("TS:" + r[0] if g.node("TS:" + r[0], "TABLESPACE", r[0]) else None), lambda nid, r: g.edge(focus, nid, "quota"))
    for r in rows.get("W", []):
        label = "%s (%s)" % (r[0], num(r[1]))
        if g.node("OTYPE:%s:%s" % (name, r[0]), "OBJECT_GROUP", label, invalid=num(r[2]) or 0, status=("INVALID" if (num(r[2]) or 0) else None)):
            g.edge(focus, "OTYPE:%s:%s" % (name, r[0]), "owns")
    g.group("owns_largest", rows.get("T", []), lambda r: (oid(name, r[0]) if g.node(oid(name, r[0]), "TABLE", "%s.%s" % (name, r[0]), gb=num(r[1])) else None), lambda nid, r: g.edge(focus, nid, "owns_largest"))
    for tag, label, n in (("S", "System privileges", rows.get("S")), ("P", "Object privileges", rows.get("P"))):
        cnt = num((n or [[0]])[0][0]) or 0
        if cnt and g.node("PRIVS:%s:%s" % (tag, name), "PRIVILEGES", "%s (%d)" % (label, cnt)):
            g.edge(focus, "PRIVS:%s:%s" % (tag, name), "privs")
    g.group("held_by", rows.get("M", []), lambda r: ("%s:%s" % (r[2], r[0]) if g.node("%s:%s" % (r[2], r[0]), r[2], r[0], admin=r[1]) else None), lambda nid, r: g.edge(nid, focus, "held_by"))
    return {"found": True, "focus": {"id": focus, "type": kind, "name": name, "principal": name}, "warnings": errs[:3]}


def do_database(env, sid, pdb, g):
    if pdb:
        body = """
SELECT %(ts)s FROM (SELECT t.tablespace_name, t.contents, t.status, (SELECT COUNT(*) FROM dba_data_files f WHERE f.tablespace_name = t.tablespace_name) n FROM dba_tablespaces t ORDER BY 1) WHERE ROWNUM <= 101;
SELECT %(us)s FROM (SELECT username, account_status FROM dba_users WHERE oracle_maintained = 'N' ORDER BY 1) WHERE ROWNUM <= 151;
""" % {"ts": row("S", "tablespace_name", "contents", "status", "n"), "us": row("U", "username", "account_status")}
        out = sql_run(env, sid, body, container=pdb, timeout=60)
        need_instance(out)
        rows, errs = parse(out)
        focus = "PDB:" + pdb
        g.node(focus, "PDB", pdb, focus=True)
        g.group("tablespace", rows.get("S", []), lambda r: ("TS:" + r[0] if g.node("TS:" + r[0], "TABLESPACE", r[0], contents=r[1], status=r[2], datafiles=num(r[3])) else None), lambda nid, r: g.edge(focus, nid, "contains"))
        g.group("user", rows.get("U", []), lambda r: ("USER:" + r[0] if g.node("USER:" + r[0], "USER", r[0], status=r[1]) else None), lambda nid, r: g.edge(focus, nid, "contains"))
        return {"found": True, "focus": {"id": focus, "type": "PDB", "name": pdb}, "warnings": errs[:3]}
    body = """
SELECT %(f)s FROM v$database;
SELECT %(pd)s FROM v$pdbs WHERE name <> 'PDB$SEED';
SELECT %(ts)s FROM (SELECT tablespace_name, contents, status FROM dba_tablespaces ORDER BY 1) WHERE ROWNUM <= 101;
SELECT %(de)s FROM v$archive_dest_status s JOIN v$archive_dest d ON d.dest_id = s.dest_id WHERE s.status <> 'INACTIVE' AND d.target = 'STANDBY';
SELECT %(dc)s FROM v$dataguard_config;
SELECT %(ls)s FROM v$parameter WHERE name IN ('local_listener','remote_listener') AND value IS NOT NULL;
""" % {"f": row("F", "db_unique_name", "database_role", "open_mode", "cdb"),
       "pd": row("P", "name", "open_mode"), "ts": row("S", "tablespace_name", "contents", "status"),
       "de": row("D", "d.db_unique_name", "s.status", "s.recovery_mode"), "dc": row("C", "db_unique_name", "dest_role"),
       "ls": row("L", "name", "SUBSTR(value,1,200)")}
    out = sql_run(env, sid, body, timeout=60)
    need_instance(out)
    rows, errs = parse(out)
    f = (rows.get("F") or [[sid, None, None, None]])[0] + [None] * 4
    name = f[0] or sid
    focus = "DB:" + name
    g.node(focus, "DATABASE", name, role=f[1], open_mode=f[2], cdb=f[3], focus=True)
    g.group("pdb", rows.get("P", []), lambda r: ("PDB:" + r[0] if g.node("PDB:" + r[0], "PDB", r[0], open_mode=r[1]) else None), lambda nid, r: g.edge(focus, nid, "contains"))
    g.group("tablespace", rows.get("S", []), lambda r: ("TS:" + r[0] if g.node("TS:" + r[0], "TABLESPACE", r[0], contents=r[1], status=r[2]) else None), lambda nid, r: g.edge(focus, nid, "contains"))
    peers = {}
    for r in rows.get("D", []): peers[r[0]] = {"role": "STANDBY", "status": r[1], "recovery": r[2]}
    for r in rows.get("C", []):
        if r[0] and r[0].upper() != (name or "").upper(): peers.setdefault(r[0], {"role": r[1]})
    for pname, d in sorted(peers.items()):
        if pname and g.node("PEER:" + pname, "PEER", pname, **d): g.edge(focus, "PEER:" + pname, "peer")
    for r in rows.get("L", []):
        if g.node("LSNR:" + r[0], "LISTENER", r[0], value=r[1]): g.edge(focus, "LSNR:" + r[0], "listener")
    return {"found": True, "focus": {"id": focus, "type": "DATABASE", "name": name}, "warnings": errs[:3]}


def go(env, sid, pdb):
    mode = (arg("--mode") or "").lower()
    if mode not in ("object", "tablespace", "database", "principal"):
        sys.stderr.write("--mode must be object|tablespace|database|principal\n")
        sys.exit(2)
    g = Graph()
    res = {"object": do_object, "tablespace": do_tablespace, "database": do_database, "principal": do_principal}[mode](env, sid, pdb, g)
    res.update({"mode": mode, "pdb": pdb, "nodes": list(g.nodes.values()), "edges": g.edges, "counts": g.counts,
                "truncated": g.truncated, "caps": {"nodes": NODE_CAP, "edges": EDGE_CAP, "group": GROUP_CAP}})
    return res


if __name__ == "__main__":
    sys.exit(entry("read_relations", go))
