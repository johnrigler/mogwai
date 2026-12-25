"""Read-only IMAP over an already authorized rigler.org SSH connection."""
import imaplib
import re
import shutil
import subprocess
from contextlib import contextmanager
from email import policy
from email.parser import BytesHeaderParser, BytesParser
from html.parser import HTMLParser
from threading import Timer

from rigler_mail import MailError, sender

PAGE_SIZE = 40
HEADER_LIMIT = 8192
MESSAGE_LIMIT = 512 * 1024
WIRE_LIMIT = 2 * 1024 * 1024
TIMEOUT = 25


def ssh_argv(user):
    sender(user)
    return ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5",
            "-o", "StrictHostKeyChecking=yes", "-o", "ForwardAgent=no",
            "-o", "ClearAllForwardings=yes", "-l", user, "rigler.org",
            "doveadm", "exec", "imap"]


class SSHIMAP(imaplib.IMAP4_stream):
    """Use imaplib's literal-aware parser, not a shell or an IMAP TCP listener."""

    def __init__(self, user):
        super().__init__(ssh_argv(user))

    def open(self, host=None, port=None, timeout=None):
        self.host = self.port = self.sock = None
        # Python 3.14 IMAP4.file is a read-only property. This stream uses
        # its own read/readline methods and subprocess pipes, not that file.
        self.remaining = WIRE_LIMIT
        self.closed = False
        self.process = subprocess.Popen(self.command, stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        self.writefile, self.readfile = self.process.stdin, self.process.stdout
        self.timer = Timer(TIMEOUT, self.kill)
        self.timer.daemon = True
        self.timer.start()

    def kill(self):
        try:
            self.process.kill()
        except ProcessLookupError:
            pass

    def read(self, size):
        if size < 0 or size > min(self.remaining, MESSAGE_LIMIT):
            raise self.abort("IMAP response exceeds limit")
        data = self.readfile.read(size)
        self.remaining -= len(data)
        return data

    def readline(self):
        if self.remaining <= 0:
            raise self.abort("IMAP response exceeds limit")
        data = self.readfile.readline(min(self.remaining, 65536) + 1)
        self.remaining -= len(data)
        if len(data) > 65536 or self.remaining < 0:
            raise self.abort("IMAP response exceeds limit")
        return data

    def shutdown(self):
        if self.closed:
            return
        self.closed = True
        self.timer.cancel()
        # Kill before closing pipes so a stalled SSH session cannot hang a request.
        self.kill()
        try:
            self.writefile.close()
        except OSError:
            pass
        self.readfile.close()
        self.process.wait()


class LocalIMAP(SSHIMAP):
    """Preauthorized Dovecot IMAP over pipes on the mail host, no SSH recursion."""

    def __init__(self, user):
        sender(user)
        doveadm = shutil.which("doveadm", path="/usr/bin:/usr/sbin:/bin:/sbin")
        if not doveadm:
            raise MailError("Dovecot command unavailable.")
        imaplib.IMAP4_stream.__init__(self, [doveadm, "exec", "imap"])


def uint(value):
    if isinstance(value, bytes):
        value = value.decode("ascii", errors="replace")
    if not isinstance(value, str) or not re.fullmatch(r"[1-9][0-9]{0,9}", value):
        raise MailError("Invalid mailbox message reference.")
    number = int(value)
    if number > 4294967295:
        raise MailError("Invalid mailbox message reference.")
    return number


@contextmanager
def inbox(user, client_factory=None):
    client = None
    try:
        client = (client_factory or SSHIMAP)(user)
        if client.state != "AUTH":
            raise MailError("SSH did not return a pre-authenticated Dovecot session.")
        status, counts = client.select("INBOX", readonly=True)
        if status != "OK" or counts is None or not counts[0] or not counts[0].isdigit():
            raise MailError("Dovecot could not open INBOX read-only.")
        _, validity = client.response("UIDVALIDITY")
        if not validity or not validity[0]:
            raise MailError("Dovecot did not provide a mailbox UID validity value.")
        yield client, int(counts[0]), uint(validity[0])
    except (OSError, imaplib.IMAP4.error, ValueError, IndexError, TypeError, OverflowError, RecursionError):
        raise MailError("Could not read INBOX through SSH. Check the local SSH key and Dovecot.") from None
    finally:
        if client is not None:
            try:
                client.logout()
            except (OSError, imaplib.IMAP4.error):
                pass
            finally:
                client.shutdown()


def fetch_groups(data):
    """Keep protocol metadata separate from literal data; accept trailing UID."""
    current = None
    for item in data or []:
        if item is None:
            continue
        prefix, literal = item if isinstance(item, tuple) else (item, None)
        if re.match(br"^[0-9]+ \(", prefix):
            if current is not None:
                yield current
            current = [prefix, []]
        elif current is not None:
            current[0] += b" " + prefix
        if current is not None and literal is not None:
            current[1].append((prefix, literal))
    if current is not None:
        yield current


def field(metadata, name):
    match = re.search(rb"(?:[ (])" + re.escape(name) + rb" ([0-9]+)(?=[ )])", metadata, re.I)
    return match[1] if match else None


def headers(raw):
    msg = BytesHeaderParser(policy=policy.default).parsebytes(raw)
    def value(key, fallback):
        try:
            return str(msg.get(key, fallback))[:500]
        except (ValueError, IndexError, UnicodeError):
            return fallback
    return {"from": value("From", "(unknown sender)"),
            "subject": value("Subject", "(no subject)"),
            "date": value("Date", "")}


def recent(user, client_factory=None):
    with inbox(user, client_factory) as (client, total, validity):
        if not total:
            return {"total": 0, "validity": validity, "messages": []}
        first = max(1, total - PAGE_SIZE + 1)
        status, data = client.fetch(f"{first}:{total}",
                                    f"(UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)]<0.{HEADER_LIMIT}>)")
        if status != "OK":
            raise MailError("Dovecot could not fetch message headers.")
        messages = []
        for metadata, literals in fetch_groups(data):
            identifier = field(metadata, b"UID")
            if not identifier:
                continue
            for prefix, raw in literals:
                if b"BODY[HEADER.FIELDS " not in prefix.upper():
                    continue
                flags = re.search(br"\bFLAGS \(([^)]*)\)", metadata, re.I)
                row = headers(raw)
                row.update(uid=uint(identifier), seen=bool(flags and
                           br"\seen" in flags[1].lower().split()))
                messages.append(row)
        return {"total": total, "validity": validity,
                "messages": sorted(messages, key=lambda row: row["uid"], reverse=True)[:PAGE_SIZE]}


class PlainHTML(HTMLParser):
    """Extract inert text; never render markup or fetch links/resources."""
    blocks = {"p", "br", "div", "li", "tr", "h1", "h2", "h3", "blockquote"}
    hidden = {"head", "script", "style", "template"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip = []
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag in self.hidden:
            self.skip.append(tag)
        elif not self.skip and tag in self.blocks:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if self.skip:
            if tag == self.skip[-1]:
                self.skip.pop()
        elif tag in self.blocks:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def message_text(raw):
    msg = BytesParser(policy=policy.default).parsebytes(raw)
    part = msg.get_body(preferencelist=("plain", "html"))
    if part is None:
        return "(No supported text body. Attachments are not displayed.)"
    payload = part.get_payload(decode=True)
    if not isinstance(payload, bytes):
        return "(No supported text body.)"
    charset = part.get_content_charset() or "utf-8"
    try:
        text = payload.decode(charset, errors="replace")
    except (LookupError, UnicodeError):
        text = payload.decode("utf-8", errors="replace")
    if part.get_content_type() == "text/html":
        parser = PlainHTML()
        parser.feed(text)
        parser.close()
        text = "".join(parser.parts).strip()
    if len(text) > 128 * 1024:
        return text[:128 * 1024] + "\n\n[Message text truncated for display.]"
    return text


def read(user, uid, validity):
    uid, validity = uint(uid), uint(validity)
    with inbox(user) as (client, _, current_validity):
        if validity != current_validity:
            raise MailError("Mailbox changed. Refresh Inbox before opening this message.")
        status, data = client.uid("FETCH", str(uid),
                                  f"(UID RFC822.SIZE BODY.PEEK[]<0.{MESSAGE_LIMIT}>)")
        if status != "OK":
            raise MailError("Dovecot could not fetch the message.")
        for metadata, literals in fetch_groups(data):
            identifier, size = field(metadata, b"UID"), field(metadata, b"RFC822.SIZE")
            if identifier != str(uid).encode() or size is None:
                continue
            if int(size) > MESSAGE_LIMIT:
                raise MailError("This message exceeds 512 KiB. Attachments and large messages are not supported yet.")
            for prefix, raw in literals:
                if b"BODY[]" not in prefix.upper() or len(raw) != int(size):
                    continue
                result = headers(raw)
                result["body"] = message_text(raw)
                return result
        raise MailError("Message is no longer available or its full content could not be read. Refresh Inbox.")
