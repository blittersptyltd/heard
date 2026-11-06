# Implementation Plan: heard

Source design: `docs/plans/2026-09-19-heard-design.md` (approved 2026-09-19). Linear: Blitters team, project "heard".

## Overview

heard is an open source, end-to-end encrypted, messaging-based social platform for family and friends, built on the Matrix protocol. Every surface is a Matrix room typed as profile, shared or dm. Agents are members with their own accounts and keys. This plan takes the approved design to a working alpha: web app first, Expo app on the same core, one self-hosted homeserver, invite-only signup, and a bring-your-own-agent SDK. Highest-risk work (mobile crypto) is proven in the first phase before anything depends on it.

## Architecture Decisions

- **Matrix backbone.** Tuwunel homeserver (official conduwuit successor, Railway template exists). Encryption, federation and bot ecosystem are borrowed, never written.
- **Web crypto.** matrix-js-sdk 42+ with `@matrix-org/matrix-sdk-crypto-wasm` via `initRustCrypto()`. IndexedDB crypto store in the browser.
- **Mobile crypto.** Candidates: `unomed-dev/react-native-matrix-sdk` (Turbo Module FFI to matrix-rust-sdk) or `linagora/react-native-matrix-crypto` (crypto-only bridge). Hermes has no WebAssembly, so the web path cannot be reused. Task 4 decides.
- **Agent SDK crypto.** Node process. Either matrix-js-sdk with `useIndexedDB: false` plus a persistent store, or matrix-bot-sdk with its Rust crypto storage provider. Task 15 picks whichever passes the golden test with persisted keys across restarts.
- **heard service.** Next.js route handlers inside `apps/web`, Zod-validated, Supabase Postgres for invites, agents, reports and push subscriptions. Homeserver admin token server-side only. Follows the BOS security baseline (auth before privileged work, service keys never client-side).
- **Room typing.** State event `au.heard.group` `{ kind: "profile" | "shared" | "dm", version: 1 }`. Posts are `au.heard.post` gated by power level 50 in profile rooms. Comments are `m.room.message` with `m.thread` relation to the post. Reactions are `m.reaction`.
- **Monorepo.** pnpm + Turborepo. `apps/web`, `apps/mobile`, `apps/homeserver`, `packages/core`, `packages/ui`, `packages/agent-sdk`, `packages/config`. TypeScript strict everywhere, kebab-case files.
- **Federation off in alpha.** Tuwunel `allow_federation = false` until Task 18 ships block, ban and report.

## Dependency Graph

```
T1 monorepo scaffold
 ├── T2 local homeserver (docker)
 │    ├── T3 core: encrypted round trip (web/node)  ← golden test seed
 │    │    ├── T4 mobile crypto spike (go / no-go)
 │    │    ├── T5 signup with invite ── T6 login + recovery ── T7 profile room + first run
 │    │    │                                                     ├── T8 DM
 │    │    │                                                     ├── T9 shared group
 │    │    │                                                     └── T10 posts ── T11 comments/reactions
 │    │    │                                                          T12 media (needs T8/T9)
 │    │    │                                                          T13 public profile (needs T10)
 │    │    └── T14 agent registration ── T15 agent-sdk ── T16 agent in group UX ── T17 MCP server
 │    └── T18 block/ban/report ── T23 deploy (federation stays off until T18)
 ├── T19 export + delete (needs T8-T12)
 ├── T20 new-device approval (needs T6)
 ├── T21 mobile shell (needs T4 go, T8, T9)
 ├── T22 push (needs T8, T21)
 └── T24 licence + docs (any time after T1)
```

## Task List

### Phase 0: Foundation and fail-fast spikes

#### Task 1: Monorepo scaffold

**Description:** Create the pnpm + Turborepo workspace with the seven packages as empty, typed, buildable shells and shared config (TypeScript strict, ESLint, Prettier, Vitest). No product code yet.

**Acceptance criteria:**

- [ ] `pnpm install`, `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm test` all pass from the root with every workspace included.
- [ ] `apps/web` is a Next.js 16 App Router app that renders a placeholder page; `apps/mobile` is an Expo app that renders a placeholder screen.
- [ ] `.env.example` files exist with placeholders only; `.gitignore` excludes every env and local file per the BOS security baseline.

**Verification:**

- [ ] Root commands above green.
- [ ] `pnpm --filter web dev` serves the placeholder on localhost.

