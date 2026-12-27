# Mogwai share receiver

## Installation and local control

Install from <https://johnrigler.github.io/mogwai/app/>. The Termux /
rigler.org tile opens a separate loopback origin on port 1132. Run the
controller from the local checkout as described in [Termux](../termux/README.md).
Pages cannot launch Termux, handle SSH keys, or execute shell commands.
The local page owns login, status and service actions; the hosted app
neither receives credentials nor fetches the controller API.

## Home and targets

Opening Mogwai normally shows the launcher. Fresh system shares first enter
the persistent **Mogwai inbox**, including original title, text, URL and
additional fields. YouTube and ordinary web links stay in Mogwai, as do
unrecognized and long text items. Only an explicit `chisel-shared-record-v1`
record, a note explicitly prefixed with `#chisel `, or a transaction-specific link to the canonical/configured Chisel
Portal automatically opens Chisel after the original receipt is stored.
Portal links use recognized record coordinates and a verified-form matching canonical archive path, not arbitrary supplied data URLs. The handoff never signs or broadcasts. Back returns to
a clean launcher without redispatching. Restored drafts and manual pastes
do not automatically navigate. No external tool can register a default
action. The optional share console remains a separate diagnostic log.

### Watch a shared video

For a YouTube share, **Watch here** opens the embedded player on this device.
**Load on Chromebook** sends the video ID to the connected viewer. Both use
the same **Watch** screen as the Home tile. On the Chromebook, open Watch,
load a video, enable phone control and connect both devices. The phone's
**Play** button is separate from loading. If a connection is not ready, the
URL stays in the field; tap **Load on Chromebook** again when enabled.
The local player retains a normalized start time; the remote request sends
only the video ID. Neither choice sends the receipt to Daisy or Chisel.

With a local player loaded, Watch puts the video beside the controls in
landscape windows at least 700 CSS pixels wide. Resizing and exiting full
screen keep the same player. The phone controller stays single-column.

On the Chromebook, select **Float** below the video to open a movable,
resizable video-only window. Chrome uses document picture-in-picture when
available; other desktop browsers can open a regular popup instead. Keep
Watch open. YouTube loads a second player in the window, so the switch
can buffer or require pressing Play. Mogwai passes the current position,
volume and play/pause state to the new player. Close the window or select
**Return to Watch** to switch back. If both windows are hidden, playback
pauses and phone control waits for a fresh connection as before.

The inbox is on the current browser origin under `mogwai.share-inbox.v1`,
not in cookies or a remote account. Select a saved item to inspect its exact
JSON, open it for review, export the inbox, or remove the selected item.
**Save in Mogwai** retains manually pasted or edited text without invoking
Chisel. Browser storage can be unavailable or full; no previous receipts are
silently evicted, and automatic forwarding is skipped if storing a share
fails. The current receipt remains available to copy. The existing receiver's
70,000-byte transport limit and unexpected-file metadata-only behavior still
apply; this is not a binary file upload service.

**Write to Daisy** writes the explicitly selected receipt as inert JSON under
its UTC ISO-week in the private annual checkout, e.g.
`daisy_2026/52/mogwai/inbox/share-<timestamp>-<id>.json`. Select your current
annual directory through the browser file picker where supported, or use an
authenticated FileProxy target advertising `capabilities.mogwaiShareInbox`.
That write-only endpoint queues an immutable receipt for the existing rigler.org
dispatcher; the UI distinguishes queued from a confirmed GitHub commit. The
2026 private annual Daisy checkout is the supported server destination for this
release; other years may still be saved locally. A loopback-only legacy
`/v1/put` fallback writes a registered local Daisy root for manual sync. Never
register private Daisy on a publicly readable service. The dedicated Mogwai share
token is accepted only by the private inbox; an existing operator write token
also works for a one-time write. Use a password manager if desired. The token
input clears after each attempt. On a trusted device, the user may explicitly
remember the dedicated share token after a confirmed private queue write.
Mogwai stores it separately from inbox receipts in browser-origin storage, not
a password vault; other pages on the same origin can read it. It is reused only
for the exact HTTPS FileProxy base and advertised private inbox, never for a
legacy local write or a changed server. Forgetting or unchecking removes the
saved token, and the token is not included in receipt data, inbox exports or
health checks. Existing receipts are never overwritten and failed writes leave
the original item in Mogwai.

