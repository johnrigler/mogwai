# Mogwai

**[Dispatch on rigler.org](docs/DISPATCH.md):** Mogwai owns the design. Today the server runs [Chisel’s dispatcher](https://github.com/johnrigler/chisel/blob/main/debug/dispatch.sh), including for Mogwai and FileProxy releases. Check `c.dispatch.status` on the host and the job’s result in [Chisel debug/](https://github.com/johnrigler/chisel/tree/main/debug). Mogwai’s inventory cron is separate.

**[FileProxy](https://github.com/johnrigler/fileProxy)** is the release source. Mogwai’s [local copy](fileProxy/) is for compatibility. A future merge into Mogwai is an option, not a change to the current service.

**[Content Guard](https://johnrigler.github.io/chisel/content-guard.html)** is Chisel’s shared ledger-safety policy. Mogwai delegates ledger retrieval to Chisel, which uses the Google Safe Browsing hash-prefix lookup model with local exact-hash verification. This is Chisel’s own policy, not a Google-operated list; general-purpose Mogwai shares remain separate.

[Watch scenes](docs/WATCH-SCENES.md) covers audience replies, screening bundles, and the longer-term goal of user-selected matching.

[BSV history scanner](docs/BSV-HISTORY-SCANNER.md) runs as a bounded Python
background job, saves block/transaction checkpoints in SQLite, and exports
data-heavy public transactions for Chisel's portal.

Mogwai is the tools checkout for preparing, cataloging, browsing and publishing
filesystem records. It includes [SB Shell](sbshell/), the annual archive starter and other tools.

Daisy is John's working environment and one use of the record format.
Personal annual archives and customer engagements keep their own repositories.
Command names follow working habits: a `d.*` function may call a Mogwai tool
and be saved in a dated Daisy repo.

[Signed editions](docs/SIGNED-EDITIONS.md) records the HTML → PDF → signing →
external commitment workflow and planned automatic signature inspection.
[Local workspace](docs/LOCAL-WORKSPACE.md) records the proposed stable Mogwai
control/status window on port 1132 and movable working root on port 39632.
These are plans; existing runtime entry points below remain unchanged.

## Install Mogwai

[Install or update Mogwai](https://johnrigler.github.io/mogwai/app/) is the
canonical PWA entry point. Pages serves only the selected browser assets,
not the private checkout. Set Pages source to GitHub Actions; the
deployment runs after the existing version-increment workflow.

The launcher opens the [local Termux controller](termux/README.md) on
port 1132. The controller authenticates locally and uses OpenSSH to reach
rigler.org. It is not a hosted shell and does not accept browser-supplied
commands. The same controller can be reached over an SSH local forward.

## Domain mail

[rigler.org mail recovery](docs/RIGLER-MAIL.md) describes the first native mail
host, separate Unix identities and read-only readiness diagnostic. The
Proton-specific experiment below is independent of domain mail.

## Proton Mail

[Outbound mail driver and deployment](docs/PROTON-MAIL.md) adds a local composer
and loopback SMTP adapter for scripts and Mogwai. Free-account automated
sending requires a separately validated third-party bridge. The preferred
private deployment is rigler.org, accessed from Android and Chromebook by SSH.

## Share to Chisel

[Install the Mogwai share widget](https://johnrigler.github.io/mogwai/app/)
in Chrome on Android or ChromeOS. Share a YouTube URL to **Mogwai** to review
metadata fetched through rigler.org, the OP_RETURN bytes and the TX Portal
media record, then open Chisel's Send screen with the URL already filled.
User-controlled cookies and an exportable SHA-256 history detect changes on
return visits; changed baselines require explicit acceptance.
The [small static app and device test](app/README.md) use the same receiver
on both platforms. A custom Chisel URL can point to a hosted, local or IPFS
copy with the handoff support. FileProxy supplies metadata; URL handoff also
works when that service is unavailable.

## Suggestions

[Browser discussions and Bluesky](docs/BROWSER-AND-BLUESKY-SUGGESTIONS.md)
records two proposals: a subscribed discussion overlay for YouTube, Bluesky
and other sites, plus Bluesky / AT Protocol reading, publishing and portable
discussion records. These are suggestions, not implemented features.

## Private API configuration examples

[Copyable host configuration examples](config-examples/README.md) include ledger
providers, Pinata and FileProxy. Run `bash ~/mogwai/config-examples/install.sh`
after pulling `main` to populate missing files under `~/.config/` without
overwriting existing settings. Keep credentials outside Git. Mogwai has
read-only Polygon adapters for an Etherscan V2 API key or a JSON-RPC provider.
The [Polygon read test](docs/POLYGON-READ-TEST.md) documents the
verified read-only dRPC status connection using private `drpc.json`,
transaction/receipt inspection, and optional Etherscan V2 reads.

## Host-local ledger providers

[Ledger provider configuration](docs/LEDGER-PROVIDERS.md) describes a private
`~/.config/mogwai/ledgers.json` outside Git, with API key references and
separate read/broadcast endpoints for Polygon, Digibyte and other chains.
`tools/evm_read.py` performs read-only Polygon JSON-RPC queries with chain
ID checking; signing and broadcasting remain disabled. No browser route
exposes these credentials.

## FileProxy and SB Shell

These commands use the local compatibility copy. For the server, follow the [standalone FileProxy project](https://github.com/johnrigler/fileProxy) and the [dispatch notes](docs/DISPATCH.md).

```bash
git -C "$HOME/mogwai" pull --ff-only
source "$HOME/mogwai/fileProxy/shell/fp.sh"
fp roots
```

Run the optional FileProxy HTTP service with `fp serve --local`.
To browse an existing archive with SB Shell:

```bash
cd "$HOME/daisy_2026"
php -S 127.0.0.1:39692 -t . "$HOME/mogwai/sbshell/cruff/index.php"
```

See [setup, migration and import provenance](docs/CONSOLIDATION.md).
The existing local FileProxy root config is reused. Archive data and SQLite
catalogs stay in their own roots.

## New annual repositories

```bash
source "$HOME/mogwai/templates/daisy-year/m.daisy.new"
m.daisy.new 2027 "$HOME"
```

[The annual starter](templates/daisy-year/) creates a clean local
`daisy_2027` tree with valid ISO `WWD/` directories and tool instructions.
It refuses existing destinations. GitHub repository creation and publication
are explicit subsequent steps. It is an inspectable Bash function with a
content-derived Shoctal snapshot; the created archive remains ordinary files.

## GitHub toward IPFS

Work in the active annual repo, catalog the actual bytes, and publish sources
and SQLite deliberately. SB Shell supplies local assembly and static browser
publication. Later archival editions can retain the selected records and
their required code/assets for pinning and retrieval.
[Automatic IPFS handoff and combined archive lookup remain planned](fileProxy/docs/ANNUAL-IPFS-ARCHIVE.md).

## Shared home configuration

[Signing identities](signatures/) inspects original PDF signatures without
Adobe, records independently checked certificate fingerprints in the home
database, exports public certificate records for GitHub/IPFS, and signs PDF
copies using an existing local signing identity. Open **Signing identities**
from the local directory viewer's hamburger menu after installing its Python
dependencies. Published certificates and locally verified identities are
reported separately.

[People and correspondence](profiles/) adds a local GUI for John and Shannon's
saved identity fields and NCS letter defaults. Open it from the directory
viewer's hamburger menu. It uses `~/catalog.sqlite3`, outside the checkouts.
The JSON example below remains shared project configuration, not a place for
birth dates or SSNs.

Copy [config.example.json](config.example.json) to `~/config.json` for shared
names, repository locations and local FileProxy settings. See
[Home config](HOME-CONFIG.md). The example uses the bundled FileProxy copy and SB Shell. It does not update a separate FileProxy checkout.
Your sourced `d.pull` can update Mogwai and the other configured Git roots.
The [earlier pull snapshot](tools/home-config/) remains available.

## Recast

[Recast](tools/recast/) is a static HTML tool for video layouts, timed panels
and an FFmpeg render package. [Open the hosted copy](https://johnrigler.github.io/chisel/tools/recast/).
Chosen source video stays on the device.

## CTP500 printer

[Receipts and folded letters](tools/ctp500-folded-letter/) builds receipts
or sideways four-page strips. Printer work is currently on hold.

## PHP release build

[PHP under tools](tools/php/) records the `php-8.5.12.tar.gz` Chromebook build
workflow: verify the release archive, capture the real `d.script` session, install
into a versioned home prefix, and read the directory through SB Shell.
The local build and installation remain pending; no PHP source fork is required.

## GitHub administration

[Local GitHub console](docs/GITHUB-ADMIN.md): inspect and apply Chisel archive settings; create from public templates. Install with the config installer and launch `~/.local/bin/mogwai-github`.
