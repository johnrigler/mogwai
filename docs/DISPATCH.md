# Mogwai Dispatch: reusable execution infrastructure

## Where to start

**Live on rigler.org:** one cron job calls [Chisel’s debug/dispatch.sh](https://github.com/johnrigler/chisel/blob/main/debug/dispatch.sh). It checks for approved jobs, runs them when idle and publishes results under Chisel’s `debug/`. Read [Chisel operations](https://github.com/johnrigler/chisel/blob/main/docs/OPERATIONS.md) and use `c.dispatch.status` for a current host check. A Git push is a request, not proof of execution. Mogwai’s `tools/publish-files.sh` publishes inventories; it does not run service releases.

**Verified example, 2026-12-27:** Chisel Dispatch [staged Mogwai’s WebRTC v12 helper](https://github.com/johnrigler/chisel/blob/main/debug/mogwai-webrtc-heartbeat-stage-v12.ts), then [rolled out FileProxy 1.0.60](https://github.com/johnrigler/chisel/blob/main/debug/fileproxy-release-1-0-60-v1.ts). The latter report confirms the local and public versions. These are historical results, not a live status check.

**Target:** Mogwai owns dispatch. Its generic runtime is not deployed. Chisel should not be required to deploy a non-ledger service.

## Ownership

Mogwai owns the reusable dispatch engine, job protocol, configuration schema, scheduling, synchronization, execution lifecycle, locking, transcript/result publication, and operator tooling. Chisel is the first solution profile (an instance of Mogwai Dispatch), not the owner of the generic engine. Other solutions must be able to use Mogwai without installing Chisel. Each solution owns its domain-specific job implementations, repository group, validation rules and data; the Mogwai engine must not depend on ledger semantics, Chisel paths or FileProxy.

A solution can span multiple repositories. For Chisel these currently include Chisel core, FileProxy and annual archives; the profile describes roles and relationships rather than assuming every repository is writable. Private machine paths, credentials, authorization and enabled profiles stay in local configuration outside Git. Public example profiles and protocol documentation belong here.

**Chisel** owns crypto data: ledger reads, transaction construction, decoding, indexing and archive jobs. A Chisel job may use FileProxy without owning its deployment.

**FileProxy** owns file access, catalogs and service-specific checks. The [standalone repo](https://github.com/johnrigler/fileProxy) is the release source. Mogwai can manage its installation and releases now without merging the code. If FileProxy later moves into Mogwai, keep the same service boundary and verify the CLI, API, local data and rollback path before retiring a copy.

## Intended contract

- A versioned declarative request contains a unique job ID, solution, registered task, validated arguments and explicit mode. No arbitrary shell strings, remote eval or implicit write authorization. The registered handler defines Bash/Python/Node execution, timeout, resource locks and allowed outputs.
- Track requested, accepted, running, succeeded/failed, and publication-pending independently. Record source revision, timestamps, exit code and bounded result metadata. Use util-linux script for .ts terminal transcripts; structured JSON complements rather than replaces the transcript.
- Keep live execution heartbeat independent of long-running job locks. Persist local state atomically, retain completed results for safe publication retries, do not rerun destructive work automatically after interruption. Use ordinary fast-forward Git updates and scoped artifact commits; do not stage unrelated work.
- A locally enabled solution profile defines approved repositories, canonical origins, task registry and allowed artifact destinations. Sync is opt-in; auto-sync of executable main is a trust decision. Read-only jobs and mutating jobs have different approval requirements. Do not expose credentials or private data in published transcripts.
- Follow existing dotted Bash function conventions. Proposed generic operator namespace: m.dispatch.status, m.dispatch.jobs, m.dispatch.history, m.dispatch.pause and m.dispatch.resume. Chisel c.dispatch.* wrappers can remain compatible; these proposed Mogwai functions are not installed yet.
- Dot observes requests/results and alerts; it does not mutate repositories or launch remediation without authorization.

## Transition

1. Extract scheduling, locks, job status and result publication into Mogwai. Test with fixtures and a non-ledger job without running a second production scheduler.
2. Move service work out of Chisel: stage a Mogwai helper and verify a FileProxy release with no Chisel checkout. Keep Chisel handlers for ledger jobs. Compare results and confirm that retries cannot repeat a restart.
3. After explicit operator approval, drain active work, retain locks and job history, then replace the old cron with one Mogwai dispatcher. Keep `c.dispatch.*` as compatibility commands and verify rollback before retiring the old entry point.

This is a design handoff, not authorization to migrate the runtime or change cron.

## Bounded investigation jobs

`tools/investigation.py` supplies a local resumable task frontier. It does
not schedule jobs, open provider connections, interpret ledger data, or
publish results. Solutions pass string seed keys and a trusted Python
handler to `run(path, seeds, expand, max_depth=2, max_nodes=500, max_steps=None)`.
The handler receives a key and depth and returns a JSON observation and
child keys. A string child consumes one depth level; a `(key, depth)`
continuation at the current depth is useful for paging. Node bounds apply
to all unique admitted task keys, including continuations. Choose keys
that encode the distinction between different work items.

The worker takes a nonblocking lock and atomically commits each successful
expansion. A failed or interrupted expansion stays pending and can be
retried. Handlers that have side effects must be safe to replay. Keep
checkpoint files in private host state, outside served or Git-published
trees. `inspect(path)` reads the last committed checkpoint even while a
handler is running. A drained frontier is `exhausted` or `bounded`
according to its recorded limits; neither status establishes external
provider completeness. The solution owns sanitized publication.

To register read-only dotted inspection commands in a trusted interactive
Bash profile:

```bash
source /path/to/mogwai/tools/investigation-commands.sh
m.investigation.register c.L.XEC "${XDG_STATE_HOME:-$HOME/.local/state}/chisel/dispatch/xec-communication-001/graph.json"
c.L.XEC.stat
c.L.XEC.coverage
c.L.XEC.tail 10
c.L.XEC.search nausicaa
```

In scripts, call `m.investigation.inspect STATE stat` or invoke the Python
tool directly. Registration does not start a job or modify cron.

## Coordinated cutover review

For a multi-repository migration, `python3 tools/cutover_guard.py PLAN EVIDENCE publish|resume|post-publication`
checks a checkpoint without executing anything. The plan supplies exact source revisions,
candidate revisions and a preservation manifest digest; the solution must supply verified
checkpoint evidence and compare live revisions. A digest is a reference to the underlying
evidence, not proof on its own. Do not bypass writer drain, private preservation, or the
live checks by hand-authoring success values. The existing locally enabled solution dispatcher
remains the only execution mechanism and no second scheduler is installed.


## Private delivery after a solution event (design, not deployed)

Mogwai owns the user's inbox and delivery preferences. A solution asks Mogwai to
send a message; it does not choose a browser or notification transport. The
solution's type and a stable event ID are opaque to the delivery layer.

- **First workload: an incoming eCash payment.** The user opts in a watch-only
  receiving address or wallet feed. FileProxy queries the public ledger within
  its existing shared budget. Chisel interprets the matching outputs and emits
  one `payment.received` event per watched destination and transaction, with
  the chain, transaction ID, amount in atomic units, confirmation state and
  timestamp. A confirmation update edits the same inbox item; it must not send
  a second new-payment alert. Historical records seed the checkpoint, not an
  alert backlog. Never request a seed phrase or signing key.
- **Mogwai delivery:** accept only registered producer identities and configured
  recipient routes. Put the event in a durable, access-controlled inbox before
  acknowledging it. Dedupe retries by event ID; record read state separately
  from producer acknowledgement. Pending items remain available after logout,
  restart, and a device being offline. Do not use a public repo, shared archive,
  dispatcher transcript, or browser cache as the private inbox. On a shared or
  locked screen, use a generic notice rather than the amount or address.
- **Chromebook acceptance:** open the authenticated Mogwai inbox in the user's
  Chromebook session. Verify the test event appears once even if it arrived
  while the app was closed, and that the wallet's independent notification is
  unaffected. An OS-login alert without opening Mogwai requires a separately
  configured session-start or opted-in push path; the current PWA's local
  receipt store does not provide either. An in-app unread item is not proof of
  push delivery. Test signed-out isolation, duplicates, restart, and one actual
  observed transaction without sending or spending funds.
