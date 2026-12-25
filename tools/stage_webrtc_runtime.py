#!/usr/bin/env python3
"""Owner-local, private aiortc pilot runtime. Installs no service and enrolls no keys."""
import hashlib
import json
import os
from pathlib import Path
import platform
import pwd
import shutil
import stat
import subprocess
import sys
import urllib.request
import venv

REV = "e78693377e3f8c3d8ad1ce88c8bca455c6b3fa94"
SOURCES = {
    "native-ssh/server/webrtc-peer.py": "85dd350b9a7161e7620e0a374044340bbfeaeb61",
    "tools/msie.py": "619ac4f7b8f4eb810f396415cf0f2ca522fee82c",
    "tests/test_webrtc_peer.py": "e24c5c6bd9919bef72e3e98d91473c7f033cdd76",
}
RUNTIME = "runtime-1.18.0-msie-v0"
REQUIREMENTS = Path(__file__).with_name("webrtc-runtime.lock")
PIP_NAME = "pip-26.3-py3-none-any.whl"
PIP_URL = "https://files.pythonhosted.org/packages/07/25/ee8c38ae72d66b844ce8eb9711ba905dba21ca1a8a0c960057c41cd23337/pip-26.3-py3-none-any.whl"
PIP_SHA256 = "f3b60b20ffaadd4415ed7957212a38ac63fa4c5fa375bd0f4a797777940fad13"
PIP_SIZE = 1950951
STEPS = ("check-owner", "check-storage", "create-runtime", "download-source", "create-venv", "bootstrap-pip", "install-wheels", "dependency-check", "local-tests", "ready")

class StageError(Exception):
    def __init__(self, stage):
        self.stage = stage

def directory(path, mode=None):
    st = path.lstat()
    if (not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid()
            or (stat.S_IMODE(st.st_mode) & 0o022)
            or (mode is not None and stat.S_IMODE(st.st_mode) != mode)):
        raise StageError("check-storage")

def disjoint(dest, roots):
    return not any(r == dest or r in dest.parents or dest in r.parents for r in roots)

def blob(data):
    return hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def source(path, expected):
    url = f"https://raw.githubusercontent.com/johnrigler/mogwai/{REV}/{path}"
    with urllib.request.build_opener(NoRedirect()).open(url, timeout=15) as response:
        data = response.read(100_001)
    if len(data) > 100_000 or blob(data) != expected:
        raise StageError("download-source")
    return data

