#!/usr/bin/env python3
"""Local GitHub administration; Python standard library only."""
import argparse
import hashlib
import html
import json
import re
import secrets
import stat
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs
from urllib.request import Request, build_opener, HTTPRedirectHandler

CONFIG = Path.home() / ".config/mogwai"
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\Z")
FIELDS = ("has_issues", "has_wiki", "has_projects")
PORT = 39693


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class GitHub:
    def __init__(self, token):
        self.token = token
        self.opener = build_opener(NoRedirect())

    def call(self, method, path, body=None):
        req = Request("https://api.github.com" + path, method=method,
                      data=None if body is None else json.dumps(body).encode(),
                      headers={"Authorization": "Bearer " + self.token,
                               "Accept": "application/vnd.github+json",
                               "X-GitHub-Api-Version": "2026-03-10",
                               "Content-Type": "application/json",
                               "User-Agent": "Mogwai-GitHub"})
        try:
            with self.opener.open(req, timeout=20) as response:
                raw = response.read()
                return json.loads(raw) if raw else None
        except HTTPError as exc:
            raise ValueError(f"GitHub {method} {path}: HTTP {exc.code}") from None
        except URLError:
            raise ValueError("GitHub connection failed") from None


def load():
    path = CONFIG / "github.json"
    mode = path.stat().st_mode
    if path.is_symlink() or not stat.S_ISREG(mode) or mode & 0o077:
        raise ValueError("github.json must be a private regular file (chmod 600)")
    cfg = json.loads(path.read_text())
    owner, token = cfg["owner"], cfg["token"]
    if not NAME.fullmatch(owner) or not isinstance(token, str) or not token.strip():
        raise ValueError("Set owner and token in ~/.config/mogwai/github.json")
    p = json.loads((CONFIG / "chisel-archive.json").read_text())
    if (p["match"] != "Chisel_*" or p["repository"]["private"] is not False
            or p["pages"]["enabled"] is not True or p["pages"]["https_enforced"] is not True
            or p["pages"]["source"]["path"] not in ("/", "/docs")
            or not NAME.fullmatch(p["pages"]["source"]["branch"])
            or p["repository"]["default_branch"] != p["pages"]["source"]["branch"]
            or any(type(p["repository"][k]) is not bool for k in FIELDS)):
        raise ValueError("Invalid Chisel archive profile")
    return GitHub(token), owner, p


def repo_path(owner, name):
    if not NAME.fullmatch(owner) or not NAME.fullmatch(name) or not name.lower().startswith("chisel_"):
        raise ValueError("Only Chisel_* repositories on the configured account are managed")
    return "/repos/" + owner + "/" + name


def list_repos(api, owner):
    result = []
    for page in range(1, 101):
        rows = api.call("GET", f"/user/repos?affiliation=owner&per_page=100&page={page}")
        result.extend(r for r in rows if r["owner"]["login"].lower() == owner.lower()
                      and r["name"].lower().startswith("chisel_"))
        if len(rows) < 100:
            return sorted(result, key=lambda r: r["name"].lower())
    raise ValueError("Repository listing exceeded page limit")


def inspect(api, owner, name, profile):
    path = repo_path(owner, name)
    r = api.call("GET", path)
    if r["owner"]["login"].lower() != owner.lower() or r["name"].lower() != name.lower():
        raise ValueError("Repository identity mismatch")
    if r.get("private") is not False or r.get("visibility") != "public" or r.get("archived") or r.get("disabled"):
        raise ValueError("Private, archived or disabled repository: no changes allowed")
    if r.get("permissions", {}).get("admin") is not True:
        raise ValueError("Repository administration permission required")
    desired = profile["repository"]
    patch = {k: desired[k] for k in FIELDS if r.get(k) != desired[k]}
    source = profile["pages"]["source"]
    api.call("GET", path + "/branches/" + source["branch"])
    if r["default_branch"] != desired["default_branch"]:
        patch["default_branch"] = desired["default_branch"]
    pages = api.call("GET", path + "/pages") if r.get("has_pages") else None
    changes = []
    if patch:
        changes.append(["PATCH", path, patch])
    if pages is None:
        changes.append(["POST", path + "/pages", {"build_type": "legacy", "source": source}])
    elif pages.get("build_type") == "workflow" or pages.get("cname"):
        raise ValueError("Custom Pages domain or workflow detected; manage manually")
    else:
        if pages.get("source") != source:
            changes.append(["PUT", path + "/pages", {"build_type": "legacy", "source": source}])
        if pages.get("https_enforced") is not True:
            changes.append(["PUT", path + "/pages", {"https_enforced": True}])
    return {"id": r["id"], "repo": {k: r.get(k) for k in (*FIELDS, "default_branch", "visibility", "has_pages")},
            "pages": None if pages is None else {k: pages.get(k) for k in ("source", "build_type", "cname", "https_enforced")},
            "changes": changes}


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def apply(api, owner, name, profile, expected):
    state = inspect(api, owner, name, profile)
    if not secrets.compare_digest(digest(state), expected):
        raise ValueError("Settings changed since preview; inspect again")
    done = []
    for method, path, body in state["changes"]:
        try:
            api.call(method, path, body)
        except ValueError as exc:
            return {"completed": done, "error": str(exc), "note": "Partial changes possible; inspect again"}
        done.append([method, path, body])
    return {"completed": done, "note": "Inspect again to verify; Pages deployment may take time"}


