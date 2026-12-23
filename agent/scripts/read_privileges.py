#!/usr/bin/env python3
"""read_privileges --dbsid SID [--pdb NAME] --mode principals|grants|object|members [--principal P] [--owner O --object N] [--expand ROLE]
READ action (local sysdba). Who has what, from Oracle's own grant views (DBA_USERS, DBA_ROLES, DBA_SYS_PRIVS, DBA_ROLE_PRIVS, DBA_TAB_PRIVS,
DBA_OBJECTS). Nothing here changes anything.

  principals : every user and role with grant counts (and PUBLIC), so the UI can list and search them.
  grants     : ONE principal — direct system / role / object grants, plus EFFECTIVE access through the full role closure (with the path and
               whether each role is enabled by default) and through PUBLIC. Object privileges held through Oracle-maintained roles are
               counted, not listed, unless that role is passed in --expand (keeps the answer small).
  object     : ONE object — everyone who can reach it: owner, direct grants, via roles (transitively, down to the users), via PUBLIC and via
               system "ANY" privileges. With --principal it also answers "does X have access to O.N?" yes/no with every reason.
  members    : ONE role — direct grantees and every user that holds it transitively (with path).
Notes: the grant views carry GRANTOR only for object privileges, so "granted by" is object-level. Common/local (COMMON = YES) is per container: run in
the root for common grants, in a PDB for local ones. All identifiers are validated; SQL text is fixed."""
import sys

from _syssql import IDENT_RE, arg, entry, ident_arg, need_instance, num, parse, row, sql_run

OBJ_CAP = 3000
SYS_CAP = 5000
EDGE_CAP = 100000
MEMBER_CAP = 3000
PUBLIC = "PUBLIC"

# system "ANY" privileges that reach an object of a given type (they do NOT reach SYS-owned objects unless SELECT ANY DICTIONARY etc.)
ANY_BY_TYPE = {
    "TABLE": ["SELECT ANY TABLE", "INSERT ANY TABLE", "UPDATE ANY TABLE", "DELETE ANY TABLE", "ALTER ANY TABLE", "DROP ANY TABLE", "LOCK ANY TABLE", "FLASHBACK ANY TABLE", "READ ANY TABLE", "COMMENT ANY TABLE"],
    "SEQUENCE": ["SELECT ANY SEQUENCE", "ALTER ANY SEQUENCE", "DROP ANY SEQUENCE"],
    "PROCEDURE": ["EXECUTE ANY PROCEDURE", "ALTER ANY PROCEDURE", "DROP ANY PROCEDURE", "DEBUG ANY PROCEDURE"],
    "TYPE": ["EXECUTE ANY TYPE", "ALTER ANY TYPE", "DROP ANY TYPE"],
}
TYPE_GROUP = {"TABLE": "TABLE", "VIEW": "TABLE", "MATERIALIZED VIEW": "TABLE", "SEQUENCE": "SEQUENCE", "PROCEDURE": "PROCEDURE", "FUNCTION": "PROCEDURE",
              "PACKAGE": "PROCEDURE", "TYPE": "TYPE"}


def any_privs_for(object_type):
    return ANY_BY_TYPE.get(TYPE_GROUP.get((object_type or "").upper()), [])


def closure(edges, start):
    """Roles reachable from `start` through role grants. edges: {grantee: [(role, admin_option(bool), default_role(bool))]}.
    -> {role: {"path": [start, ..., role], "admin": bool (admin option on the LAST hop), "enabled": bool}}.
    `enabled` = the first hop is a default role (roles granted to a role are enabled whenever the parent is). Shortest path wins; cycles are safe."""
    out, queue = {}, [(start, [start], True)]
    seen = {start}
    while queue:
        node, path, enabled = queue.pop(0)
        for role, adm, dflt in edges.get(node, []):
            if role in seen:
                continue
            seen.add(role)
            en = (dflt if node == start else enabled)
            out[role] = {"path": path + [role], "admin": adm, "enabled": en}
            queue.append((role, path + [role], en))
    return out


def build_rev(edges):
    """R14: reverse role graph {role: [grantees that hold it]}, built ONCE and reused. holders() used to
    rebuild this on every call (O(source-roles x edges)) — the timeout on heavily-granted objects."""
    rev = {}
    for g, lst in edges.items():
        for r, _a, _d in lst:
            rev.setdefault(r, []).append(g)
    return rev


