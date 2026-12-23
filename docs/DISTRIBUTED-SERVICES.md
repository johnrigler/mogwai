# Mogwai: distributed personal services

Status: design direction from December 23, 2026, not a deployed offering
or an implementation request. See [ROOT-TOOL.md](ROOT-TOOL.md) for the
native shell and capability boundary.

## The user owns the client and chooses the service

Mogwai is the owner's small, general-purpose interface to computing.
It may exist as a browser application or a native Android shell loading
the same web interface. Most functionality should be independently
auditable classic vanilla JavaScript tools, dynamically loaded as needed.

A user can rent computing/services from John (for example on rigler.org)
or choose a cloud provider directly, or operate a server themselves.
The Mogwai app is not tied to a single provider: the user can bring
their own cloud resources and connection profiles. Providing paid
services is a possible business model, not a claim of current plans,
prices, sales, subscriptions or a live multi-tenant service.

Think of each user as having their app and access to their chosen piece
of cloud infrastructure. Keep provider settings portable, inspectable
and editable. Retain local operation where possible; a provider should
not own the identity, UI or all of the user's data. Document how to
export or transfer data and revoke individual device access.

## First real service: SSH and email

The demonstrated native JSch hostname pilot and the existing
Postfix/Dovecot setup on rigler.org are the starting point. The native
Android client should supply the SSH capability directly; normal mail
use should not require Termux or Crostini to be running. This is
a client-side capability, not a separate Python runtime or a public
unauthenticated proxy.

Use an owner-configured SSH profile: host, port, username, trusted
host key, enrolled per-device private identity and permitted service
capabilities. Keep the private identity outside the WebView.
A restricted SSH command channel or, when needed, a narrowly scoped
SSH tunnel can carry mail operations to the user's own server; choose
the minimum required transport. A capable mail plugin may render
the inbox, message views and composer in vanilla JavaScript. The
server already owns the mailbox and outgoing mail relay. Do not
automatically expose the existing loopback controller on the internet.

Prove the integrated native WebView shell and a pinned hostname
connection first; then read-only inbox, then compose/send with explicit
approval and clear receipts. The restricted read-only helper and
its server enrollment are described in the [native SSH notes](../native-ssh/README.md).
Do not grant the mail plugin arbitrary shell or forwarded port access.
Where a different provider is selected, its profile and authorized
mail capabilities should take the place of the rigler.org profile.

Use the existing Mogwai updater: web UI updates from the normal
published build; native APK changes maintain package and signing
identity, using the user-selected signing configuration. The installed
PWA cannot itself become a native package without the first installation.
A direct native wrapper and unified runtime update remain implementation
work, not features already shipped.

## Optional tools and Chisel

Mogwai owns the general device/network interface and optional tools.
Chisel is a peer tool that Mogwai can load, not the mandatory foundation
for everything. Examples:

- Mail needs a connection and a mailbox; it does not need Chisel or a
  ledger.
- The [Lantern text world](LANTERN-TEXT-WORLD.md) is an independent tool.
  It can run without IPFS, blockchain, SSH or a cloud provider.
- Chisel provides ledger-specific discovery, data writing, retrieval and
  identity/payment operations where the user chooses them.

John's architectural observation: a blockchain can carry money and
language/data in the same medium. The intersection may be part of the
deeper significance of Satoshi's design. Record it as John's thesis
and creative direction, not a sourced claim about Satoshi's private
intentions. Optional money transfers or service payments and optional
data inscription are distinct operations even when they share a
transport. Never require public inscription of private mail, device
data or credentials. No implicit payment, spending, publication or
service provisioning through loading a tool.

The goal is distributed, substitutable tools that the user can
understand, configure and direct, rather than a monolithic service
platform.
