# Hermes management chat

Tracking: BLI-1821. Brad approved planning and an initial implementation on 2 November 2026.

## Design

Use the existing Matrix encrypted messaging path and a local Node connector. Connect to the
installed Hermes native gateway using its local socket authentication, or the optional loopback
peer API. The canonical Bot Chat owns execution; native mode attaches to the session, uses
durable prompt.submit identities and polls prompt.receipt without resubmitting work. This
shares the Bot Chat with the desktop viewer instead of launching a competing CLI executor.

A dedicated management Matrix account/room and store keep operator instructions separate from
the influencer's social identity. The same Hermes bot may power the persona, but its audience
sessions must not inherit management conversation context or capabilities. Only an exact locally
configured operator ID in the exact bound encrypted room can submit instructions. Reject extra
joined/invited participants and non-private history, both before execution and before sending
results. Management mode bypasses social journalling, auto-joining and persona automation.

Persist the immutable gateway/profile/session/room binding, queued instructions, idempotency keys,
run IDs and stable outgoing Matrix action IDs. Recover uncertain submissions only inside a
conservative one-hour window; hold older uncertainty. No silent session reset or profile fallback.

## Alternatives considered

- Launch a new Hermes CLI session: simpler but would fork desktop context and execution ownership.
- Native desktop WebSockets: implemented through the installed Hermes Python transport. This
  avoids enabling a second server or managing another API key. Use the desktop client’s 8 MiB
  frame limit when resuming existing history; only final responses and whitelisted activity phases cross into Node.
- Write Hermes databases directly: rejected; bypasses execution ownership and recovery contracts.

## Build order and acceptance

1. Inspect installed Hermes source and SDK — done. Verified peer Bot Chat admission, profile
   URL scoping, run idempotency capability, run status and terminal output contracts.
2. Implement loopback API client and durable operator queue with injected deps.
3. Add isolated SDK management mode and runnable probe/configure/run CLI using existing chat UI.
4. Test authorisation, duplicate/restart/replay behaviour, ordered history, output retry and schemas.
5. Pair an explicitly selected bot with a dedicated account; verify live desktop and phone
   roundtrip, offline recovery and permission refusal. Requires Brad's bot selection/private setup.
6. Release only on explicit push/release instruction.

## Deferred

BLI-1822: two-way desktop-originated history projection, pagination/compression lineage, source
attribution and echo prevention. Attachments, approvals in Heard and guided
settings UI follow after a live first connection. No social Hermes runtime wiring or model/content
policy changes in this first slice.

## First target

Brad selected Elon, his primary Hermes bot on Ubuntu. Frontier inference is suitable; local
models are not a prerequisite. A dedicated @ai.elon_management:heardme.app account has now been
registered; social identity remains separate. Native gateway probe succeeded. A harmless fixed-reply
instruction submitted to the existing Bot Chat completed with HEARD_CONNECTION_OK. No social post
was made. Heard browser encrypted-message roundtrip passed with HEARD_DM_OK after Brad accepted the
invitation. Physical-device and offline catch-up acceptance remain outstanding.
Installed Hermes source inspected: bf0203a794. No credentials were printed. Session resume occurs
inside the local Python helper; transcript history is not returned to Node or logged.

Local test runtime: user service `heard-elon-management.service`, enabled under
`/home/brad-down/.config/systemd/user/`. Uses the private management store at
`/home/brad-down/.local/share/heard/elon-management` and the built SDK in this worktree.
Stop with `systemctl --user stop heard-elon-management.service` before changing its binding,
store or installation path. This local prototype is not an SDK release or web deployment.

## Progress refinement (BLI-1824)

The native helper now keeps one authenticated connection open instead of spawning Python and
reconnecting on every poll. It projects activity enums only (working, searching, reading, tool,
approval, input and replying), without forwarding tool arguments, results or model reasoning.
Encrypted `au.heard.management.progress` events correlate with the source instruction and expire
after 45 seconds. Heard displays one activity row above the composer with elapsed time, pending
approval/input and stale/offline states; queue acknowledgements no longer become chat bubbles.
Progress refreshes on state changes and a 15-second heartbeat. Final replies remain ordinary DMs.

Validation: 39 SDK tests and four progress-reader tests; six synthetic browser checks covering
320–1440px, dark mode and reduced motion; production and Storybook builds, lint and TypeScript.
Read-only real gateway checks measured ~920ms connection setup and 5–10ms subsequent session
checks. These timings are transport checks, not full response latency measurements.

Release order: deploy the web progress renderer first, then rebuild/restart the local connector
and verify a harmless live management roundtrip. The running prototype still uses the old
implementation. No new live instructions, deployment or connector restart were performed for
this refinement. Physical-device and full live progress acceptance remain pending.

## Multimodal increment — BLI-1825, 3 November 2026

Implemented for review in `codex/hermes-multimodal`: atomic encrypted image+caption bundles,
preview/removal before Send, four-image/5 MB encoded limits, local decryption and validated native
staging, durable path/admission retry identity, explicit preparation failures and link-reading
guidance. Standalone image events remain separate instructions. PDFs, audio/video and returned
files are deferred. No Heard server fetches private links or receives image plaintext.

Native acceptance identified a Hermes legacy-cache mismatch: image staging used `cache/images`
while admission honoured populated `image_cache`. A profile-scoped compatibility step uses Hermes's
own resolver/staging helper; no Hermes code or configuration changed. Real Elon native acceptance
passed ordered two-image shape/count comparison and a tool-backed public IANA page quote.

Full encrypted Heard→connector→Hermes acceptance and physical-device verification remain for release;
the running connector has not been replaced. See the SDK README for retention and rollout constraints.