def holders(edges, role, cap=MEMBER_CAP, rev=None):
    """Every grantee that holds `role`, directly or through other roles. -> {grantee: path from grantee down to role}.
    Pass a pre-built `rev` (from build_rev) to avoid rebuilding the reverse graph on every call."""
    if rev is None:
        rev = build_rev(edges)
    out, queue, seen = {}, [(role, [role])], {role}
    while queue and len(out) < cap:
        node, path = queue.pop(0)
        for g in sorted(rev.get(node, [])):
            if g in seen:
                continue
            seen.add(g)
            out[g] = [g] + path
            queue.append((g, [g] + path))
    return out


def _in(names):
    return ",".join("'%s'" % n for n in names if IDENT_RE.fullmatch(n)) or "''"


def _edges(rows_e):
    e = {}
    for g, r, adm, dflt in rows_e:
        e.setdefault(g, []).append((r, adm == "YES", dflt != "NO"))
    return e


def _kind(users, roles, name):
    return "USER" if name in users else "ROLE" if name in roles else "PUBLIC" if name == PUBLIC else None


def do_principals(env, sid, pdb):
    out = sql_run(env, sid, "\n".join([
        "SELECT %s FROM dba_users;" % row("U", "username", "account_status", "oracle_maintained", "common"),
        "SELECT %s FROM dba_roles;" % row("R", "role", "oracle_maintained", "common"),
        "SELECT %s FROM dba_sys_privs GROUP BY grantee;" % row("S", "grantee", "COUNT(*)"),
        "SELECT %s FROM dba_role_privs GROUP BY grantee;" % row("G", "grantee", "COUNT(*)"),
        "SELECT %s FROM dba_role_privs GROUP BY granted_role;" % row("M", "granted_role", "COUNT(*)"),
        "SELECT %s FROM dba_tab_privs GROUP BY grantee;" % row("T", "grantee", "COUNT(*)"),
    ]), container=pdb, timeout=120)
    need_instance(out)
    rows, errs = parse(out)
    if not rows.get("U") and not rows.get("R"):
        raise RuntimeError(errs[0] if errs else "no data returned")
    cnt = {t: {r[0]: num(r[1]) for r in rows.get(t, [])} for t in "SGMT"}
    people = []
    for name, st, om, common in rows.get("U", []):
        people.append({"name": name, "kind": "USER", "status": st, "oracle_maintained": om == "Y", "common": common == "YES"})
    for name, om, common in rows.get("R", []):
        people.append({"name": name, "kind": "ROLE", "status": None, "oracle_maintained": om == "Y", "common": common == "YES"})
    if PUBLIC in cnt["T"] or PUBLIC in cnt["S"]:
        people.append({"name": PUBLIC, "kind": "PUBLIC", "status": None, "oracle_maintained": True, "common": True})
    for p in people:
        p["sys_privs"] = cnt["S"].get(p["name"], 0)
        p["roles"] = cnt["G"].get(p["name"], 0)
        p["object_privs"] = cnt["T"].get(p["name"], 0)
        p["members"] = cnt["M"].get(p["name"], 0) if p["kind"] == "ROLE" else None
    return {"pdb": pdb, "principals": people, "warnings": []}


