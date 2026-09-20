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

- [x] T18 Block, ban, report
- [x] T19 Export archive and account deletion
- [x] T20 New device approval

## Phase 5: Mobile

- [ ] T21 Expo shell (login, feed, DM, group)
- [x] T22 Push notifications: Web Push verified on iPhone in production 2026-09-20; Expo push split into its own ticket (waits on T21)

## Phase 6: Ship the alpha

- [~] T23 Deploy: decisions made (heardme.app, federation off, admin@blitters.com); Supabase project live with migrations + first invite; Vercel project created; remaining: Vercel git/root/env/domain, Railway Tuwunel, DNS, first accounts, smoke test, backup rehearsal (see `docs/deployment.md`)
- [x] T24 Licence and public repo docs
- [ ] Checkpoint E: family and friends invited (after T23; needs domain and hosting accounts)