def run_checked(argv, stage, *, cwd, timeout=120):
    # Keep pip/Python independent of inherited credentials/configuration.
    env = {"PATH": "/usr/bin:/bin", "HOME": str(cwd), "LANG": "C.UTF-8",
           "PIP_CONFIG_FILE": os.devnull, "PYTHONNOUSERSITE": "1",
           "PYTHONDONTWRITEBYTECODE": "1"}
    try:
        result = subprocess.run(argv, cwd=cwd, env=env, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise StageError(stage) from None
    if result.returncode:
        raise StageError(stage)
    return result

def bootstrap_wheel(wheelhouse=None):
    if wheelhouse is not None:
        with (wheelhouse / PIP_NAME).open("rb") as response:
            data = response.read(PIP_SIZE + 1)
    else:
        with urllib.request.build_opener(NoRedirect()).open(PIP_URL, timeout=20) as response:
            data = response.read(PIP_SIZE + 1)
    if len(data) != PIP_SIZE or hashlib.sha256(data).hexdigest() != PIP_SHA256:
        raise StageError("bootstrap-pip")
    return data

def stage(root, lock, *, source_fetch=source, wheelhouse=None):
    """Private stage only; caller verifies owner and served-root separation."""
    os.umask(0o077)
    target = root / RUNTIME
    if target.exists() or target.is_symlink():
        raise StageError("create-runtime")  # never replace an existing runtime
    if shutil.disk_usage(root).free < 1024**3:
        raise StageError("check-storage")
    target.mkdir(mode=0o700)
    ready = False
    try:
        for path, expected in SOURCES.items():
            data = source_fetch(path, expected)
            if blob(data) != expected:
                raise StageError("download-source")
            f = target / "source" / path
            f.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            f.write_bytes(data)
        (target / "requirements.lock").write_bytes(lock)
        try:
            venv.EnvBuilder(with_pip=False, clear=False, symlinks=True).create(target / "venv")
        except Exception:
            raise StageError("create-venv") from None
        py = str(target / "venv" / "bin" / "python")
        # Ubuntu's minimal Python can lack ensurepip. Bootstrap only an
        # independently pinned pip wheel *inside* the venv, no system install.
        try:
            wheel = target / PIP_NAME
            wheel.write_bytes(bootstrap_wheel(wheelhouse))
        except Exception:
            raise StageError("bootstrap-pip") from None
        shim = "import runpy,sys; sys.path.insert(0,sys.argv.pop(1)); sys.argv[0]='pip';runpy.run_module('pip',run_name='__main__')"
        run_checked([py, "-I", "-c", shim, str(wheel), "--isolated", "--disable-pip-version-check",
                     "install", "--no-index", "--no-deps", "--no-cache-dir", str(wheel)],
                    "bootstrap-pip", cwd=target, timeout=90)
        location = (["--no-index", "--find-links", str(wheelhouse)] if wheelhouse else
                    ["--index-url", "https://pypi.org/simple"])
        run_checked([py, "-I", "-m", "pip", "--isolated", "--disable-pip-version-check",
                     "install", "--require-hashes", "--only-binary=:all:", "--no-deps", "--no-cache-dir",
                     "--timeout", "15", "--retries", "1", *location, "-r", str(target / "requirements.lock")],
                    "install-wheels", cwd=target, timeout=210)
        run_checked([py, "-I", "-m", "pip", "check"], "dependency-check", cwd=target)
        # The pinned tests force loopback-only ICE and generate disposable keys.
        # No configured owner key/pin is read and no external port opened.
        ret = run_checked([py, "-B", "-m", "unittest", "discover", "-s", "tests", "-p", "test_webrtc_peer.py", "-v"],
                          "local-tests", cwd=target / "source", timeout=90)
        if b"Ran 6 tests" not in ret.stderr or b"skipped" in ret.stderr.lower():
            raise StageError("local-tests")
        result = {"schema": "mogwai-webrtc-runtime-v1", "stage": "ready",
                  "sourceRevision": REV, "lockSha256": hashlib.sha256(lock).hexdigest(),
                  "aiortc": "1.18.0", "cryptography": "50.0.0", "bootstrapPip": "26.3", "loopbackTests": 6,
                  "serverEnrollment": False, "serviceStarted": False, "keysEnrolled": False}
        (target / "ready.json").write_text(json.dumps(result, sort_keys=True) + "\n")
        ready = True
        return result
    finally:
        if not ready:
            # Only the new isolated target this process created; no prior
            # directory or credential is removed.
            shutil.rmtree(target)

def main():
    os.umask(0o077)
    step = "check-owner"
    try:
        uid = os.getuid()
        account = pwd.getpwuid(uid)
        home = Path(account.pw_dir)
        if uid == 0 or account.pw_name != "john" or home != Path.home() or home.resolve() != home:
            raise StageError(step)
        if sys.version_info[:2] != (3, 12) or platform.machine() != "x86_64":
            raise StageError(step)
        step = "check-storage"
        directory(home)
        directory(home / ".config")
        root = home / ".config" / "mogwai-webrtc-peer"
        if root.is_symlink():
            raise StageError(step)
        # Existing FileProxy configuration is consulted only for path metadata.
        # Nothing from those dirs is read or changed.
        sys.path.insert(0, str(home / "mnt" / "fileProxy"))
        from fileproxy.core import load_config, roots_from
        from fileproxy.server import chisel
        roots = [Path(p).resolve() for p in (*roots_from(load_config()).values(), *chisel.ALLOWED_SOURCE_ROOTS)]
        if not disjoint(root.resolve(), roots):
            raise StageError(step)
        if not root.exists():
            root.mkdir(mode=0o700)
        directory(root, 0o700)
        step = "create-runtime"
        result = stage(root, REQUIREMENTS.read_bytes())
        print(json.dumps(result, sort_keys=True), flush=True)
        return 0
    except StageError as exc:
        step = exc.stage if exc.stage in STEPS else step
    except Exception:
        pass
    print(json.dumps({"schema": "mogwai-webrtc-runtime-v1", "stage": step, "ready": False,
                      "serverEnrollment": False, "serviceStarted": False,
                      "keysEnrolled": False}, sort_keys=True), flush=True)
    return 1

if __name__ == "__main__":
    raise SystemExit(main())
