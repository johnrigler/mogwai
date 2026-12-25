"""Exercise IMAP over local subprocess pipes. Never connect to real SSH/mail."""
import sys
import io
import importlib.util
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "termux"))
import rigler_inbox as mail


# Mock Dovecot's PREAUTH and literal responses, including trailing UID fields.
# Reject any unexpected command (especially SELECT, STORE, EXPUNGE, LOGIN).
FAKE = r'''
import sys
def send(data):
    sys.stdout.buffer.write(data + b"\r\n")
    sys.stdout.buffer.flush()
send(b"* PREAUTH Logged in")
header = b"From: Reader <reader@example.org>\r\nSubject: =?UTF-8?B?Y2Fmw6k=?=\r\nDate: Tue, 22 Dec 2026 19:00:00 +0000\r\n\r\n"
raw = header + b"Content-Type: text/plain\r\n\r\nHello\r\n) UID 99999\r\n"
for line in sys.stdin.buffer:
    tag, cmd = line.rstrip(b"\r\n").split(b" ", 1)
    if cmd == b"CAPABILITY":
        send(b"* CAPABILITY IMAP4rev1")
    elif cmd == b"EXAMINE INBOX":
        send(b"* 41 EXISTS")
        send(b"* OK [UIDVALIDITY 123] UIDs valid")
        send(tag + b" OK [READ-ONLY] selected")
        continue
    elif cmd == b"FETCH 2:41 (UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)]<0.8192>)":
        send(b"* 41 FETCH (FLAGS () BODY[HEADER.FIELDS (FROM SUBJECT DATE)]<0> {" + str(len(header)).encode() + b"}")
        sys.stdout.buffer.write(header)
        send(b" UID 456)")
        send(b"* 40 FETCH (UID 455 FLAGS (\\Seen) BODY[HEADER.FIELDS (FROM SUBJECT DATE)]<0> {" + str(len(header)).encode() + b"}")
        sys.stdout.buffer.write(header)
        send(b")")
    elif cmd == b"UID FETCH 456 (UID RFC822.SIZE BODY.PEEK[]<0.524288>)":
        send(b"* 41 FETCH (UID 456 RFC822.SIZE " + str(len(raw)).encode() + b" BODY[]<0> {" + str(len(raw)).encode() + b"}")
        sys.stdout.buffer.write(raw)
        send(b")")
    elif cmd == b"UID FETCH 999 (UID RFC822.SIZE BODY.PEEK[]<0.524288>)":
        send(b"* 41 FETCH (UID 999 RFC822.SIZE 700000 BODY[]<0> {4}")
        sys.stdout.buffer.write(b"test")
        send(b")")
    elif cmd == b"LOGOUT":
        send(b"* BYE Logging out")
        send(tag + b" OK done")
        break
    else:
        send(tag + b" BAD unexpected command")
        continue
    send(tag + b" OK completed")
'''


