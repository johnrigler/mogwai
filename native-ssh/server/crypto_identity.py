"""Verify a Chisel Litecoin identity link after the existing MSIE proof.
No enrollment, authorization, persistence, provider call or ledger operation.
"""
import hashlib
import json
import re
import time
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, utils
from cryptography.exceptions import InvalidSignature
from msie import fingerprint

TYPE = "mogwai-webrtc-identity-link-v1"
TTL = 7 * 86400
ORDER = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

def exact(value, keys):
    return isinstance(value, dict) and set(value) == set(keys)

def matches(value, pattern):
    return isinstance(value, str) and re.fullmatch(pattern, value) is not None

def litecoin_address(pub):
    body = b'\x30' + hashlib.new('ripemd160', hashlib.sha256(pub).digest()).digest()
    n = int.from_bytes(body + hashlib.sha256(hashlib.sha256(body).digest()).digest()[:4], 'big')
    out = ''
    while n:
        n, rem = divmod(n, 58)
        out = ALPHABET[rem] + out
    return out

def verify_link(envelope, authenticated_device, server_public_key, now=None):
    """Return the Litecoin address only for the currently authenticated peer."""
    now = int(time.time()) if now is None else now
    try:
        if not exact(envelope, ('format','type','identity','payload','proof')) or envelope['format'] != 'chisel-signed-v1' or envelope['type'] != TYPE:
            return None
        identity, payload, proof = envelope['identity'], envelope['payload'], envelope['proof']
        if not matches(identity, r'chisel:v1:0[23][0-9a-f]{64}') or not exact(payload, ('devicePublicKey','audience','nonce','network','address','issuedAt','expiresAt')):
            return None
        if payload['devicePublicKey'] != authenticated_device or not matches(authenticated_device, r'[0-9a-f]{64}') or payload['audience'] != fingerprint(server_public_key) or not matches(payload['nonce'], r'[0-9a-f]{64}') or payload['network'] != 'litecoin-mainnet-p2pkh':
            return None
        if type(payload['issuedAt']) is not int or type(payload['expiresAt']) is not int or not payload['issuedAt'] <= now < payload['expiresAt'] or payload['expiresAt'] - payload['issuedAt'] != TTL:
            return None
        pub = bytes.fromhex(identity[10:]); address = litecoin_address(pub)
        if payload['address'] != address or not exact(proof, ('algorithm','digest','signature')) or proof['algorithm'] != 'secp256k1-sha256' or not matches(proof['digest'], r'[0-9a-f]{64}') or not matches(proof['signature'], r'[0-9a-f]{128}'):
            return None
        digest = hashlib.sha256(('CHISEL-SIGNED-V1\n'+TYPE+'\n'+json.dumps(payload, separators=(',', ':'), sort_keys=True, ensure_ascii=True)).encode('ascii')).digest()
        if proof['digest'] != digest.hex(): return None
        r, s = int(proof['signature'][:64],16), int(proof['signature'][64:],16)
        if not 0 < r < ORDER or not 0 < s <= ORDER//2: return None
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256K1(),pub).verify(utils.encode_dss_signature(r,s),digest,ec.ECDSA(utils.Prehashed(hashes.SHA256())))
        return address
    except (ValueError, TypeError, KeyError, UnicodeError, InvalidSignature):
        return None
