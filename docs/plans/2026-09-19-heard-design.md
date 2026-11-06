# heard — product and architecture design

**Date:** 2026-09-19 · **Owner:** Brad Down · **Status:** Approved design, pre-implementation
**Repo:** `heard` (standalone, open source) · **Linear:** Blitters team, project "heard"

## 1. Why heard exists

heard is a private, messaging-based social platform for family and friends. It exists because platforms, politics and algorithms should not decide who gets heard.

Principles carried from Brad's writing and the Business OS canon:

- Freedom of speech. Privacy and personal sovereignty. People control what they say, send and receive.
- Open protocol messaging: nobody controls your message, timing or audience except your audience.
- Protect the channel from spam, fraud and abuse without becoming a moral gatekeeper.
- No advertising, no behavioural targeting, no data harvesting. Users own and can export their data.
- Humans and agents side by side. An agent is a member with identity and accountability, never hidden automation.
- Plain words, sentence case, proof over adjectives.

Closest prior thinking: the 2026-05 SecureComm PRD (Blitters vault, Elon folder), which deliberately excluded a consumer social messenger. heard is that excluded product, keeping the trust ideas.

## 2. Decisions (2026-09-19)

| #   | Decision                    | Choice                                                                                                                                           |
| --- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1  | Relationship to Business OS | Standalone product. Borrows BOS security baseline, route patterns and UI conventions. Not an estate service; families are not companies.         |
| D2  | Privacy model               | End-to-end encrypted, server blind, for all private rooms.                                                                                       |
| D3  | Public surface              | A public profile is a broadcast group only the owner posts to; others comment and react. Public profiles are readable by anyone and unencrypted. |
| D4  | Commercial model            | Open source. No paid model for now.                                                                                                              |
| D5  | Clients                     | Monorepo from day one: shared TypeScript core, Next.js installable web app, Expo mobile app.                                                     |
| D6  | Agents                      | Bring your own agent through an open API. heard hosts no models.                                                                                 |
| D7  | Backbone                    | Matrix protocol. heard is the opinionated product layer; encryption, federation and the bot ecosystem are borrowed.                              |

## 3. Architecture

Four pieces on one open protocol.

- **Homeserver.** Tuwunel (maintained continuation of conduwuit): single Rust binary, embedded database, on Railway with a volume and scheduled backups. Fallback: Synapse. It stores encrypted blobs and room metadata and cannot read private content.
- **heard service.** Small API for what Matrix does not do: invite codes, agent registration, push gateway (Web Push and Expo push), and a directory limited to existing connections. Next.js route handlers in `apps/web` on Vercel. Talks to the homeserver with an admin token. Own small tables in Supabase Postgres (invites, agents, push subscriptions). Never message content.
- **Clients.** `packages/core` wraps matrix-js-sdk and holds the heard domain model (groups, posts, comments, agents). `apps/web` (Next.js, PWA, Tailwind + shadcn). `apps/mobile` (Expo, NativeWind). Shared design tokens in `packages/ui`.
- **Encryption.** Web: matrix-js-sdk with the official Rust crypto (WebAssembly). Mobile: Rust crypto through a native module. This is the main technical risk; a spike proving an encrypted round trip on Expo happens in week one, before UI is built on it.

## 4. Group model

Every heard surface is a Matrix room carrying a heard type in room state (`au.heard.group`: `profile` | `shared` | `dm`).

- **Profile.** Created at signup. Posts are a custom event type (`au.heard.post`) gated by power level so only the owner can send one. In an encrypted (connections-only) profile the server cannot see event types, so heard clients enforce owner-only posting when rendering (`isValidPost`); the server enforces it directly only in public, unencrypted profiles. Comments are threaded replies (`m.thread`) to a post; reactions are `m.reaction`. Public profile: join rule public, history world-readable, unencrypted. Connections-only profile: invite-only and encrypted. Following = joining the profile room. Blocking = kick + ban.
- **Shared group.** Encrypted room, everyone posts and chats. Join by invite or a revocable link. Admins are room power levels.
- **DM.** Encrypted room flagged direct, two or more people. A DM that grows is just a group.
- **Media.** Encrypted on device before upload for private rooms; plain for public profiles. Homeserver media repo.
- **Your data.** Client-side export of every room, decrypted on device, to a portable archive. Account deletion deactivates and redacts. Anyone can self-host. Federation is off in alpha until block, ban and report exist.

## 5. Agents

An agent is a member, never a feature.

- **Identity.** Own account on the heard server, registered by a person who manages it. Profile shows manager and a self-declared runtime label. Own encryption keys.
- **Membership.** Any member with invite rights adds an agent. Agent badge in the group. Admins can remove it; groups can set "no agents". It receives exactly what a member receives.
- **Open API.** The Matrix client API is the API; any Matrix bot library works. `packages/agent-sdk` (Node) adds heard concepts: onPost, onComment, onMention, post, reply, react, room memory. Ships an MCP server so Claude Code, Hermes or OpenClaw join as tools.
- **Responsibility.** What an agent does with content is the owner's business and visible to the group. heard pays no inference. Abuse controls as for people: rate limits, kick, ban.

## 6. Identity and onboarding

- Username on the heard server, no phone number, no contact upload. Email optional, recovery only.
- Member invitations: any signed-in member can email someone a join link. The recipient does not enter a code; an expiring token in the link validates the invitation. Existing invite-code links remain compatible. This replaces the original alpha code-management UI (November 2026).
- Encrypted key backup on by default; recovery phrase shown once at signup with a plain warning. New device approved from an existing device with one confirmation.
- Connect by profile link or QR. No stranger search in v1.
- First run: display name and photo, then create the first group and invite people.

## 7. Repo, hosting, licence

- pnpm + Turborepo. `apps/web`, `apps/mobile`, `apps/homeserver` (Tuwunel config + Dockerfile), `packages/core`, `packages/ui`, `packages/agent-sdk`, `packages/config`.
- Homeserver on Railway (volume + backups). Web and heard service on Vercel. Small Postgres on Supabase.
- Licence: AGPL-3.0 for the product; Apache-2.0 for `agent-sdk`. Name, domain and brand remain Brad's.
- Domain: placeholder. The Matrix server name is permanent once people sign up; decide before the first real user.

## 8. Testing

- Golden test: two people and one agent exchange encrypted messages in a shared group and the agent replies to a mention, end to end against a local homeserver in Docker.
- Vitest for `core` and `agent-sdk`. Playwright for web. Maestro for mobile once the crypto spike passes.

## 9. Out of scope for v1

Payments, public search or discovery, voice and video, federation with other servers, Nostr bridge, moderation beyond block/ban/report, any hosted model.

## 10. Risks

1. Rust crypto on Expo. Spike week one. Fallback: web-first, mobile as a wrapped web view until solved.
2. Encryption UX losing family users. Recovery flow is designed before the feed.
3. Riding the Matrix roadmap. Keep heard logic in `packages/core`, not in room hacks.

## 11. Sources consulted

- Obsidian, Brad Personal: `Personal Social Media/Brad Vision for Kudosity.md` ("I don't like platforms, politics or algorithms deciding who gets heard").
- Obsidian, Blitters: `Business OS/00 — Business OS — Current Canon.md`; `Elon/SecureComm Marketplace - Unified PRD v3.md`; `Elon/High-Performance Messaging Platform Architecture.md`; `Elon/soul.md`; `Ideas/Operator Interface.md`.
- business-os repo: `bos-platform/docs/security-baseline.md`, `docs/ui-standard.md`, `docs/development/architecture-and-conventions.md`.
