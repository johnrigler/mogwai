#!/usr/bin/env bash
# Run interactively on your own machine. Never paste key material into chat or Git.
set -euo pipefail
set +x
umask 077
repo=johnrigler/mogwai
for command in gh keytool openssl base64 sha256sum; do command -v "$command" >/dev/null; done
gh auth status --hostname github.com
dir="$HOME/.config/mogwai/android-signing"
mkdir -p "$dir"
chmod 700 "$dir"
store="$dir/mogwai-ci.p12"
passfile="$dir/mogwai-ci.password"
if [[ -e "$store" || -e "$passfile" ]]; then
  [[ -f "$store" && -f "$passfile" ]] || { echo 'Incomplete CI signing backup; stop.' >&2; exit 1; }
  echo "Reusing the selected key already exported to $store."
else
  read -r -p 'Existing keystore path: ' source
  source="${source/#\~/$HOME}"
  [[ -f "$source" ]] || { echo 'Keystore not found.' >&2; exit 1; }
  read -r -p 'Key alias in that keystore: ' alias
  [[ -n "$alias" ]] || exit 1
  read -r -s -p 'Existing store password: ' SOURCE_STORE_PASSWORD; echo
  read -r -s -p 'Existing key password (Enter if same): ' SOURCE_KEY_PASSWORD; echo
  SOURCE_KEY_PASSWORD="${SOURCE_KEY_PASSWORD:-$SOURCE_STORE_PASSWORD}"
  export SOURCE_STORE_PASSWORD SOURCE_KEY_PASSWORD
  MOGWAI_CI_PASSWORD=$(openssl rand -hex 32)
  export MOGWAI_CI_PASSWORD
  tmp=$(mktemp -d "$dir/import.XXXXXXXX")
  trap 'rm -rf -- "$tmp"' EXIT
  keytool -importkeystore -srckeystore "$source" -srcalias "$alias" \
    -srcstorepass:env SOURCE_STORE_PASSWORD -srckeypass:env SOURCE_KEY_PASSWORD \
    -destkeystore "$tmp/mogwai-ci.p12" -deststoretype PKCS12 -destalias mogwai \
    -deststorepass:env MOGWAI_CI_PASSWORD -destkeypass:env MOGWAI_CI_PASSWORD -noprompt
  unset SOURCE_STORE_PASSWORD SOURCE_KEY_PASSWORD
  printf '%s\n' "$MOGWAI_CI_PASSWORD" > "$tmp/mogwai-ci.password"
  mv -- "$tmp/mogwai-ci.p12" "$store"
  mv -- "$tmp/mogwai-ci.password" "$passfile"
  unset MOGWAI_CI_PASSWORD
fi
MOGWAI_CI_PASSWORD=$(cat "$passfile")
export MOGWAI_CI_PASSWORD
fingerprint=$(keytool -exportcert -keystore "$store" -storetype PKCS12 -alias mogwai \
  -storepass:env MOGWAI_CI_PASSWORD | sha256sum | cut -d' ' -f1)
unset MOGWAI_CI_PASSWORD
[[ "$fingerprint" =~ ^[0-9a-f]{64}$ ]]
existing=$(gh variable list --repo "$repo" --json name,value --jq '.[] | select(.name=="MOGWAI_ANDROID_CERT_SHA256") | .value')
if [[ -n "$existing" && "$existing" != "$fingerprint" ]]; then
  echo 'A different signing certificate is already pinned in Mogwai. Refusing to replace it.' >&2
  exit 1
fi
echo "Signing certificate SHA-256: $fingerprint"
echo 'Only the selected private signing key (encrypted PKCS12) and its new password will be uploaded to GitHub Actions secrets.'
echo 'Anyone able to run an authorized signing workflow could use that key; consider this before using a key shared with other apps.'
read -r -p 'Authorize CI signing with this key? Type yes: ' confirm
[[ "$confirm" == yes ]] || { echo 'No GitHub settings changed.'; exit 1; }
base64 -w0 "$store" | gh secret set MOGWAI_ANDROID_KEYSTORE_BASE64 --repo "$repo"
# No passwords on a command line or in the repository.
printf '%s' "$(cat "$passfile")" | gh secret set MOGWAI_ANDROID_KEYSTORE_PASSWORD --repo "$repo"
printf '%s' "$fingerprint" | gh variable set MOGWAI_ANDROID_CERT_SHA256 --repo "$repo"
echo "Backup this directory securely: $dir"
gh workflow run mogwai-native-ssh.yml --ref main --repo "$repo"
echo 'Native build requested. Wait for the Mogwai APK download to update.'
