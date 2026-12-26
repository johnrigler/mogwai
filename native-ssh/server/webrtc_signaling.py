"""Owner-pinned signaling primitives for the fixed hostname peer.

This module has no listener and does not start any process on import. The
future HTTPS gateway must bound requests and hold independently bounded leases for the
whole peer lifetime. The signed offer is only permission to negotiate one
data channel; hostname still requires the existing DTLS-bound MSIE proof.
"""
import contextlib
import fcntl
import json
import os
from pathlib import Path
import stat
import tempfile
import time

from msie import attest, fingerprint, verify_attestation, sdp_fingerprint
import importlib.util
_spec=importlib.util.spec_from_file_location("mogwai_hostname_peer",Path(__file__).with_name("webrtc-peer.py"))
_peer=importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_peer)
parse_offer, unique_pairs, private_file, read_trusted_peers = (_peer.parse_offer, _peer.unique_pairs, _peer.private_file, _peer.read_trusted_peers)
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

OFFER_CONTEXT = "mogwai.webrtc.hostname.offer.v1"
ANSWER_CONTEXT = "mogwai.webrtc.hostname.answer.v1"
MAX_BODY = 32768
MAX_AGE = 30
FUTURE_SKEW = 5
REPLAY_TTL = 60
MAX_RECENT = 8


def parse_json(raw):
    if not isinstance(raw, bytes) or not 1 <= len(raw) <= MAX_BODY:
        raise ValueError("Invalid signaling size")
    return json.loads(raw.decode("utf-8"), object_pairs_hook=unique_pairs)


def public_key(key):
    return key.public_key().public_bytes_raw().hex()


def existing_identity(root):
    """Never create/rotate the enrolled key as a side effect of signaling."""
    private_root(root)
    key = Ed25519PrivateKey.from_private_bytes(private_file(root / "identity.key", 32))
    return key, read_trusted_peers(root)


def private_root(root):
    info = root.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
        raise ValueError("Unsafe signaling state")


def authenticate_offer(raw, key, pins, now=None):
    now = int(time.time()) if now is None else now
    message = parse_json(raw)
    if not verify_attestation(message, public_key(key), OFFER_CONTEXT):
        raise ValueError("Unauthorized signaling")
    pin = fingerprint(message["publicKey"])
    if pin not in pins:
        raise ValueError("Unauthorized signaling")
    payload = parse_json(message["payload"].encode("utf-8"))
    if (not isinstance(payload, dict) or set(payload) != {"issuedAt", "offer"}
            or type(payload["issuedAt"]) is not int or not now-MAX_AGE <= payload["issuedAt"] <= now+FUTURE_SKEW
            or not isinstance(payload["offer"], str)):
        raise ValueError("Expired or invalid signaling")
    offer = payload["offer"].encode("utf-8")
    # Reject duplicate JSON fields in nested SDP envelope as well.
    parse_json(offer)
    sdp_fingerprint(parse_offer(offer))
    return message["id"], message["publicKey"], pin, offer


def signed_answer(key, recipient, request_id, answer):
    raw = answer.strip()
    value = parse_json(raw)
    if (not isinstance(value, dict) or set(value) != {"schema", "type", "sdp"}
            or value["schema"] != "mogwai-ssh-peer-v1" or value["type"] != "answer"):
        raise ValueError("Invalid answer")
    sdp_fingerprint(value["sdp"])
    # The exact answer bytes and offer id are bound to the server identity.
    payload = json.dumps({"requestId":request_id, "answer":raw.decode("utf-8")}, separators=(",", ":"))
    return attest(key, recipient, ANSWER_CONTEXT, payload)


@contextlib.contextmanager
def locked_file(root, name, wait=0):
    fd = os.open(root/name, os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW|os.O_NONBLOCK, 0o600)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1:
            raise ValueError("Unsafe signaling lock")
        deadline = time.monotonic() + wait
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX|fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(.025)
        yield
    finally:
        os.close(fd)


def admit_request(root, request_id, now):
    # Shared with the previous helper versions. Keep this lock only while
    # atomically updating the durable replay/rate ledger; never during ICE.
    with locked_file(root, "signaling.lock", wait=1):
        path=root/"signaling-replay.json"
        try:
            records=parse_json(private_file(path,2048))
        except FileNotFoundError:
            records={}
        import re
        if (not isinstance(records,dict) or len(records)>MAX_RECENT or
                not all(re.fullmatch(r"[a-f0-9]{64}",k) and type(v) is int for k,v in records.items())):
            raise ValueError("Invalid replay state")
        records={k:v for k,v in records.items() if v>=now-REPLAY_TTL}
        if request_id in records or len(records)>=MAX_RECENT:
            raise ValueError("Replay or signaling rate limit")
        records[request_id]=now
        tmpfd,tmp=tempfile.mkstemp(prefix=".signal-replay-",dir=root)
        try:
            with os.fdopen(tmpfd,"wb") as out:
                out.write(json.dumps(records,sort_keys=True,separators=(",",":")).encode("ascii"))
                out.flush();os.fsync(out.fileno())
            os.replace(tmp,path)
            dirfd=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
            try:os.fsync(dirfd)
            finally:os.close(dirfd)
        finally:
            if os.path.exists(tmp):os.unlink(tmp)


MAX_ACTIVE = 2


@contextlib.contextmanager
def signal_lease(root: Path, request_id: str, now=None, *, pin: str):
    """Two simultaneous peers, at most one per authenticated MSIE identity.

    Separate lifetime locks from short durable replay admission. File locks
    survive independent subprocesses and automatically release on exit.
    """
    import re
    if not isinstance(request_id,str) or not re.fullmatch(r"[a-f0-9]{64}",request_id):
        raise ValueError("Invalid request id")
    if not isinstance(pin,str) or not re.fullmatch(r"msie:v0:[a-f0-9]{64}",pin):
        raise ValueError("Invalid device pin")
    now = int(time.time()) if now is None else now
    private_root(root)
    with locked_file(root, "signaling-device-"+pin[8:]+".lock"):
        with contextlib.ExitStack() as slots:
            for i in range(MAX_ACTIVE):
                try:
                    slots.enter_context(locked_file(root, f"signaling-slot-{i}.lock"))
                    break
                except BlockingIOError:
                    continue
            else:
                raise BlockingIOError("All peer slots are occupied")
            admit_request(root, request_id, now)
            yield


async def serve_signed(raw, write_answer, key, pins, root):
    """Authenticate and lease before ICE, then maintain original peer lifetime.

    `write_answer` is a nonblocking callback supplying one signed JSON
    response; the caller owns timeout/cancellation of the task. It must never
    treat the signed answer as evidence that the channel has connected.
    """
    import asyncio
    request_id, recipient, pin, offer=authenticate_offer(raw,key,pins)
    with signal_lease(root,request_id,pin=pin):
        reader=asyncio.StreamReader(limit=_peer.MAX_SIGNAL)
        reader.feed_data(offer+b"\n")
        try:
            await _peer.serve(reader,lambda answer:write_answer(signed_answer(key,recipient,request_id,answer)),(key,{pin}))
        finally:
            reader.feed_eof()