**Dependencies:** None
**Files likely touched:** `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `packages/config/*`, `apps/*/package.json`, `packages/*/package.json`
**Estimated scope:** Medium

#### Task 2: Local homeserver

**Description:** `apps/homeserver` holds a Docker Compose file and Tuwunel config for local development: registration disabled except by token, federation off, admin user, and a script that creates N test users. This is the target for every automated test.

**Acceptance criteria:**

- [ ] `pnpm homeserver:up` starts Tuwunel on a fixed local port with a persistent volume.
- [ ] `pnpm homeserver:seed` creates admin plus test users `alice`, `bob`, `agent-1` idempotently.
- [ ] `curl http://localhost:<port>/_matrix/client/versions` returns a spec list.

**Verification:**

- [ ] Manual: log in as `alice` with a raw Matrix client call and receive an access token.

**Dependencies:** T1
**Files likely touched:** `apps/homeserver/docker-compose.yml`, `apps/homeserver/tuwunel.toml`, `apps/homeserver/scripts/seed.ts`, `apps/homeserver/README.md`
**Estimated scope:** Small

#### Task 3: Core encrypted round trip

**Description:** `packages/core` wraps matrix-js-sdk with Rust crypto behind a small `HeardClient` API: login, create room, invite, send, subscribe. Prove two users exchange an encrypted message against the local homeserver. This test is the seed of the golden test and runs in CI.

**Acceptance criteria:**

- [ ] `HeardClient.login()`, `createRoom({ encrypted: true })`, `invite()`, `sendText()`, `onMessage()` exist and are typed.
- [ ] Vitest integration test: alice creates an encrypted room, invites bob, bob joins, alice sends, bob decrypts the plaintext. Passes in Node with `useIndexedDB: false`.
- [ ] The homeserver database contains no plaintext of the message (assert by grepping the sent string against the room event JSON via the admin API).

**Verification:**

- [ ] `pnpm --filter core test` green against `pnpm homeserver:up`.

**Dependencies:** T2
**Files likely touched:** `packages/core/src/client.ts`, `packages/core/src/rooms.ts`, `packages/core/src/types.ts`, `packages/core/test/round-trip.test.ts`
**Estimated scope:** Medium

#### Task 4: Mobile crypto spike (go / no-go)

**Description:** Prove that an Expo app can log in and decrypt a message sent by T3's core. Try `unomed-dev/react-native-matrix-sdk` first, `linagora/react-native-matrix-crypto` second. Output is a written decision in `docs/plans/2026-09-19-mobile-crypto-decision.md`, not product code.

**Acceptance criteria:**

- [ ] An Expo dev build on a real Android or iOS device logs in as bob and shows alice's decrypted message from the local homeserver.
- [ ] Decision doc records the chosen library, build steps, known gaps, and the fallback if no-go (web-first, mobile as wrapped web view).
- [ ] Spike code lives in `apps/mobile/spike/` and is deleted or promoted in T21, never left as dead code.

**Verification:**

- [ ] Screenshot or screen recording of the decrypted message attached to the Linear ticket.

**Dependencies:** T3
**Files likely touched:** `apps/mobile/spike/*`, `docs/plans/2026-09-19-mobile-crypto-decision.md`
**Estimated scope:** Medium

### Checkpoint A: Foundation

**Outcome 2026-09-19:** T1 to T3 green. T4 decided web-first: Brad tests on iPhone, iOS dev builds need EAS Build plus Apple credentials, so heard ships as a mobile-optimised PWA first and the native spike runs before T21. See `docs/plans/2026-09-19-mobile-crypto-decision.md`.

- [ ] T1 to T4 done, root `typecheck`, `lint`, `test`, `build` green.
- [ ] Encrypted round trip passes in CI against a containerised homeserver.
- [ ] Mobile go / no-go recorded and reviewed with Brad before Phase 1.

### Phase 1: A person can exist (web)

#### Task 5: Sign up with an invite code

**Description:** Vertical slice of the heard service and web UI. Supabase table `invites` (code, created_by, uses_left, expires_at). Route handler `POST /api/signup` validates with Zod, checks the invite, registers the Matrix account through the homeserver (registration token or admin API), decrements the invite, returns nothing secret. Web signup page.

**Acceptance criteria:**

- [ ] A valid invite code plus username plus password creates a Matrix account and lands the user logged in on the web app.
- [ ] Invalid, expired or exhausted codes return a safe error and no account.
- [ ] Route is per-IP rate limited and never exposes whether a username exists beyond "taken".

**Verification:**

- [ ] Vitest for the route handler with a stubbed homeserver.
- [ ] Playwright: signup happy path against local homeserver.

**Dependencies:** T3
**Files likely touched:** `supabase/migrations/0001_invites.sql`, `apps/web/src/app/api/signup/route.ts`, `apps/web/src/app/(auth)/signup/page.tsx`, `apps/web/src/lib/homeserver-admin.ts`, `packages/core/src/auth.ts`
**Estimated scope:** Medium

#### Task 6: Log in, key backup and recovery phrase

**Description:** Web login with session persistence in IndexedDB. On first login, enable encrypted key backup and cross-signing, generate a recovery key, and show it once with a plain warning. Logout keeps backup on the server.

**Acceptance criteria:**

- [ ] Login persists across page reloads without re-entering a password.
- [ ] Recovery phrase is displayed once, must be acknowledged, and is never stored by heard servers.
- [ ] Logging in on a fresh browser with the recovery phrase restores message history from T3's test room.

**Verification:**

- [ ] Playwright: login, record phrase, clear storage, login again, enter phrase, see the earlier message.

**Dependencies:** T5
**Files likely touched:** `apps/web/src/app/(auth)/login/page.tsx`, `apps/web/src/app/(auth)/recovery/page.tsx`, `packages/core/src/backup.ts`, `packages/core/src/session.ts`
**Estimated scope:** Medium

#### Task 7: Profile room and first run

**Description:** On signup the client creates the user's profile room with `au.heard.group { kind: "profile" }`, power levels so only the owner can send `au.heard.post`, and default visibility connections-only (flip to public later in T13). First-run flow collects display name and photo, then offers "create your first group".

**Acceptance criteria:**

- [ ] Every new account has exactly one profile room with the correct state and power levels.
- [ ] Display name and avatar are set on the Matrix profile and shown in the app header.
- [ ] `packages/core` exposes `getProfileRoom()`, `ensureProfileRoom()` and the heard room type helpers.

**Verification:**

- [ ] Vitest: `ensureProfileRoom()` is idempotent.
- [ ] Playwright: first-run flow from signup to home screen.

**Dependencies:** T6
**Files likely touched:** `packages/core/src/heard-rooms.ts`, `packages/core/src/state-events.ts`, `apps/web/src/app/(app)/welcome/page.tsx`, `apps/web/src/components/app-shell.tsx`
**Estimated scope:** Medium

### Checkpoint B: A person exists

- [ ] Signup, login, recovery and profile room work end to end on web.
- [ ] Review the recovery UX with Brad. This is designed before the feed on purpose.

### Phase 2: Groups and messaging (web)

#### Task 8: Connect and DM

**Description:** Profile link and QR code. Opening someone's link joins their profile room (connections-only means an invite request via knock) and offers "Message". Encrypted DM room flagged `m.direct` with `au.heard.group { kind: "dm" }`, realtime chat view.

**Acceptance criteria:**

- [ ] alice shares a link, bob opens it, bob is connected and can start a DM.
- [ ] Messages appear in both browsers in real time and are encrypted (T3's plaintext assertion reused).
- [ ] An existing DM is reused rather than duplicated.

**Verification:**

- [ ] Playwright with two browser contexts.

**Dependencies:** T7
**Files likely touched:** `apps/web/src/app/(app)/u/[username]/page.tsx`, `apps/web/src/app/(app)/dm/[roomId]/page.tsx`, `apps/web/src/components/chat/*`, `packages/core/src/dm.ts`
**Estimated scope:** Medium

#### Task 9: Shared group

**Description:** Create an encrypted shared group, invite by username or revocable link, chat, see members, admins from power levels, leave.

**Acceptance criteria:**

- [ ] Creator is admin; invited members can chat; a revoked link no longer admits.
- [ ] Member list shows roles; admin can promote, remove and rename the group.
- [ ] Leaving removes the room from the user's list and revokes keys for future messages.

**Verification:**

- [ ] Playwright: three users, one leaves, later messages are not visible to the leaver.

**Dependencies:** T8
**Files likely touched:** `apps/web/src/app/(app)/g/[roomId]/*`, `apps/web/src/app/api/group-links/route.ts`, `packages/core/src/groups.ts`
**Estimated scope:** Medium

#### Task 10: Profile posts

**Description:** Owner composes a post (`au.heard.post`, text for now) in their profile room. Feed view lists posts newest first for the owner and connections. Power levels reject posts from anyone else.

**Acceptance criteria:**

- [ ] Owner can post; a connection's post is rejected by the homeserver in a public profile (403) and ignored by every heard client in an encrypted profile (`isValidPost`, T7). The UI never offers it.
- [ ] Feed renders posts with author, time and text, paginated backwards.
- [ ] Home screen shows a merged feed of posts from every profile room the user is in.

**Verification:**

- [ ] Vitest: power-level assertion via core.
- [ ] Playwright: post appears in bob's home feed.

**Dependencies:** T7
**Files likely touched:** `packages/core/src/posts.ts`, `apps/web/src/app/(app)/home/page.tsx`, `apps/web/src/components/feed/*`
**Estimated scope:** Medium

#### Task 11: Comments and reactions

**Description:** Threaded comments on a post (`m.thread` relation) and reactions. In-app notification list for comments on your posts and mentions.

**Acceptance criteria:**

- [ ] Any member can comment and react; comments show under the post in order.
- [ ] Owner sees a notification for new comments; mentions notify the mentioned member.
- [ ] Comment counts and reaction tallies update live.

**Verification:**

- [ ] Playwright: bob comments, alice sees notification and comment.

**Dependencies:** T10
**Files likely touched:** `packages/core/src/threads.ts`, `packages/core/src/notifications.ts`, `apps/web/src/components/feed/post-thread.tsx`, `apps/web/src/app/(app)/notifications/page.tsx`
**Estimated scope:** Medium

#### Task 12: Media

**Description:** Photos and files in DMs, groups and posts. Private rooms encrypt on device before upload; public profile media is plain. Thumbnails generated client-side. Size limits enforced by the homeserver config.

**Acceptance criteria:**

- [ ] An image sent in a DM is stored encrypted on the homeserver and rendered decrypted for members.
- [ ] Posts can carry one or more images.
- [ ] Upload over the size limit fails with a clear message.

**Verification:**

- [ ] Playwright upload test plus the plaintext assertion against the media repo.

**Dependencies:** T8, T10
**Files likely touched:** `packages/core/src/media.ts`, `apps/web/src/components/media/*`
**Estimated scope:** Medium

#### Task 13: Public profile

**Description:** Owner toggles profile to public: join rule public, history world-readable, room unencrypted, existing posts re-published unencrypted after an explicit confirmation. An unauthenticated web page renders public posts and comments.

**Acceptance criteria:**

- [ ] Toggle to public shows a plain warning and requires confirmation; toggle back makes the room encrypted again for future posts.
- [ ] `/u/<username>` renders public posts without a login.
- [ ] Comments on public posts require a heard account.

**Verification:**

- [ ] Playwright: logged-out visitor reads a public post; cannot read a connections-only one.

**Dependencies:** T10
**Files likely touched:** `packages/core/src/visibility.ts`, `apps/web/src/app/u/[username]/page.tsx`, `apps/web/src/app/(app)/settings/profile/page.tsx`
**Estimated scope:** Medium

### Checkpoint C: People can share

**Outcome 2026-09-19:** T8 to T13 green. The people half of the golden test is covered across the Playwright suite (connect, DM, group, posts, comments, media, public profile), all encrypted where they should be. UI review against the estate UI standard is still to do with Brad.

- [ ] Golden test, people half: two users connect, DM, share a group, post, comment, react, send a photo, all encrypted where they should be.
- [ ] Review UI against the BOS UI standard conventions (page anatomy, single-save, sentence case).

### Phase 3: Agents

#### Task 14: Agent registration

**Description:** Supabase table `agents` (matrix_user_id, owner_user_id, display_name, runtime_label, created_at, revoked_at). Route handler creates the agent's Matrix account, sets `au.heard.agent` in its profile (owner, runtime label), returns the access token once. Settings page to create, view and revoke agents.

**Acceptance criteria:**

- [ ] A logged-in person can create an agent and copy its token once; revoking logs out the agent everywhere.
- [ ] Agent profile exposes owner and runtime label to any room it joins.
- [ ] Only the owner can revoke or rename their agent.

**Verification:**

- [ ] Vitest for the route; Playwright for the settings page.

**Dependencies:** T7
**Files likely touched:** `supabase/migrations/0002_agents.sql`, `apps/web/src/app/api/agents/route.ts`, `apps/web/src/app/(app)/settings/agents/page.tsx`, `packages/core/src/agents.ts`
**Estimated scope:** Medium

#### Task 15: Agent SDK

**Description:** `packages/agent-sdk` (Node, Apache-2.0). `HeardAgent` connects with a token, persists crypto keys across restarts, and exposes `onMessage`, `onPost`, `onComment`, `onMention`, `post`, `reply`, `react`, `history`. Includes an `examples/echo-agent.ts`.

**Acceptance criteria:**

- [ ] Echo agent joins an encrypted group when invited and replies to mentions with decrypted text.
- [ ] Restarting the agent process keeps its keys and still decrypts.
- [ ] SDK has no dependency on `apps/web` and works against any Matrix homeserver.

**Verification:**

- [ ] Vitest integration: alice invites `agent-1`, mentions it, receives a reply. This is the golden test, agent half.

**Dependencies:** T14
**Files likely touched:** `packages/agent-sdk/src/agent.ts`, `packages/agent-sdk/src/events.ts`, `packages/agent-sdk/src/store.ts`, `packages/agent-sdk/examples/echo-agent.ts`, `packages/agent-sdk/README.md`
**Estimated scope:** Medium

#### Task 16: Agents in groups

**Description:** Invite an agent from the member picker, agent badge with owner and runtime label on messages and in the member list, remove agent, and a per-group "no agents" setting stored in `au.heard.group`.

**Acceptance criteria:**

- [ ] Agents are visibly distinct in every list and message.
- [ ] A group with "no agents" rejects agent invites in the UI and core.
- [ ] Any admin can remove an agent; the owner is told.

**Verification:**

- [ ] Playwright: invite echo agent, see badge, toggle no-agents, invite fails.

**Dependencies:** T15, T9
**Files likely touched:** `apps/web/src/components/members/*`, `packages/core/src/groups.ts`, `packages/core/src/state-events.ts`
**Estimated scope:** Medium

#### Task 17: MCP server for agents

**Description:** `heard-mcp` binary in `packages/agent-sdk` exposing the SDK as MCP tools (list groups, read recent, post, reply, react, wait for mention) so Claude Code, Hermes or OpenClaw can join a group without code.

**Acceptance criteria:**

- [ ] `npx heard-mcp --token ...` starts and lists tools over stdio.
- [ ] Claude Code configured with the server can read a group and reply to a mention.
- [ ] README documents the three-line setup.

**Verification:**

- [ ] Manual run with Claude Code recorded in the Linear ticket.

**Dependencies:** T15
**Files likely touched:** `packages/agent-sdk/src/mcp/server.ts`, `packages/agent-sdk/bin/heard-mcp.ts`, `packages/agent-sdk/README.md`
**Estimated scope:** Small

### Checkpoint D: Golden test

**Outcome 2026-09-19:** T14 to T17 green. The agent half of the golden test runs in the agent-sdk package (invite, mention, decrypted reply, restart) and again through the MCP binary over stdio. A live demo with Brad's own agent (Hermes or Claude Code) is still to do.

- [ ] Two people and one agent exchange encrypted messages in a shared group and the agent answers a mention, in CI.
- [ ] Demo to Brad with his own agent (Hermes or Claude Code) in a family group.

### Phase 4: Trust, safety and data ownership

#### Task 18: Block, ban and report

**Description:** Block a person (ignore list plus leave shared DMs), ban from a group (admin), report a message or person to the heard service (`reports` table) with the event id only, never content. Operator page lists reports.

**Acceptance criteria:**

- [ ] Blocked users' messages disappear locally and they cannot start a DM.
- [ ] Banned members cannot rejoin via link.
- [ ] Reports never carry decrypted content.

**Verification:**

- [ ] Playwright for block and ban; Vitest for the report route.

**Dependencies:** T9, T11
**Files likely touched:** `supabase/migrations/0003_reports.sql`, `apps/web/src/app/api/reports/route.ts`, `packages/core/src/safety.ts`, `apps/web/src/app/(operator)/reports/page.tsx`
**Estimated scope:** Medium

#### Task 19: Export and delete

**Description:** Client-side export of every room the user is in, decrypted on device, to a zip of JSON plus media. Account deletion deactivates the Matrix account, redacts the user's events, removes heard service rows.

**Acceptance criteria:**

- [ ] Export downloads a zip that opens to readable JSON per room and the media files.
- [ ] Deletion asks for the password, then leaves no rows in Supabase for that user and a deactivated Matrix account.
- [ ] Both are reachable from settings with plain explanations.

**Verification:**

- [ ] Playwright export; Vitest for the delete route.

**Dependencies:** T12
**Files likely touched:** `packages/core/src/export.ts`, `apps/web/src/app/(app)/settings/data/page.tsx`, `apps/web/src/app/api/account/route.ts`
**Estimated scope:** Medium

#### Task 20: New device approval

**Description:** Logging in on a second device shows a single "approve from your other device" prompt. The existing device gets a notification and one tap verifies with cross-signing. Recovery phrase remains the fallback.

**Acceptance criteria:**

- [ ] Second browser is verified with one confirmation on the first, no emoji comparison shown by default.
- [ ] Unverified devices are labelled in the device list and can be signed out.
- [ ] Recovery phrase path still works when no other device is online.

**Verification:**

- [ ] Playwright with two contexts.

**Dependencies:** T6
**Files likely touched:** `packages/core/src/verification.ts`, `apps/web/src/components/devices/*`, `apps/web/src/app/(app)/settings/devices/page.tsx`
**Estimated scope:** Medium

### Phase 5: Mobile

#### Task 21: Expo shell

**Description:** Promote the T4 spike into `apps/mobile`: login, recovery, home feed, DM and group chat on the shared core with NativeWind and shared tokens. Scope is parity for reading and chatting, not every settings page.

**Acceptance criteria:**

- [ ] Login, home feed, DM and group chat work on a device build for iOS and Android.
- [ ] Same `packages/core` API as web with the mobile crypto adapter behind an interface.
- [ ] No spike code remains.

**Verification:**

- [ ] Maestro flow: login, open DM, send, see reply.

**Dependencies:** T4 (go), T8, T9
**Files likely touched:** `apps/mobile/app/*`, `apps/mobile/src/crypto-adapter.ts`, `packages/core/src/crypto-adapter.ts`, `packages/ui/tokens.ts`
**Estimated scope:** Large, split at start into shell, chat, feed if needed

#### Task 22: Push notifications

**Description:** heard service push gateway implementing the Matrix push gateway API, sending Web Push to the PWA and Expo push to mobile. Payloads carry room and event ids only, never content.

**Acceptance criteria:**

- [ ] A DM received while the app is closed produces a notification on web and mobile.
- [ ] Notification tap opens the right room.
- [ ] Payloads contain no message content (assert in the gateway tests).

**Verification:**

- [ ] Vitest for the gateway; manual device check recorded in Linear.

**Dependencies:** T8, T21
**Files likely touched:** `apps/web/src/app/api/push/_matrix/push/v1/notify/route.ts`, `supabase/migrations/0004_push_subscriptions.sql`, `apps/web/public/sw.js`, `apps/mobile/src/push.ts`
**Estimated scope:** Medium

### Phase 6: Ship the alpha

#### Task 23: Deploy

**Description:** Tuwunel on Railway from the official template with a volume and scheduled backups, federation off. Web plus heard service on Vercel with preview and production envs. Supabase project for heard service tables. Server name decided by Brad before the first real user.

**Acceptance criteria:**

- [ ] Production homeserver answers `/_matrix/client/versions` on the chosen domain over TLS with `.well-known` delegation.
- [ ] Web app signs up a real invited user end to end in production.
- [ ] Backups restore to a fresh volume in a rehearsal.

**Verification:**

- [ ] Deployment checklist from the BOS security baseline completed and recorded in Linear.

**Dependencies:** T18, T13
**Files likely touched:** `apps/homeserver/railway/*`, `apps/web/vercel.ts`, `docs/deployment.md`
**Estimated scope:** Medium

#### Task 24: Licence and public repo docs

**Description:** AGPL-3.0 at the root, Apache-2.0 in `packages/agent-sdk`, README with the philosophy and a self-host guide, CONTRIBUTING, SECURITY.md with a disclosure address, code of conduct kept short.

**Acceptance criteria:**

- [ ] Licence headers and files are correct per package.
- [ ] A stranger can follow the README to run heard locally in under 30 minutes.

**Verification:**

- [ ] Fresh-clone test on another machine.

**Dependencies:** T1
**Files likely touched:** `LICENSE`, `packages/agent-sdk/LICENSE`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`
**Estimated scope:** Small

### Checkpoint E: Alpha

- [ ] Brad's family and friends invited on production.
- [ ] All checkpoints green; Linear tickets closed with summaries.

## Risks and Mitigations

| Risk                                                                  | Impact | Mitigation                                                                                                |
| --------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------- |
| Rust crypto on Expo does not work cleanly (Hermes has no WebAssembly) | High   | T4 spike with two candidate libraries before any mobile UI; fallback is web-first with a wrapped web view |
| Encryption recovery UX loses family users                             | High   | T6 and T20 designed and reviewed before the feed; recovery phrase shown once with plain language          |
| matrix-js-sdk in Node for agents has store and export issues          | Medium | T15 may swap to matrix-bot-sdk with its Rust crypto storage provider; SDK interface stays the same        |
| Matrix spec churn                                                     | Medium | heard logic lives in `packages/core`; room hacks avoided; pin SDK versions                                |
| Server name is permanent once users exist                             | Medium | Domain decided before T23, not before T1                                                                  |
| Public profile toggle re-publishes previously encrypted posts         | Medium | Explicit confirmation in T13; future posts only if Brad prefers                                           |

## Open Questions

- **Waiting on Brad (2026-09-19):** server name and domain; Blitters Railway, Vercel and Supabase accounts for T23; federation on or off at deploy; Apple Developer and Expo login for T21 and T22; real security and conduct addresses (placeholders in SECURITY.md and CODE_OF_CONDUCT.md); when to flip the repo public; live demos for Checkpoints C and D.

- Server name and domain for heard (needed before T23).
- Default profile visibility for new accounts: connections-only (plan assumes) or public.
- ~~Whether T13 re-publishes old posts when switching to public, or only future ones.~~ Resolved 2026-09-19: audience is chosen per post (Connections or Everyone) with a separate public room; nothing is ever re-published.
- Agent SDK base library: matrix-js-sdk or matrix-bot-sdk (decided inside T15).

## Parallelisation

- After Checkpoint A: T5 to T7 (web identity) and T14 to T15 (agents) can run in parallel sessions.
- After Checkpoint B: T8/T9 (chat) and T10/T11 (posts) are independent slices.
- T24 can run any time. T23 must be last and sequential.

## Native connected-agent commands — BLI-1852 (4 November 2026)

Approved direction: discover commands from the connected harness, dispatch through native APIs, and bind interactive approvals to the actual pending request. Keep these operations in the existing encrypted owner-only control room.

Execution order: (1) inspect installed gateway contracts and ticket native gaps; (2) add validated discovery/dispatch/approval transport and durable command lane; (3) render command picker and one-time approval/decline cards; (4) verify owner/room boundaries, stale approvals, duplicate/reconnect handling and responsive UI. Never fall back to model interpretation on unsupported commands, and never retry an uncertain mutation automatically. Structured encrypted button actions keep request IDs out of displayed chat text.

BLI-1853 tracks filtering discovery to supported connected-bot commands. The generic Hermes catalogue includes /reload-mcp, but it is not a bot command; catalogue membership does not establish execution capability. Do not add a reload workaround or present this as a missing bot feature. Alias/prefill directive support and permanent approval are outside this first slice. Commands that resolve to a skill/send directive enter the existing durable prompt queue. Checkpoints: read-only discovery and /status verified against installed Hermes; unit/integration fixtures; Storybook at 390/820/1440. No mutating live command tests or deployment in this task.

BLI-1853 completion (4 November 2026): native discovery now intersects the generic catalogue with reviewed bot handlers (help, commands, status, context, version, whoami, title) and advertised skills, respecting registry collisions and normalizing slash-prefixed names. Unknown plugin/quick commands remain hidden until reviewed. Both picker discovery and direct native dispatch enforce this filter; unsupported input never falls through to a model turn. /reload-mcp directs the user to manage connections in Hermes. No reload workaround or lifecycle operation was added.

Verification: 57 SDK tests and 7 core tests passed; core/SDK builds, web/SDK typechecks and targeted lint passed. Storybook checks cover commands and bound approval at 390/820/1180/1440px, with screenshots inspected. The installed native bridge reports 75 supported entries (reviewed commands plus skills); /status succeeds and /reload-mcp is refused locally. Existing Liven connection authenticated successfully and lists 22 tools, including liven_read_draft; tools.show exposes those tools for Bot Chat through lazy discovery although the initial session.info tools list omits them. No OAuth re-enrollment, mutating Liven call, live approval, private message submission, production connector restart, push or deployment was performed. Fresh-account installation/OAuth and a real encrypted approval roundtrip remain release/manual validation boundaries, not claimed as verified by these fixture tests.

## Human Liven profiles — 5 November 2026 (BLI-1848)

Approved scope: give people Keep basic / Link existing / Create a Liven profile from Edit profile. Reuse the accepted identity-only contract (BLI-1844) and Liven create-and-return (BLI-1871), targeting the current human account. Show unavailable/check-failure/retry states honestly; never silently hide the choice or imply a successful creation. Preserve explicit preview/crop/Apply, original Heard identity and description audience.

1. Implement and verify the human-first choice panel and basic-editor anchor, including disabled and temporary-error states.
2. Verify the actual controller sends create/select to the server for the current account, never context or messages. Cover human target binding and callbacks with unit tests and responsive browser fixtures at 390/820/1180/1440.
3. Before enabling production, complete shared HTTPS OAuth qualification, client configuration and migration checks (BLI-1849/BLI-1872). Mocked tests cannot clear this gate.
4. Separately define and build selected personal-context grants for named agents (BLI-1905), with Liven-owned storage/access contract, revocation, and action permissions distinct from profile linking. No Liven repository edits in this session.

## Messaging performance — 6 November 2026 (BLI-1827 / BLI-1829 / BLI-1909)

Decision: retain React/Matrix and existing accounts/crypto. Anagram was reviewed (BLI-1826), not integrated as a messaging engine. Use its bounded local message windows, per-chat request deduplication, cursor pagination and merge guards as references. Telegram supplies the complementary patterns: durable local message storage, incremental gap recovery, temporary typing notifications. Neither is a drop-in dependency. Preserve MIT notices if source is copied; do not copy Anagram's plaintext local history/media handling.

Evidence: HermesCommands publishes encrypted control snapshots every 15 seconds while idle. Live metadata-only probes: 50 events cover ~12.8 minutes and take 1.43–1.47s/request; 500 cover 127.5 minutes in 1.96s. Matrix recent-sync caching is event-based, so control traffic displaces messages. Larger history batches are a local mitigation, not the final architecture. Actual Safari decrypt/render timings remain unmeasured.

1. Baseline and reproduction (BLI-1829). Add opt-in, local-only timings for client resume, cached timeline restore, history requests, key wait/decryption and first visible message. Capture counts/elapsed durations only, never bodies, tokens or private identifiers; no remote telemetry. Compare human DM, AI character DM and Hermes room on same device/network. Fixtures: idle 1h/24h, 10,000 control events, cache present/absent, missing keys, reconnect. Checkpoint: identify network vs crypto vs rendering cost before claiming gains.
2. Stop control traffic entering conversation history (BLI-1909). Design and verify an authenticated encrypted control channel separate from the message timeline. Evaluate existing SDK encrypted to-device support first, including multi-device delivery, offline/new-device bootstrap and request/current-snapshot semantics; if insufficient, compare a separate encrypted control room. Only ordinary typing uses Matrix ephemeral typing. Publish changes/requested snapshots, not idle timeline heartbeats. Fresh run-bound approval validation and revocation stay intact. Acceptance: zero idle control/heartbeat events in the conversation over 24h; command discovery and approval changes remain available promptly while connected; stale approvals rejected. Preserve room/account IDs, messages, attachments and Hermes sessions.
3. Durable encrypted recent-message cache (BLI-1829, after baseline; can develop alongside channel). Store a bounded window of actual message ciphertext/event IDs per account/device/room, independent of control snapshots. Retain relation/redaction information and sync/gap checkpoints; restore through Matrix crypto, do not persist plaintext message bodies. Cache quotas, logout wipe, corruption/eviction fallback and key-loss behavior explicit. Acceptance: revisiting a cached room requires zero history-network requests to display its recent messages, while incremental sync reconciles edits/deletions/new arrivals without duplicates or false complete-history claims.
4. Nonblocking catch-up and legacy backlog recovery (BLI-1829, after 2/3). Show disk window first; fetch deltas in background; deduplicate per-room loads and cancel on navigation; load older pages on demand with stable scroll anchors. Backfill legacy control-heavy rooms using adaptive bounded batches and save progress so reopening does not rescan. Do not delete historical ciphertext or filter all encrypted events blindly. Missing keys cannot leave indefinite loading. Acceptance: cold cache can reach latest real messages through a 24h legacy backlog; interruption/retry resumes without skipping messages.
5. Rendering/media tuning (BLI-1908 plus measured follow-ups). Reuse persistent avatar cache; preserve layout through media decode; investigate visible-window rendering/virtualization only if measured long-thread DOM work warrants it. Adopt Anagram's bounded-window/concurrent-merge patterns, not its protocol. Acceptance: no reaction/scroll shifts, no repeat avatar fetch on cached revisit, stable keyboard/older-history anchoring.
6. Qualification and release. Same-account/device benchmark on physical iPhone Safari, iPad and desktop, warm/cold/offline/reconnect. Proposed targets, not achieved claims: warm visible messages p95 under 500ms after client readiness; cold latest message p95 under 3s on defined normal network; no growing idle-time penalty; no regression for ordinary chats. Measure app bootstrap separately. Validate multi-device key recovery, approval freshness, edits/deletes and storage eviction. Release connector/control protocol compatibly with web; preserve fallback during rollout. End with measured before/after report. No protocol migration or production change authorized by this planning increment.

References: https://github.com/lnbits/anagram (local reviewed snapshot 0bca0c7, src/stores/messageStore.svelte.ts loadMessages/loadOlderMessages); https://core.telegram.org/tdlib/getting-started ; https://core.telegram.org/api/updates ; https://core.telegram.org/bots/api#sendchataction .


## BLI-1910 — Fresh Hermes sessions (6 November)

Approved: current shared Bot Chat remains until owner chooses Start fresh. Preserve Matrix history and old desktop session.

1. Native session.create with stable request ID and inherited supported launch settings; encrypted session ID/model metadata.
2. Persist session selection locally; serialize fresh actions with turns and reject stale source session. Optional reviewed text handover, no images/history copied. Commands follow active binding; stale queued approvals rejected.
3. Profile confirmation with optional summary, current shared/dedicated session and session-default model. Pending/result/error states.
4. Verify native contract, replay/restart/order and invalid actions, browser confirmation/cancel/status, typecheck/build. No production session reset during development.

Dedicated session browsing/switch-back and automatic model-written summary generation are later increments; first release supports reviewed user-supplied handover. No keep-alive traffic.

BLI-1910 implementation complete locally: native capability-gated create with stable request identity; persistent selected session and serial boundary; reviewed text-only handover; session-bound approvals; profile confirmation/cancel/error/status and model display. 65 connector/native tests plus 13 core tests pass, including execution of embedded Python dispatch with fake RPCs. Two browser checks pass at 320/390/1440px. Mobile screenshot inspected, typechecks/lint and production build pass. No production session created, no connector restart, no commit/push/deploy. BLI-1911 tracks generated summaries and selecting prior sessions. Live fresh-session acceptance remains after deployment and explicit user action.
