"""_secfile.py — the ONE place the agent reads and writes secret files (credential JSON, the hub credential).   (1.21.0)

Rules (decision 26-11-2026, "hardened files, no wallet"):
  * a secret file must be a regular file (not a symlink), owned by the user the agent runs as, mode 0600;
    its folder (db_creds/) must be owned by that user, mode 0700;
  * looser permissions are TIGHTENED (chmod 0600 / 0700) and logged once; if that is not possible
    (owned by someone else, chmod fails, symlink) the file is REFUSED: callers treat it as missing;
  * writes are atomic: a 0600 temp file in the same folder, flushed and fsynced, then renamed over the target,
    so a reader never sees half a file and a crash never leaves the credential empty;
  * nothing here ever prints or logs a file's content.
"""
import json
import os
import stat
import tempfile

# Indirection so the offline tests can simulate POSIX ownership/permissions on any OS.
_lstat = os.lstat
_chmod = os.chmod
_euid = getattr(os, "geteuid", lambda: None)

NOTES = []            # human-readable findings since import ("tightened ... from 0644"), for the agent log


class Unsafe(Exception):
    """The file exists but must not be used (wrong owner, symlink, permissions that cannot be fixed)."""


def _posix():
    return os.name == "posix"


def check(path, is_dir=False):
    """Make `path` safe or raise Unsafe. Returns a note string when it tightened permissions, else None.
    A missing path raises FileNotFoundError (callers already handle 'missing')."""
    st = _lstat(path)
    if not _posix() and _lstat is os.lstat:
        return None                                   # no POSIX ownership model (development machines only)
    if stat.S_ISLNK(st.st_mode):
        raise Unsafe("%s is a symbolic link; refusing to read a secret through it" % path)
    if is_dir and not stat.S_ISDIR(st.st_mode):
        raise Unsafe("%s is not a directory" % path)
    if not is_dir and not stat.S_ISREG(st.st_mode):
        raise Unsafe("%s is not a regular file" % path)
    me = _euid()
    if me is not None and st.st_uid != me:
        raise Unsafe("%s is owned by uid %s, not by the agent user (uid %s)" % (path, st.st_uid, me))
    want = 0o700 if is_dir else 0o600
    if st.st_mode & 0o077:
        was = oct(stat.S_IMODE(st.st_mode))
        try:
            _chmod(path, want)
        except Exception as e:
            raise Unsafe("%s has mode %s and could not be tightened to %s: %s" % (path, was, oct(want), e))
        note = "tightened %s from %s to %s" % (path, was, oct(want))
        NOTES.append(note)
        return note
    return None


def read_json(path):
    """Read a secret JSON file after check(). Raises FileNotFoundError, Unsafe, or ValueError (bad JSON)."""
    check(path)
    parent = os.path.dirname(os.path.abspath(path))
    if os.path.basename(parent) == "db_creds":       # the per-database folder must be private too
        check(parent, is_dir=True)
    with open(path) as f:
        return json.load(f)


def read_text(path):
    """Same rules for a plain-text secret (the agent's hub credential)."""
    check(path)
    with open(path) as f:
        return f.read()


def write_atomic(path, content):
    """Write `content` (str, or a dict/list -> JSON) to `path` atomically with mode 0600."""
    folder = os.path.dirname(os.path.abspath(path))
    data = content if isinstance(content, str) else json.dumps(content)
    fd, tmp = tempfile.mkstemp(prefix=".tmp_", dir=folder)
    try:
        try:
            os.fchmod(fd, 0o600)
        except (AttributeError, OSError):
            pass
        with os.fdopen(fd, "w") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass
        try:                                           # make the rename itself durable
            dfd = os.open(folder, os.O_RDONLY)
            try:
                os.fsync(dfd)
            finally:
                os.close(dfd)
        except (AttributeError, OSError):
            pass
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def audit(paths, dirs=()):
    """Startup check of every secret the agent holds. Returns a list of findings (tightened / refused);
    missing files are not findings (a box may legitimately have no DB credential)."""
    out = []
    for d in dirs:
        try:
            n = check(d, is_dir=True)
            if n:
                out.append(n)
        except FileNotFoundError:
            pass
        except Unsafe as e:
            out.append("REFUSED: %s" % e)
        try:
            for name in sorted(os.listdir(d)):
                if name.endswith(".json"):
                    paths = list(paths) + [os.path.join(d, name)]
        except OSError:
            pass
    for p in paths:
        try:
            n = check(p)
            if n:
                out.append(n)
        except FileNotFoundError:
            pass
        except Unsafe as e:
            out.append("REFUSED: %s" % e)
    return out