def do_grants(env, sid, pdb):
    p = ident_arg("--principal")
    expand = ident_arg("--expand", required=False)
    out = sql_run(env, sid, "\n".join([
        "SELECT %s FROM dba_users WHERE username = '%s';" % (row("KU", "account_status", "oracle_maintained"), p),
        "SELECT %s FROM dba_roles WHERE role = '%s';" % (row("KR", "oracle_maintained"), p),
        "SELECT %s FROM dba_role_privs WHERE grantee IN ('%s','PUBLIC') OR grantee IN (SELECT role FROM dba_roles) FETCH FIRST %d ROWS ONLY;" % (row("E", "grantee", "granted_role", "admin_option", "default_role"), p, EDGE_CAP),
        "SELECT %s FROM dba_sys_privs WHERE grantee = '%s' ORDER BY privilege;" % (row("SP", "privilege", "admin_option", "common"), p),
        "SELECT %s FROM dba_role_privs WHERE grantee = '%s' ORDER BY granted_role;" % (row("RP", "granted_role", "admin_option", "default_role", "common"), p),
        "SELECT %s FROM dba_tab_privs WHERE grantee = '%s' ORDER BY owner, table_name, privilege FETCH FIRST %d ROWS ONLY;" % (row("OP", "owner", "table_name", "privilege", "grantor", "grantable", "type", "common"), p, OBJ_CAP + 1),
    ]), container=pdb, timeout=120)
    need_instance(out)
    rows, errs = parse(out)
    ku, kr = rows.get("KU"), rows.get("KR")
    kind = "USER" if ku else "ROLE" if kr else "PUBLIC" if p == PUBLIC else None
    if kind is None:
        return {"principal": p, "kind": "NOT_FOUND", "pdb": pdb}
    om = (ku[0][1] if ku else kr[0][0] if kr else "Y") == "Y"
    edges = _edges(rows.get("E", []))
    direct_roles = [{"role": r[0], "admin": r[1] == "YES", "default": r[2] != "NO", "common": r[3] == "YES"} for r in rows.get("RP", [])]
    cl = closure(edges, p) if p != PUBLIC else {}
    pub_cl = closure(edges, PUBLIC) if p != PUBLIC else {}
    for r, v in pub_cl.items():
        if r not in cl:
            v["via_public"] = True
            cl[r] = v
    names = sorted(cl)
    # role metadata + privileges of every role in the closure (second statement set; identifiers come from the dictionary and are re-validated)
    meta, rsys, robj, rcount = {}, {}, {}, {}
    if names:
        inl = _in(names)
        out2 = sql_run(env, sid, "\n".join([
            "SELECT %s FROM dba_roles WHERE role IN (%s);" % (row("RM", "role", "oracle_maintained"), inl),
            "SELECT %s FROM dba_sys_privs WHERE grantee IN (%s) FETCH FIRST %d ROWS ONLY;" % (row("RS", "grantee", "privilege", "admin_option"), inl, SYS_CAP),
            "SELECT %s FROM dba_tab_privs WHERE grantee IN (%s) GROUP BY grantee;" % (row("RC", "grantee", "COUNT(*)"), inl),
        ]), container=pdb, timeout=120)
        r2, _e2 = parse(out2)
        meta = {a: b == "Y" for a, b in r2.get("RM", [])}
        for g, priv, adm in r2.get("RS", []):
            rsys.setdefault(g, []).append({"privilege": priv, "admin": adm == "YES"})
        rcount = {g: num(n) for g, n in r2.get("RC", [])}
        listable = [n for n in names if not meta.get(n, True) or n == expand]     # user-defined roles are listed; Oracle-maintained ones only when expanded
        if listable:
            out3 = sql_run(env, sid, "SELECT %s FROM dba_tab_privs WHERE grantee IN (%s) ORDER BY grantee, owner, table_name, privilege FETCH FIRST %d ROWS ONLY;" %
                           (row("RO", "grantee", "owner", "table_name", "privilege", "grantor", "grantable", "type", "common"), _in(listable), OBJ_CAP + 1), container=pdb, timeout=120)
            for g, o, t, pr, gr, gb, ty, cm in parse(out3)[0].get("RO", []):
                robj.setdefault(g, []).append({"owner": o, "object": t, "privilege": pr, "grantor": gr, "grantable": gb == "YES", "type": ty, "common": cm == "YES"})
    objects = [{"owner": o, "object": t, "privilege": pr, "grantor": g, "grantable": gb == "YES", "type": ty, "common": cm == "YES"} for o, t, pr, g, gb, ty, cm in rows.get("OP", [])[:OBJ_CAP]]
    truncated = {"objects": len(rows.get("OP", [])) > OBJ_CAP}
    via = []
    for r in names:
        info = cl[r]
        lst = robj.get(r, [])
        listed = r in robj or (not meta.get(r, True)) or r == expand
        via.append({"role": r, "path": info["path"], "enabled": info["enabled"], "admin": info["admin"], "via_public": bool(info.get("via_public")),
                    "oracle_maintained": meta.get(r, True), "sys": rsys.get(r, []), "objects": lst[:OBJ_CAP], "object_count": rcount.get(r, 0), "objects_listed": bool(listed)})
        if len(lst) > OBJ_CAP:
            truncated["objects"] = True
    pub = {"sys": [], "objects": [], "object_count": 0}
    if p != PUBLIC:
        out4 = sql_run(env, sid, "\n".join([
            "SELECT %s FROM dba_sys_privs WHERE grantee = 'PUBLIC';" % row("PS", "privilege", "admin_option"),
            "SELECT %s FROM dba_tab_privs WHERE grantee = 'PUBLIC';" % row("PC", "COUNT(*)"),
            "SELECT %s FROM dba_tab_privs WHERE grantee = 'PUBLIC' AND owner IN (SELECT username FROM dba_users WHERE oracle_maintained = 'N') FETCH FIRST 500 ROWS ONLY;" % row("PO", "owner", "table_name", "privilege", "grantor", "type"),
        ]), container=pdb, timeout=60)
        r4, _e4 = parse(out4)
        pub = {"sys": [{"privilege": a, "admin": b == "YES"} for a, b in r4.get("PS", [])], "object_count": num((r4.get("PC") or [[0]])[0][0]),
               "objects": [{"owner": o, "object": t, "privilege": pr, "grantor": g, "type": ty} for o, t, pr, g, ty in r4.get("PO", [])]}
    eff_sys = {r[0] for r in rows.get("SP", [])}
    for v in via:
        eff_sys |= {s["privilege"] for s in v["sys"]}
    eff_sys |= {s["privilege"] for s in pub["sys"]}
    return {"principal": p, "kind": kind, "pdb": pdb, "oracle_maintained": om, "account_status": ku[0][0] if ku else None, "expanded": expand,
            "direct": {"sys": [{"privilege": r[0], "admin": r[1] == "YES", "common": r[2] == "YES"} for r in rows.get("SP", [])], "roles": direct_roles, "objects": objects},
            "via_roles": via, "public": pub, "truncated": truncated,
            "totals": {"direct_sys": len(rows.get("SP", [])), "direct_roles": len(direct_roles), "direct_objects": len(objects),
                       "roles_total": len(names), "effective_sys": len(eff_sys), "public_objects": pub["object_count"]},
            "warnings": ([errs[0]] if errs else [])}




