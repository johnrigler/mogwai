# Mogwai Dispatch: reusable execution infrastructure

Status: architecture decision, 2026-12-15. The Chisel prototype is working on rigler.org; generic Mogwai runtime and cutover are not implemented.

## Ownership

Mogwai owns the reusable dispatch engine, job protocol, configuration schema, scheduling, synchronization, execution lifecycle, locking, transcript/result publication, and operator tooling. Chisel is the first solution profile (an instance of Mogwai Dispatch), not the owner of the generic engine. Other solutions must be able to use Mogwai without installing Chisel. Each solution owns its domain-specific job implementations, repository group, validation rules and data; the Mogwai engine must not depend on ledger semantics, Chisel paths or FileProxy.

A solution can span multiple repositories. For Chisel these currently include Chisel core, FileProxy and annual archives; the profile describes roles and relationships rather than assuming every repository is writable. Private machine paths, credentials, authorization and enabled profiles stay in local configuration outside Git. Public example profiles and protocol documentation belong here.

## Proven prototype

The current one-minute cron runs Chisel debug/dispatch.sh, with locally enabled fast-forward synchronization and a shared worker gate. GitHub main is the request/source/result transport. The fixed smoke test returned [its transcript](https://github.com/johnrigler/chisel/blob/main/debug/dispatch-smoke-v1.ts), and the [read-only annual archive audit](https://github.com/johnrigler/chisel/blob/main/debug/archive-v2-audit-v1.ts) returned in commit 1c68903aa49d3b8b26bc52e20a520a243bb28735. That demonstrates real cron execution, synchronization, Python execution and Git publication. It does not demonstrate a generic queue, all failure modes, or a Mogwai deployment.

## Intended contract

- A versioned declarative request contains a unique job ID, solution, registered task, validated arguments and explicit mode. No arbitrary shell strings, remote eval or implicit write authorization. The registered handler defines Bash/Python/Node execution, timeout, resource locks and allowed outputs.
- Track requested, accepted, running, succeeded/failed, and publication-pending independently. Record source revision, timestamps, exit code and bounded result metadata. Use util-linux script for .ts terminal transcripts; structured JSON complements rather than replaces the transcript.
- Keep live execution heartbeat independent of long-running job locks. Persist local state atomically, retain completed results for safe publication retries, do not rerun destructive work automatically after interruption. Use ordinary fast-forward Git updates and scoped artifact commits; do not stage unrelated work.
- A locally enabled solution profile defines approved repositories, canonical origins, task registry and allowed artifact destinations. Sync is opt-in; auto-sync of executable main is a trust decision. Read-only jobs and mutating jobs have different approval requirements. Do not expose credentials or private data in published transcripts.
- Follow existing dotted Bash function conventions. Proposed generic operator namespace: m.dispatch.status, m.dispatch.jobs, m.dispatch.history, m.dispatch.pause and m.dispatch.resume. Chisel c.dispatch.* wrappers can remain compatible; these proposed Mogwai functions are not installed yet.
- Dot observes requests/results and alerts; it does not mutate repositories or launch remediation without authorization.

## Transition

Keep the proven Chisel cron, shell functions, scripts and current state untouched while archive work proceeds. Use the archive migration as the first real workload. Avoid adding more Chisel-specific assumptions to the generic mechanism. Design the request/result contract here first, then extract reusable code with regression tests and a Chisel profile; prove an independent non-Chisel example. Only after explicit operator-approved cutover, stop the old cron and install a single Mogwai dispatcher for the same host, retaining job history, locks and compatibility entry points. Never run both schedulers against the same jobs concurrently.

This is a design handoff, not authorization to migrate the runtime or change cron.
