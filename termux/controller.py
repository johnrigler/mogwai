#!/usr/bin/env python3
"""Mogwai loopback controller; remote execution is a fixed SSH allowlist."""
import argparse
import hmac
import html
import json
import os
import re
import secrets
import stat
import subprocess
import sys
import time
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs

# Same local checkout for script launch and importlib-based tests.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import proton_mail
import rigler_mail
import rigler_inbox

HOST = "127.0.0.1"
PORT = 1132
ORIGIN = f"http://{HOST}:{PORT}"
LOGIN_TTL = 300
ACTIONS = {"status": "is-active", "start": "start", "stop": "stop",
           "restart": "restart"}
SSH = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5",
       "-o", "StrictHostKeyChecking=yes", "-o", "ForwardAgent=no",
       "-o", "ClearAllForwardings=yes", "rigler.org"]


def inventory(path):
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    items = data["services"]
    if not isinstance(items, list) or len(items) > 100:
        raise ValueError("Expected at most 100 services")
    result = {}
    for item in items:
        sid, label, unit = (item[k] for k in ("id", "label", "unit"))
        scope = item.get("scope", "user")
        if (not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}", sid)
                or sid in result or not isinstance(label, str)
                or not 1 <= len(label) <= 120
                or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,126}\.service", unit)
                or scope not in ("user", "system")):
            raise ValueError("Invalid or duplicate service entry")
        result[sid] = {"label": label, "unit": unit, "scope": scope}
    return result


def command(services, sid, action):
    if sid == "ssh" and action == "check":
        return SSH + ["true"]
    if sid not in services or action not in ACTIONS:
        raise ValueError("Unknown service or action")
    service = services[sid]
    return SSH + ["systemctl", "--" + service["scope"], "--no-pager",
                  ACTIONS[action], "--", service["unit"]]


def local_ssh_keys(directory=None):
    """Offer names of local public/private key pairs, never read key bytes."""
    directory = Path.home() / ".ssh" if directory is None else Path(directory)
    result = {}
    try:
        candidates = sorted(directory.glob("*.pub"))
    except OSError:
        return result
    for pub in candidates:
        name = pub.name[:-4]
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}", name):
            continue
        key = directory / name
        try:
            public_info, info = pub.lstat(), key.lstat()
            if (not stat.S_ISREG(public_info.st_mode) or not stat.S_ISREG(info.st_mode)
                    or info.st_uid != os.getuid() or info.st_mode & 0o077):
                continue
        except OSError:
            continue
        result[name] = key.absolute()
        if len(result) >= 64:
            break
    return result


def hostname_command(user, identity, keys):
    if user is not None:
        rigler_mail.sender(user)  # Validate the locally configured Unix username.
    if identity == "":
        return SSH[:-1] + (["-l", user] if user else []) + ["rigler.org", "hostname"]
    if user is None or identity not in keys:
        raise ValueError("Choose an available local key and configure the SSH username.")
    # An explicit key selection uses a direct connection rather than inheriting
    # additional IdentityFile directives from the user's SSH configuration.
    return SSH[:-1] + ["-F", "/dev/null", "-o", "IdentitiesOnly=yes",
                       "-i", str(keys[identity]), "-l", user, "rigler.org", "hostname"]


def execute(argv):
    try:
        p = subprocess.run(argv, stdin=subprocess.DEVNULL,
                           capture_output=True, text=True, errors="replace",
                           timeout=25, check=False)
        output = (p.stdout + p.stderr).strip()[:4096]
        return f"Exit {p.returncode}\n{output}"
    except subprocess.TimeoutExpired:
        return "SSH timed out. Remote action outcome is unknown; check status."
    except OSError as exc:
        return f"SSH could not run: {exc}"


def esc(value):
    return html.escape(str(value), quote=True)