The launcher groups Chisel (using the saved Chisel address), Recorder, Image
Factory and Lantern. The homepage link returns to the Mogwai launcher.
Mogwai checks the selected profile's Lantern `/health` on Home and when
Check servers is selected. The menu's Ping row checks FileProxy `/ping`
every 30 seconds while the page is visible. Tap it for an immediate check.
The number is the HTTPS request and JSON response time, not ICMP, SSH or
WebRTC. A short-lived per-tab result carries across screens. A hidden page
pauses polling, then refreshes an expired result on return. No background
service, token or response payload is used. The Lantern tile opens the
adventure picker directly, with the active profile's game server if configured.
The check is informational; it never blocks access to the picker or local saves.
Without a Lantern endpoint the public client uses its own server settings.
A reachable API does not prove that game files or Frotz are installed.

Home and tool choices are full visual banners with fixed local palettes and
CSS-only artwork. The responsive grid stacks on narrow screens and expands
in wide landscape views; direct-launch cards are whole-card links, while
multi-action services retain separate labeled links. Custom home projects
receive a local palette without fetching artwork or tracking assets.

The Home launcher also includes **Orthoverse**, a link to the official
<https://orthoverse.land/play/> game in a new top-level browser tab. The
tile shows Mogwai's current verified public Chisel identity, using the same
origin-bound session as the Identity panel. Nothing about that identity is
sent in the launch URL: Orthoverse has its own origin, its own account/wallet
approval, and its own Ethereum land checks. Open in a browser that supports
your wallet (for example MetaMask), select the corresponding account if you
want to use the same identity, and authorize only the game's own request.
Account/password and guest play are also separate options offered by the
game. Opening the tile does not connect a wallet, sign or spend.
On 24 December 2026 the official play endpoint returned HTTP 200 with
`X-Frame-Options: DENY`, so this launcher uses top-level navigation rather
than framing it. Embedded wallet support and third-party single sign-on are
not implemented. The game's 2022 public [architecture description](https://kf106.medium.com/decentralized-identity-and-access-management-with-ethereum-4dffbc752283)
described signed login challenges; this launcher does not assume that API
is unchanged.

Mogwai targets stores up to 30 named profiles locally, each with independent
optional FileProxy and Lantern base URLs. The default is Rigler.org. To add
localhost, enter a different profile name, e.g. Local Termux, and use
`http://127.0.0.1:7788/` for Lantern and, if applicable,
`http://127.0.0.1:7799/` for FileProxy, then Add profile.
Select a saved profile to switch services. Chisel address is a separate
frontend setting. The selected FileProxy receives only the video URL on a
YouTube metadata lookup; no automatic failover is performed.
Targets can be inspected/exported/imported as JSON or reset. Local HTTP is
limited to loopback; remote endpoints must use HTTPS. Browser local-network
permissions and CORS can still prevent access; status is not a proof of
server identity or availability from other devices.

## Daisy 2026 (no PHP)

The launcher links to the private archive on the established local port
39692. On the machine with the archive checkout, run:

```bash
git -C ~/mogwai pull
git -C ~/daisy_2026 pull
python3 ~/mogwai/tools/daisy_browser.py ~/daisy_2026
```

Open http://127.0.0.1:39692/ or choose **Daisy 2026 → Browse local archive**.
Stop any existing listener on that port first; the new server will not
terminate another process. Directory navigation and numbered HTML records
work without PHP. This is a read-only, loopback-only browser; it does not
modify Daisy, execute archive scripts, fetch GitHub, publish IPFS content,
or cache private records in the Mogwai PWA. Hidden files and symlinks are
excluded. It does not yet reproduce all legacy SB Shell features.

The **Open private GitHub repository** link works on devices without a
local checkout after signing in with repository access; GitHub displays
source rather than rendered HTML. A remote rendered viewer requires a
separate authenticated private connection, not a public web root.
Loopback on a phone means the phone, not the Chromebook or rigler.org.
Do not expose this server publicly or reverse proxy it without a separate
authentication and security review.

## Bundled tools

Open **Tools → Image Factory** from the installed Mogwai app, or use the direct launcher link. The standalone Dark Star Z factory lives in `app/tools/image-factory/index.html`, has no dependencies or ledger access, and supports local PNG and GIF downloads. The Mogwai service worker caches it during installation/update. Other bundled static tools can follow the same directory pattern and get a launcher entry and shell cache entry. Generated images and exported parameter JSON are downloaded to the device; they are not automatically uploaded or cataloged by FileProxy. Browser storage and installed-app behavior still require a device test.

