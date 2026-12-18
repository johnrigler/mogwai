"""Outbound adapter tests. Never connects to Proton or sends real mail."""
import json
from pathlib import Path
import smtplib
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlparse, parse_qs
from termux import proton_mail as mail


class MailTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "mail.json"
        self.path.write_text(json.dumps({
            "from": "sender@example.org", "username": "synthetic-user",
            "bridge_password": "synthetic-bridge-password", "port": 1025}))
        self.path.chmod(0o600)

    def test_draft_url_round_trip(self):
        url = urlparse(mail.composer_url("a+b@example.org", "Hello & world", "A\nB & C"))
        self.assertEqual(url.scheme, "mailto")
        self.assertEqual(parse_qs(url.query), {"subject": ["Hello & world"], "body": ["A\nB & C"]})

    def test_invalid_addresses_headers_and_size(self):
        for to in ("a@@b", "a@", "a@example.org,b@example.org", "a@example.org\nBcc: x@y"):
            with self.subTest(to=to), self.assertRaises(mail.MailError):
                mail.validate(to, "hello", "body")
        for subject, body in (("hi\nBcc: x@y", "body"), ("hi", "a" * (mail.MAX_BODY + 1))):
            with self.assertRaises(mail.MailError):
                mail.validate("a@example.org", subject, body)

    def test_private_config(self):
        self.assertEqual(mail.load_config(self.path)["port"], 1025)
        self.path.chmod(0o644)
        with self.assertRaises(mail.MailError):
            mail.load_config(self.path)
        link = self.path.with_name("link")
        link.symlink_to(self.path)
        with self.assertRaises(mail.MailError):
            mail.load_config(link)

    @patch.object(mail.smtplib, "SMTP")
    def test_check_authenticates_no_send(self, smtp):
        self.assertIn("authentication succeeded", mail.check(self.path))
        smtp.assert_called_once_with("127.0.0.1", 1025, timeout=15)
        smtp.return_value.login.assert_called_once_with("synthetic-user", "synthetic-bridge-password")
        smtp.return_value.send_message.assert_not_called()

    @patch.object(mail.smtplib, "SMTP")
    def test_send_single_recipient(self, smtp):
        self.assertIn("SMTP accepted", mail.send("to@example.org", "subject", "body", self.path))
        args, kwargs = smtp.return_value.send_message.call_args
        msg = args[0]
        self.assertEqual(msg["From"], "sender@example.org")
        self.assertEqual(msg["To"], "to@example.org")
        self.assertEqual(msg.get_content(), "body\n")
        self.assertEqual(kwargs["to_addrs"], ["to@example.org"])
        smtp.return_value.send_message.assert_called_once()

    @patch.object(mail.smtplib, "SMTP")
    def test_unknown_outcome_no_retry_or_secret(self, smtp):
        smtp.return_value.send_message.side_effect = smtplib.SMTPServerDisconnected("secret")
        with self.assertRaisesRegex(mail.MailError, "outcome unknown") as exc:
            mail.send("to@example.org", "subject", "body", self.path)
        self.assertNotIn("secret", str(exc.exception))
        smtp.return_value.send_message.assert_called_once()

    @patch.object(mail.smtplib, "SMTP")
    def test_invalid_input_does_not_connect(self, smtp):
        with self.assertRaises(mail.MailError):
            mail.send("a@@b", "subject", "body", self.path)
        smtp.assert_not_called()


if __name__ == "__main__":
    unittest.main()