def _open_pdbs(env, sid):
    """R2: names of open PDBs on a CDB (empty for a non-CDB). Used to retry an object lookup per-container."""
    try:
        o = sql_run(env, sid, "SELECT %s FROM v$pdbs WHERE open_mode LIKE 'READ%%' AND name NOT IN ('CDB$ROOT', 'PDB$SEED') ORDER BY con_id;" % row("A", "name"))
    except Exception:
        return []
    rr, _e = parse(o)
    return [r[0] for r in rr.get("A", [])] if rr and "A" in rr else []


def do_object(env, sid, pdb):
    owner, obj = ident_arg("--owner"), ident_arg("--object")
    principal = ident_arg("--principal", required=False)
    body = "\n".join([
        "SELECT %s FROM dba_objects WHERE owner = '%s' AND object_name = '%s' AND ROWNUM <= 1;" % (row("X", "object_type", "status"), owner, obj),
        "SELECT %s FROM dba_tab_privs WHERE owner = '%s' AND table_name = '%s' FETCH FIRST %d ROWS ONLY;" % (row("G", "grantee", "privilege", "grantor", "grantable", "common"), owner, obj, OBJ_CAP),
        "SELECT %s FROM dba_role_privs FETCH FIRST %d ROWS ONLY;" % (row("E", "grantee", "granted_role", "admin_option", "default_role"), EDGE_CAP),
        "SELECT %s FROM dba_users;" % row("U", "username", "oracle_maintained", "account_status"),
        "SELECT %s FROM dba_roles;" % row("R", "role"),
    ])
    out = sql_run(env, sid, body, container=pdb, timeout=120)
    need_instance(out)
    rows, errs = parse(out)
    if not rows.get("U"):
        raise RuntimeError(errs[0] if errs else "no data returned")
    if not rows.get("X") and not pdb:
        # R2: on a CDB the object may live in a PDB that is invisible from the root. If no explicit
        # container was requested, re-run the lookup in each open PDB before concluding not-found.
        for cand in _open_pdbs(env, sid):
            out2 = sql_run(env, sid, body, container=cand, timeout=120)
            rows2, errs2 = parse(out2)
            if rows2.get("X"):
                pdb, out, rows, errs = cand, out2, rows2, errs2
                break
    if not rows.get("X"):
        return {"found": False, "owner": owner, "object": obj, "pdb": pdb}
    otype = rows["X"][0][0]
    users = {u: (om == "Y", st) for u, om, st in rows["U"]}
    roles = {r[0] for r in rows.get("R", [])}
    edges = _edges(rows.get("E", []))
    rev = build_rev(edges)   # R14: build once, reuse for every source-role walk
    any_list = any_privs_for(otype)
    anyh = []
    if any_list:
        o2 = sql_run(env, sid, "SELECT %s FROM dba_sys_privs WHERE privilege IN (%s);" % (row("A", "grantee", "privilege", "admin_option"), ",".join("'%s'" % a for a in any_list)), container=pdb, timeout=60)
        anyh = [(g, pr, adm == "YES") for g, pr, adm in parse(o2)[0].get("A", [])]
    direct = [{"grantee": g, "kind": _kind(users, roles, g) or "?", "privilege": pr, "grantor": gr, "grantable": gb == "YES", "common": cm == "YES"} for g, pr, gr, gb, cm in rows.get("G", [])]
    # reasons by user: (privilege, via-text). Start from every source of access and walk DOWN to the users that hold it.
    reasons = {}

    def add(user, priv, via, kind="direct"):
        reasons.setdefault(user, []).append({"privilege": priv, "via": via, "kind": kind})
    sources = [(d["grantee"], d["privilege"], "granted on the object", "direct") for d in direct] + [(g, pr, "system privilege " + pr, "system") for g, pr, _a in anyh]
    for g, priv, why, kind in sources:
        if g in users:
            add(g, priv, why, kind)
        elif g == PUBLIC:
            add(PUBLIC, priv, why + " to PUBLIC", "public")
        elif g in roles:
            for h, path in holders(edges, g, rev=rev).items():
                if h in users:
                    add(h, priv, why + " → via role " + " → ".join(path[1:]), "role")
    if owner in users:
        add(owner, "ALL", "owner of the object", "owner")
    pub = reasons.pop(PUBLIC, [])
    effective = []
    for u, rs in sorted(reasons.items()):
        effective.append({"user": u, "oracle_maintained": users[u][0], "status": users[u][1], "access": rs[:25], "count": len(rs)})
    res = {"found": True, "owner": owner, "object": obj, "type": otype, "pdb": pdb, "direct": direct, "public": pub, "any_privileges": any_list,
           "effective": effective[:MEMBER_CAP], "effective_total": len(effective), "truncated": len(effective) > MEMBER_CAP,
           "note": "System ANY privileges do not reach SYS-owned objects unless SELECT ANY DICTIONARY applies.", "warnings": ([errs[0]] if errs else [])}
    if principal:
        mine = list(reasons.get(principal, []))
        # a ROLE principal: check what the role itself carries
        if principal in roles:
            cl = closure(edges, principal)
            for g, priv, why, kind in sources:
                if g == principal:
                    mine.append({"privilege": priv, "via": why, "kind": kind})
                elif g in cl:
                    mine.append({"privilege": priv, "via": why + " → via role " + " → ".join(cl[g]["path"][1:]), "kind": "role"})
        mine += [dict(x, via=x["via"] + " (PUBLIC)") for x in pub]
        res["check"] = {"principal": principal, "exists": principal in users or principal in roles or principal == PUBLIC, "answer": bool(mine), "reasons": mine[:50]}
    return res


