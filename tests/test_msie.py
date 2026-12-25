import tempfile
import unittest
from pathlib import Path
from tools.msie import Session, Ed25519PrivateKey, fingerprint, load_or_create_key

class IdentityTests(unittest.TestCase):
    def test_persistence(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"key"
            a=load_or_create_key(p); b=load_or_create_key(p)
            self.assertEqual(a.public_key().public_bytes_raw(), b.public_key().public_bytes_raw())
            self.assertEqual(p.stat().st_mode & 0o777, 0o600)
            p.chmod(0o644)
            with self.assertRaises(ValueError): load_or_create_key(p)

    def test_pin_mismatch(self):
        a,b=Ed25519PrivateKey.generate(),Ed25519PrivateKey.generate()
        x=Session(a,"offerer","11"*32,"22"*32,fingerprint("00"*32))
        y=Session(b,"answerer","22"*32,"11"*32,fingerprint(a.public_key().public_bytes_raw().hex()))
        xc=x.receive_identity(y.identity()); yc=y.receive_identity(x.identity())
        xp=x.receive_challenge(yc); yp=y.receive_challenge(xc)
        self.assertFalse(x.receive_proof(yp)); self.assertTrue(x.verified)
        self.assertTrue(y.receive_proof(xp)); self.assertTrue(y.authorized)
        with self.assertRaises(ValueError): y.receive_proof(xp)
        self.assertFalse(y.authorized)

if __name__=="__main__": unittest.main()
