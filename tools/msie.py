"""MSIE v0 operational identity; no ledger or spending key dependency."""
import hashlib
import json
import re
import secrets
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey


def raw(value, n):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{%d}" % (2*n), value):
        raise ValueError("Invalid MSIE bytes")
    return bytes.fromhex(value)


def fingerprint(pub):
    return "msie:v0:" + hashlib.sha256(raw(pub, 32)).hexdigest()


def canonical(fields):
    return json.dumps(fields, separators=(",", ":"), ensure_ascii=True).encode("ascii")


def sdp_fingerprint(sdp):
    if not isinstance(sdp, str) or len(sdp) > 262144:
        raise ValueError("Invalid SDP")
    values = []
    for line in sdp.splitlines():
        if not line.startswith("a=fingerprint:"):
            continue
        match = re.fullmatch(r"a=fingerprint:sha-256 ([0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){31})", line)
        if not match:
            # aiortc offers additional SHA-384 and SHA-512 fingerprints for
            # the same certificate; require a single unambiguous SHA-256.
            if re.fullmatch(r"a=fingerprint:sha-(384|512) [0-9a-fA-F:]+", line):
                continue
            raise ValueError("Unsupported DTLS fingerprint")
        values.append(match[1].replace(":", "").lower())
    if len(set(values)) != 1:
        raise ValueError("Missing or ambiguous DTLS fingerprint")
    return values[0]


class Session:
    def __init__(self, private_key, role, local_fingerprint, remote_fingerprint, trusted_fingerprint=None):
        if role not in ("offerer", "answerer"):
            raise ValueError("Invalid role")
        raw(local_fingerprint, 32)
        raw(remote_fingerprint, 32)
        self.key = private_key
        self.role = role
        self.peer_role = "answerer" if role == "offerer" else "offerer"
        self.local_pub = private_key.public_key().public_bytes_raw().hex()
        self.local_fingerprint = local_fingerprint
        self.remote_fingerprint = remote_fingerprint
        self.trusted_fingerprint = trusted_fingerprint
        self.nonce = secrets.token_hex(32)
        self.peer_pub = self.peer_nonce = None
        self.proof_sent = self.verified = self.authorized = self.failed = False

    def _guard(self):
        if self.failed:
            raise ValueError("MSIE session closed")

    def _parse(self, message, kind, fields):
        if not isinstance(message, dict) or set(message) != {"v", "type", "role", *fields} or type(message["v"]) is not int or message["v"] != 0 or message["type"] != kind or message["role"] != self.peer_role:
            raise ValueError("Invalid MSIE message")

    def _fail(self):
        self.failed = True
        self.authorized = self.verified = False
        raise ValueError("MSIE handshake failed") from None

    def _message(self, kind, **fields):
        return dict(v=0, type=kind, role=self.role, **fields)

    def _fields(self, signer):
        own = [self.local_pub, self.nonce, self.local_fingerprint]
        peer = [self.peer_pub, self.peer_nonce, self.remote_fingerprint]
        return ["mogwai-msie-v0/proof", signer] + (own + peer if self.role == "offerer" else peer + own)

    def identity(self):
        self._guard()
        return self._message("IDENTITY", publicKey=self.local_pub)

    def receive_identity(self, message):
        self._guard()
        try:
            self._parse(message, "IDENTITY", ["publicKey"])
            raw(message["publicKey"], 32)
            if self.peer_pub is not None or message["publicKey"] == self.local_pub:
                raise ValueError()
            self.peer_pub = message["publicKey"]
            return self._message("CHALLENGE", nonce=self.nonce)
        except Exception:
            self._fail()

    def receive_challenge(self, message):
        self._guard()
        try:
            self._parse(message, "CHALLENGE", ["nonce"])
            raw(message["nonce"], 32)
            if not self.peer_pub or self.peer_nonce or message["nonce"] == self.nonce:
                raise ValueError()
            self.peer_nonce = message["nonce"]
            signature = self.key.sign(canonical(self._fields(self.role))).hex()
            self.proof_sent = True
            return self._message("PROOF", signature=signature)
        except Exception:
            self._fail()

    def receive_proof(self, message):
        self._guard()
        try:
            self._parse(message, "PROOF", ["signature"])
            if not self.proof_sent or self.verified:
                raise ValueError()
            Ed25519PublicKey.from_public_bytes(raw(self.peer_pub, 32)).verify(
                raw(message["signature"], 64), canonical(self._fields(self.peer_role)))
            self.verified = True
            self.authorized = self.trusted_fingerprint is not None and fingerprint(self.peer_pub) == self.trusted_fingerprint
            return self.authorized
        except Exception:
            self._fail()


def attest_fields(pub, recipient, context, identifier, payload):
    raw(pub, 32)
    raw(recipient, 32)
    raw(identifier, 32)
    if not isinstance(context, str) or not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,63}", context) or not isinstance(payload, str):
        raise ValueError("Invalid attestation")
    encoded = payload.encode("utf-8")
    if len(encoded) > 16384:
        raise ValueError("Invalid attestation size")
    return ["mogwai-msie-v0/attest", pub, recipient, context, identifier, encoded.hex()]


def attest(key, recipient, context, payload):
    pub = key.public_key().public_bytes_raw().hex()
    identifier = secrets.token_hex(32)
    sig = key.sign(canonical(attest_fields(pub, recipient, context, identifier, payload))).hex()
    return dict(v=0, type="ATTEST", publicKey=pub, recipient=recipient, context=context, id=identifier, payload=payload, signature=sig)


def verify_attestation(m, expected_recipient, expected_context):
    try:
        if not isinstance(m, dict) or set(m) != {"v","type","publicKey","recipient","context","id","payload","signature"} or type(m["v"]) is not int or m["v"] != 0 or m["type"] != "ATTEST" or m["recipient"] != expected_recipient or m["context"] != expected_context:
            return False
        Ed25519PublicKey.from_public_bytes(raw(m["publicKey"], 32)).verify(
            raw(m["signature"], 64), canonical(attest_fields(m["publicKey"], m["recipient"], m["context"], m["id"], m["payload"])))
        return True
    except Exception:
        return False


def load_or_create_key(path):
    """Explicit owner operation; caller supplies a private non-symlink directory."""
    import os
    import stat
    from pathlib import Path
    path = Path(path)
    parent = path.parent
    dst = parent.lstat()
    if not stat.S_ISDIR(dst.st_mode) or dst.st_uid != os.getuid() or stat.S_IMODE(dst.st_mode) != 0o700:
        raise ValueError("MSIE key requires an owner-only directory")
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    try:
        fd = os.open(path, flags)
    except FileNotFoundError:
        key = Ed25519PrivateKey.generate()
        # Publish full key atomically without replacing an existing key.
        import tempfile
        tempfd, tempname = tempfile.mkstemp(prefix=".msie-key-", dir=parent)
        try:
            with os.fdopen(tempfd,"wb") as out:
                out.write(key.private_bytes_raw())
                out.flush()
                os.fsync(out.fileno())
            try:
                os.link(tempname, path, follow_symlinks=False)
            except FileExistsError:
                pass
        finally:
            os.unlink(tempname)
        fd = os.open(path, flags)
    with os.fdopen(fd,"rb") as inp:
        st = os.fstat(inp.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or stat.S_IMODE(st.st_mode) != 0o600 or st.st_size != 32:
            raise ValueError("Unsafe MSIE key file")
        return Ed25519PrivateKey.from_private_bytes(inp.read(33))
