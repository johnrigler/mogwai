#!/usr/bin/env bash
# Install the reviewed, fixed read-only helper as the mailbox owner, not root.
set -euo pipefail
umask 077
if [[ $(id -u) == 0 ]]; then
  echo 'Run as the Unix mailbox owner, not root.' >&2
  exit 1
fi
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
command -v doveadm >/dev/null
test -x /usr/bin/python3
lib="$HOME/.local/lib/mogwai-native-ssh"
bin="$HOME/.local/bin"
mkdir -p "$lib" "$bin"
chmod 700 "$lib"
for name in rigler_inbox.py rigler_mail.py proton_mail.py; do
  install -m 600 -- "$root/termux/$name" "$lib/$name"
done
install -m 700 -- "$root/native-ssh/server/mogwai-native-ssh.py" "$bin/mogwai-native-ssh"
SSH_ORIGINAL_COMMAND=hostname "$bin/mogwai-native-ssh"
printf '%s\n' 'Helper installed. Copy the new Mogwai native restricted public key to ~/.ssh/authorized_keys. Existing keys were not changed.'
