#!/usr/bin/env python3
"""update_agent — one-click self-update.

Invoked by the agent as a NAMED ACTION (not a shell string). The admin clicks "Update agent"
in the dashboard; the hub enqueues this action; the running agent picks it up on its next
poll (~25 s) and runs it. It:
  1. downloads the current agent package from the hub (auth with the agent's own long-lived
     credential — the SAME one the agent uses to poll, never a one-time install token),
  2. validates it (dbops_agent.py present),
  3. replaces ONLY the code files (dbops_agent.py + scripts/*), leaving credentials, the
     action catalog, db_ids and install metadata untouched,
  4. schedules a DELAYED restart of the agent process (so this job's result is reported to
     the hub first), and
  5. exits 0. The agent's supervisor (systemd Restart=always, or the run_agent.sh loop)
     restarts it with the new code.

This respects the architecture: the agent PULLS its own update (nothing connects in); the
action is named + pre-approved (no arbitrary command); and credentials are never exposed.
"""
import argparse, json, os, re, shutil, subprocess, sys, tarfile, tempfile, time

AGENT_HOME = os.path.dirname(os.path.abspath(__file__))          # .../scripts
INSTALL_DIR = os.path.dirname(AGENT_HOME)                        # the agent install dir
PKG_ROOT_FILES = ["dbops_agent.py"]                              # must match the hub's packageFileList
RESTART_DELAY_S = 10                                            # report the job result before the restart lands


def die(msg):
    sys.stderr.write("update_agent: %s\n" % msg)
    sys.exit(1)


def download_package(hub, server_id, credential, dest):
    """GET the current package, authenticated by the agent's credential (body, not URL)."""
    import urllib.request
    url = hub.rstrip("/") + "/api/agent/update-package"
    body = json.dumps({"server_id": server_id, "credential": credential}).encode()
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        resp = urllib.request.urlopen(req, timeout=60)
    except Exception as e:
        code = getattr(e, "code", None)
        die("could not download the package from the hub (HTTP %s): %s" % (code, e))
    with open(dest, "wb") as f:
        shutil.copyfileobj(resp, f)


def extract_code_files(tgz_path):
    """-> {relpath: abspath, ...} of just dbops_agent.py + scripts/* inside the package.
    Never extracts credentials/catalog/db_ids (those are not in the package anyway)."""
    files = {}
    with tarfile.open(tgz_path, "r:gz") as tf:
        members = tf.getmembers()
        # the tar is built with -C AGENT_SRC_DIR, so paths are top-level (dbops_agent.py, scripts/x.py)
        for m in members:
            if not m.isfile():
                continue
            name = m.name.lstrip("./")
            if name in PKG_ROOT_FILES or name.startswith("scripts/") or name.startswith("scripts\\"):
                f = tf.extractfile(m)
                if f is None:
                    continue
                files[name] = f.read()
    if "dbops_agent.py" not in files:
        die("package has no dbops_agent.py — refusing to update")
    return files


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--hub", default=os.environ.get("DBOPS_HUB", ""))
    ap.add_argument("--server-id", default=os.environ.get("DBOPS_SERVER_ID", ""))
    ap.add_argument("--credential", default=os.environ.get("DBOPS_AGENT_CREDENTIAL", ""))
    ap.add_argument("--restart-delay", type=int, default=RESTART_DELAY_S)
    args = ap.parse_args()

    if not args.hub or not args.server_id or not args.credential:
        die("missing hub/server/credential — the agent did not pass its runtime identity")

    # 1) download
    tmp = tempfile.mkdtemp(prefix="dbops-update-")
    try:
        tgz = os.path.join(tmp, "agent.tgz")
        download_package(args.hub, args.server_id, args.credential, tgz)
        # 2) validate + extract code files
        files = extract_code_files(tgz)
        # 3) back up current code, then replace ONLY the code files (atomic-ish: write to a
        #    temp sibling, then move). Credentials/catalog/db_ids are NOT touched.
        backup = os.path.join(INSTALL_DIR, "update_backup_%d" % int(time.time()))
        os.makedirs(backup, exist_ok=True)
        os.chmod(backup, 0o700)
        for name, data in files.items():
            dest = os.path.join(INSTALL_DIR, name)
            d = os.path.dirname(dest)
            if not os.path.isdir(d):
                os.makedirs(d)
            if os.path.isfile(dest):
                bdest = os.path.join(backup, name)
                bd = os.path.dirname(bdest)
                if not os.path.isdir(bd):
                    os.makedirs(bd)
                shutil.copy2(dest, bdest)
            # write to a temp then replace so a reader never sees a partial file
            tmpfile = dest + ".new"
            with open(tmpfile, "wb") as f:
                f.write(data)
            os.chmod(tmpfile, 0o755 if name == "dbops_agent.py" or name.endswith(".py") else 0o644)
            os.replace(tmpfile, dest)
        # record what changed
        changed = sorted(files.keys())
        # 4) schedule a DELAYED restart: detached sleep + SIGTERM to the agent (our parent).
        #    The agent reports this job's result within the delay window, then exits; the
        #    supervisor (systemd Restart=always / run_agent.sh loop) restarts it with new code.
        agent_pid = os.environ.get("DBOPS_AGENT_PID", "")
        restart_pid = os.getppid()
        pid = int(agent_pid or restart_pid or 0)
        if pid > 1:
            # Fully detach the delayed restart so it outlives this subprocess (and its parent,
            # the agent): nohup ignores SIGHUP, start_new_session gives it its own session,
            # and the backgrounded shell reparents to init. The supervisor (systemd
            # Restart=always, or the run_agent.sh loop) then restarts the agent with new code.
            spawn = subprocess.Popen(
                "nohup sh -c 'sleep %d; kill -TERM %d' >/dev/null 2>&1 &" % (args.restart_delay, pid),
                shell=True, start_new_session=True,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
            time.sleep(0.2)  # let the detached process fork before we exit
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    sys.stdout.write(json.dumps({
        "status": "ok",
        "applied_files": changed,
        "restart_in_s": args.restart_delay,
        "note": "agent is restarting; the supervisor brings it back with the new version.",
    }) + "\n")
    sys.exit(0)


if __name__ == "__main__":
    main()
