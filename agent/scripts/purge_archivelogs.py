#!/usr/bin/env python3
"""purge_archivelogs --dbsid SID --keep-hours N [--require-backup true|false] [--dry-run true|false] — WRITE
(structural, destructive). Deletes archived redo logs older than N hours through RMAN (so the control file / FRA
accounting stay correct — never `rm`).

Safety, in order:
  * ARCHIVELOG mode only;
  * if any STANDBY destination is configured, the RMAN archivelog deletion policy must be standby-aware
    (APPLIED ON [ALL] STANDBY / SHIPPED TO …) — otherwise the action refuses and says how to fix it; RMAN then also
    refuses to delete a log the standby has not applied;
  * --require-backup (default TRUE): only logs backed up at least once to disk are removed;
  * DRY RUN is the default: it counts exactly which logs qualify and shows the RMAN command, changes nothing.
Large purges can outlast the hub's job timeout (240 s): repeat with the same keep_hours to continue, or purge in
steps (keep more hours first)."""
import os
import subprocess
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _orasys  # noqa: E402
import _redoadmin as R  # noqa: E402

GB = 1024 ** 3


def cand_sql(hours, need_backup):
    return _orasys.PRELUDE + """\
SELECT '@@C|'||COUNT(*)||'|'||NVL(SUM(b),0)||'|'||NVL(TO_CHAR(MIN(ct),'YYYY-MM-DD HH24:MI'),'')||'|'||NVL(TO_CHAR(MAX(ct),'YYYY-MM-DD HH24:MI'),'')
FROM (SELECT thread#, sequence#, MAX(blocks*block_size) b, MAX(completion_time) ct, MAX(NVL(backup_count,0)) bc
        FROM v$archived_log WHERE deleted='NO' AND standby_dest='NO' GROUP BY thread#, sequence#)
WHERE ct < SYSDATE - %d/24 %s;
SELECT '@@T|'||COUNT(*)||'|'||NVL(SUM(b),0)
FROM (SELECT thread#, sequence#, MAX(blocks*block_size) b FROM v$archived_log WHERE deleted='NO' AND standby_dest='NO' GROUP BY thread#, sequence#);
SELECT '@@S|'||COUNT(*) FROM v$archive_dest WHERE target='STANDBY' AND status <> 'INACTIVE';
SELECT '@@R|'||value FROM v$rman_configuration WHERE name='ARCHIVELOG DELETION POLICY';
EXIT
""" % (hours, "AND bc >= 1" if need_backup else "")


