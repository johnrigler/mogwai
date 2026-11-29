# Mogwai GitHub administration

Install or update on the device running the browser:

```bash
git -C ~/mogwai pull --ff-only
bash ~/mogwai/config-examples/install.sh
nano ~/.config/mogwai/github.json
~/.local/bin/mogwai-github
```

Open http://127.0.0.1:39693/ or select GitHub in the Mogwai launcher.
Ctrl-C stops the listener. No PHP, remote proxy or automatic startup.

- Program: ~/.local/share/mogwai/github_admin.py
- Launcher: ~/.local/bin/mogwai-github
- Credentials: ~/.config/mogwai/github.json (0600)
- Profile: ~/.config/mogwai/chisel-archive.json (0600)

The installer replaces program files but preserves existing JSON files.
Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new)
with Administration and Pages read/write for the intended repositories.
Metadata read is automatic; template creation may also require Contents read
and repository creation permission. Newly created repositories may require
adjustment of token scope. Do not put the token in Git or the browser.
See [Pages API](https://docs.github.com/en/rest/pages/pages) and
[repository API](https://docs.github.com/en/rest/repos/repos).

Inspect a public Chisel_* repository, review the proposed API calls, and
apply the preview. The preview is checked against current settings first.
A public Chisel_* template can be used to create a new public repository
after explicit confirmation. Inspect/apply Pages settings separately.
Check the template for private material before copying it.
The publishing branch must exist. HTTPS may require a second pass after
enabling Pages; deployment is asynchronous. Private, archived, disabled
and non-admin repositories are not modified. Custom domains and workflow
Pages builds are left alone. No deletion, rename, visibility change or
bulk apply. A partially failed apply reports completed operations.

The server uses loopback, exact Host and POST Origin checks, a random
per-process form token, no CORS, and restrictive CSP. It is intended for a
trusted local device, not a shared computer or public reverse proxy.

Test: python3 -m unittest discover -s tools/tests -p test_github_admin.py -v
