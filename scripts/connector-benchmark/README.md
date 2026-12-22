# Hermes connector benchmark

Run these checks separately so that the synthetic runs and temporary bridge processes stay outside the baseline. Use a trusted installation as the connector user. Keep profile labels, process data, and results private.

## Live measurements

On each Linux or macOS host, pass the explicit configuration paths of the running connectors. Each configuration must be next to the matching connector lock, status and SQLite files. Set SDK to the installed package directory and BENCH to this directory.

```sh
umask 077
set -- /path/to/hermes-connection.json /path/to/hermes-social.json
python3 "$BENCH/sample.py" --seconds 300 --interval 5 "$@" > sample.ndjson
(cd "$SDK" && node --input-type=module - "$@" < "$BENCH/bridge.mjs") > bridge.ndjson
python3 "$BENCH/summary.py" sample.ndjson bridge.ndjson
```

The first pass reads the process trees and queue counts. The second briefly launches a separate bridge per profile, sequentially. It checks capabilities and looks up the canonical Bot Chat on Direct only. No turns are submitted. Omit the second pass and the last argument to summary.py for passive sampling alone.

- CPU is the percentage of one core over the window. Mac CPU ticks use the local Mach timebase.
- RSS includes shared pages in every process. Use Linux PSS or macOS physical footprint for comparisons on the same platform.
- Sync age measures time since the last caught-up mirror marker on Direct or sync on Social. A sample can miss short-lived work.
- A missing process or a changed tree invalidates a stable-process comparison. Inspect the sample for restarts and timeouts.
- Compare identical profiles, load and release settings. Repeat with longer observation windows before drawing conclusions about sustained growth.

## Isolated benchmarks

These experiments compare the published SDK 0.3.59 with the local build on Node 22, using the same dependencies. Build the workspace dependencies first. From the repository root run

```sh
pnpm --filter @heard/agent-sdk build
node scripts/connector-benchmark/idle.mjs
node scripts/connector-benchmark/recent.mjs
node scripts/connector-benchmark/inbox.mjs
node scripts/connector-benchmark/tasks.mjs
```

The scripts unpack the baseline from the repository into a temporary directory. They never rewrite installed files. The idle simulation compares page counts and checks identical delivery of a new reply. Timing results give median milliseconds in the order [0.3.59, local build]. Both compare outputs before timing, alternate order, discard three warm-ups and use nine timed blocks. Direct averages ten unchanged polls per block. Social measures an in-memory inbox or scorecard call. The fixtures cover selected cases only. Run full correctness and stress tests before adopting either approach.
