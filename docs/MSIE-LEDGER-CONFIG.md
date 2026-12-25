# MSIE ledger configuration: offline record preview (v0)

This first slice of [issue #15](https://github.com/johnrigler/mogwai/issues/15)
adds an isolated, browser-compatible verifier and resolver for synthetic input.
It does not read a chain, fetch IPFS, store trust, rotate keys, apply settings,
enable a service, execute code or publish transactions. It does not change
Mogwai's existing SSH, WebRTC, local credential or spending-key behavior.

## Exact wire format

The unsigned record is an ordered JSON array:

    ["mogwai-msie-config-v0/record", rootFingerprint, rootPublicKey, sequence, previousDigest, kind, [name, value], stream]

The envelope is the two-element JSON array `[record,signature]`.
Sign the UTF-8 bytes of the unsigned record's compact JSON serialization
(no whitespace, ASCII only) using Ed25519. The domain is separate from MSIE
session proofs. Public key is 32 raw bytes encoded as lowercase hexadecimal;
fingerprint is `msie:v0:` plus lowercase SHA-256(raw public key). Signature
is 64 bytes in lowercase hex. Record digest is lowercase SHA-256 of the exact
canonical envelope bytes, including signature. Sequence starts at 1 and is a
safe positive integer. Genesis previousDigest is 64 zeroes; later records
reference the previous canonical envelope digest.
Names and stream identifiers are 1–64 alphanumeric/dot/underscore/hyphen
characters, beginning with an alphanumeric character.

| kind | value |
|---|---|
| identity | rootFingerprint itself |
| endpoint | canonical HTTPS URL, no userinfo, query or fragment |
| service | camera, screen, audio, files, shell or media |
| content | lowercase base32 CID-shaped identifier (syntax preview only) |
| delegation | non-root operational MSIE fingerprint |
| revocation | non-root operational MSIE fingerprint |

These are narrow initial prototype fields, not full service or permission
manifests. Never put secrets in public records (including URL path
segments). All records must be signed by the locally pinned **root**. A
delegation or revocation event is preview metadata only; no delegated key
can sign configuration in v0. Root loss/rotation is not handled.

## Trust and replay boundary

`app/ledger-config-records.js` exposes `verify(wire, trustedRoot, stream)`
and `resolve(wires, {trustedRoot, stream, anchor})`. The caller must
explicitly supply a locally pinned root public key and stream, and a trusted
local high-water anchor `{root, stream, sequence, digest}`
(genesis has sequence 0 and zero digest). Never accept the anchor or trust root
from network input. Resolver verifies at most 128 canonical envelopes,
at most 4096 ASCII characters each, sorts by sequence, and rejects the
entire batch on an invalid signature, wrong root or stream, replay,
duplicate/fork, gap or predecessor mismatch. It returns ordered inert events
and a candidate anchor, never writes, trusts, enables or applies anything.
A supplied high-water anchor cannot prove that a source has not withheld
the latest records, nor prove finality or compare two ledgers' histories.

Later discovery should use existing Chisel indexed records and FileProxy,
independent of a trust decision. Choose one chain and fixtures first.
Track block/hash/confirmation provenance separately,
define explicit reorg/fork/rollback policy before persisting high-water
state, and fail closed if chain state is ambiguous. Full IPFS verification
must use actual CID/codec/multihash and DAG semantics, not the CID-shaped
placeholder in this preview. A later Connections UI should present verified
record provenance separately from user authorization; local permission
checks and explicit application are required. No ledger data may
enable privileged operations or execute code automatically.

## Synthetic test vector

Only a synthetic test private seed of 32 repeated 0x01 bytes was used
to generate the following wire. No operational key is involved.

```json
[["mogwai-msie-config-v0/record","msie:v0:34750f98bd59fcfc946da45aaabe933be154a4b5094e1c4abf42866505f3c97e","8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c",1,"0000000000000000000000000000000000000000000000000000000000000000","endpoint",["home","https://example.invalid/"],"rigler-demo"],"7881539422f60489f76529b103c50b5db829a0aa895a4121bfa5252c319d35a0261c24d6a5acc7eb4183101d58112e0ad388ea1ec3132246167fd1b129af6508"]
```

SHA-256 envelope digest:
`229db2f069332e2e683012059e7c778cced3502c1540921d5fdecbf35e7216af`.

Run `node --test tests/mogwai-ledger-config-records.test.cjs`. Tests sign
independently with Node Ed25519 and verify through a browser-style Web Crypto
context. Physical browser, Python interoperability, ledger ingestion,
content retrieval, persistent trust, local apply and live deployments have
not been tested or implemented in this slice.
