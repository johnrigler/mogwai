# Mogwai mail: rigler.org first

Status: local composer and read-only inbox implemented; full live verification pending.
The operator wants ordinary sending and receiving at rigler.org first.
Mogwai owns the shared mail tooling and future scoped mail access; Chisel,
FileProxy and Daisy do not become mailbox stores or mail transports.

## Identities

- John: existing Unix user `john` and existing mail setup; preserve both.
- Carolyn Fowler: new distinct unprivileged Unix account `carolyn`, unique
  UID, private home, interactive SSH login using her own public key,
  and independent mailbox `carolyn@rigler.org`. Set the display name in
  the mail client to Carolyn Fowler. Do not grant sudo or access to John's
  credentials/home/mail. A mail address or display name alone is not a Unix
  identity. Verify actual mail delivery before calling the address active.

For a new account only, after the diagnostic and confirming it does not
already exist, the operator can provision it locally:

```sh
sudo adduser --disabled-password --gecos 'Carolyn Fowler' carolyn
sudo chmod 700 /home/carolyn
id carolyn
```

Use a separate key on an operator-controlled client; do not replace an
existing key file or copy its private half to the server.

```sh
ssh-keygen -t ed25519 -f ~/.ssh/rigler-carolyn -C 'carolyn@rigler.org'
scp ~/.ssh/rigler-carolyn.pub john@rigler.org:~/carolyn.pub
```

On rigler.org, for a newly created account with no authorized keys:

```sh
sudo install -d -m 700 -o carolyn -g "$(id -gn carolyn)" /home/carolyn/.ssh
sudo install -m 600 -o carolyn -g "$(id -gn carolyn)" \
  ~/carolyn.pub /home/carolyn/.ssh/authorized_keys
```

Then test `ssh -i ~/.ssh/rigler-carolyn carolyn@rigler.org` from the client
and verify `id` in that session. If the account already exists, audit and
preserve authorized keys rather than overwrite. Ensure SSH authentication
for Carolyn is public-key-only before setting a mailbox password for
system-user Dovecot authentication. Check effective sshd settings and
validate changes with `sshd -t` before reloading; retain the existing
administrator session. Do not change global SSH authentication policy
without review. If SSH authentication and mailbox auth require different
credentials, use a separate Dovecot passdb design and test carefully.

## Recover previous mail configuration

In March 2026, Postfix and Dovecot were present, Postfix submission had
STARTTLS with the rigler.org Let's Encrypt certificate, and Dovecot
authenticated the local username john. The public IP was reported as
64.23.136.181 in Spamhaus PBL 64.23.128.0/20, a policy restriction against
direct-to-MX sending, not itself evidence of spam. SendGrid was proposed
as an authenticated relay; actual provisioning is unconfirmed.