**Media Notes** is a separate Mogwai tool at `app/tools/media-notes/`.
Paste a YouTube link or use `?v=<video-id>` to load the official embedded
player. The controls read the current playback offset without pausing;
mark a start and tap a reaction at the end for a passage. The current UTC
ISO week is selected for new reactions, and earlier saved weeks can be
reviewed. Draft lines use `Y:id:start::!` for an instant and
`Y:id:start:stop:!` for a range, with `+`, `?`, `!` as local reaction
symbols; whole-video references are `Y:id`. This is a proposed Fiona
source notation rather than a finalized Bitcoin wire format.

The pairing status distinguishes the public signaling invitation, local
approval, open WebRTC data channel, and bidirectional hello/ack. Until
both ends confirm, Dialogue and remote reactions remain disabled.
A stale invitation or channel that does not open times out with a
specific message. Try the same Wi-Fi if the direct route fails; the
app does not add a relay server or store network candidates.

### QR scanning and temporary pairing diagnostics

Use **Scan QR** on the launcher or Media Notes, including the installed PWA.
A QR invite opens the phone controller and starts pairing without another
Connect tap. The host must still accept the incoming device. Ordinary HTTPS
links open directly in the browser/app window; plain text is copyable, HTTP
links require confirmation, and credential/custom-scheme links are blocked.
Some websites disallow iframe embedding, so this is URL navigation, not a
universal iframe browser. Camera access requires a secure context and user
permission. Chromium's native QR detector is preferred; the bundled
jsQR 1.4.0 decoder handles browsers without native support. Images are decoded
locally, with no external decoder request. The upstream Apache-2.0 license is
in `app/vendor/jsQR.LICENSE.txt` (source blob `99ea9df26907009e5553233ffe03c529c1521739`).
The image picker is also available if camera access fails.

During the pairing experiment, **FileProxy diagnostics** is enabled by
default on Media Notes, with a per-tab opt-out. Each pairing attempt expires
after 30 minutes; use the checkbox to stop uploads and reconnect to start a
new trace. The selected FileProxy profile receives bounded JSON snapshots via
its existing `POST /save` route at
`data/mogwai-debug/webrtc/<SHA256 trace>/<role>-<random run>.json` when FileProxy
uses its own data folder (as currently on rigler.org). For a separate data root,
use the `data-root:mogwai-debug/webrtc/` path namespace; `/ping` selects the
correct path without logging filesystem paths.
The SHA-256 trace is derived from the host's random pairing ID so both ends
have the same correlation ID without exposing the invitation itself.
Snapshots have at most 160 events and are overwritten by their own run,
not appended to Chisel's permanent journal. The device records message types
(no contents), protocol/ICE states, failure categories and UTC timestamps;
it never records candidate IPs, SDP, browser credentials, or raw QR data.
Each snapshot's role, random run, and sequence numbers distinguish peers.
**Download local trace** works if FileProxy is unreachable. The UI reports an
actual successful save response, not just an attempted upload. The FileProxy
filesystem owner may read and delete these temporary diagnostic files; do not
publish them to GitHub or IPFS. No new server endpoint or automatic retention
job is needed; remove the directory after testing. The selected service must permit the existing ping/save routes and browser CORS.

On short landscape screens the active host player automatically uses
the viewport height, with a compact side rail for reactions. Hide the
reaction controls to gain a little width; Options returns to the normal
screen including pairing and the weekly draft. Rotation and these
controls do not reload or pause the video. YouTube's own controls remain
uncovered; the remote phone-controller layout is unchanged.

Entries persist on the current browser, with explicit copy, download,
undo and clear. Import inert Fiona function snapshots without executing
them. On supported browsers a Chromebook user can select their local
Daisy weekly file and explicitly save append-only entries to it; the
tool checks its ISO week, re-reads it before save, preserves its existing
text/comments, and deduplicates entries. It never commits to GitHub,
sends private data to FileProxy, signs or broadcasts. Embeds can be
disabled by YouTube; an external link remains available, but timestamp
buttons require the embedded player. System-share defaults now retain ordinary media in Mogwai.

