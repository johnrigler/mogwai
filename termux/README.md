# Termux controller

The public installation entry point is
<https://johnrigler.github.io/mogwai/app/>. Install Mogwai with Chrome.
The Termux / rigler.org tile opens http://127.0.0.1:1132/ in the browser.
Termux and the PWA are independent processes. The browser cannot install
packages or start Termux by itself.

## Android setup

In Termux, with access to the private Mogwai checkout:

```sh
pkg install git python openssh
git -C ~/mogwai pull --ff-only
python ~/mogwai/termux/controller.py
```

If the checkout does not exist, clone it using your existing GitHub
authentication. The controller binds only to IPv4 loopback. Open the
clickable `Open Mogwai:` URL printed in Termux or the Chromebook shell.
It signs in using the same one-time code as the manual login form and
opens the inbox when domain mail is enabled. The URL contains the code
in its fragment, not the HTTP request; the launch page removes it before
posting the code to the local controller. The first successful login
consumes the code, which otherwise expires after five minutes. The code
and session change on restart or logout. If the link expires or you lose
the authenticated browser session, restart the controller for a new link.
Stop the controller with Ctrl-C.
Leave Termux running while using the panel. Android may suspend or kill
background processes; no boot or wake-lock configuration is installed.

## SSH to rigler.org

Use your existing Termux SSH identity. Set the username in
`~/.ssh/config` if necessary, for example:

```sshconfig
Host rigler.org
    User YOUR_SERVER_USER
    HostName rigler.org
```

First run `ssh rigler.org` in Termux and verify the server host key using
a trusted independent source. Then test noninteractive authentication:

```sh
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes rigler.org true
```

The controller does not enroll keys, forward an agent, accept unknown
host keys, ask for passwords, or expose credentials to the browser.
Use an agent locally if your key requires a passphrase. The SSH account
must have only the server permissions it needs.

### Browser SSH hostname test

Open the SSH tile in Mogwai or <http://127.0.0.1:1132/ssh> after login.
Choose Default SSH config / agent or one of your existing local key
pairs, and select Run hostname to execute the single read-only
`hostname` command on rigler.org. No arbitrary command or hostname
can be submitted. Domain mail's configured Unix user is the default
for this test; it can be overridden with `--ssh-user john`.

Explicit key selection lists only regular local files under ~/.ssh with
a matching .pub file and a private key owned by your local account
without group or world permissions. Key bytes are never read by the
controller or uploaded through the browser. When selecting a key,
OpenSSH connects directly using that identity, ignoring additional
identities in SSH config. The default option uses normal SSH config
and the local agent. Both require a previously verified rigler.org
host key. A passphrase-protected key should already be loaded in the
local SSH agent. A successful result is the remote hostname and exit 0.
The test neither installs a key nor changes mail identity configuration.
It currently requires the running local controller in Crostini or Termux;
it is not yet native SSH embedded into the Mogwai APK.

## Service inventory

The controller starts with no configured services. SSH check works
independently. Discover actual service names on rigler.org:

```sh
ssh rigler.org systemctl --user list-units --type=service --all
```

Copy the example and edit the service names to match the server:

```sh
mkdir -p ~/.config/mogwai
cp -n ~/mogwai/termux/services.example.json ~/.config/mogwai/services.json
chmod 600 ~/.config/mogwai/services.json
```

The JSON maps operator-selected labels to existing systemd units.
The example is a placeholder, not an installed FileProxy or BSV service.
Restart the controller after changing the inventory. The default scope
is the SSH account's user systemd manager. System units may be specified
with scope "system" if the account already has the required permissions.
No sudo, service installation, or privilege escalation is performed.

Each service has Status, Start, Stop and Restart actions. The browser
submits only the selected service ID and action. The server builds
fixed SSH/systemctl arguments from the private inventory and rejects
unknown actions and units. Status is systemctl is-active; a successful
start is not proof that an application endpoint is healthy.

## Remote access to Termux

For a second device, prefer OpenSSH over a trusted LAN or private VPN.
Configure Termux sshd for public-key authentication only, install your
authorized client key and verify the phone host key before connecting.
Termux commonly uses port 8022. Do not expose it to the public Internet.

After sshd is configured and running, use the Termux username from
`whoami` and the reachable phone address:

```sh
ssh -p 8022 TERMUX_USER@PHONE_ADDRESS
ssh -N -L 1132:127.0.0.1:1132 -p 8022 TERMUX_USER@PHONE_ADDRESS
```

The second command is a tunnel. Open http://127.0.0.1:1132/ on the
client device and enter the controller's current login code. The
controller remains bound to loopback. A separate SSH session can
retrieve the code by starting the controller in that session.

## Proton Mail

The local controller provides an authenticated composer at `/mail`. See
[Proton Mail deployment](../docs/PROTON-MAIL.md) for a free-account bridge
experiment, terminal CLI and server-side configuration over an SSH tunnel.
No bridge is installed automatically and no account credentials reach Pages.

## Rigler.org email

The Email tile in Mogwai opens the existing local controller at
<http://127.0.0.1:1132/rigler-inbox>. Enable this capability explicitly with
the Unix account associated with the sender's address:

```sh
python3 ~/mogwai/termux/controller.py --rigler-mail-user john
```

Use the same command in a Chromebook Linux terminal or Termux; if the
browser cannot reach the local controller, use the existing SSH tunnel
instructions above. Log in with the controller's printed code, open Email,
select Compose, write a plain-text message, review it and select Send via rigler.org.
The device must already be authorized for `ssh john@rigler.org` and have
verified the host key. No email password is needed.

The sender and SSH user come from the local startup option, not the browser.
The composer uses a fixed remote Postfix sendmail command.
The controller holds the reviewed draft in memory, consumes its token once,
clears it on logout, and does not put message content into URLs, logs,
FileProxy, Git or IPFS. A successful submission confirms server acceptance,
not recipient delivery. Do not automatically retry an ambiguous failure.
The Inbox uses a separate fixed SSH command, `doveadm exec imap`, as
the same configured Unix user. It requires Dovecot's PREAUTH greeting;
browser code never sends an IMAP password. The controller uses EXAMINE
and BODY.PEEK and displays up to 40 newest messages. Opening a message
uses its UID and UIDVALIDITY, so stale references cannot silently open a
different message. It does not set read flags or delete/move messages.
Each read is bounded by a 25-second SSH deadline and a 512 KiB raw-message
limit. HTML messages are converted to inert text; external images, links
and active HTML are not loaded. Attachments are not displayed. No private
mail is stored in the application or published to the dispatcher.

The public PWA only links to loopback; it cannot directly authenticate SSH
or send mail from an unconfigured browser. Folders, older-message paging,
reply threading, attachment support and cross-device draft sync are not
implemented. Dovecot mbox write permissions must be reviewed before adding
mailbox mutation. The local tests use a simulated IMAP stream; verify real
messages on your own device.

## Boundaries

The controller uses a random, expiring, single-use login code, a session cookie,
strict Host and Origin validation, same-origin forms and no CORS.
It does not serve an arbitrary directory or offer a shell endpoint.
Do not reverse proxy it, bind it to a LAN address or publish it on Pages.
A compromised local device is outside its trust boundary. No daemon on
rigler.org is changed by installing the controller.

The existing termux-url-opener remains independent of this controller.