DigitalOcean now documents blocks on SMTP ports 25, 465 and 587.
[DigitalOcean policy](https://docs.digitalocean.com/support/why-is-smtp-blocked/).
[SendGrid's Postfix guidance](https://www.twilio.com/docs/sendgrid/for-developers/sending-email/postfix)
documents port 2525 as an alternative authenticated submission port.
SendGrid ended its ongoing free tier in 2025 and the trial is limited;
do not create a subscription or select a different provider automatically.

## First diagnostic

On rigler.org, after reviewing/pulling Mogwai:

```sh
git -C ~/mogwai pull --ff-only
python3 ~/mogwai/tools/mail_status.py --network
```

This command requires no sudo; local status, DNS classifications and
SendGrid 2525 STARTTLS reachability are reported. It checks no credential
values, does not authenticate, reads no mail or logs, sends no messages,
and changes no services. Unknown values are not proof of misconfiguration.
The TLS probe only verifies the relay's certificate and reachability, not
account authentication or mail delivery. A local listener on 25 does not
establish external inbound reachability. The report is safe to share in
the private operational channel; do not publish email content, credentials
or unfiltered config output. A live external port-25 test is a separate step.

## Restore ordinary email

1. Verify the existing Postfix/Dovecot config and separate Unix accounts;
   determine actual delivery format and local delivery recipient mappings.
2. Configure Carolyn's SSH login and private home as above. Test her own
   mailbox authentication and local message delivery with a synthetic
   message; never use John's existing mail as a test fixture.
3. Select/verify an authorized outbound relay. If SendGrid remains active,
   use its generated sender-domain DNS records, existing/new restricted
   Mail Send key and authenticated SMTP on 2525 with required, validated
   TLS. Keep keys in root-private Postfix credential maps, not shell
   histories, config examples or Git; review pending queue before any
   relay changes/restarts. If SendGrid is not active, choose a legitimate
   mail provider that supports intended correspondence. No DNS guesses.
4. Verify current public MX, SPF, DKIM and DMARC records. If external
   inbound SMTP to rigler.org is restricted, use an approved inbound
   provider or hosted mailbox with delivery to each identity through a
   documented secure interface. Do not change MX until existing mail
   hosting is understood and a receiving endpoint is verified.
5. Send one test message to a controlled external mailbox from Carolyn,
   verify actual receipt and sender authentication, then send a reply
   to Carolyn from outside and verify it appears in her own mailbox.
   Queue acceptance alone and DNS presence do not establish delivery.
6. Test ordinary mail in a client and from a local script; confirm the
   sibling Unix user cannot read or send as the other identity through
   Mogwai. Restrict envelope/From identities in the future submission
   adapter and authenticated submission config.

## Initial composer and Inbox

An initial, opt-in plain-text composer and read-only Inbox are provided by the
[local Mogwai controller](../termux/README.md#riglerorg-email).
It submits over the device's authorized SSH session as a locally configured
Unix identity. It uses the server's existing Postfix transport and does not
store SMTP relay credentials or add a public endpoint. Inbox access uses
the same locally configured Unix user with a pre-authenticated Dovecot IMAP
session over SSH. It reads recent headers and bounded message bodies with
EXAMINE and BODY.PEEK; it does not allow mailbox writes or render active HTML.
The operator reported a successful SMTP2GO delivery to Proton Mail on
2026-12-22 with SPF and DKIM passing; DMARC and this new SSH submit path
still require live verification. The operator also demonstrated PREAUTH,
EXAMINE and FETCH via `doveadm exec imap` in a manual SSH session. The
controller tests mock SSH, including a simulated IMAP server.

## Browser-only remote inbox

Mogwai → Tools → Email → Remote runs without Termux or native Android.
The first pilot is a fixed rigler.org profile for the existing John mailbox.
Use the dedicated **mail-header** token from your own trusted rigler.org
terminal: `cat ~/.config/fileproxy/mogwai-mail-token`. This is a separate
credential from the share token, the SSH key, and SMTP credentials. Never
paste it into chat. The remote endpoint is read-only and returns only up
to 40 recent headers through the existing owner-bound Dovecot helper.
Tap **Refresh inbox (read only)** explicitly; no automatic mail fetching,
HTML rendering, body retrieval, send, delete or mark-read is supported.
The browser neither persists nor forwards headers. An optional remembered
token is keyed by the exact trusted service base and account; use only a
trusted personal device. **Forget mail token** clears it and the current
display. The Local and Native modes still use their existing workflows.

The hosted page uses an explicit, source-controlled HTTPS profile rather
than the general FileProxy target or an unchecked URL. Additional providers
can be supported by trusted application configuration, a dedicated
credential, corresponding deployment CSP and server-side account binding
rather than sending a rigler.org token to an arbitrary origin. FileProxy
only transports the bounded header response; it does not store mail.
The browser deployment installs the reviewed helper at
`~/.config/fileproxy/mogwai-mail-helper/mogwai-native-ssh` and its modules
in the sibling `lib/` inside that fixed owner-only directory. The handler
checks that these paths are private and do not overlap any served roots.
This separate fixed layout is for the browser transport; the native
installer continues to use `~/.local/bin` and
`~/.local/lib/mogwai-native-ssh` unchanged. Do not use an arbitrary
module path override or expose the browser helper directory as a public root.
Do not treat the hosted link or unit tests alone as evidence of live mail
access; confirm authenticated headers through the deployed endpoint.

## Long-term interface

Mogwai should support outbound mail via the server's configured mail
transport, and selected inbound access via a scoped per-user local driver.
An agent's identity is bound to the Unix principal/session, never chosen
by an unchecked browser field. Credentials, private mail, attachments,
mailbox indexes and message drafts stay outside Git, IPFS, FileProxy
and all public roots. Agent operations require separately granted scope
(e.g. diagnostics, selected message read, draft, explicitly authorized
send), with no cross-user access. Ordinary email is not automatically
published as ledger evidence.

Mogwai's [Proton-specific experiment](PROTON-MAIL.md) is independent;
it is not necessary for this domain mail system and is not the preferred
transport for rigler.org. Do not install its unofficial bridge just to
use domain mail.
