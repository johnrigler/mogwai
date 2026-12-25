import importlib.util,json,os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
spec=importlib.util.spec_from_file_location("enroll",Path(__file__).resolve().parents[1]/"tools"/"enroll_webrtc_devices.py")
e=importlib.util.module_from_spec(spec);spec.loader.exec_module(e)

class EnrollmentGuards(unittest.TestCase):
    def test_two_explicit_unique_pins(self):
        a,b=["msie:v0:"+c*64 for c in ["a","b"]]
        self.assertEqual(e.read_pins(json.dumps({"chromebook":a,"phone":b}).encode()),{"chromebook":a,"phone":b})
        for value in [{"chromebook":a},{"chromebook":a,"phone":a},{"chromebook":a,"phone":b,"other":a}]:
            with self.assertRaises(ValueError):e.read_pins(json.dumps(value).encode())
    def test_no_conflicting_overwrite(self):
        with TemporaryDirectory() as t:
            file=Path(t)/"trusted-peers.json"
            e.put_once(file,b"fixture")
            e.put_once(file,b"fixture")
            with self.assertRaises(ValueError):e.put_once(file,b"replacement")
            self.assertEqual(file.read_bytes(),b"fixture")
    def test_symlink_rejected(self):
        with TemporaryDirectory() as t:
            root=Path(t);target=root/"target";target.write_bytes(b"fixture");target.chmod(0o600)
            symlink=root/"trust";symlink.symlink_to(target)
            with self.assertRaises(OSError):e.put_once(symlink,b"fixture")
