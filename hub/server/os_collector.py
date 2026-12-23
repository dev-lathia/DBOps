#!/usr/bin/env python3
"""OS metrics collector. Runs on the target host (as a non-root user).
Emits a JSON snapshot of CPU, memory, disk, load, top processes, uptime.
No external dependencies — uses /proc and stdlib only."""
import json, os, shutil, socket, subprocess, time, platform

def read_meminfo():
    info = {}
    try:
        with open('/proc/meminfo') as f:
            for line in f:
                k, v = line.split(':', 1)
                info[k.strip()] = int(v.strip().split()[0])  # kB
    except Exception:
        pass
    return info

def cpu_times():
    try:
        with open('/proc/stat') as f:
            parts = f.readline().split()[1:]
        vals = list(map(int, parts))
        idle = vals[3] + (vals[4] if len(vals) > 4 else 0)  # idle + iowait
        total = sum(vals)
        return idle, total
    except Exception:
        return 0, 0

def uptime():
    try:
        with open('/proc/uptime') as f:
            return float(f.read().split()[0])
    except Exception:
        return 0.0

def top_processes(n=5, key='cpu'):
    out = []
    try:
        r = subprocess.run(
            ['ps', '-eo', 'pid,comm,pcpu,pmem,args', '--sort=-%cpu' if key=='cpu' else '--sort=-%mem'],
            capture_output=True, text=True, timeout=5)
        lines = r.stdout.splitlines()[1:1+n]
        for line in lines:
            parts = line.split(None, 4)
            if len(parts) >= 4:
                out.append({'pid': parts[0], 'name': parts[1], 'cpu': parts[2], 'mem': parts[3], 'args': parts[4] if len(parts)>4 else ''})
    except Exception:
        pass
    return out

def snapshot():
    # CPU % over a short sample
    idle1, total1 = cpu_times()
    time.sleep(0.5)
    idle2, total2 = cpu_times()
    dt = total2 - total1
    di = idle2 - idle1
    cpu_pct = round(100.0 * (1 - di/dt), 1) if dt > 0 else 0.0

    mem = read_meminfo()
    total = mem.get('MemTotal', 0)
    avail = mem.get('MemAvailable', mem.get('MemFree', 0))
    used = total - avail
    swap_total = mem.get('SwapTotal', 0)
    swap_free = mem.get('SwapFree', 0)

    load = []
    try:
        with open('/proc/loadavg') as f:
            load = f.read().split()[:3]
    except Exception:
        pass

    # Disk (root + /u01 if present)
    disks = []
    seen = set()
    for mnt in ['/']:
        try:
            u = shutil.disk_usage(mnt)
            disks.append({'mount': mnt, 'size_gb': round(u.total/1e9,1),
                          'used_gb': round(u.used/1e9,1), 'avail_gb': round(u.free/1e9,1),
                          'used_pct': round(100*u.used/u.total,1)})
        except Exception:
            pass
    if os.path.exists('/u01'):
        try:
            u = shutil.disk_usage('/u01')
            disks.append({'mount': '/u01', 'size_gb': round(u.total/1e9,1),
                          'used_gb': round(u.used/1e9,1), 'avail_gb': round(u.free/1e9,1),
                          'used_pct': round(100*u.used/u.total,1)})
        except Exception:
            pass

    up = uptime()
    du, rem = divmod(int(up), 86400)
    dh, rem = divmod(rem, 3600)
    dm, _ = divmod(rem, 60)

    return {
        'hostname': socket.gethostname(),
        'platform': f"{platform.system()} {platform.release()}",
        'cpus': os.cpu_count(),
        'cpu_pct': cpu_pct,
        'load_avg': load,
        'memory': {'total_gb': round(total/1024/1024,1), 'used_gb': round(used/1024/1024,1),
                   'avail_gb': round(avail/1024/1024,1),
                   'used_pct': round(100*used/total,1) if total else 0},
        'swap': {'total_gb': round(swap_total/1024/1024,1), 'free_gb': round(swap_free/1024/1024,1)},
        'disks': disks,
        'uptime': f"{du}d {dh}h {dm}m",
        'top_processes': top_processes(5),
        'collected_at': time.strftime('%Y-%m-%d %H:%M:%S'),
    }

if __name__ == '__main__':
    print(json.dumps(snapshot(), indent=2))
