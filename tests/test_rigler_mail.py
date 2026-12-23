"""No live SSH, test mail or real user data."""
import sys
import subprocess
import unittest
from pathlib import Path
from email import policy
from email.parser import BytesParser
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "termux"))
import rigler_mail


class RiglerMailTests(unittest.TestCase):
    def test_mime_and_ssh_command(self):
        with patch.object(rigler_mail.subprocess, "run") as run:
            run.return_value.returncode = 0
            self.assertIn("not yet confirmed", rigler_mail.submit(
                "testuser", "recipient@example.org", "Résumé", "First\n.\nLast"))
            argv = run.call_args.args[0]
            self.assertEqual(argv[-8:], ["-l", "testuser", "rigler.org", "/usr/sbin/sendmail",
                                         "-i", "-t", "-f", "testuser@rigler.org"])
            self.assertIn("StrictHostKeyChecking=yes", argv)
            self.assertIn("BatchMode=yes", argv)
            self.assertIn("ForwardAgent=no", argv)
            kwargs = run.call_args.kwargs
            self.assertNotIn("shell", kwargs)
            self.assertEqual(kwargs["stderr"], subprocess.DEVNULL)
            msg = BytesParser(policy=policy.default).parsebytes(kwargs["input"])
            self.assertEqual(str(msg["From"]), "testuser@rigler.org")
            self.assertEqual(str(msg["To"]), "recipient@example.org")
            self.assertEqual(str(msg["Subject"]), "Résumé")
            self.assertEqual(msg.get_content().replace("\r\n", "\n"), "First\n.\nLast\n")

    def test_reject_injection(self):
        with patch.object(rigler_mail.subprocess, "run") as run:
            for user, to, subject in [
                ("-oProxyCommand=bad", "recipient@example.org", "test"),
                ("testuser", "a@example.org,b@example.org", "test"),
                ("testuser", "a@example.org\nBcc:b@example.org", "test"),
                ("testuser", "a@example.org", "test\nBcc:b@example.org")]:
                with self.assertRaises(rigler_mail.MailError):
                    rigler_mail.submit(user, to, subject, "text")
            run.assert_not_called()

    def test_failures_are_not_delivery(self):
        with patch.object(rigler_mail.subprocess, "run") as run:
            run.return_value.returncode = 255
            with self.assertRaisesRegex(rigler_mail.MailError, "did not confirm"):
                rigler_mail.submit("testuser", "a@example.org", "", "")
            run.side_effect = subprocess.TimeoutExpired(["ssh"], 30)
            with self.assertRaisesRegex(rigler_mail.MailError, "Outcome unknown"):
                rigler_mail.submit("testuser", "a@example.org", "", "")


if __name__ == "__main__":
    unittest.main()