For manual review, **Save in Mogwai**, **Send to Daisy** and **Send to Chisel**
are distinct actions. The received original and prepared link stay local until
an explicit handoff. Metadata details, TX portal JSON, original fields and
connection settings are under **Advanced connection settings**. Sending to
Chisel opens its prepared record; signing and broadcasting still happen there.

**Send to Daisy** first retains the current original locally. After the
private rigler.org queue accepts the exact receipt, Mogwai shows **Queued**
rather than claiming a GitHub save. A short, bounded series of authenticated
status checks (or **Check Daisy status**) can report retrying, blocked or
published. Only a validated publication result with the exact archive path
and immutable commit enables **Open saved Daisy record**. The receipt's
confirmation digest and status are stored separately from the original. An
older receipt without a retained proof can be explicitly resubmitted as the
same saved original; Mogwai never does that automatically. This path uses
HTTPS with the existing dedicated share token, not local Termux. A configured
local folder or local operator write remains in Advanced and is not a
GitHub commit.

Mogwai now limits outgoing OP_RETURN text to 80 UTF-8 bytes. Oversized content
stays visible for editing and cannot open Chisel. Metadata stays separate
from the on-chain byte budget. The default Chisel link loads 2.8.14 for closed
row metadata/thumbnails and a large picture first when expanded. Earlier saved
defaults are migrated; custom Chisel hosts are retained.

## Metadata and TX Portal preview

Fresh or previously saved YouTube shares remain local and do not automatically request metadata.
Use **Retry metadata lookup** in Metadata details for a preview. For manually
pasted or explicitly reviewed YouTube drafts, the URL fills OP_RETURN when **Send to Chisel** is selected. The handoff also carries the reviewed
Portal summary, media cards and retrieved metadata to Chisel 2.8.14's expanded
record preview above **SEND**. Before that handoff, the app calls
`https://rigler.org/fileproxy/youtube-metadata?url=...` with only the normalized
video URL, retaining a supplied start time. Original receipt fields and plain
text are not uploaded. The thumbnail loads from YouTube's image host.

The page shows the title, channel, thumbnail, video ID, retrieval time and
whether the lookup used FileProxy's six-hour cache. **Retry metadata lookup**
requests `refresh=1` to fetch from YouTube again. An unavailable service shows
its failure; the URL remains usable and no fetched metadata is fabricated.

**TX portal records** displays the exact ASCII payload, UTF-8 byte count and
hex, alongside `summary.opReturnText`, `opReturnUrls`, `primaryUrl` and
`mediaCards`. These are the Portal media fields derived from the URL and the
same FileProxy card builder used for real transactions. TXID and coin remain
`null` until Chisel prepares/sends a real transaction. Inputs, outputs, fees,
block details and the complete transaction are Chisel's responsibility.
Metadata does not enlarge the on-chain payload. Copying the preview creates
no transaction and does not invoke a server write route.

FileProxy must be updated and its existing process restarted on rigler.org.
Its `/ping` advertises `capabilities.youtubeMetadata` once the new code is
running. This change does not deploy or restart that private server.

## Your Mogwai data

**Your Mogwai data** exposes the remembered checks as JSON, with **Remember
data checks**, export, import and erase controls. Remembering is enabled by
default. The first successful lookup establishes a baseline. Future lookups
compare the OP_RETURN URL, display metadata and Portal media-card fields
using SHA-256 over JSON with recursively sorted object keys. `fetchedAt` and
cache flags are excluded because they describe retrieval rather than content.
The schema tag is `mogwai-youtube-check-v1`.

A match means **unchanged relative to this device's saved baseline**. It does
not authenticate YouTube, rigler.org, the first response, the browser or the
ledger. A changed response shows both hashes and retains the saved value until
**Accept changed data** is selected. Ordinary provider edits can cause changes.
No hashes, cookies or baselines are added to OP_RETURN or sent to rigler.org.

`app/user-data.js` is the reusable vanilla-JavaScript store. It holds at most
100 entries under `mogwai.user-data.v1` in localStorage. Entries contain only
the SHA-256 subject, SHA-256 data hash and saved time. `mogwai_data_check` is a
first-party cookie containing the most recent accepted subject/hash/time;
it provides a single-entry fallback when localStorage is unavailable. The
remembering preference has its own `mogwai_data_preference` cookie and
`mogwai.user-data.enabled.v1` storage key so an opt-out can survive a return
visit. Cookies last 180 days, are scoped to the app directory, use
`SameSite=Strict`, and use `Secure` on HTTPS. They are not authentication data.

