#!/usr/bin/python3
"""OpenSSH forced-command entry point. Only fixed hostname and inbox headers."""
import json
import os
from pathlib import Path
import pwd
import socket
import sys

def module_library(executable, home):
    """Select the fixed browser helper layout or the original native layout."""
    home = Path(home)
    private = home / ".config/fileproxy/mogwai-mail-helper"
    # The browser handler validates this exact owner-only executable and the
    # sibling library before spawning it. Do not resolve a symlink, accept an
    # alternate location from an environment override, or alter the native
    # installer's default. Other invocation paths keep the original layout.
    if Path(executable) == private / "mogwai-native-ssh":
        return private / "lib"
    return home / ".local/lib/mogwai-native-ssh"


sys.path.insert(0, str(module_library(__file__, Path.home())))
from rigler_inbox import LocalIMAP, MailError, recent


def dispatch(command, user, out):
    if command == "hostname":
        print(socket.gethostname(), file=out)
    elif command == "mogwai-inbox-v1":
        result = recent(user, client_factory=LocalIMAP)
        result["schema"] = "mogwai-inbox-v1"
        print(json.dumps(result, ensure_ascii=True, separators=(",", ":")), file=out)
    else:
        return 64
    return 0


def main():
    # Never accept a username or arbitrary command from the SSH client.
    if os.getuid() == 0:
        return 77
    try:
        return dispatch(os.environ.get("SSH_ORIGINAL_COMMAND", ""),
                        pwd.getpwuid(os.getuid()).pw_name, sys.stdout)
    except (MailError, OSError, ValueError, KeyError):
        print("Native inbox unavailable.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
