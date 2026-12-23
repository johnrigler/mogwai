# Mogwai native SSH and inbox

Native Mogwai 0.2 is a separate Android 12+ package (`org.rigler.mogwai`).
The prior 0.1 hostname pilot (`org.rigler.mogwai.sshpilot`) remains installed;
keep it until native Mogwai works. The first native installation needs its
own restricted SSH enrollment. Future same-certificate updates preserve app
data and the device SSH identity. Neither package needs Termux or Crostini
at runtime.

## One-time signing setup (on your own Chromebook)

For a keystore you already own, run:

```sh
git pull --ff-only
bash tools/configure-native-signing.sh
```

The script prompts for the keystore path, the alias, store/key passwords and
explicit approval to copy **only that selected signing key** into an
encrypted PKCS12 in your private local configuration directory and GitHub
Actions secrets. It preserves the original certificate and never commits
key material. This makes the signing key available to authorized CI runs;
do not use this method for a key you do not want to entrust to that repository.
Use a secure offline backup of the original and local CI signing files.
The public certificate fingerprint is pinned in the repository variable.
The native workflow also checks previously published APK certificates to
block accidental changes. Without configured signing, CI tests and builds
an unsigned APK but refuses to publish it.

Use the existing **Update app** button in Mogwai to refresh the web app and show the current native APK download. Under **Mogwai tools → Email**, Open native inbox launches the Android app when supported; otherwise the download panel is offered. The native app's Home and Update app buttons return to the existing Mogwai web app. The inbox deep link only opens the screen; the user still chooses whether to refresh mail.

Install the directly downloadable APK once [Mogwai](https://johnrigler.github.io/mogwai/app/)
shows native [version 0.2.0](https://johnrigler.github.io/mogwai/app/android/VERSION).
The [APK](https://johnrigler.github.io/mogwai/app/android/Mogwai-SSH-Pilot.apk),
[checksum](https://johnrigler.github.io/mogwai/app/android/SHA256SUMS) and
[source revision](https://johnrigler.github.io/mogwai/app/android/SOURCE_REVISION)
come from the normal Mogwai build. The filename is retained for existing
download links. The working 0.1.0 pilot is served until a verified signed
native build is available.

## One-time rigler.org setup (as your Unix mailbox owner)

In your existing verified SSH session, enter the Mogwai repository and run:

```sh
git pull --ff-only
bash tools/install-native-inbox.sh
```

The installer copies the fixed forced-command helper into your local
`~/.local/bin` and its Python modules into `~/.local/lib/mogwai-native-ssh`.
It does not change Postfix, Dovecot, SSH configuration or authorized_keys.
It uses the existing user-level preauthenticated `doveadm exec imap`
mechanism, and needs no root access or mail password.

1. Open Mogwai Native and copy its new restricted public enrollment line.
2. Append that line to the same Unix user's `~/.ssh/authorized_keys`.
   Do not replace your existing keys. The line has
   `restrict,command="~/.local/bin/mogwai-native-ssh"`; the helper only accepts
   exactly `hostname` or `mogwai-inbox-v1` from SSH_ORIGINAL_COMMAND.
3. In your trusted terminal obtain the ECDSA host public key:
   `ssh john@rigler.org 'cat /etc/ssh/ssh_host_ecdsa_key.pub'`
   and paste the single line into Mogwai's trusted host key field.
4. Tap Run hostname, then Refresh inbox (read only). Latest 40 subject,
   from, date and seen headers should appear. No body, delete, mark-read,
   send, arbitrary shell or forwarding capability is granted. No mail
   is sent to FileProxy, Chisel, GitHub or WebView.
5. Test with Crostini/Termux stopped. Revoke the old pilot enrollment only
   after the new native app works.

The SSH private key is app-private, non-backup storage; this is not
hardware-backed key storage or cross-device key synchronization. Each
device has its own key. Revoke a lost device by removing only its public
authorized_keys line. Server-side access is constrained by OpenSSH's
forced-command entry and read-only Dovecot EXAMINE/BODY.PEEK operations.

## Build and update

The GitHub Actions workflow runs Java unit tests and assembles an unsigned
release. The signing step applies the owner's selected certificate only
after compilation, then verifies the package ID, version and signer before
publishing the APK plus metadata to the versioned downloads directory.
Bump native versionCode and versionName for native source changes.
Keep the signing certificate and package ID stable across updates.
There is no Play or F-Droid registration.
