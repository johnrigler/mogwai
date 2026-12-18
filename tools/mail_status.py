#!/usr/bin/env python3
"""Read-only, redacted mail readiness report for rigler.org.

Never reads mailbox contents, authentication maps, message queues or logs.
Never authenticates, submits mail, changes DNS or services, or invokes sudo.
"""
import argparse
from datetime import datetime, timezone
import ipaddress
import json
from pathlib import Path
import pwd
import re
import smtplib
import ssl
import stat
import subprocess

DOMAIN = "rigler.org"
PORTS = (25, 143, 465, 587, 993)
RELAY_HOST = "smtp.sendgrid.net"
RELAY_PORT = 2525


def run(*args):
    try:
        proc = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              text=True, errors="replace", timeout=6, check=False)
        return proc.stdout.strip() if proc.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired):
        return None


def postconf(key):
    return run("postconf", "-h", key)


def state(value, allowed):
    if value is None:
        return "unavailable"
    return value if value in allowed else "other"


def configured(value):
    return None if value is None else bool(value)


def relay_summary(value):
    if value is None:
        return {"state": "unavailable"}
    if not value:
        return {"state": "unset"}
    match = re.fullmatch(r"\[?smtp\.sendgrid\.net\]?(?::(\d{1,5}))?", value.lower())
    if match:
        return {"state": "sendgrid", "port": int(match.group(1) or 25)}
    return {"state": "other_configured"}


def listeners(value):
    if value is None:
        return {str(port): "unavailable" for port in PORTS}
    found = {str(port): "not_listening" for port in PORTS}
    for line in value.splitlines():
        fields = line.split()
        if len(fields) < 4 or ":" not in fields[3]:
            continue
        host, port = fields[3].rsplit(":", 1)
        if port not in found:
            continue
        try:
            loopback = ipaddress.ip_address(host.strip("[]").split("%")[0]).is_loopback
        except ValueError:
            loopback = False
        if not loopback:
            found[port] = "nonloopback_listener"
        elif found[port] == "not_listening":
            found[port] = "loopback_listener"
    return found


def file_summary(path):
    try:
        info = Path(path).lstat()
    except FileNotFoundError:
        return "missing"
    except OSError:
        return "unavailable"
    if not stat.S_ISREG(info.st_mode):
        return "not_regular_file"
    return "root_private" if info.st_uid == 0 and not info.st_mode & 0o077 else "review_permissions"


def lookup_account(name):
    try:
        return pwd.getpwnam(name)
    except KeyError:
        return None


def accounts():
    john, carolyn = lookup_account("john"), lookup_account("carolyn")
    return {
        "john_exists": john is not None,
        "carolyn_exists": carolyn is not None,
        "distinct_nonroot_uid": (
            None if not (john and carolyn) else
            john.pw_uid != carolyn.pw_uid and carolyn.pw_uid != 0),
        "distinct_home": None if not (john and carolyn) else john.pw_dir != carolyn.pw_dir,
        "carolyn_shell": (None if carolyn is None else
                          "disabled" if Path(carolyn.pw_shell).name in ("nologin", "false") else "configured"),
    }


def dns(name, kind):
    # dig with an explicit public resolver; no account or private DNS details.
    # +short returns no text for several distinct failure cases, kept ambiguous.
    return run("dig", "@1.1.1.1", "+time=2", "+tries=1", "+short", name, kind)


def dns_summary():
    mx = dns(DOMAIN, "MX")
    txt = dns(DOMAIN, "TXT")
    dmarc = dns("_dmarc." + DOMAIN, "TXT")
    a = dns(DOMAIN, "A")
    # Only publish classification of records, not even raw TXT values.
    mx_state = "unavailable_or_empty" if not mx else "other"
    if mx and any(line.strip().split()[-1] == "." for line in mx.splitlines() if line.split()):
        mx_state = "null_mx"
    elif mx and any(line.strip().split()[-1].rstrip(".").lower() in
                  (DOMAIN, "mail." + DOMAIN) for line in mx.splitlines() if line.split()):
        mx_state = "rigler_host"
    global_a = False
    for line in (a or "").splitlines():
        try:
            global_a |= ipaddress.ip_address(line.strip()).is_global
        except ValueError:
            pass
    return {
        "a_global": True if global_a else None,
        "mx": mx_state,
        "spf_present": True if txt and re.search(r'"?v=spf1\b', txt, re.I) else None,
        "dmarc_present": True if dmarc and re.search(r'"?v=DMARC1\b', dmarc, re.I) else None,
        "dkim": "not_tested_selector_required",
    }


def probe_relay():
    # Only connection, EHLO and validated STARTTLS; never AUTH or MAIL FROM.
    smtp = None
    try:
        smtp = smtplib.SMTP(RELAY_HOST, RELAY_PORT, timeout=5)
        smtp.ehlo()
        if not smtp.has_extn("starttls"):
            return "starttls_not_offered"
        smtp.starttls(context=ssl.create_default_context())
        return "verified_starttls_reachable"
    except (OSError, smtplib.SMTPException, ValueError):
        return "unreachable_or_tls_failure"
    finally:
        if smtp is not None:
            smtp.close()


def collect(network=False):
    mail_location = run("doveconf", "-h", "mail_location")
    return {
        "schema": "mogwai-mail-readiness-v1",
        "observed_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "services": {name: state(run("systemctl", "show", "--property=ActiveState", "--value", name),
                                  ("active", "inactive", "failed", "activating", "deactivating"))
                     for name in ("postfix", "dovecot")},
        "postfix": {
            "relay": relay_summary(postconf("relayhost")),
            "outbound_sasl_enabled": state(postconf("smtp_sasl_auth_enable"), ("yes", "no")),
            "outbound_credentials_configured": configured(postconf("smtp_sasl_password_maps")),
            "credential_file": file_summary("/etc/postfix/sasl_passwd"),
            "credential_map": file_summary("/etc/postfix/sasl_passwd.db"),
            "tls_security_level": state(postconf("smtp_tls_security_level"),
                                         ("none", "may", "encrypt", "verify", "secure", "dane", "dane-only", "")),
            "inbound_sasl_enabled": state(postconf("smtpd_sasl_auth_enable"), ("yes", "no")),
            "inbound_sasl_type": state(postconf("smtpd_sasl_type"), ("dovecot", "cyrus")),
            "virtual_mailbox_domains_configured": configured(postconf("virtual_mailbox_domains")),
        },
        "dovecot": {
            "mail_storage": ("unavailable" if mail_location is None else
                             "maildir" if mail_location.startswith("maildir:") else
                             "mbox" if mail_location.startswith("mbox:") else "other_or_default"),
        },
        "listeners": listeners(run("ss", "-H", "-ltn")),
        "accounts": accounts(),
        "dns": dns_summary() if network else "not_tested",
        "sendgrid_2525": probe_relay() if network else "not_tested",
        "external_inbound_port_25": "not_tested_requires_external_observer",
        "mail_delivery": "not_tested",
    }


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--network", action="store_true",
                   help="Also classify public DNS and check SendGrid 2525 STARTTLS without authentication")
    args = p.parse_args()
    print(json.dumps(collect(args.network), indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
