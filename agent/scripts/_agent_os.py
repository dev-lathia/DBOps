"""_agent_os.py — moved VERBATIM from dbops_agent.py (code reform D4c, agent 1.25.0). dbops_agent.py imports these names back
(the same objects), so the agent behaves exactly as before. Edit the code HERE, not in dbops_agent.py.
OS telemetry (memory, CPU, file systems, load, uptime) and the host facts the agent reports.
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

from _agent_base import AGENT_HOME, log  # noqa: F401  (the names the moved code uses)



def read_meminfo():
    info = {}
    try:
        with open("/proc/meminfo") as f:
            for line in f:
                k, v = line.split(":", 1)
                info[k.strip()] = int(v.strip().split()[0])  # kB
    except Exception:
        pass
    return info


def cpu_times():
    try:
        with open("/proc/stat") as f:
            parts = f.readline().split()[1:]
        vals = list(map(int, parts))
        idle = vals[3] + (vals[4] if len(vals) > 4 else 0)
        return idle, sum(vals)
    except Exception:
        return 0, 0


_FS_REAL = {"ext2", "ext3", "ext4", "xfs", "btrfs", "zfs", "nfs", "nfs4", "cifs", "smb3", "vfat", "exfat", "fuseblk",
            "f2fs", "jfs", "reiserfs", "ntfs", "ocfs2", "gfs2", "lustre", "gpfs", "acfs", "afs"}
_FS_SKIP_PREFIX = ("/run/", "/snap/", "/var/lib/docker/", "/var/lib/containers/", "/var/lib/kubelet/", "/proc", "/sys", "/dev/")
MAX_FILESYSTEMS = 64


def _unescape_mount(s):
    """/proc/mounts octal-escapes spaces and tabs (\\040, \\011)."""
    return re.sub(r"\\([0-7]{3})", lambda m: chr(int(m.group(1), 8)), s)


def list_filesystems():
    """EVERY real partition on this host: [{mount, device, fstype, size_gb, used_gb, pct}].
    Pseudo filesystems (tmpfs, proc, cgroup, overlay, ...) are skipped; bind mounts / btrfs subvolumes of the
    same device are collapsed to the shortest mount path. statvfs can hang on a dead NFS mount, so each mount is
    probed in a daemon thread with a hard deadline (a hung mount is simply left out this cycle)."""
    mounts = []
    try:
        with open("/proc/mounts") as f:
            for ln in f:
                p = ln.split()
                if len(p) < 3:
                    continue
                dev, mnt, fst = _unescape_mount(p[0]), _unescape_mount(p[1]), p[2]
                if fst not in _FS_REAL or any(mnt.startswith(x) for x in _FS_SKIP_PREFIX):
                    continue
                mounts.append((dev, mnt, fst))
    except Exception:
        return []
    best = {}
    for dev, mnt, fst in mounts:                       # collapse bind mounts: one row per device, shortest path
        key = dev if dev.startswith("/dev/") or ":" in dev else dev + "|" + mnt
        if key not in best or len(mnt) < len(best[key][1]):
            best[key] = (dev, mnt, fst)
    picked = sorted(best.values(), key=lambda x: x[1])[:MAX_FILESYSTEMS]
    results = {}

    def probe(m):
        try:
            u = shutil.disk_usage(m)
            results[m] = u
        except Exception:
            pass

    threads = []
    for _dev, mnt, _fst in picked:
        t = threading.Thread(target=probe, args=(mnt,), daemon=True)
        t.start()
        threads.append(t)
    deadline = time.time() + 6.0
    for t in threads:
        t.join(max(0.0, deadline - time.time()))
    out = []
    gb = 1024.0 ** 3
    for dev, mnt, fst in picked:
        u = results.get(mnt)
        if not u or not u.total:
            continue
        out.append({"mount": mnt, "device": dev, "fstype": fst,
                    "size_gb": round(u.total / gb, 2), "used_gb": round(u.used / gb, 2),
                    "pct": round(100.0 * u.used / u.total, 1)})
    return out


def collect():
    """Read local OS metrics; returns a payload dict (no credential included)."""
    idle1, total1 = cpu_times()
    time.sleep(0.5)
    idle2, total2 = cpu_times()
    dt = total2 - total1
    di = idle2 - idle1
    cpu_pct = round(100.0 * (1 - di / dt), 1) if dt > 0 else 0.0

    mem = read_meminfo()
    total = mem.get("MemTotal", 0)
    avail = mem.get("MemAvailable", mem.get("MemFree", 0))
    used = total - avail
    mem_used_pct = round(100.0 * used / total, 1) if total else 0.0
    mem_used_gb = round(used / 1024 / 1024, 1)
    mem_total_gb = round(total / 1024 / 1024, 1)

    load = [0.0, 0.0, 0.0]
    try:
        with open("/proc/loadavg") as f:
            load = [float(x) for x in f.read().split()[:3]]
    except Exception:
        pass

    def disk_pct(mnt):
        if not os.path.exists(mnt):
            return None
        try:
            u = shutil.disk_usage(mnt)
            return round(100.0 * u.used / u.total, 1) if u.total else None
        except Exception:
            return None

    up = 0.0
    try:
        with open("/proc/uptime") as f:
            up = float(f.read().split()[0])
    except Exception:
        pass
    du, rem = divmod(int(up), 86400)
    dh, _ = divmod(rem, 3600)

    fsl = list_filesystems()
    by_mnt = dict((f["mount"], f["pct"]) for f in fsl)
    # ONE source for disk facts: the root/u01 figures the older UI/alerts read come from the same list
    # (fallback to the direct probe only for a path that is not its own mount, e.g. /u01 on the root fs)
    root_pct = by_mnt.get("/", disk_pct("/"))
    u01_pct = by_mnt.get("/u01", disk_pct("/u01"))

    return {
        "cpu_pct": cpu_pct,
        "mem_used_pct": mem_used_pct,
        "mem_used_gb": mem_used_gb,
        "mem_total_gb": mem_total_gb,
        "uptime": "%dd %dh" % (du, dh),          # spec: "<N>d <N>h"
        "disk_root_pct": root_pct,
        "disk_u01_pct": u01_pct,                  # None if no /u01
        "filesystems": fsl,                       # batch 18: every real partition
        "load_1": load[0],
        "load_5": load[1],
        "load_15": load[2],
    }


def _os_pretty():
    try:
        with open("/etc/os-release") as f:
            for ln in f:
                if ln.startswith("PRETTY_NAME="):
                    return ln.split("=", 1)[1].strip().strip('"')[:250]
    except Exception:
        pass
    try:
        import platform
        return platform.platform()[:250]
    except Exception:
        return None


def _ip_towards(hub):
    """The local address the OS would use to reach the hub (what the hub sees us as), without sending a packet."""
    try:
        u = urllib.parse.urlparse(hub)
        host = u.hostname or "127.0.0.1"
        port = u.port or (443 if u.scheme == "https" else 80)
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect((host, port))
            return s.getsockname()[0]
        finally:
            s.close()
    except Exception:
        return None


def host_facts(hub):
    """What this box knows about itself. install_dir is the REAL directory the running agent lives in (baked at
    install time — the agent never re-resolves it); tier comes from the file the installer wrote next to it."""
    tier = None
    try:
        with open(os.path.join(AGENT_HOME, "persistence_tier")) as f:
            tier = f.read().strip() or None
    except Exception:
        pass
    return {"hostname": socket.gethostname()[:250], "ip": _ip_towards(hub), "os": _os_pretty(),
            "install_dir": AGENT_HOME, "tier": tier, "python": "%d.%d.%d" % sys.version_info[:3]}
