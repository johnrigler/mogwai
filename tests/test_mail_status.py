import json
import unittest
from unittest.mock import patch
from types import SimpleNamespace
from tools import mail_status as status


class ReportTests(unittest.TestCase):
    def test_relay_redaction(self):
        self.assertEqual(status.relay_summary("[smtp.sendgrid.net]:2525"),
                         {"state": "sendgrid", "port": 2525})
        self.assertEqual(status.relay_summary("private-secret@example.com"),
                         {"state": "other_configured"})

    def test_listener_summary(self):
        result = status.listeners("LISTEN 0 10 127.0.0.1:25 0.0.0.0:*\n"
                                   "LISTEN 0 10 0.0.0.0:587 0.0.0.0:*\n"
                                   "LISTEN 0 10 [::1]:993 [::]:*")
        self.assertEqual(result["25"], "loopback_listener")
        self.assertEqual(result["587"], "nonloopback_listener")
        self.assertEqual(result["993"], "loopback_listener")

    @patch.object(status, "probe_relay")
    @patch.object(status, "dns_summary")
    @patch.object(status, "run", return_value="STATIC:apikey:NEVER_PUBLISH_SECRET")
    def test_default_report_no_secrets_no_network(self, run, dns, probe):
        report = json.dumps(status.collect())
        self.assertNotIn("NEVER_PUBLISH_SECRET", report)
        self.assertTrue(json.loads(report)["postfix"]["outbound_credentials_configured"])
        dns.assert_not_called()
        probe.assert_not_called()
        self.assertFalse(any(call.args[0] == "sudo" for call in run.call_args_list))

    @patch.object(status, "lookup_account")
    def test_separate_unix_account(self, lookup):
        lookup.side_effect = [SimpleNamespace(pw_uid=1000, pw_dir="/home/john", pw_shell="/bin/bash"),
                              SimpleNamespace(pw_uid=1001, pw_dir="/home/carolyn", pw_shell="/bin/false")]
        self.assertEqual(status.accounts(), {
            "john_exists": True, "carolyn_exists": True,
            "distinct_nonroot_uid": True, "distinct_home": True,
            "carolyn_shell": "disabled",
        })

    @patch.object(status, "dns")
    def test_dns_classification_never_returns_txt(self, dns):
        dns.side_effect = ["10 mail.rigler.org.", '"v=spf1 include:redacted.example ~all"',
                           '"v=DMARC1; rua=mailto:private@rigler.org"', "64.23.136.181"]
        actual = status.dns_summary()
        self.assertEqual(actual["mx"], "rigler_host")
        self.assertTrue(actual["spf_present"])
        self.assertTrue(actual["dmarc_present"])
        self.assertNotIn("private@", json.dumps(actual))


if __name__ == "__main__":
    unittest.main()
