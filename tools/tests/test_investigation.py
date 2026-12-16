import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
from investigation import inspect, run


class InvestigationTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "state spaces.json"

    def test_resume_after_provider_failure(self):
        def expand(key, depth):
            if key == "c":
                raise TimeoutError
            return {"depth": depth}, ["c", "c"]

        with self.assertRaises(TimeoutError):
            run(self.path, ["a"], expand)
        self.assertEqual(inspect(self.path)["coverage"]["pending"], 1)
        resumed = run(self.path, ["a"], lambda key, depth: ({}, ["a", "d"]))
        self.assertEqual(resumed["status"], "exhausted")
        self.assertEqual([row["key"] for row in resumed["records"]], ["a", "c", "d"])

    def test_bounds_slice_and_cli(self):
        def expand(key, depth):
            return key, [("same", depth), "next", "overflow"] if key == "a" else []
        partial = run(self.path, ["a"], expand, max_depth=0, max_nodes=2, max_steps=1)
        self.assertEqual(partial["status"], "pending")
        final = run(self.path, ["a"], expand, max_depth=0, max_nodes=2)
        self.assertEqual(final["status"], "bounded")
        self.assertEqual(final["records"][1]["depth"], 0)
        out = subprocess.check_output(
            [sys.executable, str(TOOLS / "investigation.py"), str(self.path), "search", "same"])
        self.assertEqual(json.loads(out)[0]["key"], "same")
        with self.assertRaises(ValueError):
            run(self.path, ["different"], expand)

    def test_node_bound_and_invalid_expansion_preserve_checkpoint(self):
        pending = run(self.path, ["a"], lambda *_: ({}, []), max_nodes=1, max_steps=0)
        with self.assertRaises(ValueError):
            run(self.path, ["a"], lambda *_: ({}, [("child", 5)]), max_nodes=1)
        self.assertEqual(pending, inspect(self.path))
        bounded = run(self.path, ["a"], lambda *_: ({}, ["child"]), max_nodes=1)
        self.assertTrue(bounded["coverage"]["nodeBoundHit"])

    def test_registered_commands(self):
        run(self.path, ["a"], lambda *_: ({}, []))
        script = ('shopt -s expand_aliases\nsource "$1"\n'
                  'm.investigation.register c.L.XEC "$2"\nc.L.XEC.coverage')
        result = subprocess.check_output(
            ["bash", "-c", script, "test", str(TOOLS / "investigation-commands.sh"), str(self.path)])
        self.assertEqual(json.loads(result)["expanded"], 1)


if __name__ == "__main__":
    unittest.main()