class Controller(HTTPServer):
    def __init__(self, services, rigler_mail_user=None, ssh_user=None):
        if rigler_mail_user is not None:
            rigler_mail.sender(rigler_mail_user)
        if ssh_user is not None:
            rigler_mail.sender(ssh_user)
        super().__init__((HOST, PORT), Handler)
        self.services = services
        self.new_login_code()
        self.session = secrets.token_urlsafe(32)
        self.message = ""
        self.mail_draft = None
        self.mail_message = ""
        self.rigler_mail_user = rigler_mail_user
        self.rigler_draft = None
        self.rigler_message = ""
        self.ssh_user = ssh_user if ssh_user is not None else rigler_mail_user
        self.ssh_identity = ""
        self.ssh_result = ""

    def new_login_code(self):
        self.code = secrets.token_urlsafe(18)
        self.code_expires = time.monotonic() + LOGIN_TTL

    def print_login(self):
        print(f"Open Mogwai: {ORIGIN}/launch#{self.code}", flush=True)
        print("Login code (one use, expires in 5 minutes):", self.code, flush=True)

    def redeem_login(self, value):
        # HTTPServer processes these requests serially, so only one can redeem.
        if (self.code is None or time.monotonic() >= self.code_expires
                or not hmac.compare_digest(value.encode(), self.code.encode())):
            return False
        self.code = None
        self.code_expires = 0
        self.session = secrets.token_urlsafe(32)
        return True


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(5)
        super().setup()

    def log_message(self, *args):
        # Do not log submitted credentials or service output.
        pass

    def allowed_host(self):
        return self.headers.get_all("Host") == [f"{HOST}:{PORT}"]

    def authenticated(self):
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
            value = cookie["mogwai_session"].value
            return hmac.compare_digest(value.encode(), self.server.session.encode())
        except (CookieError, KeyError):
            return False

    def page(self, body, status=200, cookie=None, script_nonce=None):
        doc = ("""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mogwai local controller</title>
<style>body{font:16px system-ui;margin:1rem;max-width:50rem}
button,input,textarea{font:inherit;padding:.6rem;margin:.25rem}
section{border:1px solid #888;padding:.7rem;margin:.7rem 0}
pre{white-space:pre-wrap;overflow-wrap:anywhere}label{display:block}textarea{width:95%;box-sizing:border-box}
.compose input,.compose textarea{display:block;width:100%;box-sizing:border-box;margin:.3rem 0 1rem}
.compose button{min-height:44px}
.inbox-list form{margin:0;border-bottom:1px solid #8885}
.inbox-list button{display:block;text-align:left;width:100%;margin:0;padding:.8rem .4rem;min-height:64px;
background:transparent;color:inherit;border:0;cursor:pointer;overflow-wrap:anywhere}
.inbox-list span,.inbox-list small{display:block}
.inbox-list button:hover,.inbox-list button:focus-visible{background:#8882}
.mail-body{font:inherit;line-height:1.5}</style>
<h1>Mogwai / Termux</h1><p>SSH target: rigler.org</p>""" + body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(doc)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        csp = ("default-src 'none'; style-src 'unsafe-inline'; "
               "form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
        if script_nonce:
            csp += f"; script-src 'nonce-{script_nonce}'"
        self.send_header("Content-Security-Policy", csp)
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(doc)

    def redirect_home(self, cookie=None, location="/"):
        self.send_response(303)
        self.send_header("Location", location)
        self.send_header("Cache-Control", "no-store")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def login(self, message="", status=200):
        self.page(f"<p>{esc(message)}</p>"
                  '<form action="/login" method="post">'
                  '<label>Termux login code <input name="code" type="password" '
                  'autocomplete="off" required></label><button>Log in</button>'
                  '</form><p>Use the one-time code printed by the controller. '
                  'If the code has expired, restart the controller. '
                  '<a href="/">Return to Mogwai</a>.</p>', status)

    def launch_page(self):
        nonce = secrets.token_urlsafe(18)
        # The fragment is not sent in the HTTP request. Clear it before a
        # same-origin POST; the server consumes the same one-time code as /login.
        self.page(
            '<h2>Open Mogwai</h2><p id="launch-status">Signing in…</p>'
            '<p><a href="/">Return to Mogwai or enter the code manually</a>.</p>'
            '<form id="launch-form" method="post" action="/launch">'
            '<input id="launch-code" type="hidden" name="code"></form>'
            f'<script nonce="{esc(nonce)}">'
            'const code = location.hash.slice(1);'
            'history.replaceState(null, "", "/launch");'
            'if (/^[A-Za-z0-9_-]{24}$/.test(code)) {'
            'document.getElementById("launch-code").value = code;'
            'document.getElementById("launch-form").submit();'
            '} else { document.getElementById("launch-status").textContent = '
            '"No launch code. Use the link printed in your terminal."; }'
            '</script>', script_nonce=nonce)

    def dashboard(self, message="", cookie=None):
        body = '<form action="/action" method="post"><input type="hidden" '
        body += 'name="service" value="ssh"><button name="action" value="check">Check SSH</button></form>'
        if message:
            body += f"<pre>{esc(message)}</pre>"
        if not self.server.services:
            body += "<p>No services configured. Edit the private inventory and restart.</p>"
        for sid, service in self.server.services.items():
            body += (f"<section><strong>{esc(service['label'])}</strong>"
                     f"<p>{esc(service['unit'])} ({esc(service['scope'])})</p>"
                     '<form action="/action" method="post">'
                     f'<input type="hidden" name="service" value="{esc(sid)}">')
            for action in ACTIONS:
                body += f'<button name="action" value="{action}">{action.title()}</button>'
            body += "</form></section>"
        body += '<section><a href="/mail">Proton Mail</a><p>Compose or submit using the local SMTP bridge.</p></section>'
        body += '<section><a href="/rigler-inbox">Email inbox</a> · <a href="/rigler-mail">Compose</a><p>Mail through rigler.org using SSH.</p></section>'
        body += '<section><a href="/ssh">SSH</a><p>Select a device key and test hostname on rigler.org.</p></section>'
        body += '<form action="/logout" method="post"><button>Log out</button></form>'
        self.page(body, cookie=cookie)

    def ssh_page(self, message="", status=200):
        keys = local_ssh_keys()
        user = self.server.ssh_user
        body = ('<p><a href="/">Mogwai controller</a></p><h2>SSH</h2>'
                '<p>Host: <strong>rigler.org</strong></p>'
                f'<p>User: <strong>{esc(user or "SSH configuration")}</strong></p>'
                '<form action="/ssh-hostname" method="post"><label>Identity '
                '<select name="identity" style="font:inherit;padding:.6rem;max-width:100%">'
                '<option value="">Default SSH config / agent</option>')
        if user:
            for name in keys:
                selected = ' selected' if name == self.server.ssh_identity else ''
                body += f'<option value="{esc(name)}"{selected}>{esc(name)}</option>'
        body += '</select></label><button>Run hostname</button></form>'
        if not user:
            body += '<p>To select a specific key, restart with <code>--ssh-user YOUR_UNIX_USER</code>.</p>'
        elif not keys:
            body += '<p>No local key pairs found in ~/.ssh. The default SSH configuration is still available.</p>'
        if message or self.server.ssh_result:
            body += f'<pre role="status">{esc(message or self.server.ssh_result)}</pre>'
        self.page(body, status)

    def ssh_hostname(self, fields):
        identity = fields.get("identity", [""])[0]
        try:
            if set(fields) != {"identity"}:
                raise ValueError("Select a local identity; the command is fixed to hostname.")
            argv = hostname_command(self.server.ssh_user, identity, local_ssh_keys())
        except (ValueError, rigler_mail.MailError) as exc:
            return self.ssh_page(str(exc), 400)
        self.server.ssh_identity = identity
        self.server.ssh_result = execute(argv)
        self.redirect_home(location="/ssh")

    def mail_page(self):
        body = '<p><a href="/">Back to controller</a> · <a href="https://mail.proton.me/" rel="noreferrer">Open Proton Mail</a></p><h2>Proton Mail</h2>'
        if self.server.mail_message:
            body += f"<p>{esc(self.server.mail_message)}</p>"
        body += ('<p>SMTP is optional and experimental for free accounts. '
                 'Review a draft or open it in your device mail handler.</p>'
                 '<form action="/mail-preview" method="post">'
                 '<label>To <input name="to" type="email" required maxlength="254" autocomplete="off"></label>'
                 '<label>Subject <input name="subject" maxlength="500" autocomplete="off"></label>'
                 '<label>Message <textarea name="body" rows="8" autocomplete="off"></textarea></label>'
                 '<button>Review draft</button></form>'
                 '<form action="/mail-check" method="post"><button>Check SMTP login</button></form>')
        self.page(body)

    def mail_preview(self, fields):
        to, subject, body = (fields.get(k, [""])[0] for k in ("to", "subject", "body"))
        try:
            proton_mail.validate(to, subject, body)
            url = proton_mail.composer_url(to, subject, body)
        except proton_mail.MailError as exc:
            return self.page(f'<p>{esc(exc)}</p><a href="/mail">Back</a>', 400)
        token = secrets.token_urlsafe(24)
        self.server.mail_draft = (token, to, subject, body)
        markup = (f'<a href="/mail">Back</a><h2>Review draft</h2><p>To: {esc(to)}</p>'
                  f'<p>Subject: {esc(subject)}</p><pre>{esc(body)}</pre>')
        if len(url) <= 8000:
            markup += f'<p><a href="{esc(url)}" rel="noreferrer">Open draft in mail app</a> (does not send).</p>'
        else:
            markup += '<p>Draft is too long for a reliable mailto handoff.</p>'
        markup += ('<form action="/mail-send" method="post">'
                   f'<input type="hidden" name="token" value="{esc(token)}">'
                   '<button>Send now via local SMTP</button></form>'
                   '<form action="/mail-cancel" method="post"><button>Discard draft</button></form>')
        self.page(markup)

    def mail_action(self, fields):
        if self.path == "/mail-preview":
            return self.mail_preview(fields)
        if self.path == "/mail-cancel":
            self.server.mail_draft = None
            self.server.mail_message = "Draft discarded."
        elif self.path == "/mail-check":
            try:
                self.server.mail_message = proton_mail.check()
            except proton_mail.MailError as exc:
                self.server.mail_message = str(exc)
        elif self.path == "/mail-send":
            draft = self.server.mail_draft
            token = fields.get("token", [""])[0]
            if draft is None or not hmac.compare_digest(token.encode(), draft[0].encode()):
                return self.page('Draft expired or already submitted. <a href="/mail">Back</a>', 409)
            self.server.mail_draft = None
            try:
                self.server.mail_message = proton_mail.send(*draft[1:])
            except proton_mail.MailError as exc:
                self.server.mail_message = str(exc)
        self.redirect_home(location="/mail")

    def rigler_page(self, draft=("", "", "")):
        body = '<p><a href="/">Mogwai controller</a> · <a href="/rigler-inbox">Inbox</a></p><h2>New email</h2>'
        if self.server.rigler_mail_user is None:
            return self.page(body + '<p>Email is disabled. Start the local controller '
                             'with <code>--rigler-mail-user YOUR_UNIX_USER</code>.</p>')
        body += f'<p>From: <strong>{esc(rigler_mail.sender(self.server.rigler_mail_user))}</strong></p>'
        if self.server.rigler_message:
            body += f'<p role="status">{esc(self.server.rigler_message)}</p>'
        to, subject, message = draft
        body += ('<form class="compose" action="/rigler-mail-preview" method="post" autocomplete="off">'
                 f'<label>To <input name="to" type="email" required maxlength="254" value="{esc(to)}"></label>'
                 f'<label>Subject <input name="subject" maxlength="500" value="{esc(subject)}"></label>'
                 f'<label>Message <textarea name="body" rows="10">{esc(message)}</textarea></label>'
                 '<button>Review email</button></form>')
        self.page(body)

    def rigler_inbox_page(self):
        body = ('<p><a href="/">Mogwai controller</a> · <a href="/rigler-mail">Compose</a></p>'
                '<h2>Inbox</h2>')
        if self.server.rigler_mail_user is None:
            return self.page(body + '<p>Email is disabled. '
                             'Start the controller with <code>--rigler-mail-user YOUR_UNIX_USER</code>.</p>', 403)
        body += f'<p>{esc(rigler_mail.sender(self.server.rigler_mail_user))} · read-only</p>'
        body += '<p><a href="/rigler-inbox">Refresh</a></p>'
        try:
            result = rigler_inbox.recent(self.server.rigler_mail_user)
        except rigler_inbox.MailError as exc:
            return self.page(body + f'<p role="status">{esc(exc)}</p>', 502)
        messages = result["messages"]
        body += f'<p>{len(messages)} latest of {result["total"]} messages</p><div class="inbox-list">'
        for row in messages:
            subject = esc(row["subject"])
            if not row["seen"]:
                subject = f"<strong>{subject}</strong>"
            body += ('<form action="/rigler-read" method="post">'
                     f'<input type="hidden" name="uid" value="{esc(row["uid"])}">'
                     f'<input type="hidden" name="validity" value="{esc(result["validity"])}">'
                     f'<button><span>{subject}</span><span>{esc(row["from"])}</span>'
                     f'<small>{esc(row["date"])}</small></button></form>')
        self.page(body + "</div>")

    def rigler_read_page(self, fields):
        body = '<p><a href="/rigler-inbox">Inbox</a> · <a href="/rigler-mail">Compose</a></p>'
        if self.server.rigler_mail_user is None:
            return self.page(body + '<p>Email is disabled.</p>', 403)
        uid, validity = (fields.get(key, [""])[0] for key in ("uid", "validity"))
        try:
            rigler_inbox.uint(uid)
            rigler_inbox.uint(validity)
        except rigler_inbox.MailError as exc:
            return self.page(body + f'<p>{esc(exc)}</p>', 400)
        try:
            message = rigler_inbox.read(self.server.rigler_mail_user, uid, validity)
        except rigler_inbox.MailError as exc:
            return self.page(body + f'<p role="status">{esc(exc)}</p>', 502)
        body += (f'<h2>{esc(message["subject"])}</h2>'
                 f'<p>From: {esc(message["from"])}<br>Date: {esc(message["date"])}</p>'
                 f'<pre class="mail-body">{esc(message["body"])}</pre>')
        self.page(body)

    def rigler_action(self, fields):
        if self.server.rigler_mail_user is None:
            return self.page('Email is disabled. <a href="/rigler-mail">Back</a>', 403)
        if self.path == "/rigler-mail-preview":
            self.server.rigler_draft = None
            self.server.rigler_message = ""
            to, subject, body = (fields.get(k, [""])[0] for k in ("to", "subject", "body"))
            try:
                rigler_mail.validate(to, subject, body)
            except rigler_mail.MailError as exc:
                return self.page(f'<p>{esc(exc)}</p><a href="/rigler-mail">Back</a>', 400)
            token = secrets.token_urlsafe(24)
            self.server.rigler_draft = (token, to, subject, body)
            self.page(f'<h2>Review email</h2>'
                      f'<p>From: {esc(rigler_mail.sender(self.server.rigler_mail_user))}</p>'
                      f'<p>To: {esc(to)}</p><p>Subject: {esc(subject)}</p><pre>{esc(body)}</pre>'
                      '<form action="/rigler-mail-send" method="post">'
                      f'<input type="hidden" name="token" value="{esc(token)}">'
                      '<button>Send via rigler.org</button></form>'
                      '<form action="/rigler-mail-edit" method="post">'
                      f'<input type="hidden" name="token" value="{esc(token)}">'
                      '<button>Edit email</button></form>'
                      '<form action="/rigler-mail-cancel" method="post"><button>Discard draft</button></form>')
            return
        if self.path == "/rigler-mail-cancel":
            self.server.rigler_draft = None
            self.server.rigler_message = "Draft discarded."
        elif self.path in ("/rigler-mail-send", "/rigler-mail-edit"):
            draft = self.server.rigler_draft
            token = fields.get("token", [""])[0]
            if draft is None or not hmac.compare_digest(token.encode(), draft[0].encode()):
                return self.page('Draft expired or already submitted. <a href="/rigler-mail">Back</a>', 409)
            self.server.rigler_draft = None
            if self.path == "/rigler-mail-edit":
                return self.rigler_page(draft[1:])
            try:
                self.server.rigler_message = rigler_mail.submit(self.server.rigler_mail_user, *draft[1:])
            except rigler_mail.MailError as exc:
                self.server.rigler_message = str(exc)
        self.redirect_home(location="/rigler-mail")

    def do_GET(self):
        if not self.allowed_host():
            return self.page("Invalid Host", 403)
        if self.path == "/launch":
            return self.launch_page()
        if self.path not in ("/", "/mail", "/rigler-mail", "/rigler-inbox", "/ssh"):
            return self.page("Not found", 404)
        if self.authenticated():
            if self.path == "/ssh":
                return self.ssh_page()
            if self.path == "/rigler-inbox":
                return self.rigler_inbox_page()
            if self.path == "/rigler-mail":
                self.server.rigler_draft = None
                return self.rigler_page()
            if self.path == "/mail":
                self.server.mail_draft = None
                return self.mail_page()
            return self.dashboard(self.server.message)
        self.login()

    def do_POST(self):
        if (not self.allowed_host()
                or self.headers.get_all("Origin") != [ORIGIN]):
            return self.page("Invalid Host or Origin", 403)
        mail_paths = ("/mail-preview", "/mail-send", "/mail-check", "/mail-cancel")
        rigler_paths = ("/rigler-mail-preview", "/rigler-mail-send", "/rigler-mail-edit", "/rigler-mail-cancel")
        if self.path not in ("/login", "/launch", "/logout", "/action", "/rigler-read", "/ssh-hostname") + mail_paths + rigler_paths:
            return self.page("Not found", 404)
        if self.headers.get_content_type() != "application/x-www-form-urlencoded":
            return self.page("Unsupported form encoding", 415)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 <= length <= (220000 if self.path in ("/mail-preview", "/rigler-mail-preview") else 2048):
                raise ValueError()
            fields = parse_qs(self.rfile.read(length).decode("utf-8"),
                              max_num_fields=4, strict_parsing=True, keep_blank_values=True)
            if any(len(v) != 1 for v in fields.values()):
                raise ValueError()
        except (ValueError, UnicodeError):
            return self.page("Invalid form", 400)
        if self.path in ("/login", "/launch"):
            if not self.server.redeem_login(fields.get("code", [""])[0]):
                return self.login("Incorrect, expired or already used code", 403)
            location = "/rigler-inbox" if self.path == "/launch" and self.server.rigler_mail_user else "/"
            return self.redirect_home(cookie="mogwai_session=" + self.server.session
                                  + "; Path=/; HttpOnly; SameSite=Strict", location=location)
        if not self.authenticated():
            return self.login("Log in first", 403)
        if self.path == "/logout":
            self.server.session = secrets.token_urlsafe(32)
            self.server.new_login_code()
            self.server.message = ""
            self.server.mail_draft = None
            self.server.mail_message = ""
            self.server.rigler_draft = None
            self.server.rigler_message = ""
            self.server.ssh_identity = ""
            self.server.ssh_result = ""
            self.server.print_login()
            return self.redirect_home(cookie="mogwai_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict")
        if self.path in mail_paths:
            return self.mail_action(fields)
        if self.path == "/ssh-hostname":
            return self.ssh_hostname(fields)
        if self.path == "/rigler-read":
            return self.rigler_read_page(fields)
        if self.path in rigler_paths:
            return self.rigler_action(fields)
        sid, action = (fields.get(k, [""])[0] for k in ("service", "action"))
        try:
            argv = command(self.server.services, sid, action)
        except ValueError:
            return self.page("Unknown service or action", 400)
        self.server.message = f"{sid} / {action}\n{execute(argv)}"
        self.redirect_home()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path,
                        default=Path.home() / ".config/mogwai/services.json")
    parser.add_argument("--rigler-mail-user", help="Enable email via this rigler.org Unix SSH user")
    parser.add_argument("--ssh-user", help="Unix user for the hostname test (defaults to the mail user or SSH configuration)")
    args = parser.parse_args()
    for user in (args.rigler_mail_user, args.ssh_user):
        if user is None:
            continue
        try:
            rigler_mail.sender(user)
        except rigler_mail.MailError as exc:
            parser.error(str(exc))
    with Controller(inventory(args.config), args.rigler_mail_user, args.ssh_user) as server:
        print(f"Mogwai controller: {ORIGIN}/", flush=True)
        server.print_login()
        print("Configured services:", len(server.services), flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
