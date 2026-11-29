import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("github_admin", Path(__file__).resolve().parents[1] / "github_admin.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
P = {"repository": {"private": False, "default_branch": "main", "has_issues": True, "has_wiki": False, "has_projects": False},
     "pages": {"enabled": True, "source": {"branch": "main", "path": "/"}, "https_enforced": True}}

class Fake:
    def __init__(self, **extra):
        self.repo = {"id": 1, "owner": {"login": "test"}, "name": "Chisel_2026",
                     "private": False, "visibility": "public", "permissions": {"admin": True},
                     "has_issues": True, "has_wiki": True, "has_projects": False,
                     "default_branch": "main", "has_pages": False, **extra}
        self.writes = []
        self.pages = {"source": P["pages"]["source"], "build_type": "legacy", "https_enforced": True}

    def call(self, method, path, data=None):
        if method != "GET":
            self.writes.append((method, path, data))
            return {}
        if path.endswith("/pages"):
            return self.pages
        if "/branches/" in path:
            return {}
        return self.repo

class AdminTests(unittest.TestCase):
    def test_preview_apply(self):
        api = Fake()
        state = m.inspect(api, "test", "Chisel_2026", P)
        self.assertEqual([c[0] for c in state["changes"]], ["PATCH", "POST"])
        self.assertEqual(api.writes, [])
        self.assertEqual(len(m.apply(api, "test", "Chisel_2026", P, m.digest(state))["completed"]), 2)

    def test_stale(self):
        api = Fake()
        state = m.inspect(api, "test", "Chisel_2026", P)
        api.repo["has_wiki"] = False
        with self.assertRaises(ValueError):
            m.apply(api, "test", "Chisel_2026", P, m.digest(state))
        self.assertEqual(api.writes, [])

    def test_private(self):
        with self.assertRaises(ValueError):
            m.inspect(Fake(private=True), "test", "Chisel_2026", P)
        with self.assertRaises(ValueError):
            m.repo_path("test", "daisy_2026")

    def test_existing_pages(self):
        api = Fake(has_pages=True, has_wiki=False)
        self.assertEqual(m.inspect(api, "test", "Chisel_2026", P)["changes"], [])
        api.pages["build_type"] = "workflow"
        with self.assertRaises(ValueError):
            m.inspect(api, "test", "Chisel_2026", P)

if __name__ == "__main__":
    unittest.main()
