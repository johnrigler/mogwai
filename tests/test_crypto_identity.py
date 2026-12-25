import copy, hashlib, json, sys, time, unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT/'tools'),str(ROOT/'native-ssh/server')]
from crypto_identity import verify_link, litecoin_address, ORDER, TYPE, TTL
from msie import fingerprint
from cryptography.hazmat.primitives.asymmetric import ec, utils
from cryptography.hazmat.primitives import hashes, serialization

def fixture(device,server,now=None):
    # Scalar 1 is a public synthetic vector, never a wallet with funds.
    now=int(time.time()) if now is None else now
    key=ec.derive_private_key(1,ec.SECP256K1())
    pub=key.public_key().public_bytes(serialization.Encoding.X962,serialization.PublicFormat.CompressedPoint)
    payload=dict(devicePublicKey=device,audience=fingerprint(server),nonce='ac'*32,network='litecoin-mainnet-p2pkh',address=litecoin_address(pub),issuedAt=now,expiresAt=now+TTL)
    digest=hashlib.sha256(('CHISEL-SIGNED-V1\n'+TYPE+'\n'+json.dumps(payload,separators=(',',':'),sort_keys=True)).encode()).digest()
    r,s=utils.decode_dss_signature(key.sign(digest,ec.ECDSA(utils.Prehashed(hashes.SHA256()))));s=min(s,ORDER-s)
    return dict(format='chisel-signed-v1',type=TYPE,identity='chisel:v1:'+pub.hex(),payload=payload,proof=dict(algorithm='secp256k1-sha256',digest=digest.hex(),signature=f'{r:064x}{s:064x}'))

class CryptoIdentity(unittest.TestCase):
    def test_chisel_noble_interoperability(self):
        e=json.loads((ROOT/'tests/mogwai-crypto-link-vector.json').read_text())
        self.assertEqual(verify_link(e,'ab'*32,'cd'*32,100),'LVuDpNCSSj6pQ7t9Pv6d6sUkLKoqDEVUnJ')
    def test_valid(self):
        p=fixture('ab'*32,'cd'*32,100);self.assertEqual(verify_link(p,'ab'*32,'cd'*32,100),'LVuDpNCSSj6pQ7t9Pv6d6sUkLKoqDEVUnJ')
    def test_wrong_peer_audience_and_expiry(self):
        p=fixture('ab'*32,'cd'*32,100)
        for device,server,now in [('ac'*32,'cd'*32,100),('ab'*32,'cc'*32,100),('ab'*32,'cd'*32,99),('ab'*32,'cd'*32,100+TTL)]:self.assertIsNone(verify_link(p,device,server,now))
    def test_modified_invalid_and_high_s(self):
        p=fixture('ab'*32,'cd'*32,100)
        for k,v in [('address','Lfoo'),('nonce','aa'*32),('network','bitcoin'),('permission','shell')]:
            q=copy.deepcopy(p);q['payload'][k]=v;self.assertIsNone(verify_link(q,'ab'*32,'cd'*32,100))
        q=copy.deepcopy(p);s=int(q['proof']['signature'][64:],16);q['proof']['signature']=q['proof']['signature'][:64]+f'{ORDER-s:064x}';self.assertIsNone(verify_link(q,'ab'*32,'cd'*32,100))
