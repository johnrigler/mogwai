# Watch: an audience can answer a scene

A film can invite people to find one another without telling them what
to think or what to do. The filmmaker does not have to write the reply.
Mogwai should give the audience a way to act together, even if their
response is one the author didn't anticipate.

## First slice: one scene, one shared draft

In [Watch](https://johnrigler.github.io/mogwai/app/#watch), load a YouTube
video. Select **Scene** to capture the actual player ID and whole second.
The video can continue playing. The invitation stays at that moment even
if playback moves on, goes full screen or switches to Float.

1. Scan the scene code with a phone. Write a reaction in your own words
   (or a question or an offer to help). **Show reply QR** puts the words
   in a code anyone nearby can read. An invitation contains no reply.
2. On the watching device choose **Scan reply** or paste the reply link.
   Review the words before adding them. No account or remote pairing is
   needed. The return code cannot operate the player or write to a wallet.
3. Check the bundle. Remove individual items or download the JSON. It
   lives in memory, not in the inbox, Daisy or a server. Reloading loses
   it. Opening a new scene starts a new draft; export before switching.
4. The compact text is a timed YouTube URL, followed by one response per
   line. For a bundle that fits Mogwai's current 80 UTF-8 byte handoff,
   **Open Chisel draft** opens a separate tab for review. The draft is
   unsigned. It is not a payment, a broadcast or a transaction receipt.

The two QR directions are deliberate: a scene link is a locator, not a
session credential. A reply link is user-supplied text, not proof of who
sent it. A scene is a timestamp, not an immutable copy of a video. No
automatic publication, discovery, sentiment analysis or ranking.

## Longer-term goals, not current features

- **Paired Watch:** offer the same scene on the controller as soon as the
  host marks it. Send the reply directly over a negotiated channel, with
  an acknowledgement, no replay after sleep and no extra QR step. The
  current rigler.org playback bridge exchanges commands, not free text.
  A scene need not be scripted by the filmmaker. A separately supplied
  timestamp list can invite participation in an existing video.
- **User-selected matching:** connect people who chose to express a
  similar response, not people the software inferred felt alike. The user
  chooses the rule and the sources, can inspect why a match appeared, and
  can change or turn off the rule. Possible rules: same words, a chosen
  vocabulary, or a personal comparison function. No default recommender,
  inferred profile, popularity score or automatic contact. Let each party
  decide whether to open a conversation. A shared scene alone is not consent.
- **A screening as a ledger record:** use a stable scene reference, a
  separate screening ID, and an ordered list of explicitly approved
  contributions. Keep authorship, consent and the person paying the fee
  distinct. A future Chisel reader should show the exact inputs before
  signing, handle chain-specific limits, and report the actual chain,
  transaction ID and confirmation status. A short bundle might fit a
  single transaction. Larger ones need an explicit choice between linked
  records and an external object with an on-chain reference; a hash alone
  cannot recover the words. No automatic splitting or spending.
- **Return to the scene:** a confirmed bundle can have its own Chisel QR.
  A different audience can read it, respond with a new bundle or choose
  another index. The service that supplied the first invitation should not
  be the only service able to find the replies.
