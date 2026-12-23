"""Local controller tests: no network SSH or live services required."""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from http.client import HTTPConnection
from threading import Thread
from urllib.parse import urlencode

spec = importlib.util.spec_from_file_location(
    "controller", Path(__file__).resolve().parents[1] / "termux/controller.py")
ctl = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ctl)


class ControllerTests(unittest.TestCase):
    def setUp(self):
        self.services = {"scanner": {"label": "Test scanner",
                                     "unit": "example.service", "scope": "user"}}
        self.port_patch = patch.multiple(ctl, PORT=0)
        self.port_patch.start()
        self.server = ctl.Controller(self.services)
        ctl.PORT = self.server.server_port
        self.origin = f"http://127.0.0.1:{ctl.PORT}"
        self.origin_patch = patch.object(ctl, "ORIGIN", self.origin)
        self.origin_patch.start()
        self.thread = Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.origin_patch.stop()
        self.port_patch.stop()

    def request(self, path, fields=None, cookie=None, origin=None, host=None):
        conn = HTTPConnection("127.0.0.1", ctl.PORT, timeout=5)
        headers = {"Host": host or f"127.0.0.1:{ctl.PORT}"}
        if cookie:
            headers["Cookie"] = cookie
        if fields is not None:
            headers["Origin"] = origin or self.origin
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        conn.request("GET" if fields is None else "POST", path,
                     body=None if fields is None else urlencode(fields),
                     headers=headers)
        response = conn.getresponse()
        self.last_location = response.getheader("Location")
        self.last_csp = response.getheader("Content-Security-Policy")
        self.last_cache_control = response.getheader("Cache-Control")
        result = response.status, response.getheader("Set-Cookie"), response.read()
        conn.close()
        return result

    def test_login_action_and_refresh(self):
        self.assertEqual(self.request("/action", {"service": "scanner",
                         "action": "stop"})[0], 403)
        self.assertEqual(self.request("/login", {"code": "wrong"})[0], 403)
        status, cookie, _ = self.request("/login", {"code": self.server.code})
        self.assertEqual(status, 303)
        cookie = cookie.split(";")[0]
        self.assertIn(b"Test scanner", self.request("/", cookie=cookie)[2])
        with patch.object(ctl, "execute", return_value="Exit 0") as run:
            self.assertEqual(self.request("/action", {"service": "scanner",
                             "action": "stop"}, cookie, "https://example.org")[0], 403)
            self.assertEqual(self.request("/action", {"service": "scanner",
                             "action": "shell"}, cookie)[0], 400)
            run.assert_not_called()
            self.assertEqual(self.request("/action", {"service": "scanner",
                             "action": "stop"}, cookie)[0], 303)
            run.assert_called_once_with(ctl.SSH + ["systemctl", "--user",
                                        "--no-pager", "stop", "--", "example.service"])
            self.assertIn(b"Exit 0", self.request("/", cookie=cookie)[2])
            self.request("/", cookie=cookie)
            run.assert_called_once()
        self.assertEqual(self.request("/logout", {}, cookie)[0], 303)
        self.assertNotIn(b"Test scanner", self.request("/", cookie=cookie)[2])

    def test_mail_review_and_single_submit(self):
        fields = {"to": "reader@example.org", "subject": "test", "body": "<script>alert(1)</script>"}
        self.assertEqual(self.request("/mail-preview", fields)[0], 403)
        status, cookie, _ = self.request("/login", {"code": self.server.code})
        cookie = cookie.split(";")[0]
        self.assertIn(b"Review draft", self.request("/mail", cookie=cookie)[2])
        with patch.object(ctl.proton_mail, "send", return_value="SMTP accepted") as send:
            self.assertEqual(self.request("/mail-preview", fields, cookie, "https://example.org")[0], 403)
            status, _, html = self.request("/mail-preview", fields, cookie)
            self.assertEqual(status, 200)
            self.assertNotIn(b"<script>", html)
            self.assertIn(b"&lt;script&gt;", html)
            token = self.server.mail_draft[0]
            send.assert_not_called()
            self.assertEqual(self.request("/mail-send", {"token": "wrong"}, cookie)[0], 409)
            self.assertEqual(self.request("/mail-send", {"token": token}, cookie)[0], 303)
            send.assert_called_once_with(fields["to"], fields["subject"], fields["body"])
            self.assertEqual(self.request("/mail-send", {"token": token}, cookie)[0], 409)
            self.assertIn(b"SMTP accepted", self.request("/mail", cookie=cookie)[2])
            send.assert_called_once()
        self.request("/mail-preview", fields, cookie)
        self.request("/logout", {}, cookie)
        self.assertIsNone(self.server.mail_draft)
        self.assertNotIn(b"Review draft", self.request("/mail", cookie=cookie)[2])

    def test_host_rejected(self):
        self.assertEqual(self.request("/", host="example.org")[0], 403)

    def test_ssh_identity_selection_and_fixed_hostname(self):
        keys = {"id_test": Path("/fixture/.ssh/id_test")}
        with patch.object(ctl, "local_ssh_keys", return_value=keys), patch.object(
                ctl, "execute", return_value="Exit 0\nrigler.example") as run:
            self.assertNotIn(b"id_test", self.request("/ssh")[2])
            self.assertEqual(self.request("/ssh-hostname", {"identity": "id_test"})[0], 403)
            _, cookie, _ = self.request("/login", {"code": self.server.code})
            cookie = cookie.split(";")[0]
            self.server.ssh_user = "testuser"
            self.assertIn(b"id_test", self.request("/ssh", cookie=cookie)[2])
            self.assertEqual(self.request("/ssh-hostname", {"identity": "id_test"}, cookie,
                                          "https://example.org")[0], 403)
            self.assertEqual(self.request("/ssh-hostname", {"identity": "../../etc/passwd"}, cookie)[0], 400)
            self.assertEqual(self.request("/ssh-hostname", {"identity": "id_test", "command": "id"}, cookie)[0], 400)
            run.assert_not_called()
            self.assertEqual(self.request("/ssh-hostname", {"identity": "id_test"}, cookie)[0], 303)
            args = run.call_args.args[0]
            self.assertEqual(args[-6:], ["-i", "/fixture/.ssh/id_test", "-l", "testuser", "rigler.org", "hostname"])
            self.assertIn("IdentitiesOnly=yes", args)
            self.assertIn("StrictHostKeyChecking=yes", args)
            self.assertEqual(self.last_location, "/ssh")
            self.assertIn(b"Exit 0\nrigler.example", self.request("/ssh", cookie=cookie)[2])
            run.assert_called_once()
            self.assertEqual(self.request("/ssh-hostname", {"identity": ""}, cookie)[0], 303)
            run.assert_called_with(ctl.SSH[:-1] + ["-l", "testuser", "rigler.org", "hostname"])
            self.request("/logout", {}, cookie)
            self.assertEqual(self.server.ssh_result, "")

    def test_local_ssh_identity_discovery(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            good = directory / "id_test"
            good.touch(mode=0o600)
            (directory / "id_test.pub").touch()
            (directory / "public_only.pub").touch()
            broad = directory / "bad_mode"
            broad.touch(mode=0o644)
            broad.chmod(0o644)
            (directory / "bad_mode.pub").touch()
            (directory / "link").symlink_to(good)
            (directory / "link.pub").touch()
            self.assertEqual(ctl.local_ssh_keys(directory), {"id_test": good})
            with self.assertRaises(ValueError):
                ctl.hostname_command(None, "id_test", {"id_test": good})

    def test_launch_redeems_shared_code_once(self):
        code = self.server.code
        self.server.rigler_mail_user = "testuser"
        status, cookie, html = self.request("/launch")
        self.assertEqual(status, 200)
        self.assertIsNone(cookie)
        self.assertNotIn(code.encode(), html)
        self.assertIn(b"history.replaceState", html)
        self.assertIn(b"location.hash", html)
        self.assertIn("script-src 'nonce-", self.last_csp)
        self.assertEqual(self.last_cache_control, "no-store")
        self.assertEqual(self.request("/launch", {"code": code}, origin="https://example.org")[0], 403)
        self.assertEqual(self.request("/launch", {"code": code}, host="example.org")[0], 403)
        self.assertEqual(self.request("/launch", {"code": "wrong"})[0], 403)
        status, cookie, _ = self.request("/launch", {"code": code})
        self.assertEqual(status, 303)
        self.assertEqual(self.last_location, "/rigler-inbox")
        self.assertTrue(cookie.startswith("mogwai_session="))
        cookie = cookie.split(";")[0]
        self.assertIsNone(self.server.code)
        for path in ("/launch", "/login"):
            status, replay_cookie, _ = self.request(path, {"code": code})
            self.assertEqual(status, 403)
            self.assertIsNone(replay_cookie)
        self.assertIn(b"Test scanner", self.request("/", cookie=cookie)[2])
        self.request("/logout", {}, cookie)
        self.assertNotEqual(self.server.code, code)
        self.assertNotIn(b"Test scanner", self.request("/", cookie=cookie)[2])

    def test_expired_code_rejected_and_manual_login_consumes(self):
        old = self.server.code
        self.server.code_expires = 0
        self.assertEqual(self.request("/launch", {"code": old})[0], 403)
        self.assertEqual(self.request("/login", {"code": old})[0], 403)
        self.server.new_login_code()
        code = self.server.code
        self.assertEqual(self.request("/login", {"code": code})[0], 303)
        self.assertEqual(self.request("/launch", {"code": code})[0], 403)

    def test_rigler_inbox_requires_local_auth_and_escapes_content(self):
        fixture = {"total": 1, "validity": 123,
                   "messages": [{"uid": 456, "subject": "<script>subject</script>",
                                 "from": "Reader", "date": "Today", "seen": False}]}
        with patch.object(ctl.rigler_inbox, "recent", return_value=fixture) as recent, patch.object(
                ctl.rigler_inbox, "read", return_value={"from": "Reader", "subject": "Test",
                                                       "date": "Today", "body": "<img src=evil>text"}) as read:
            self.assertNotIn(b"subject", self.request("/rigler-inbox")[2])
            _, cookie, _ = self.request("/login", {"code": self.server.code})
            cookie = cookie.split(";")[0]
            self.assertEqual(self.request("/rigler-inbox", cookie=cookie)[0], 403)
            recent.assert_not_called()
            self.server.rigler_mail_user = "testuser"
            status, _, html = self.request("/rigler-inbox", cookie=cookie)
            self.assertEqual(status, 200)
            self.assertIn(b"&lt;script&gt;subject", html)
            self.assertNotIn(b"<script>", html)
            recent.assert_called_once_with("testuser")
            params = {"uid": "456", "validity": "123"}
            self.assertEqual(self.request("/rigler-read", params)[0], 403)
            self.assertEqual(self.request("/rigler-read", params, cookie, "https://example.org")[0], 403)
            self.assertEqual(self.request("/rigler-read", dict(params, uid="*"), cookie)[0], 400)
            read.assert_not_called()
            status, _, html = self.request("/rigler-read", params, cookie)
            self.assertEqual(status, 200)
            self.assertIn(b"&lt;img src=evil&gt;text", html)
            self.assertNotIn(b"<img", html)
            read.assert_called_once_with("testuser", "456", "123")

    def test_rigler_mail_opt_in_and_review(self):
        _, cookie, _ = self.request("/login", {"code": self.server.code})
        cookie = cookie.split(";")[0]
        fields = {"to": "recipient@example.org", "subject": "Test", "body": "<script>sample</script>"}
        with patch.object(ctl.rigler_mail, "submit", return_value="Accepted for delivery") as send:
            self.assertIn(b"Email is disabled", self.request("/rigler-mail", cookie=cookie)[2])
            self.assertEqual(self.request("/rigler-mail-preview", fields, cookie)[0], 403)
            self.server.rigler_mail_user = "testuser"
            self.assertIn(b"testuser@rigler.org", self.request("/rigler-mail", cookie=cookie)[2])
            self.assertEqual(self.request("/rigler-mail-preview", fields)[0], 403)
            self.assertEqual(self.request("/rigler-mail-preview", fields, cookie, "https://example.org")[0], 403)
            self.assertEqual(self.request("/rigler-mail-preview", dict(fields, subject="test\r\nBcc: other@example.org"), cookie)[0], 400)
            status, _, html = self.request("/rigler-mail-preview", fields, cookie)
            self.assertEqual(status, 200)
            self.assertIn(b"&lt;script&gt;sample", html)
            self.assertNotIn(b"<script>", html)
            token = self.server.rigler_draft[0]
            send.assert_not_called()
            status, _, html = self.request("/rigler-mail-edit", {"token": token}, cookie)
            self.assertEqual(status, 200)
            self.assertIn(b"&lt;script&gt;sample", html)
            self.assertEqual(self.request("/rigler-mail-send", {"token": token}, cookie)[0], 409)
            self.request("/rigler-mail-preview", fields, cookie)
            token = self.server.rigler_draft[0]
            self.assertEqual(self.request("/rigler-mail-send", {"token": "wrong"}, cookie)[0], 409)
            self.assertEqual(self.request("/rigler-mail-send", {"token": token, "from": "someone@example.org"}, cookie)[0], 303)
            send.assert_called_once_with("testuser", fields["to"], fields["subject"], fields["body"])
            self.assertEqual(self.request("/rigler-mail-send", {"token": token}, cookie)[0], 409)
            self.assertIn(b"Accepted for delivery", self.request("/rigler-mail", cookie=cookie)[2])
            self.request("/rigler-mail-preview", fields, cookie)
            self.request("/rigler-mail-cancel", {}, cookie)
            self.assertIsNone(self.server.rigler_draft)
            self.request("/rigler-mail-preview", fields, cookie)
            self.request("/logout", {}, cookie)
            self.assertIsNone(self.server.rigler_draft)
            send.assert_called_once()

    def test_inventory_rejects_command_injection(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "services.json"
            path.write_text(json.dumps({"services": [{"id": "bad",
                            "label": "Bad", "unit": "a;id.service"}]}))
            with self.assertRaises(ValueError):
                ctl.inventory(path)


if __name__ == "__main__":
    unittest.main()