def create(api, owner, template, name):
    path = repo_path(owner, template)
    repo_path(owner, name)
    r = api.call("GET", path)
    if r.get("private") is not False or r.get("visibility") != "public" or not r.get("is_template"):
        raise ValueError("Select a public Chisel_* template")
    result = api.call("POST", path + "/generate",
                      {"owner": owner, "name": name, "private": False, "include_all_branches": False})
    return {"created": result["full_name"], "note": "Inspect and apply Pages settings separately"}


def esc(value):
    return html.escape(str(value), quote=True)


def pre(value):
    return "<pre>" + esc(json.dumps(value, indent=2)) + "</pre>"


class Handler(BaseHTTPRequestHandler):
    def page(self, body, status=200):
        data = ("""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mogwai GitHub</title><style>
body{max-width:900px;margin:auto;padding:20px;font:16px/1.5 system-ui;color:#182b3a}
a{color:#145b86}button,input,select{font:inherit;padding:8px;margin:4px}
section{border:1px solid #cbd5df;border-radius:9px;padding:14px;margin:14px 0}
pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eef2f5;padding:12px}
label{display:block}
</style><h1>Mogwai · GitHub</h1><p><a href="/">Repositories / refresh</a></p>""" + body).encode()
        self.send_response(status)
        for k, v in {"Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
                     "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
                     "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff",
                     "X-Frame-Options": "DENY", "Content-Length": str(len(data))}.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def host_ok(self):
        return self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"

    def form(self, action, fields, label):
        return ('<form method="post" action="/' + action + '">' +
                "".join('<input type="hidden" name="' + esc(k) + '" value="' + esc(v) + '">' for k, v in {"csrf": self.server.csrf, **fields}.items())
                + '<button>' + esc(label) + '</button></form>')

    def error_page(self, exc):
        msg = str(exc) if isinstance(exc, ValueError) and not isinstance(exc, json.JSONDecodeError) else "Check local configuration."
        self.page("<p>Request failed: " + esc(msg) + "</p>", 400)

    def do_GET(self):
        if not self.host_ok() or self.path != "/":
            self.page("Not allowed", 403)
            return
        try:
            api, owner, profile = load()
            rows = list_repos(api, owner)
            body = "<p>Account: " + esc(owner) + " · Chisel archive profile</p><section><h2>Repositories</h2>"
            for r in rows:
                body += "<div><strong>" + esc(r["name"]) + "</strong> · " + esc(r.get("visibility")) + " · Pages " + ("enabled" if r.get("has_pages") else "not enabled") + self.form("inspect", {"name": r["name"]}, "Inspect / preview") + "</div>"
            body += "</section><section><h2>Create public repository from template</h2><p>Pages setup requires a separate preview.</p>"
            body += '<form method="post" action="/create"><input type="hidden" name="csrf" value="' + esc(self.server.csrf) + '"><label>Public template<select name="template" required>'
            for r in rows:
                if r.get("is_template") and r.get("visibility") == "public":
                    body += '<option>' + esc(r["name"]) + '</option>'
            body += '</select></label><label>New repository name<input name="name" placeholder="Chisel_2028" required></label><label><input type="checkbox" name="confirm" value="public" required> I intend to create a public repository</label><button>Create</button></form></section>'
            self.page(body + "<details><summary>Desired configuration</summary>" + pre(profile) + "</details>")
        except (ValueError, OSError, KeyError, TypeError) as exc:
            self.error_page(exc)

    def do_POST(self):
        origin = f"http://127.0.0.1:{self.server.server_port}"
        if (not self.host_ok() or self.headers.get("Origin") != origin
                or self.headers.get_content_type() != "application/x-www-form-urlencoded"):
            self.page("Not allowed", 403)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 8192:
                raise ValueError("Invalid request size")
            form = parse_qs(self.rfile.read(length).decode(), strict_parsing=True, max_num_fields=10)
            if not secrets.compare_digest(form.get("csrf", [""])[0], self.server.csrf):
                self.page("Invalid request token", 403)
                return
            api, owner, profile = load()
            name = form["name"][0]
            if self.path == "/inspect":
                state = inspect(api, owner, name, profile)
                body = "<h2>" + esc(name) + "</h2>" + pre(state)
                if state["changes"]:
                    body += "<p>Review the exact proposed API changes.</p>" + self.form("apply", {"name": name, "expected": digest(state)}, "Apply this preview")
                else:
                    body += "<p>Already matches the profile.</p>"
                self.page(body)
            elif self.path == "/apply":
                self.page("<h2>Apply result</h2>" + pre(apply(api, owner, name, profile, form["expected"][0])))
            elif self.path == "/create" and form.get("confirm") == ["public"]:
                self.page("<h2>Create result</h2>" + pre(create(api, owner, form["template"][0], name)))
            else:
                self.page("Not allowed", 403)
        except (ValueError, OSError, KeyError, TypeError) as exc:
            self.error_page(exc)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=PORT)
    args = parser.parse_args()
    with HTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.csrf = secrets.token_urlsafe(32)
        print(f"Mogwai GitHub: http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
