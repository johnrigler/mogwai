# WebRTC transport smoke test (issue #13, first slice)

This is an optional, separately enrolled prototype, **not a deployment**. It
does not change the existing native hostname, mail, browser Remote Services,
PeerJS signaling or QR pairing capability. The format is raw standard WebRTC
SDP over an already authenticated SSH channel, not PeerJS wire framing.

The forced-command entry `webrtc-peer.py` refuses root and any SSH command
other than `mogwai-ssh-peer-v1` (synthetic transport test) or the separate
`mogwai-webrtc-msie-v0` (mutually authenticated hostname test). It accepts one bounded JSON offer line, returns
one bounded answer line, and closes on stdin EOF, a second byte, channel close,
failure, or timeout. It supports a single ordered data channel and no media.
In transport test mode, the only reply is a fixed synthetic result.
MSIE mode permits the hostname only after the two Ed25519 proofs are bound
to the actual negotiated SDP DTLS fingerprints and the peer matches an
explicit local identity pin. No additional privileged operation exists.

The owner must review the helper and dependencies before enrolling/installing.
Use a dedicated non-root, separately scoped SSH key and restrict its
authorized_keys entry to the exact reviewed helper and interpreter. Keep
existing native mail/share authorization unmodified. No daemon, public
signaling route, private key transmission, arbitrary SSH forwarding,
automatic code execution, or new service credentials are needed. An operator
would use a pinned known_hosts file and a pre-existing SSH key identity for
the eventual enrollment; no host trust-on-first-use bypass.

Offer/answer JSON:
```
{"schema":"mogwai-ssh-peer-v1","type":"offer","sdp":"..."}
{"schema":"mogwai-ssh-peer-v1","type":"answer","sdp":"..."}
```

On the channel labeled `mogwai-ssh-peer-v1`, send once:
```
{"schema":"mogwai-ssh-peer-v1","type":"transport-test"}
```
Expected response is `{"schema":"mogwai-ssh-peer-v1","type":"transport-ok"}`.
Anything else closes the channel, including a hostname command. Keep the SSH
session's stdin open until the WebRTC test completes; EOF cancels the peer.

The vanilla JS adapter `app/tools/media-notes/ssh-peer.js` generates the offer
and accepts the answer from a separately trusted native SSH transport. It
is not a browser SSH implementation. The experimental panel under Mogwai Connections lets the owner exchange the SDP offer and answer manually after independent pin enrollment; actual native SSH enrollment and automatic signaling remain future work. Existing QR pairing is untouched.

For local development, in an isolated environment with aiortc installed:
```sh
python -m unittest discover -s tests -p test_webrtc_peer.py -v
node --test tests/mogwai-ssh-peer.test.cjs
```
The Python integration test uses two actual aiortc peers and the forced
command subprocess with loopback-only ICE address discovery. It checks
the transport reply, then verifies a hostname operation terminates the
session. This exercises real DTLS/SCTP, not real SSH authentication or
rigler.org routing. No STUN/TURN configured; actual cross-network ICE and
firewall compatibility remain to be tested.

## MSIE hostname mode

The separately enrolled forced command is `mogwai-webrtc-msie-v0`. Use the
same bounded SDP signaling and data-channel label as transport mode.
The service requires the reviewed `tools/msie.py` module available from its
fixed installed Python module path (for example, next to a reviewed helper
in the owner-only installation directory). It requires owner-enrolled
`~/.config/mogwai-webrtc-peer/` (mode 0700), an existing Ed25519
`identity.key` (raw 32-byte private operational key, mode 0600), and
`trusted-peers.json` (mode 0600, up to eight distinct labeled, independently verified
`msie:v0:<64-lowercase-hex>` fingerprints). The original single-pin
`trusted-peer` file remains read-only compatible; both files together fail closed. Neither the SSH offer nor the
WebRTC peer can select or replace the local trust configuration. The browser
adapter requires its own operational key and independently verified peer pin.

Each side sends IDENTITY, responds with CHALLENGE, verifies PROOF; the browser
adapter then requests the fixed hostname, but the service independently checks
its own verified/pinned client. The Python integration tests exercise these
actual data-channel handshakes including wrong pin and early command rejection.
No permanent identity setup, trust enrollment, SSH login, production network
route, or real deployment was performed by these tests.

The first owner enrollment can store two explicitly supplied public device
fingerprints under separate labels. The fixed hostname helper accepts only
a pre-enrolled fingerprint after proof of private-key possession; a third
device is denied. The owner-only launcher is
`~/.config/mogwai-webrtc-peer/run-hostname-peer`, invoked from the owner's
existing authenticated SSH session. It starts one fixed session; it is not
a new SSH key enrollment, public service or arbitrary-command endpoint.

## Signed signaling contract (gateway integration)

The optional signaling layer is not an authentication replacement. It uses
the existing non-exportable operational key and the already independently
verified host fingerprint. The browser first verifies the SHA-256 fingerprint
of the server's raw public key, then signs an MSIE ATTEST with context
`mogwai.webrtc.hostname.offer.v1`. The payload binds UTC epoch seconds and
the exact JSON offer. The server accepts only a signature from an enrolled
device, addressed to its own key, no more than 30 seconds old (five seconds
future skew), with exactly one data-only SDP description.

A private replay ledger admits at most eight signed offers per rolling
minute and leases one peer at a time. Admission persists before ICE starts;
expired records are pruned without retaining SDP or device identity.
The answer is signed with context `mogwai.webrtc.hostname.answer.v1`
and binds the specific offer's random message ID. The browser verifies the
server pin, recipient, context, signature and request ID before passing the
answer to WebRTC. The channel still performs the independent DTLS-bound
mutual MSIE challenge and accepts only the signer of the admitted offer.

`webrtc-signaling-stdio.py` is a fixed bounded subprocess interface, not a
listener or a general shell. It accepts one line, emits one signed answer
line, keeps the original peer alive while its stdin remains open, and stops on
EOF or deadline. The FileProxy 1.0.39 adapter uses the fixed owner-only launcher, a pinned
source revision, bounded HTTP bodies and concurrent sessions, redacted
metadata and child cleanup. It fails closed until the existing private
enrollment and separately tested stage are ready. Mogwai Connections offers
a one-button hostname check; the owner can keep the manual exchange under
Advanced for separate diagnostics. Serving the public key or a
signed answer does not prove that the internet ICE connection succeeds.

No new credentials, SSH permissions, recording or arbitrary commands are
introduced by this contract. Separate browser-to-host verification is required.
