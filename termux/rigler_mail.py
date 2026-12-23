"""Submit plain-text domain mail through the device's existing SSH identity."""
import re
import subprocess
from email.message import EmailMessage
from email.policy import SMTP
from email.utils import formatdate, make_msgid

from proton_mail import MailError, validate


def sender(user):
    if not isinstance(user, str) or not re.fullmatch(r"[a-z][a-z0-9_-]{0,31}", user):
        raise MailError("Configure a local Unix username for rigler.org.")
    return user + "@rigler.org"


def submit(user, to, subject, body):
    address = sender(user)
    validate(to, subject, body)
    msg = EmailMessage(policy=SMTP)
    msg["From"] = address
    msg["To"] = to
    msg["Subject"] = subject
    msg["Date"] = formatdate(localtime=False)
    msg["Message-ID"] = make_msgid(domain="rigler.org")
    msg.set_content(body, cte="quoted-printable")
    argv = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5",
            "-o", "StrictHostKeyChecking=yes", "-o", "ForwardAgent=no",
            "-o", "ClearAllForwardings=yes", "-l", user, "rigler.org",
            "/usr/sbin/sendmail", "-i", "-t", "-f", address]
    try:
        result = subprocess.run(argv, input=msg.as_bytes(), stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, timeout=30, check=False)
    except subprocess.TimeoutExpired:
        raise MailError("Submission timed out. Outcome unknown; check the server before retrying.") from None
    except OSError:
        raise MailError("Unable to start SSH on this device.") from None
    if result.returncode != 0:
        raise MailError("SSH submission did not confirm acceptance. Check the server before retrying.")
    return "Accepted by rigler.org for delivery. Final delivery is not yet confirmed."
