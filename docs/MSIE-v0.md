# Mogwai Self-Signed Identity Extension (MSIE) v0

Experimental application-level handshake, not a new WebRTC wire protocol.
Operational Ed25519 keys are separate from cryptocurrency and spending keys.
This core does not create WebRTC connections, trust peers automatically or grant
shell permissions. The connecting application must give the core the actual
negotiated local and remote DTLS SHA-256 fingerprints (never peer-supplied
application claims). The initial single-transport pilot rejects different
SHA-256 fingerprints within one SDP description. The DTLS implementation
must authenticate the actual certificates with the negotiated fingerprints.

All bytes on the wire use lower-case hex (no colon separator); public keys and
random nonces exactly 32 bytes, signatures 64 bytes. Public identity is
`msie:v0:<sha256(raw-public-key)>`. The signer's transcript is UTF-8 of the
compact JSON array, no whitespace:

```
["mogwai-msie-v0/proof", signerRole, offerPublicKey, offerNonce, offerDtlsFingerprint, answerPublicKey, answerNonce, answerDtlsFingerprint]
```

Each party sends `{"v":0,"type":"IDENTITY","role":"offerer","publicKey":"..."}`
with its own role; receiving a valid peer identity emits CHALLENGE with
`nonce` instead of `publicKey`. Receiving the challenge emits PROOF
with `signature`. Both parties verify the other proof, against their own
local view of the negotiated fingerprints, own nonce and role. The messages
are processed serially on an ordered data channel. Duplicate or mismatched
messages invalidate the session. No reuse of a Session across reconnects;
new session means two fresh CSPRNG nonces. An untrusted self-signed peer may
prove key ownership but is not authorized. The caller must also enforce
its own allowlisted capabilities and may expose the public fingerprint to
an explicit QR/pin-verification UI before reconnecting with that saved pin.

ATTEST is independent of transport. It covers UTF-8 bytes of the text payload,
sender public key, recipient public key, ASCII purpose/context and fresh
message ID. Signature transcript:

```
["mogwai-msie-v0/attest", senderPublicKey, recipientPublicKey, context, messageId, utf8PayloadHex]
```

ATTEST verification proves exact signed bytes, not local trust or authority;
the receiver must separately enforce sender pins and deduplicate message IDs
for effects. No ledger publishing or delegation/revocation in this slice.

Browser code uses Web Crypto Ed25519. A non-exportable operational private
CryptoKey is explicitly persisted in an IndexedDB store; deleting the key
changes identity and requires re-pairing. There is no wallet import or
localStorage fallback. Python uses cryptography Ed25519 with optional explicit
owner-only mode 0700 directory and 0600 key file; no key output or publication.
Local filesystem/browser storage is not hardware-backed protection.

Interop test launches a Python peer and exchanges actual challenge/proof and
Unicode ATTEST messages with the JavaScript Web Crypto client. Unit tests
cover untrusted identities, replay, wrong fingerprint, tampering and role
mismatch. The separate transport and UI integration must test real browser
to aiortc connection, pinning, and denied operations. No deployment or security
audit is claimed by these module tests.

## Public synthetic test vector

RFC 8032 test public key, never a production identity:

```
publicKey: d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a
fingerprint: msie:v0:21fe31dfa154a261626bf854046fd2271b7bed4b6abe45aa58877ef47f9721b9
recipient: 64 zero hex characters
context: note
id: 11 repeated 32 times
payload: 水🦅
signature: 704c6c7b370320018cdd0d641a0dcce76c34870e74c8bdae3308320570cce2fa6eeb8ccd64bf41fe1879d9a15b35b2f2073f2b22187b68cb53b548842c0fe80a
```
