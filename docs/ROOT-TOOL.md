# Mogwai: owner-controlled root tool

Status: architecture direction, not an implemented native API. The existing
Mogwai web app and SSH pilot remain the working entry points.

## Role

Mogwai is the owner's starting point for interacting with their devices,
services, and agents. "Root tool" means the top-level control surface, not
that its Android process should run as Linux root or that a plugin inherits
all device permissions. Where an owner deliberately authorizes an
administrative operation, make its target, scope, and effect visible.

Keep a small, stable native Android shell and capability broker. Load the
same vanilla JavaScript Mogwai interface as the regular web app. Extend the
interface primarily by loading independently maintained JavaScript tools,
not by adding a native screen or a Python runtime for every new feature.

## Layers

| Layer | Owns |
| --- | --- |
| Native shell | Android lifecycle, WebView, Android intents and share, scoped file/device access, private key storage, direct SSH transport, package updates |
| Mogwai core (classic JavaScript) | Launcher, capability discovery, consent, local workspace, plugin catalog and configuration, device/agent communication |
| Plugins (classic JavaScript) | Mail UI, Chisel ledger interfaces, media, Daisy/SB Shell readers, further user tools |
| Transport/storage | SSH, WebRTC, HTTPS, IPFS, FileProxy and Git as appropriate |
| Chisel | Ledger records, identity tools, and optional artifact attestations |

The same plugin should be able to report its available capabilities when
running in Chrome, on IPFS, in the Android shell, or alongside the existing
local controller. It should not silently depend on Termux, Crostini, Python
or an arbitrary local port. Provide a capability-unavailable result when
a transport is missing.

Native keys stay on each device; do not copy private SSH keys into the web
renderer, localStorage, agent messages, ledger or plugin manifests.
The first native transport uses the demonstrated JSch SSH connection
with a pinned server host key. A Python helper on the server is optional;
it is not a dependency of the client.

## Capability broker

Design a small versioned asynchronous request/reply interface, with
structured JSON rather than individual native methods for every plugin.
Illustrative requests (not an implemented API):

```json
{"version":1,"id":"request-1","capability":"ssh.hostname","args":{"profile":"rigler"}}
```
```json
{"version":1,"id":"request-1","ok":true,"result":{"hostname":"rigler"}}
```

Initial capabilities: discover available capabilities, inspect connection
profiles, run a fixed SSH hostname test, open a native key enrollment screen,
and fetch bounded read-only mail headers. A mail composer follows when
sending is independently tested and explicitly authorized. File pickers,
clipboard, share, camera, WebRTC/device pairing, and agent task exchanges
can be added with the same contract.

Distinguish allowed host/service access, reading, writing, sending, publishing,
spending, and executing commands. Do not expose unrestricted filesystem
access or a generic shell to remotely loaded pages. If a user wants an
interactive administrative session, design it as a separate explicit native
tool, with connection identity and action boundaries. No blanket root
permission for plugins.

Use origin-scoped, main-frame-validated messages for a trusted launcher;
avoid a global addJavascriptInterface object. An origin allowlist alone
does not distinguish a dynamically included script from the launcher.
Run untrusted plugins in isolated contexts with no direct native bridge,
and mediate requests through capability-specific permissions. Do not render
untrusted mail HTML or allow messages to trigger native commands. External
navigation must not inherit capabilities. Fail closed on unsupported bridge
features, certificate errors, and invalid responses. Operations that change
data or send messages require an explicit authorization boundary.

Reference: [Android WebView bridge guidance](https://developer.android.com/develop/ui/views/layout/webapps/native-api-access-jsbridge)
and [native bridge security](https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges).

## Distributed plugins and ledger evidence

A reviewable plugin artifact consists of an immutable versioned manifest and
its source/assets. Store the exact artifact bytes using a content address
(IPFS CID or equivalent) and independently record the SHA-256 digest, source
revision, declared capabilities and file inventory. Keep provenance,
integrity and runtime authorization separate.

Suggested manifest fields (future schema): name, version, entrypoint,
artifact CID, SHA-256, source revision, requested capabilities and optional
ledger references. Pin dependencies as well as the first entrypoint.
Before loading, verify the addressed bytes against the selected manifest;
show changes between versions and permit the owner to retain or revert to an
earlier version. A ledger transaction can attest to a manifest/digest or
reference its content, but does not prove that the code is safe, that an
identity claim is correct, or that permission has been granted. Do not
automatically execute code merely because a ledger record mentions it.
Use Chisel to inspect or explicitly publish attestations, never publish
private device metadata, mail, credentials or agent conversations by default.

## Agent and device communication

Treat a user-requested agent action as a structured request and an
inspectable receipt: destination, capability, scope, approval state,
expiration, outcome and artifact reference where appropriate. Distinguish
instructions from data received through mail, the ledger, plugin output or
peer devices. Do not turn a message into automatic executable authority.
Pair devices and authorize specific actions separately from connecting.
Keep private interaction data local or send it only to a user-selected
destination; a public receipt should contain only explicitly approved
non-sensitive evidence. The controller remains an optional execution
provider and is not made publicly reachable by this architecture.

## Updates and implementation order

1. Keep the existing Mogwai homepage and Update app flow. Embed it in the
   long-lived native APK, with external content isolated from privileged
   device functions. Keep browser-only Mogwai functional.
2. Reuse the proven native SSH layer and its restricted server enrollment.
   Start with hostname and read-only headers. Test with Termux and Crostini
   stopped, and test that unrelated pages cannot invoke native functions.
3. Route native updates through the normal Mogwai build and Update app.
   Native releases retain the package ID and verified signing certificate;
   the existing owner-selected signing setup must be available before
   publishing the first stable APK. Web changes should not require an APK
   rebuild. Do not replace existing signed packages or invent a signing key.
4. Add capability discovery and a plugin catalog, then isolated plugin loading,
   content verification, portable configuration and optional ledger receipts.
5. Expand to mail composition, device interfaces and structured human/agent
   workflows one capability at a time, with tests and explicit grants.

The current 0.4.x Chrome-installed web app is not an Android package.
One initial installation of the stable Mogwai APK is required to obtain
the native layer; subsequent native releases should use its updater and
Android's package installer. This document specifies the direction, not a
claim that those features or the published APK already exist.

## Related design notes

- [Distributed personal services](DISTRIBUTED-SERVICES.md): user-owned
  clients, substitutable cloud providers, SSH/email and optional Chisel.
- [Lantern text world](LANTERN-TEXT-WORLD.md): standalone multilingual
  rectangular text landscape and the linguistic creation of Mogwai.
  This is an optional, network-independent tool, not a requirement for
  the native SSH shell or a blockchain project by default.
