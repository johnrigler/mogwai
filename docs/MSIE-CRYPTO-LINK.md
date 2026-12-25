# WebRTC crypto identity link v1

The existing MSIE Ed25519 key remains the operational device identity. A Chisel
compressed Litecoin P2PKH key may explicitly sign a seven-day public identity
claim with the existing `chisel-signed-v1` artifact protocol. No blockchain
transaction, funds, key export, automatic address enrollment or new command
permission is involved. Chisel signs on its own local identity page; the
request and result use same-origin, same-tab session storage. Mogwai stores
only the public signed claim, with explicit forget/export controls.

The typed payload contains the raw 32-byte MSIE device public key, the pinned
server MSIE fingerprint as audience, random request nonce, `network` set to
`litecoin-mainnet-p2pkh`, exact derived address, integer issue and expiry times.
The signing UI displays the address and device fingerprint. Digest is SHA-256
of `CHISEL-SIGNED-V1\n` + `mogwai-webrtc-identity-link-v1\n` + sorted compact JSON
of the payload. The public compressed secp256k1 key is the Chisel identity.
The compact signature must be low-S and valid; the receiver independently
recomputes the digest and Base58Check P2PKH address. The initial request expires
in ten minutes and the link is valid for exactly 604800 seconds.

Only an explicitly selected linked connection sends the claim to the pinned
host **after** the existing fresh mutual MSIE/DTLS proof. The server checks the
link's device key against the proven peer and its audience against its own
public key. It returns the verified address together with the fixed hostname.
Ordinary hostname requests retain the original wire format. A successful
linked reply authenticates the address with which the device was linked, not
its balance or any additional authorization. Reuse is allowed during the
seven-day validity window only by a peer proving the same enrolled device key.
The host stores no claim; forgetting on the device deletes the local copy, but
a previously copied claim cannot be remotely revoked by that button. Existing
owner-controlled MSIE pin removal remains the server access revocation path.

The committed vector is synthetic, produced by Chisel's Noble signing code;
never use it for funds. Tests verify Python interoperability and real loopback
DTLS/MSIE with an accepted link and rejection of a link for a different device.
