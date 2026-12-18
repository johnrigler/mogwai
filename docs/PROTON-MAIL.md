# Proton Mail outbound delivery — Mogwai

Mogwai owns mail delivery, not Chisel, Daisy or FileProxy. This first adapter
provides one plain-text recipient per message, a terminal CLI and the
authenticated local controller's composer. No background sender, inbox reader,
attachments, account login, notification routing or automated retries are
installed. A successful SMTP submission is not independent proof of delivery.

## Free Proton account: supported vs experimental

Proton's [official Bridge](https://proton.me/support/imap-smtp-and-pop3-setup)
requires a paid account. Its [direct SMTP submission](https://proton.me/support/smtp-submission)
requires a paid account with a custom-domain address. Neither is available for
a normal free Proton address.

The supported fallback is a `mailto:` handoff to the device's
[registered mail handler](https://proton.me/support/set-default-email-handler);
the operator must review and send in Proton Mail. It also works without a
configured SMTP bridge. The registered handler might not be Proton, so
verify the account before sending.

For actual unattended script submission, this adapter can talk to a locally
installed, authenticated SMTP bridge. [Hydroxide](https://codeberg.org/emersion/hydroxide)
is an **experimental, unofficial** candidate for free Proton accounts. Its
[older GitHub documentation](https://github.com/emersion/hydroxide) describes
SMTP on loopback port 1025. It moved to Codeberg in 2026; the GitHub copy is
archived. The current upstream build, free-account login and delivery are
**not verified** by Mogwai. Proton API changes or security verification may
prevent login. Do not bypass verification, spoof clients, or repeatedly retry
a blocked account. Third-party bridge code has access to sensitive account
material; inspect and trust the chosen revision before authenticating.
No third-party binary, account credentials or login automation is installed.

## Preferred deployment: rigler.org

Use one server-side bridge, private configuration and controller. Neither
Android nor Chromebook needs to hold the bridge password. Keep both the
SMTP and controller listeners bound to `127.0.0.1`; never reverse proxy,
expose or register them in FileProxy. Do not send the password through chat,
a GitHub issue, dispatcher transcript or shell history.

On rigler.org, after reviewing Mogwai's revision:

```sh
git -C ~/mogwai pull --ff-only
```

If you elect to test Hydroxide, install Go using your host's package manager,
review its current upstream instructions and source, then build a reviewed
revision. For reference, its historical CLI uses:

```sh
hydroxide auth YOUR_PROTON_USERNAME
hydroxide -smtp-host 127.0.0.1 -smtp-port 1025 smtp
```

Authenticate interactively in a private terminal, not an agent transcript.
The first command prompts for Proton credentials and returns a distinct bridge
password; the second serves SMTP. Use the current upstream CLI help to verify
the bind arguments. Run it in tmux if appropriate. If authentication fails,
stop: use the composer fallback and investigate before entrusting a new client.

In a separate private terminal on the same host:

```sh
python3 ~/mogwai/termux/proton_mail.py configure
python3 ~/mogwai/termux/proton_mail.py check
```

Configuration is created once at `~/.config/mogwai/proton-mail.json`
(mode 0600). Enter the actual Proton sending address, the bridge username,
the **generated bridge password** (not the Proton account password), and
the local port. The file is not separately encrypted. The bridge itself
manages its account material; possessing both its state and the generated
password could grant account access. Protect the server user and its backups.
The tool refuses shared-readable or symlinked configuration. It never
prints the bridge password. Do not copy this private file between hosts.

`check` authenticates over SMTP without sending anything. Only after successful
authentication, submit a single test message to your own address:

```sh
printf '%s\n' 'Mogwai SMTP test' |
  python3 ~/mogwai/termux/proton_mail.py send --to YOUR_OWN_ADDRESS --subject 'Mogwai test'
```

Verify the message in Proton Sent and the receiving inbox. If submission
fails or the network disconnects, check Sent before retrying. No retry loop
is installed. The CLI can read the body from standard input or `--body-file`;
do not place private message content in command-line arguments or logs.
A script invoking `send` explicitly authorizes that one message. No scheduled
mail events are enabled.

## Phone and Chromebook

On rigler.org, start the existing loopback controller in a private terminal:

```sh
python3 ~/mogwai/termux/controller.py
```

On the Chromebook Linux shell or Android Termux, after separately verifying
the SSH host key and authenticating using the existing SSH identity:

```sh
ssh -N -o ExitOnForwardFailure=yes -L 1132:127.0.0.1:1132 rigler.org
```

Keep this tunnel running while using Mogwai. If a local controller is already
using port 1132, stop that local controller before opening this tunnel, or
keep using it for its existing functions on another session/device. The
controller validates its Host and Origin, so the app uses the same local 1132
port rather than an arbitrary alternative. Click **Proton Mail** in the
Mogwai launcher, or visit <http://127.0.0.1:1132/mail>. Use the controller's
current login code shown on the server terminal (after login, choose Proton
Mail on the dashboard).

Enter recipient, subject and body, then Review draft. Choose the local SMTP
send button only when you intend to submit. The preview is in controller
memory, the send token is consumed once, and refresh does not retransmit.
The draft is cleared on returning to the composer, cancel, logout, send, or
controller exit. The browser response is no-store and no public API is used.
The composer handoff opens a draft in the configured mail handler instead.
The UI does not save mail in Mogwai browser storage or publish it.

If you instead choose local deployment, the identical Python command can run
on either device with its own loopback bridge. Termux and ChromeOS/ARM
compatibility of any third-party bridge must be tested on that device.

## Verification

```sh
python3 -m unittest discover -s tests -p 'test_proton_mail.py'
python3 -m unittest discover -s tests -p 'test_termux_controller.py'
```

Synthetic tests verify validation, credential file mode, loopback SMTP,
no-send authentication checks, single message submission, safe error text,
no automatic retries, local controller authentication/origin checks, escaping
and single-use send confirmation. Tests do not send real email or verify Proton
login, a live bridge, an installed Android app or hardware behavior.