class InboxTests(unittest.TestCase):
    def test_ssh_command(self):
        argv = mail.ssh_argv("testuser")
        self.assertEqual(argv[-6:], ["-l", "testuser", "rigler.org", "doveadm", "exec", "imap"])
        self.assertIn("StrictHostKeyChecking=yes", argv)
        self.assertIn("BatchMode=yes", argv)
        with self.assertRaises(mail.MailError):
            mail.ssh_argv("test;id")

    def test_recent_and_read_over_imap_stream(self):
        with patch.object(mail, "ssh_argv", return_value=[sys.executable, "-u", "-c", FAKE]):
            result = mail.recent("testuser")
            self.assertEqual(result["total"], 41)
            self.assertEqual(result["validity"], 123)
            self.assertEqual([r["uid"] for r in result["messages"]], [456, 455])
            self.assertEqual(result["messages"][0]["subject"], "café")
            self.assertFalse(result["messages"][0]["seen"])
            self.assertTrue(result["messages"][1]["seen"])
            result = mail.read("testuser", "456", "123")
            self.assertIn("Hello", result["body"])
            self.assertIn("UID 99999", result["body"])
            with self.assertRaisesRegex(mail.MailError, "Mailbox changed"):
                mail.read("testuser", "456", "1234")
            with self.assertRaisesRegex(mail.MailError, "exceeds 512"):
                mail.read("testuser", "999", "123")

    def test_local_inbox_and_fixed_command(self):
        spec = importlib.util.spec_from_file_location("native_server", Path(__file__).resolve().parents[1] / "native-ssh/server/mogwai-native-ssh.py")
        server = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(server)
        with patch.object(mail.shutil, "which", return_value=sys.executable), patch.object(
                mail.imaplib.IMAP4_stream, "__init__", autospec=True, return_value=None) as init:
            mail.LocalIMAP("testuser")
            self.assertEqual(init.call_args.args[1], [sys.executable, "exec", "imap"])
        with patch.object(server, "LocalIMAP", side_effect=lambda user: mail.SSHIMAP(user)), patch.object(
                mail, "ssh_argv", return_value=[sys.executable, "-u", "-c", FAKE]):
            out = io.StringIO()
            self.assertEqual(server.dispatch("mogwai-inbox-v1", "testuser", out), 0)
            import json
            result = json.loads(out.getvalue())
            self.assertEqual(result["schema"], "mogwai-inbox-v1")
            self.assertEqual(result["messages"][0]["subject"], "café")
        with patch.object(server, "recent") as recent:
            for command in ("", "sh", "hostname;id", "mogwai-inbox-v1 extra", "doveadm exec imap", "sendmail"):
                self.assertEqual(server.dispatch(command, "testuser", io.StringIO()), 64)
            recent.assert_not_called()

    def test_helper_uses_fixed_private_library_or_original_native_layout(self):
        spec = importlib.util.spec_from_file_location("native_server", Path(__file__).resolve().parents[1] / "native-ssh/server/mogwai-native-ssh.py")
        server = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(server)
        home = Path("/home/fixture")
        private = home / ".config/fileproxy/mogwai-mail-helper"
        legacy = home / ".local/lib/mogwai-native-ssh"
        self.assertEqual(server.module_library(private / "mogwai-native-ssh", home), private / "lib")
        for path in (
            home / ".local/bin/mogwai-native-ssh",
            private / "different-name",
            private / "nested/mogwai-native-ssh",
            home / ".config/fileproxy/other/mogwai-native-ssh",
            Path("/home/other/.config/fileproxy/mogwai-mail-helper/mogwai-native-ssh"),
            Path("mogwai-native-ssh"),
            private / "../mogwai-mail-helper/mogwai-native-ssh",
        ):
            self.assertEqual(server.module_library(path, home), legacy)

    def test_stream_works_with_read_only_imap_file_property(self):
        # CPython 3.14 exposes IMAP4.file as a property with no setter.
        # Simulate it on older supported interpreters, using only fake IMAP.
        with patch.object(mail.SSHIMAP, "file", property(lambda self: self.readfile), create=True), patch.object(
                mail, "ssh_argv", return_value=[sys.executable, "-u", "-c", FAKE]):
            result = mail.recent("testuser")
            self.assertEqual(result["messages"][0]["subject"], "café")

    def test_reject_uid_injection_before_open(self):
        with patch.object(mail, "SSHIMAP") as ssh:
            for uid in ("1:*", "456\r\n", "0", "4294967296"):
                with self.assertRaises(mail.MailError):
                    mail.read("testuser", uid, "123")
            ssh.assert_not_called()

    def test_html_to_inert_text(self):
        raw = (b"Content-Type: text/html; charset=utf-8\r\n\r\n"
               b"<head><title>hidden</title></head><p>Hello</p>"
               b"<script>private script</script><img src='https://example.org/pixel'>"
               b"<a href='https://example.org'>World &amp; friends</a>")
        text = mail.message_text(raw)
        self.assertIn("Hello", text)
        self.assertIn("World & friends", text)
        self.assertNotIn("private script", text)
        self.assertNotIn("example.org", text)

    def test_timeout(self):
        with patch.object(mail, "TIMEOUT", 0.1), patch.object(
                mail, "ssh_argv", return_value=[sys.executable, "-c", "import time; time.sleep(30)"]):
            with self.assertRaisesRegex(mail.MailError, "Could not read"):
                mail.recent("testuser")


if __name__ == "__main__":
    unittest.main()