def do_members(env, sid, pdb):
    role = ident_arg("--principal")
    out = sql_run(env, sid, "\n".join([
        "SELECT %s FROM dba_roles WHERE role = '%s';" % (row("K", "oracle_maintained"), role),
        "SELECT %s FROM dba_role_privs FETCH FIRST %d ROWS ONLY;" % (row("E", "grantee", "granted_role", "admin_option", "default_role"), EDGE_CAP),
        "SELECT %s FROM dba_users;" % row("U", "username", "oracle_maintained", "account_status"),
    ]), container=pdb, timeout=120)
    need_instance(out)
    rows, errs = parse(out)
    if not rows.get("K"):
        return {"role": role, "found": False, "pdb": pdb}
    users = {u: (om == "Y", st) for u, om, st in rows.get("U", [])}
    edges = _edges(rows.get("E", []))
    direct = [{"grantee": g, "kind": "USER" if g in users else "PUBLIC" if g == PUBLIC else "ROLE", "admin": adm, "default": dflt} for g, lst in sorted(edges.items()) for r, adm, dflt in lst if r == role]
    allh = holders(edges, role)
    people = [{"user": h, "path": path, "oracle_maintained": users[h][0], "status": users[h][1]} for h, path in sorted(allh.items()) if h in users]
    return {"role": role, "found": True, "pdb": pdb, "oracle_maintained": rows["K"][0][0] == "Y", "direct": direct, "users": people[:MEMBER_CAP], "users_total": len(people),
            "roles_holding": sorted(h for h in allh if h not in users and h != PUBLIC), "warnings": ([errs[0]] if errs else [])}


MODES = {"principals": do_principals, "grants": do_grants, "object": do_object, "members": do_members}


def go(env, sid, pdb):
    mode = arg("--mode")
    if mode not in MODES:
        raise ValueError("unknown --mode")
    return MODES[mode](env, sid, pdb)


if __name__ == "__main__":
    sys.exit(entry("read_privileges", go))