def main():
    out = R.Out()
    out.dry_run = R.bool_arg("--dry-run", True)
    hours = R.int_arg("--keep-hours", 1, 24 * 3650)
    need_backup = R.bool_arg("--require-backup", True)
    if hours is None:
        out.step("validate", "error", "keep_hours must be a whole number of hours (1 or more)")
        out.emit()
        return 2
    env, f = R.common_checks(out, R.arg("--dbsid"), need_primary=False, need_open=False, need_archivelog=True)
    if not env:
        return 3
    txt = _orasys.run_sqlplus(env, cand_sql(hours, need_backup), timeout=40)
    c = R.tagged(txt, "C")
    t = R.tagged(txt, "T")
    st = R.tagged(txt, "S")
    pol = R.tagged(txt, "R")
    if not c or not t:
        out.step("count", "error", "could not count archived logs: %s" % ((R.ORA_RE.findall(txt) or ["no answer"])[0][:160]))
        out.emit()
        return 4
    n, size, oldest, newest = int(c[0][0]), int(c[0][1]), c[0][2], c[0][3]
    total_n, total_b = int(t[0][0]), int(t[0][1])
    policy = pol[0][0] if pol else ""
    standby = int(st[0][0]) if st else 0
    out.extra.update({"candidates": n, "candidate_gb": round(size / GB, 3), "oldest": oldest, "newest": newest,
                      "total_logs": total_n, "total_gb": round(total_b / GB, 3), "policy": policy, "standby_dests": standby})
    out.step("scope", "ok", "%d of %d archived logs (%.2f of %.2f GB) are older than %d h%s%s" % (
        n, total_n, size / GB, total_b / GB, hours, " and backed up at least once" if need_backup else "",
        (" · oldest %s, newest %s" % (oldest, newest)) if n else ""))
    if not need_backup:
        out.step("backup", "warn", "require_backup is OFF — logs not yet backed up will be deleted and cannot be recovered from a backup later")
    if standby and "STANDBY" not in policy.upper():
        out.step("standby", "error", "this primary ships redo to %d standby destination(s) but the RMAN archivelog deletion policy is '%s'. Refusing: a log the standby still needs could be deleted. Configure it once (rman target /): CONFIGURE ARCHIVELOG DELETION POLICY TO APPLIED ON ALL STANDBY;" % (standby, policy or "NONE"))
        out.emit()
        return 2
    if standby:
        out.step("standby", "ok", "standby-aware deletion policy in force: %s (RMAN will skip logs not yet applied)" % policy)
    cmd = "DELETE NOPROMPT ARCHIVELOG ALL COMPLETED BEFORE 'SYSDATE-%d/24'%s;" % (hours, " BACKED UP 1 TIMES TO DEVICE TYPE DISK" if need_backup else "")
    out.plan = ["rman target /  →  " + cmd]
    if n == 0:
        out.step("nothing to do", "ok", "no archived log qualifies")
        out.ok, out.noop = True, True
        out.emit()
        return 0
    if out.dry_run:
        out.step("dry run", "ok", "nothing deleted — would remove up to %d log(s), %.2f GB" % (n, size / GB))
        out.ok = True
        out.emit()
        return 0
    rman = os.path.join(env["ORACLE_HOME"], "bin", "rman")
    if not os.path.isfile(rman):
        out.step("rman", "error", "rman not found in %s/bin" % env["ORACLE_HOME"])
        out.emit()
        return 3
    try:
        p = subprocess.run([rman, "target", "/"], input=(cmd + "\nEXIT;\n").encode(), stdout=subprocess.PIPE,
                           stderr=subprocess.STDOUT, env=env, timeout=140)
        rout = p.stdout.decode(errors="replace")
    except subprocess.TimeoutExpired:
        out.step("rman", "error", "RMAN did not finish within 140 s (it was stopped) — logs already deleted stay deleted; run again to continue")
        out.emit()
        return 4
    errs = [e for e in R.ORA_RE.findall(rout) if not e.startswith("RMAN-08138")]   # 08138 = "WARNING: archived log not deleted, needed for standby or upstream capture"
    after = R.tagged(_orasys.run_sqlplus(env, cand_sql(hours, need_backup), timeout=40), "C")
    left = int(after[0][0]) if after else None
    deleted = (n - left) if left is not None else None
    skipped_standby = "RMAN-08138" in rout or "RMAN-08120" in rout
    if skipped_standby:
        out.step("standby", "warn", "RMAN kept some logs the standby has not applied yet (by design)")
    if errs and (deleted or 0) == 0:
        out.step("rman", "error", R.short(errs[0]))
        out.emit()
        return 4
    out.step("delete", "ok", "RMAN deleted %s log(s); %s still qualify%s" % ("?" if deleted is None else deleted, "?" if left is None else left,
                                                                              (" (first RMAN message: %s)" % R.short(errs[0])) if errs else ""))
    nf = R.load_facts(env)
    if nf["fra"] and nf["fra"]["limit"]:
        out.step("fra", "ok", "FRA now %.1f of %.1f GB used (%.0f%%)" % (nf["fra"]["used"] / GB, nf["fra"]["limit"] / GB, nf["fra"]["used"] / nf["fra"]["limit"] * 100))
    out.extra["deleted"] = deleted
    out.ok = True
    out.emit()
    return 0


if __name__ == "__main__":
    sys.exit(main())
