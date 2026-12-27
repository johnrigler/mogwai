# Paired Watch and Lantern

Use Connect on both enrolled devices. Open Lantern from Mogwai on the display
and choose a game. The controller appears on the other device when it is on
Home, Communication or Watch. The display owns the game; its session ID,
identity and save files do not travel through the relay. Save opens the
display's save dialog, and Load needs a local click to select a file. If
confirmation is lost, check the display before pressing again.

Both clients and the relay must support the ordered data channel protocol
`mogwai-controls-v1`. It uses the existing authenticated cue connection, not
a second device pairing. Older clients retain YouTube selection. A controller
can send one game command at a time, scoped to the current pairing and game.
The relay clears the command on acknowledgement, expiry or a new pairing.

## Watch modules

Paste a public HTTPS URL or YouTube ID in Watch. Use Watch here or Load on
Chromebook. A direct video plays in the browser if its format is supported;
other links open on the display with the service's own controls. A service
page is not a controllable video. Never send credentials or private URL
tokens; a pending URL passes through the owner-only relay. Browser autoplay
rules may require the first play on the display. Scene links and floating
windows currently require YouTube.

Under Watch → Video modules, import an editable JSON file on the display.
No repository change or provider approval is needed. Modules are local to
the current browser profile. The newest matching host and path prefix wins.
YouTube IDs retain the built-in adapter. To play a direct source without a
file extension, edit [the sample](../app/watch-module-example.json). Use
`"kind":"page"` for a service link instead.

A compatible external player can accept Play and Pause via postMessage.
For example, this fictional provider accepts a single ID after /watch/:

```json
{
  "schema": "mogwai.watch.module.v1",
  "name": "Example player",
  "host": "stream.example.org",
  "prefix": "/watch/",
  "kind": "embed",
  "player": "https://player.example.org/embed/{id}",
  "play": {"action":"play"},
  "pause": {"action":"pause"},
  "field": "state",
  "events": {"ready":"ready","playing":"playing","paused":"paused","ended":"ended"}
}
```

The player must allow framing and send an object with the configured state
field back to its parent. Only the matching window and origin can report
state. Use a trusted provider; the player loads on the display in a
sandboxed iframe. The module itself is data, not a script. The iframe does
not receive Mogwai's keys or signed pairing messages.
