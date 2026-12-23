# Mogwai native SSH pilot

This is a **test-only Android APK**, separate from the installed Mogwai PWA.
Its sole purpose is to test native SSH to rigler.org without Termux, Crostini,
a localhost controller or a WebView bridge. It does not replace the web app
or implement full mail, terminal, file access or device pairing.

The pilot uses the maintained mwiede JSch SSH implementation and a fixed
hostname command. It requires Android 12 (API 31) or newer, including
Chromebooks that support a compatible Android runtime. Chromebook
sideloading availability depends on the device's setup and policy; a
Linux/ADB development environment may be needed to install the APK, but
not to run it afterward. Do not disable device security to install it.

## Build

The GitHub Actions workflow **Mogwai native SSH pilot** builds a debug APK,
runs unit tests and uploads the signed-for-debug artifact, checksum and
source revision. Download the individual [APK from Mogwai](https://johnrigler.github.io/mogwai/app/android/Mogwai-SSH-Pilot.apk) or from `native-ssh/downloads/<version>/` in the Mogwai checkout. The Pages deployment copies the verified versioned files, not a ZIP. The 0.1.0 release promotes the exact APK from the successful run 51268140428; the installed pilot can keep its existing enrollment. Published APK files are not overwritten: bump native versionCode and versionName for changes to the native app. This is a disposable debug package with its own test
application ID and ephemeral build signing key, not production distribution.
A subsequent debug build may have a different signing certificate. Keep the working installation until a persistent test or release signing identity is established; uninstalling erases the pilot key and requires new server enrollment. No release signing
key, store registration or permanent Mogwai application ID is established.

For a local Android SDK 35 installation with JDK 17 and Gradle 8.9:

```sh
gradle -p native-ssh :app:testDebugUnitTest :app:assembleDebug
```

## Test on a device

1. Install the pilot APK on a supported Chromebook or Android phone.
   Open **Mogwai SSH Pilot**. It generates one ECDSA P-256 identity in
   app-private, non-backup storage. The public enrollment line is
   displayed; the private key is never exported. This pilot file is
   protected by the Android app sandbox, not hardware-backed Keystore,
   and the APK is debuggable. Do not reuse the key for anything else.
2. Copy the **restricted authorized_keys line** from the app. In a
   previously trusted SSH session on rigler.org, as the desired user,
   append the copied line to ~/.ssh/authorized_keys, preserving existing
   entries. This line contains OpenSSH's `restrict,command="/bin/hostname"`
   options; confirm `/bin/hostname` exists on the server. It permits only
   this harmless command and disallows forwarding/PTY for the pilot identity.
   Do not install the private key.
3. Obtain the server's ECDSA public **host** key over your existing
   verified connection (not an unauthenticated key scan):

   ```sh
   ssh john@rigler.org 'cat /etc/ssh/ssh_host_ecdsa_key.pub'
   ```

   Paste the resulting single public line into the Trusted server ECDSA
   public host key field. If the server has no ECDSA P-256 host key, stop;
   the pilot does not guess or weaken strict host-key verification.
4. Select the appropriate Unix username (defaults to john) and tap
   **Run hostname**. The expected result is Exit 0 followed by the actual
   rigler.org hostname. It uses only public-key authentication, only the
   independently supplied host key, and a bounded SSH session. No passwords
   or arbitrary commands are accepted. The app remembers the public pin
   after a verified connection.
5. Stop the controller and Crostini/Termux and repeat **Run hostname**.
   On success the pilot has demonstrated independent native SSH.

Revoke the pilot enrollment line from authorized_keys when the test is
finished, especially before uninstalling the debug APK. A new installation
generates a new key and requires a new restricted enrollment. Do not
replace existing keys, change firewall rules or expose a web execution API
for this test. No server configuration is modified by the pilot itself.
