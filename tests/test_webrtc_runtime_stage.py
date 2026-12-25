import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("stage_runtime", Path(__file__).resolve().parents[1] / "tools" / "stage_webrtc_runtime.py")
stage_runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(stage_runtime)

class GuardTests(unittest.TestCase):
    def test_disjoint(self):
        dest = Path("/home/john/.config/mogwai-webrtc-peer")
        self.assertTrue(stage_runtime.disjoint(dest, [Path("/mnt/public")]))
        self.assertFalse(stage_runtime.disjoint(dest, [dest.parent]))
        self.assertFalse(stage_runtime.disjoint(dest, [dest / "venv"]))
    def test_existing_runtime_not_touched(self):
        with TemporaryDirectory() as t:
            root = Path(t)
            old = root / stage_runtime.RUNTIME
            old.mkdir()
            (old / "sentinel").write_text("preserve")
            with self.assertRaises(stage_runtime.StageError) as failure:
                stage_runtime.stage(root, b"fixture")
            self.assertEqual(failure.exception.stage,"create-runtime")
            self.assertEqual((old / "sentinel").read_text(),"preserve")
    def test_reject_wrong_source_and_clean_new_target(self):
        with TemporaryDirectory() as t:
            root=Path(t)
            with patch.object(stage_runtime.shutil,"disk_usage",return_value=type("Free",(),{"free":2*1024**3})()):
                with self.assertRaises(stage_runtime.StageError) as failure:
                    stage_runtime.stage(root,b"fixture",source_fetch=lambda path,expected:b"wrong")
            self.assertEqual(failure.exception.stage,"download-source")
            self.assertFalse((root / stage_runtime.RUNTIME).exists())
    def test_bootstrap_rejects_wrong_wheel(self):
        with TemporaryDirectory() as t:
            root = Path(t)
            (root / stage_runtime.PIP_NAME).write_bytes(b"wrong")
            with self.assertRaises(stage_runtime.StageError) as failure:
                stage_runtime.bootstrap_wheel(root)
            self.assertEqual(failure.exception.stage, "bootstrap-pip")
    def test_lock_has_only_exact_hashes(self):
        rows=[line for line in stage_runtime.REQUIREMENTS.read_text().splitlines() if not line.startswith("#")]
        self.assertEqual(len(rows),13)
        for row in rows:self.assertRegex(row,r"^[A-Za-z0-9_.-]+==[0-9.]+ --hash=sha256:[0-9a-f]{64}$")

if __name__ == "__main__":
    unittest.main()
