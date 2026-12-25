#!/usr/bin/env python3
"""First owner-authorized device enrollment, no SSH credential or service changes."""
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import stat
import subprocess
import sys
import tempfile

SOURCES = {
    "native-ssh/server/webrtc-peer.py":"77b5321a097885754343bd558baab83b62e2b139",
    "tests/test_webrtc_peer.py":"1a7eb55703937225b9359fecd775f41f1e31c55e",
    "tools/msie.py":"619ac4f7b8f4eb810f396415cf0f2ca522fee82c",
}
RUNTIME = "runtime-1.18.0-msie-v0"
PEER_SOURCE = "peer-source-v2"
READY = {"schema":"mogwai-webrtc-runtime-v1","stage":"ready",
         "sourceRevision":"e78693377e3f8c3d8ad1ce88c8bca455c6b3fa94",
         "lockSha256":"2f283574c80f4aa5ffd7d0e17af53380da159addb1ed0036bf0d1b30867083f0",
         "aiortc":"1.18.0","cryptography":"50.0.0","bootstrapPip":"26.3",
         "loopbackTests":6,"serverEnrollment":False,"serviceStarted":False,"keysEnrolled":False}
LAUNCHER = b'''#!/bin/bash
set -euo pipefail
[[ $# -eq 0 ]] || exit 77
root="$HOME/.config/mogwai-webrtc-peer"
exec /usr/bin/env -i HOME="$HOME" PATH=/usr/bin:/bin LANG=C.UTF-8 \
  PYTHONPATH="$root/peer-source-v2/tools" SSH_ORIGINAL_COMMAND=mogwai-webrtc-msie-v0 \
  "$root/runtime-1.18.0-msie-v0/venv/bin/python" -B "$root/peer-source-v2/native-ssh/server/webrtc-peer.py"
'''

def blob(data):
    return hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()

def dir_guard(path):
    s=path.lstat()
    if not stat.S_ISDIR(s.st_mode) or s.st_uid!=os.getuid() or stat.S_IMODE(s.st_mode)!=0o700:
        raise ValueError("unsafe directory")

def private_bytes(path, maximum, mode=0o600):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,"rb") as stream:
        s=os.fstat(stream.fileno())
        if not stat.S_ISREG(s.st_mode) or s.st_uid!=os.getuid() or s.st_nlink!=1 or stat.S_IMODE(s.st_mode)!=mode or s.st_size>maximum:
            raise ValueError("unsafe file")
        data=stream.read(maximum+1)
        if len(data)>maximum:raise ValueError("oversized file")
        return data

def put_once(path,data,mode=0o600):
    """Never replace existing state; accept only exactly identical safe bytes."""
    try:
        if private_bytes(path,len(data),mode)!=data:raise ValueError("existing file conflict")
        return
    except FileNotFoundError:pass
    fd,temp=tempfile.mkstemp(prefix=".msie-stage-",dir=path.parent)
    try:
        os.fchmod(fd,mode)
        with os.fdopen(fd,"wb") as stream:
            stream.write(data);stream.flush();os.fsync(stream.fileno())
        try:os.link(temp,path,follow_symlinks=False)
        except FileExistsError:pass
    finally:os.unlink(temp)
    if private_bytes(path,len(data),mode)!=data:raise ValueError("existing file conflict")

def unique_pairs(pairs):
    out={}
    for k,v in pairs:
        if k in out:raise ValueError("duplicate label")
        out[k]=v
    return out

def read_pins(raw):
    if len(raw)>1024:raise ValueError("invalid request")
    pins=json.loads(raw,object_pairs_hook=unique_pairs)
    if not isinstance(pins,dict) or set(pins)!={"chromebook","phone"} or not all(
            isinstance(p,str) and re.fullmatch(r"msie:v0:[0-9a-f]{64}",p) for p in pins.values()) or len(set(pins.values()))!=2:
        raise ValueError("invalid device pins")
    return pins

def stage_sources(root,source):
    dest=root/PEER_SOURCE
    dest.mkdir(mode=0o700,exist_ok=True)
    dir_guard(dest)
    for name,expected in SOURCES.items():
        data=(source/name).read_bytes()
        if len(data)>100000 or blob(data)!=expected:raise ValueError("source mismatch")
        path=dest/name
        parent=dest
        for component in Path(name).parts[:-1]:
            parent=parent/component;parent.mkdir(mode=0o700,exist_ok=True);dir_guard(parent)
        put_once(path,data)
    return dest

def enroll(root,pins,source):
    """Called only after dispatcher separately verifies owner and private roots."""
    os.umask(0o077)
    dir_guard(root)
    runtime=root/RUNTIME;dir_guard(runtime)
    if json.loads(private_bytes(runtime/"ready.json",2048))!=READY:
        raise ValueError("runtime receipt mismatch")
    if (root/"trusted-peer").exists() or (root/"trusted-peer").is_symlink():
        raise ValueError("legacy trust exists")
    pin_data=(json.dumps(pins,sort_keys=True,separators=(",",":"))+"\n").encode()
    trust=root/"trusted-peers.json"
    # Refuse conflict *before* key creation, test or launch helper writes.
    try:
        if private_bytes(trust,2048)!=pin_data:raise ValueError("existing trust conflict")
    except FileNotFoundError:pass
    dest=stage_sources(root,source)
    py=runtime/"venv"/"bin"/"python"
    # Runtime venv already pinned and tested. Tests generate disposable keys,
    # force loopback-only ICE, and never open owner's trust files.
    test=subprocess.run([str(py),"-B","-m","unittest","discover","-s","tests","-p","test_webrtc_peer.py","-v"],
                        cwd=dest,env={"HOME":str(root),"PATH":"/usr/bin:/bin","LANG":"C.UTF-8"},
                        capture_output=True,timeout=90,check=False)
    if test.returncode or b"Ran 10 tests" not in test.stderr or b"skipped" in test.stderr.lower():
        raise ValueError("peer test failed")
    sys.path.insert(0,str(dest/"tools"))
    from msie import load_or_create_key,fingerprint
    # Owner-controlled operational key only; secret stays in owner-only file.
    identity=load_or_create_key(root/"identity.key")
    server=fingerprint(identity.public_key().public_bytes_raw().hex())
    if server in pins.values():raise ValueError("identity conflict")
    put_once(trust,pin_data)
    put_once(root/"run-hostname-peer",LAUNCHER,0o700)
    return {"schema":"mogwai-webrtc-enrollment-v1","ready":True,"trustedDeviceCount":2,
            "hostPublicFingerprint":server,"loopbackTests":10,
            "sshCredentialsChanged":False,"serviceStarted":False,"browserConnected":False}

def main():
    try:
        uid=os.getuid();p=pwd.getpwuid(uid);home=Path(p.pw_dir)
        if uid==0 or p.pw_name!="john" or home!=Path.home() or home.resolve()!=home:
            raise ValueError("unexpected owner")
        root=home/".config"/"mogwai-webrtc-peer"
        pins=read_pins(sys.stdin.buffer.read(1025))
        result=enroll(root,pins,Path(__file__).with_name("source"))
        print(json.dumps(result,sort_keys=True))
        return 0
    except Exception:
        # Do not print exceptions, paths, public client pins or keys.
        print(json.dumps({"schema":"mogwai-webrtc-enrollment-v1","ready":False,
                          "sshCredentialsChanged":False,"serviceStarted":False,"browserConnected":False},sort_keys=True))
        return 1

if __name__=="__main__":
    raise SystemExit(main())