Disabling remembering erases the hash index and check cookie while retaining
the preference. **Forget this check** removes one baseline; **Erase saved
checks** removes all baselines without changing other Mogwai settings or
the share console. The current page does not immediately recreate an erased
baseline. A later successful lookup can establish a new one. When both storage
mechanisms are blocked, checks work in memory and the UI reports that limit.

Exports contain hashes and saved times, with no video titles, raw URLs,
receipt content or private keys. Import merges validated entries, refuses
conflicting existing hashes and strips unknown entry fields. Browser origins
and app-directory cookie scopes are separate; export/import moves checks
between GitHub Pages, IPFS hosts and devices. Hashing does not encrypt data.

## Share console

Open **☰ Tools → Share console** to dump incoming shares immediately. This
includes original `title`, `text`, `url`, unknown fields, unexpected file
metadata, and receiver errors. **Send to Chisel** performs the handoff when selected.

The toggle is remembered in browser settings. The last 20 receipts, bounded
to 200,000 UTF-8 bytes, are held in this window's session storage so shares
that navigate/reload the app do not erase the console. New fragment shares
are also processed while the same page remains open. These receipts are not
uploaded. **Clear console** erases its log; **Clear received data** also
erases it; turning the console off erases its history. YouTube shares stay in Mogwai until you choose an action. Copying the console requires its own button.
Updating retains the log without appending the restored receipt a second time.

If browser storage is blocked, the toggle and log work for the current page
only. Cross-window history is not aggregated. The standard share fields still
cannot identify which app sent a share.

An installed receiver for shared **text and web links**. YouTube links, other links and plain text stay in Mogwai for review. Unrecognized shares show the fields
received rather than disappearing into a URL error. This remains a small,
vanilla-JavaScript web app with no build or package dependencies.

## The next device test

1. Open <https://johnrigler.github.io/mogwai/app/> online and reload until
   the current share receiver version appears at the top.
2. Choose **Open system share test**. This calls the device's system share API
   with a short plain-text message, independently of YouTube.
3. Choose **Mogwai**, if the system lists it. The receiving window should show
   **What Mogwai received**, **Plain text**, and the test message.
4. Share a YouTube video. Chisel should open directly with the video draft.
   Press Back to return to Mogwai without another dispatch. Paste the URL
   manually to test metadata, TX preview and saved SHA-256 checks.

The sending side cannot verify which destination received a share. The receipt
is the useful check. If this browser cannot open system sharing from a page,
the button reports that limitation; receiving shares from another app may still
work. YouTube's social-network panel has its own list and need not open the
system chooser.

On phones the version and Menu stay at the top. Tap the bar or swipe down
on it to open the controls. Swipe up, tap outside or press Escape to close.
Home initially shows the controls and collapses them as you scroll. Tool
pages link to the Home updater in a separate tab so opening it does not
reload the tool. The dedicated Recorder and direct-peer scanners remain
separate from the general Scan code button.

**Update app** on Home checks the service-worker
registration, requests a fresh page with a unique update URL, and restores the
current receipt and prepared text through a temporary fragment. An update does
not automatically hand a restored YouTube link to Chisel. The version label is
plain text, not a home or update link. If the original local server no longer
answers, the current app offers a separate hosted install link and leaves the
local draft open. It does not transfer receipts, drafts, or settings between
origins. Older localhost installs that cannot receive this update can open the
hosted page directly and install it separately.

**Install Mogwai** is in the same menu. When Chrome supplies an installation
prompt, the button opens it; otherwise it opens installation instructions.
Chrome may stop offering a prompt once the app is installed. Installation and
updating are separate actions.

## Install and test on a device

1. In Chrome, open <https://johnrigler.github.io/mogwai/app/>. Install Mogwai
   using the page's install button or Chrome's app-install menu. Wait for
   **Share receiver ready** before trying the share flow.
2. Use an app or page that opens the **system** share menu. YouTube's own
   social-network panel is not evidence that the system chooser was opened.
3. Choose **Mogwai**. A YouTube link opens Chisel immediately; other links
   and notes remain for explicit review and handoff.
