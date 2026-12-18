#!/usr/bin/env python3
"""Mogwai outbound mail: local SMTP bridge or explicit composer handoff."""
import argparse
from email.errors import HeaderParseError
from email.headerregistry import Address
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
import getpass
import json
import os
from pathlib import Path
import smtplib
import stat
import sys
from urllib.parse import quote, urlencode

CONFIG = Path.home() / ".config/mogwai/proton-mail.json"
MAX_BODY = 64 * 1024


class MailError(Exception):
    """Safe error text; never includes SMTP responses, credentials or message."""


def address(value):
    if not isinstance(value, str) or not value or len(value) > 254 or any(
            ord(c) < 33 or ord(c) > 126 for c in value):
        raise MailError("Enter one plain email address.")
    try:
        addr = Address(addr_spec=value)
        if not addr.username or not addr.domain or addr.addr_spec != value:
            raise ValueError()
        return value
    except (ValueError, TypeError, HeaderParseError):
        raise MailError("Enter one plain email address.") from None


def validate(to, subject, body):
    address(to)
    if not isinstance(subject, str) or len(subject) > 500 or any(
            ord(c) < 32 or ord(c) == 127 for c in subject):
        raise MailError("Subject must be one line, up to 500 characters.")
    if not isinstance(body, str) or "\x00" in body or len(body.encode("utf-8")) > MAX_BODY:
        raise MailError("Message must be text, up to 64 KiB.")
    return to, subject, body


def composer_url(to, subject, body):
    validate(to, subject, body)
    # The system's registered mail handler opens an editable draft; not a send.
    return "mailto:" + quote(to, safe="@") + "?" + urlencode(
        {"subject": subject, "body": body}, quote_via=quote)


def load_config(path=None):
    path = CONFIG if path is None else Path(path)
    try:
        # Reject symlinks, shared-readable files and non-regular files.
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "r", encoding="utf-8") as f:
            st = os.fstat(f.fileno())
            if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o077:
                raise MailError("Mail config must be owned by you and mode 0600.")
            data = json.loads(f.read(16385))
    except FileNotFoundError:
        raise MailError("SMTP bridge not configured. Run configure in a local terminal.") from None
    except (OSError, UnicodeError, ValueError):
        raise MailError("Cannot read private SMTP config.") from None
    if not isinstance(data, dict):
        raise MailError("Invalid SMTP config.")
    address(data.get("from"))
    port, username, secret = (data.get(k) for k in ("port", "username", "bridge_password"))
    if (type(port) is not int or not 1 <= port <= 65535
            or not isinstance(username, str) or not username or len(username) > 254
            or not isinstance(secret, str) or not secret or len(secret) > 1024
            or any(ord(c) < 33 or ord(c) > 126 for c in username + secret)):
        raise MailError("Invalid SMTP bridge credentials or port.")
    return data


def configure(path=None):
    path = CONFIG if path is None else Path(path)
    if not sys.stdin.isatty():
        raise MailError("Configure must run in your interactive local terminal.")
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.exists() or path.is_symlink():
        raise MailError("Config already exists. Edit it locally; configure never overwrites.")
    sender = address(input("Proton sender address: ").strip())
    username = input("Bridge username (Enter = sender): ").strip() or sender
    secret = getpass.getpass("Generated bridge password (NOT Proton password): ")
    try:
        port = int(input("Local SMTP port [1025]: ").strip() or "1025")
    except ValueError:
        raise MailError("Invalid SMTP port.") from None
    if not 1 <= port <= 65535 or not secret or any(ord(c) < 33 or ord(c) > 126
                                               for c in username + secret):
        raise MailError("Invalid bridge credentials or port.")
    data = {"from": sender, "username": username, "bridge_password": secret, "port": port}
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
            f.write("\n")
    except OSError:
        raise MailError("Could not create private SMTP config.") from None


def smtp_connect(cfg):
    # Hydroxide's SMTP endpoint is unencrypted. It MUST be on local loopback,
    # optionally backed by an operator-managed encrypted SSH forward.
    smtp = smtplib.SMTP("127.0.0.1", cfg["port"], timeout=15)
    try:
        smtp.login(cfg["username"], cfg["bridge_password"])
        return smtp
    except Exception:
        smtp.close()
        raise


def check(path=None):
    cfg = load_config(path)
    smtp = None
    try:
        smtp = smtp_connect(cfg)
        smtp.noop()
    except (OSError, smtplib.SMTPException, ValueError):
        raise MailError("Local SMTP authentication failed; no message sent.") from None
    finally:
        if smtp is not None:
            smtp.close()
    return "Local SMTP authentication succeeded. Proton delivery is not verified."


def send(to, subject, body, path=None):
    validate(to, subject, body)
    cfg = load_config(path)
    msg = EmailMessage()
    msg["From"] = cfg["from"]
    msg["To"] = to
    msg["Subject"] = subject
    msg["Date"] = formatdate(localtime=False)
    msg["Message-ID"] = make_msgid(domain=Address(addr_spec=cfg["from"]).domain)
    msg.set_content(body)
    smtp = None
    try:
        smtp = smtp_connect(cfg)
    except (OSError, smtplib.SMTPException, ValueError):
        raise MailError("Local SMTP authentication failed; no message submitted.") from None
    try:
        smtp.send_message(msg, from_addr=cfg["from"], to_addrs=[to])
    except (OSError, smtplib.SMTPException, ValueError):
        # A disconnect after DATA could mean acceptance. Never auto-retry.
        raise MailError("SMTP submission failed or outcome unknown. Check Sent before retrying.") from None
    finally:
        smtp.close()
    return "Local SMTP accepted the message. Check Proton Sent/delivery; not independently verified."


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("configure")
    sub.add_parser("check")
    for command in ("draft", "send"):
        s = sub.add_parser(command)
        s.add_argument("--to", required=True)
        s.add_argument("--subject", default="")
        s.add_argument("--body-file", type=Path, help="Read body from file; default stdin")
    args = p.parse_args()
    try:
        if args.command == "configure":
            configure()
            print("Private SMTP config created.")
        elif args.command == "check":
            print(check())
        else:
            if args.body_file:
                with args.body_file.open("rb") as f:
                    raw = f.read(MAX_BODY + 1)
            else:
                raw = sys.stdin.buffer.read(MAX_BODY + 1)
            body = raw.decode("utf-8")
            if args.command == "draft":
                print(composer_url(args.to, args.subject, body))
            else:
                print(send(args.to, args.subject, body))
        return 0
    except (MailError, OSError, UnicodeError) as exc:
        print(str(exc) if isinstance(exc, MailError) else "Cannot read or write local mail data.",
              file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
