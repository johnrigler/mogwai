# Owner-private WebRTC runtime staging

The first rigler.org stage for #13/14 is deliberately not a service deployment.
Under the verified owner account, the idle dispatcher checks private-root
separation from FileProxy, then creates a new mode-0700 runtime below
`~/.config/mogwai-webrtc-peer/`. It requires x86_64 Linux / Python 3.12 and
at least 1 GiB available storage. The package lock comes from the previously
tested aiortc/cryptography pair, with all 13 wheel hashes fixed; no global
Python install, OS package change or FileProxy restart occurs.

The script uses a private virtual environment (without depending on host ensurepip), bootstraps a separately SHA-256-pinned pip 26.3 wheel only inside it, then uses exact pinned public source
blobs, and a bounded wheel-only installation from PyPI. It verifies dependency
consistency and six existing real loopback/negative tests before marking
the private runtime ready. The tests use disposable keys and do not read
the owner's operational key, trusted peer, SSH keys, or tokens; no service,
listener, authorized_keys entry, or public peer is installed. The runtime
never overwrites a prior target, and a failed new stage is removed.

A successful receipt means the host can run the isolated prototype, not that
the browser can connect to rigler.org. Separate native SSH enrollment,
trusted fingerprint exchange, and the actual browser-to-server handshake are
subsequent steps. Do not expose a general command endpoint, enroll trust
silently or accept ledger-supplied privileged configuration.
