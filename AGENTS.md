# Mogwai: implementation notes for assistants

## Dispatch ownership

For server jobs, start with [Mogwai Dispatch](docs/DISPATCH.md). **Today:** the live dispatcher is [Chisel’s debug/dispatch.sh](https://github.com/johnrigler/chisel/blob/main/debug/dispatch.sh). Check the [operations notes](https://github.com/johnrigler/chisel/blob/main/docs/OPERATIONS.md) and the job result, not just the source commit. **Target:** Mogwai owns execution; Chisel owns crypto data and ledger jobs. Keep the single working dispatcher until a tested, explicitly approved cutover. Mogwai’s inventory cron below is not the release dispatcher.

## Cron bootstrap on rigler.org (2026-12-15)

The documented existing one-minute cron runs `$HOME/mogwai/tools/publish-files.sh`. Operator installs the reviewed revision by a manual fast-forward pull on rigler.org. The script now makes a one-time fixed-schema Git acknowledgment at `tools/cron-bootstrap-status.json` on Mogwai main, before the existing inventory work. It publishes only execution timestamp and source revision, using a temporary Git index, noninteractive authentication and a normal fast-forward push; it does not change the checkout or publish logs, local paths or credentials. A local completion marker prevents recurring pushes. A rejected push leaves the existing checkout intact. This is a bootstrap test, not a remote command channel, proof of the host identity, or evidence the archive migration ran. Do not automatically pull arbitrary executable code via cron. Next stage is a separately reviewed Chisel allowlisted dispatcher using existing debug/job-common.sh. Do not remove the existing inventory cron until its consumers have been audited and the replacement is verified.


## Main-only development

- Use `main` as the single ongoing development and integration branch.
  Apply requested fixes and features directly to current `main` in
  small, reviewable commits. Do not create alternate feature, fix,
  experimental, release, or assistant work branches unless the user
  explicitly requests one.
- Before editing locally, check the branch and working tree and update
  from `origin/main` with a fast-forward-only pull. Never silently
  switch a dirty checkout, discard local work, or force-push.
- Run the relevant tests, report failures, and use reviewed commit
  hashes for releases and archive distribution. Use ordinary Git
  history and revert commits for recovery rather than parallel
  development branches.
- Preserve old branches with unique commits until their contents have
  been reviewed. Do not automatically merge or delete historical
  branches. Apply this same policy to related repositories, including
  the annual Chisel archives.

Keep the existing user's architecture; don't replace it with generic software scaffolding.

## User-owned application data

Mogwai is a collection of tools serving the user. Persisted browser data must
be inspectable, portable and erasable through the interface. Keep cookies
first-party and limited to the feature the user selected; do not add tracking
or turn a remembered hash into an identity claim. The share app's
`app/user-data.js` provides a bounded hash-baseline store with cookie fallback,
JSON export/import and explicit acceptance of changed data. A SHA-256 match
establishes consistency with a saved baseline, not authenticity of a provider.
Preserve those distinctions when adding decentralized features.

- `a.*` is ALP, `d.*` is Daisy, `m.*` is Mogwai. Bash functions are native inspectable/persistable artifacts. `declare -f` is the canonical serialized function definition, retaining the original function name.
- Save function snapshots with ALP/Daisy **content-derived Shoctal/checksum names**, optionally suffixed by source byte count. Short hashes are intentionally collision-capable; do not lengthen them merely to eliminate collisions. Full SHA-256 belongs in FileProxy's catalog, not every filename.
- Daisy is standalone; a saved `daisy()` can load a particular hard-coded set of `d.*` functions. Mogwai supplies tools/UI but must not become a mandatory Daisy dependency.
- Favor the **smallest functional Bash code**, pipes, built-ins, composition, few dependencies, no speculative flags or extra frameworks. Do not normalize filenames into generic `alp.sh`, `daisy.sh`, etc.
- Use [johnrigler/fileProxy](https://github.com/johnrigler/fileProxy) for the canonical service and releases. This checkout’s `fileProxy/` is a compatibility copy. The legacy Chisel handler is not a release source. Do not assume changes to one copy update the others.
- The local standalone FileProxy catalog is **SQLite**, with full SHA-256 stored as 32-byte BLOB. User machines write it, then push the actual database to GitHub. An assistant retrieves the exact GitHub revision and opens it with Python `sqlite3`. GitHub is shared persistent visibility for concrete Web3 artifacts, not an SQL server.
- Anchor references in actual GitHub files/commits, IPFS CIDs, and chain transaction IDs. Never fabricate source records or declare verification without inspecting the cited object.

Read `fileProxy/AGENTS.md`, `sbshell/AGENTS.md`, `johnrigler/daisy`, and `johnrigler/alp` before redesigning these interfaces.

## Future per-ledger catalog idea (not implemented)
The FileProxy [ledger database roadmap](https://github.com/johnrigler/mogwai/blob/main/fileProxy/docs/LEDGER-DATABASE-ROADMAP.md) proposes one Git-published SQLite database per blockchain (Bitcoin, Litecoin, Dogecoin, Solana, etc.), located via one or more gatekeeper SQLite registry databases. Mogwai can consume those references later. Do not infer this has been implemented or introduce routing/sync features until actually required.

## Annual archive and Daisy naming
GitHub is the working stand-in for IPFS for active Daisy ISO-years. An implementation milestone is **December 31, 2026** for actual SQLite -> IPFS archival and combined GitHub/IPFS lookup. ISO 2026 does not close until January 3, 2027, and the 2027 ISO year begins January 4. This is a future feature, not implemented behavior. Read [FileProxy annual archive plan](https://github.com/johnrigler/mogwai/blob/main/fileProxy/docs/ANNUAL-IPFS-ARCHIVE.md).

Daisy is intentionally named for the Bell Labs *Daisy Bell* computer-singing demonstration, HAL singing it in *2001: A Space Odyssey*, and Daisy as the conceptual **child of ALP** (Anna Livia Plurabelle) from *Finnegans Wake*. The user's goal is for Daisy to communicate with an AI by exposing specific inspectable artifacts. Read [Why Daisy](https://github.com/johnrigler/daisy/blob/main/docs/WHY-DAISY.md) instead of collapsing it into a conventional module.

## Public annual archives and SB Shell (2026-10-18)

Annual `daisy_YYYY` repositories are private/internal by default; only an
explicitly reviewed public release may be published. The reusable
[year starter](templates/daisy-year/) belongs in Mogwai and generates an
empty dated archive with tool references. SB Shell maintains organization,
numbered units, navigation and print views beyond the ISO WWD coordinate.
PHP is available on the user's laptop for the SB Shell revival. The current PHP assembler is maintained in `sbshell/cruff/`; follow its
local standards and tests. Keep private
source material outside public archives and their retained Git history.

## Consolidated tools and flexible naming

SB Shell and the compatibility copy of FileProxy live here in `sbshell/` and `fileProxy/`. A future FileProxy consolidation requires a separate decision and tested migration.
Read [docs/CONSOLIDATION.md](docs/CONSOLIDATION.md) for exact source revisions,
exclusions, local migration and IPFS boundaries. The original repositories
retain their histories; do not delete them or move existing archive data.

Command prefixes describe the user's typing habits, not rigid ownership.
A `d.*` function can use Mogwai tooling and live in a dated Daisy archive.
Preserve direct RC source references and immutable function snapshots.
New source requires a new content-derived name. The annual starter creates
local `daisy_YYYY` trees; a future CertLedger annual layout remains deferred.
No automatic IPFS publishing or unified archive lookup is implemented here.

## Private home profiles

Mogwai's `profiles/` GUI and PHP helpers use `~/catalog.sqlite3` for private
people and correspondence records, separate from archive catalogs. Existing
tables are preserved. Read [profiles/README.md](profiles/README.md). Never
copy the home database or real identity fixtures into the source tree, a
public catalog or an IPFS export. Local PHP letter rendering may fill these
values; static template builds keep placeholders. Tests use synthetic data.

## Signing identities

`signatures/` verifies original PDFs with pyHanko and records explicit public
certificate fingerprints/local identity assessments in the same home DB.
Read `signatures/README.md`. Publication is availability, not identity proof;
unknown issuer does not establish self-signing. Keep integrity, PDF revision
coverage, certificate validity, local identity pins and PKI trust separate.
Public export uses an allowlist and never includes home profiles or local
assessment notes. Never commit real signing keys, passwords or identity test
fixtures. Adding a signature must retain the original and check restrictions.

## Browser JavaScript and driver development

Use classic vanilla JavaScript scripts, not ES modules. Do not use `import`
or `export` in browser runtime code. Load dependencies with ordinary script
tags or dynamically inserted script elements, and use explicit namespaces
and driver registration. No mandatory Node.js, npm, transpiler or bundler.
Node.js is acceptable only for explicitly designated development tools.
Keep browser code directly inspectable and runnable from static hosting
and IPFS.

Mogwai is the human/agent Web3 interface and owns network discovery, IPFS,
WebRTC, SSH and other connectivity drivers. Chisel is the ledger-specific
capability. Preserve the existing Chisel standalone driver distribution;
plan a small Noble secp256k1 cryptographic core and optional coin-specific
extensions, loaded only when needed. Loading a driver never grants spending
or publication authorization. FileProxy is independent storage and transport;
Daisy is private/internal unless explicitly reviewed for public release.
These driver changes are a development direction, not implemented behavior.

## Owner-controlled root tool

Follow [Mogwai: owner-controlled root tool](docs/ROOT-TOOL.md) for native
capability boundaries, dynamic vanilla JavaScript plugins, content-addressed
artifact provenance, agent communication, and the single Mogwai update path.
The native shell supplies device interfaces; plugins request scoped access.
Do not interpret "root tool" as unrestricted OS privileges or expose a
privileged interface to arbitrary remote scripts. This is a roadmap, not
an assertion that the capability broker or plugin catalog is implemented.

## December 23 design notes

Read [Distributed personal services](docs/DISTRIBUTED-SERVICES.md) for
provider choice, the SSH/mail integration priority and Chisel as an
optional ledger/money tool. Read [Lantern: the making of Mogwai](docs/LANTERN-TEXT-WORLD.md)
for the optional monospace text-world concept. These are saved design
notes; do not treat them as an instruction to build the game now or
require IPFS/blockchain for it.
