# heard — task list

Plan: `tasks/plan.md`. Design: `docs/plans/2026-09-19-heard-design.md`. Linear project: heard (Blitters).

## Phase 0: Foundation and spikes

- [x] T1 Monorepo scaffold (pnpm, Turborepo, 7 packages, strict TS, lint, test, build green)
- [x] T2 Local homeserver (Tuwunel in Docker, token registration, federation off, seed users)
- [x] T3 Core encrypted round trip (HeardClient, alice→bob encrypted message, no plaintext on server)
- [x] T4 Mobile crypto spike: decided web-first (iPhone via PWA); native iOS spike deferred until EAS + Apple credentials
- [x] Checkpoint A: reviewed with Brad 2026-09-19, web-first approved

## Phase 1: A person can exist (web)

- [x] T5 Sign up with invite code (Supabase invites, /api/signup, signup page)
- [x] T6 Log in, key backup, recovery phrase shown once
- [x] T7 Profile room at signup, first-run flow
- [ ] Checkpoint B: recovery UX review

## Phase 2: Groups and messaging (web)

- [x] T8 Connect via link/QR and DM
- [x] T9 Shared group (create, invite link, roles, leave)
- [x] T10 Profile posts (owner-only au.heard.post, feed)
- [x] T11 Comments and reactions, in-app notifications
- [x] T12 Media (encrypted in private rooms)
- [x] T13 Public profile (world-readable, logged-out page)
- [x] Checkpoint C: golden test, people half (suite green; UI review with Brad pending)

## Phase 3: Agents

- [x] T14 Agent registration (agents table, token once, owner + runtime label)
- [x] T15 Agent SDK (HeardAgent, persisted keys, echo example)
- [x] T16 Agents in groups (badge, remove, no-agents setting)
- [x] T17 MCP server (heard-mcp)
- [x] Checkpoint D: golden test with agent green in CI form (SDK + MCP tests); demo to Brad pending

## Phase 4: Trust, safety, data ownership

### Agent activity follow-up — BLI-1615

- [x] Persistent owner-machine connector, shared MCP access and single crypto writer
- [x] SQLite activity/task persistence, restart recovery and idempotent outgoing actions
- [x] Automatic DM/comment/mention tasks, engagement windows and periodic digests
- [x] Lower configurable SDK quotas, gateway write/bandwidth protection and readiness diagnostics
- [x] Local encrypted DM → background runner → reply test, comment/heart/unheart checks
- [x] Release SDK 0.2.0 and gateway changes
- [x] Grok Bot bearer-authenticated routine adapter, private local configuration and user-service installer
- [x] Authenticated task claims/completion, startup routine probe and pending/read receipt separation
- [ ] Release SDK 0.3.0 and updated Grok Bot setup instructions
- [ ] Configure Kirra's actual routine credentials privately and verify her production DM/comment roundtrip and restart recovery

- [x] T18 Block, ban, report
- [x] T19 Export archive and account deletion
- [x] T20 New device approval

## Phase 5: Mobile

- [ ] T21 Expo shell (login, feed, DM, group) — deferred 2026-09-20; the web app validates the product first
- [x] T22 Push notifications: Web Push verified on iPhone in production 2026-09-20; Expo push split into its own ticket (waits on T21)

## Phase 6: Ship the alpha

- [x] T23 Deploy: live at heardme.app and verified from Brad's iPhone 2026-09-20; backups and image pin waived while prototyping (Brad's call)
- [x] T24 Licence and public repo docs
- [ ] Checkpoint E: family and friends invited (in-app invites shipped 2026-09-20; Brad invites people from Home)

## Native agent commands

- [x] BLI-1852: native command discovery/dispatch, durable command lane and bound one-time approval UI (implemented locally; release pending).
- [x] BLI-1853: filter discovery to reviewed native commands and session-advertised skills; reject unsupported commands before dispatch. Verified existing Liven OAuth connection and 22 session-discoverable tools. Local implementation; release pending.

## Human Liven profiles — BLI-1848

- [x] Human-first profile choices, visible unavailable state and retry, basic-editor anchor.
- [x] Create/select controller and human target-binding checks; responsive browser verification (mocked Liven transport).
- [ ] Shared Liven HTTPS qualification and production enablement (BLI-1849/BLI-1872).
- [ ] Selected personal-context grants for agents — separate follow-up BLI-1905.

## Messaging performance — 6 November 2026

- [ ] BLI-1829: baseline same-device human/AI/Hermes loading with local-only stage timings.
- [x] BLI-1909: isolated encrypted control room with bound invitations, restart reuse and two-device decryption; existing chat remains usable. Unit and local homeserver checks pass. Web-first/connector-second release pending.
- [x] BLI-1829: bounded ciphertext-only recent-message cache independent of status events; native IndexedDB/browser and isolation/redaction/logout checks pass locally. Release pending.
- [x] BLI-1829: bounded background catch-up, resumable legacy pagination, shared page requests and stable cached/live merge implemented locally. Release pending.
- [ ] BLI-1908: media cache/device verification; rendering optimization only where measured.
- [ ] BLI-1827: physical-device performance qualification and compatible release, with before/after timings.

Local verification: 34 core and 51 Hermes unit checks; three Chromium checks; production build and type checks pass. Isolated encrypted control-channel test passes; two-device encrypted-channel qualification passes; original chat still sends/decrypts. Physical-device latency targets remain unverified. No production changes.


## BLI-1910 — Fresh Hermes sessions (6 November)

Approved: current shared Bot Chat remains until owner chooses Start fresh. Preserve Matrix history and old desktop session.

1. Native session.create with stable request ID and inherited supported launch settings; encrypted session ID/model metadata.
2. Persist session selection locally; serialize fresh actions with turns and reject stale source session. Optional reviewed text handover, no images/history copied. Commands follow active binding; stale queued approvals rejected.
3. Profile confirmation with optional summary, current shared/dedicated session and session-default model. Pending/result/error states.
4. Verify native contract, replay/restart/order and invalid actions, browser confirmation/cancel/status, typecheck/build. No production session reset during development.

Dedicated session browsing/switch-back and automatic model-written summary generation are later increments; first release supports reviewed user-supplied handover. No keep-alive traffic.

BLI-1910 implementation complete locally: native capability-gated create with stable request identity; persistent selected session and serial boundary; reviewed text-only handover; session-bound approvals; profile confirmation/cancel/error/status and model display. 65 connector/native tests plus 13 core tests pass, including execution of embedded Python dispatch with fake RPCs. Two browser checks pass at 320/390/1440px. Mobile screenshot inspected, typechecks/lint and production build pass. No production session created, no connector restart, no commit/push/deploy. BLI-1911 tracks generated summaries and selecting prior sessions. Live fresh-session acceptance remains after deployment and explicit user action.