4. Confirm the visible URL matches the chosen video. Normal funding, review,
   signing and sending remain in Chisel.

Run this check independently on Android and ChromeOS. Browser-side checks
cannot establish that an app is installed or present in a particular device's
system share menu. A home-screen bookmark alone may not register a share
target. If it is missing, confirm the PWA was installed using Chrome.

The manual text field exercises the same URL conversion and Chisel handoff.
**Chisel address** can select a local or IPFS-hosted copy. That copy needs
Chisel 2.8.10 or later for paragraph text. The default is the public Chisel GitHub Pages app.
Use Chisel 2.8.12 or later for the full picture and metadata preview. Older
copies still import the OP_RETURN text. No local FileProxy, Crostini, or
Termux process is required for the URL handoff.
The metadata lookup uses the FileProxy service on rigler.org.

The default hosted Chisel link includes a version marker for a fresh compatible
page load. An earlier saved default is migrated; custom hosts are retained.
Paragraphs require Chisel 2.8.10 or later.

## Handoff

The web manifest registers a POST share target for `title`, `text` and `url`.
Its scoped service worker handles the POST and redirects the app with the
shared values in a fragment. Shared POST bodies are not forwarded to a server.
The receiver checks all three fields because Android often puts a URL in
`text`. For a YouTube video it navigates to:

```text
https://johnrigler.github.io/chisel/?mode=send#opreturn=https%3A%2F%2Fyoutu.be%2FjNQXAC9IVRw
```

Chisel consumes `opreturn` through its existing text draft loader, clears
conflicting HEX input, opens Send and focuses the ASCII field. The marker is
removed after consumption. Query-form `?opreturn=...` is also supported for
URL openers. No cross-origin storage or messaging is required.

Version 0.4.3 also supplies a `record` fragment parameter containing JSON:
`{schema:"chisel-shared-record-v1", opReturnText, summary, metadata}`. The
summary is the Portal preview's summary, with a retrieved title when available;
the original share receipt, cookies and saved integrity baselines are excluded.
The record must fit Chisel's 65,536-byte limit. Its metadata is for display;
it does not enlarge OP_RETURN or set transaction outputs, keys or fees.
Chisel consumes both markers and scrolls to the expanded record above Send.
The transport stays browser-only and works with custom static/IPFS hosts.

Plain text can use the same handoff after an explicit button press. Paragraphs,
Unicode, and final newlines are retained. The UTF-8 counter shows bytes used out of 80.
Handoff is blocked above 80 bytes in both the form and URL builder, while the
full receipt remains available. Text and URLs are never truncated to fit.
YouTube normalization happens before counting, retaining the start time.
The original receipt and separate metadata are not counted as OP_RETURN.
Use Chisel 2.8.10 or later to retain
paragraph breaks in its ASCII field. The widget does not truncate text or send
a transaction.

## Received fields

The receipt shows the decoded `title`, `text`, `url` and Bada `share_url` values supplied by the
sender. Legacy nested `fields.share_url` is recognized for the main input without rewriting the original receipt. Unrecognized fields, repeated field values, and any unexpected file
metadata remain visible under `additional_fields`. The manifest advertises
text and links; this change does not register a general file receiver. File
bytes are not read, uploaded, or retained by the receipt.

The standard share fields do not identify the app that sent them. Mogwai does
not guess a sender from a page title or hostname. JSON is rendered as text,
including unrecognized content. The browser retains original receipts in Mogwai’s local inbox even with the console off. With it on, bounded diagnostic receipts also survive navigation in session storage.
Original share receipts are never submitted to a server automatically; an explicit Send to Daisy is required. YouTube lookup results
are cached by FileProxy separately. Clearing the receipt also clears the
prepared content. A previous session link cannot fill an unknown share.

The receiver envelope has a 70,000-byte limit. Oversized URL-fragment inputs
show an explicitly truncated preview; failed POST decoding reports its error.
Copying a receipt is a separate user action. It may contain private content,
so review it before sharing it elsewhere.

Recognized YouTube watch, Shorts, live and embed URLs become
`https://youtu.be/VIDEO_ID`, retaining a valid `t`/`start` time as seconds and
removing tracking and playlist parameters. Other HTTP(S) links are preserved
as web links. Long URLs remain visible and are subject to Chisel's chain
payload checks; nothing is silently truncated.

