# Mogwai identity and independent nodes

Design direction, 2026-12-24. Mogwai is the client and front door; Chisel owns
identity derivation, signatures, ledger interpretation and transaction review.
Lantern is another experience with the same chosen identity, not a new wallet.

## First client-identity release

Use the Chisel Identity page from Mogwai to recover the existing 512-bit
(64-byte) BIP39 seed, or import one WIF / private key. A seed can select any
supported BIP44 currency and address index; a single key cannot reconstruct
the seed or sibling derivations. A legacy fixed-path identity remains available.

A client selection is a Chisel signed artifact (type
`chisel-client-identity`); verified public key, currency, derivation selection,
origin, nonce and expiry. It is stored in the browser's same-origin local
storage, expires after eight hours, and can be cleared from Mogwai. It contains
no seed, mnemonic, private key, WIF or payment authorization. A child-key
signature proves control of that child key at signing time, not knowledge of
the root seed. It is portable context, not a server login or bearer credential.

The initial same-origin GitHub Pages clients read and verify the same
selection. Lantern can request an individual signed game save through Chisel,
bound to the chosen public identity, while retaining its independent local
eCash signer for actual eCash actions. The global selection does not unlock
another app's private key. An imported key can sign an action after re-unlock;
the browser password manager can supply an existing seed. Nothing is sent to a
ledger just by setting an identity. Cross-origin sessions, automatic signing,
hardware wallets and native key custody require separate work and tests.

## Independent hosting direction

John envisions many participants running their own nodes: Lantern, Chisel,
FileProxy and relevant services are independently deployable components,
with Mogwai as the portable user-facing client. Docker Compose is a practical
future installer for a VPS such as DigitalOcean or a local host. Preserve
per-service data volumes, a user-chosen hostname, HTTPS, user-controlled keys,
documented health and update paths, and users' choices of home page and host.
Do not require John's host, a centralized index, or one particular provider.
Static Pages/IPFS distribution remains useful without a container.

The higher-level network may use WebRTC, IPFS, BitTorrent/WebTorrent,
Bluetooth and other transports. Keep content identity and verified signatures
independent of transport. Thunderwords and the ledger are a catalog/signaling
layer, not a reason to force all content through a blockchain. Build small
interoperable capabilities rather than merging all services into one process.
Docker packaging and peer discovery are future work; no VPS, paid service,
new network or automated fund movement has been created by this decision.