The service worker caches only this app's shell under `app/`; it does not
cache Chisel or operate its transaction controls. Installability and system
sharing require a secure HTTPS origin (or localhost where supported).
Chisel's own availability determines whether the final page can open offline.

## Checks

```bash
node --check app/core.js
node --check app/user-data.js
node --check app/app.js
node --check app/sw.js
node --test tests/mogwai-share.test.cjs tests/mogwai-user-data.test.cjs
```

Keep the app files and icons together when serving on another static host
or HTTPS IPFS gateway. Its manifest, worker scope and assets use relative URLs.

### Home launcher

Opening the app shows project links from John Rigler’s GitHub Pages home.
Share-sheet launches still put the received-item panel first, and the local
built-in services and imported project links share one Home launcher; exact duplicates are omitted. Local Termux, dashboard and administration links are under **Remote Services → Local**, while Email has its own Remote/Local/Native modes. Chisel opens at its own app URL;
Mogwai does not install Chisel or transfer any wallet state.

**Change home page** stores an HTTPS URL on this device. To mirror another
home’s tiles, put the desired links inside an element marked
`data-mogwai-apps`. A different origin must allow the browser to read the
page with CORS. If it doesn’t, the home page is still a clickable link.
**Reset home** removes the saved URL. Mogwai uses only the link text and
HTTPS destinations. It does not embed the home page or run its scripts.

### Media Notes: player and phone controller

Open **WebRTC & Media Notes** from Home; use Connect devices for pairing and dialogue, or Watch & react for media. The earlier Cue System example is linked inside the WebRTC panel, not as a separate Home project. On the Chromebook, load the YouTube video, then select
**Pair phone · show QR**. Scan the QR with the phone camera, open the same
Media Notes page, tap **Connect**, and accept the incoming device on the
Chromebook. The controller shows a recent playback position. Use Like,
Question or Understood without pausing the player. Mark the start of a
passage on the phone, then react at its end. The optional Dialogue drawer
sends short text in either direction. Disconnect ends the session.

The player determines the actual video ID and integer-second position when
it receives a reaction; the phone does not send its own clock as evidence.
Every reaction enters the same local UTC-week Fiona draft and follows the
existing export / explicit Daisy merge and save process. Receipts distinguish
browser persistence from session-only storage failures. No keys, wallet
authority, file writes on the phone, or publication are granted by pairing.
Timestamps are approximate to network latency, and this does not control a
separate native YouTube tab. The embedded video must permit playback.

The WebRTC data-channel driver adapts the existing Peer-to-Peer Cue System
experiment. A QR encodes a random per-session Mogwai link in its fragment;
it does not authenticate a person. The Chromebook explicitly accepts the
incoming connection. PeerJS 1.5.0 loads only on request and uses the external
public signaling service and default ICE configuration, not FileProxy.
Networks that prevent a direct connection may require a separately configured
relay. The player remains usable independently when signaling is unavailable.
The QR library is the existing vendored MIT qrcodejs copy. No dialogue is
persisted or sent to Daisy; only explicit media notes enter the local draft.

### Recorder self-view

The Recorder's optional face camera displays a mirrored floating self-view in the Recorder page. Drag its title bar with a finger or mouse; dragging to the right edge docks it in a compact tab. Use **Dock / Expand**, **Reset position**, or **Show self-view** to restore it. Where the browser exposes native video picture-in-picture, choose **Float across tabs** before switching tabs; permission and background camera support depend on the device/browser. Mogwai never requests an extra face stream for the preview. The screen recording remains the browser's selected screen/tab stream and the optional face recording remains a separate downloaded WebM. The preview is not composited into the screen file (though a screen capture of the view can naturally include what is visible). No preview or recording is uploaded automatically.

The face preview is muted in both in-page and native PiP modes. Captured display and microphone audio feed only the recording mixer (never the device's speakers). Stop releases the display, camera, microphone and mixed audio tracks and closes the audio context immediately, including during final video assembly. Audio already playing in another tab or app is controlled by that source, not Recorder.

### Watch: scene replies

Use **Scene** in Watch to exchange timestamped reactions by QR and review
a local bundle. This is separate from Media Notes and its weekly Fiona
storage. See [Watch scenes](../docs/WATCH-SCENES.md) for the steps,
the Chisel draft boundary and the future user-selected matching design.
