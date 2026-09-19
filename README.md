# heard

A private, messaging-based social platform for family and friends. No advertising, no behavioural targeting, no data harvesting. Built on the Matrix protocol. Open source.

Platforms, politics and algorithms should not decide who gets heard.

## Layout

- `apps/web` — Next.js web app and the heard service routes
- `apps/mobile` — Expo app
- `apps/homeserver` — Tuwunel homeserver for local development
- `packages/core` — shared Matrix client wrapper and heard domain model
- `packages/ui` — shared design tokens and primitives
- `packages/agent-sdk` — bring-your-own-agent SDK and MCP server
- `packages/config` — shared TypeScript, ESLint and Prettier config

## Develop

```bash
nvm use            # Node 22
corepack pnpm install
pnpm homeserver:up && pnpm homeserver:seed   # Tuwunel on :6167 (Docker)
supabase start                                # heard service tables on :54321 (Docker)
cp apps/web/.env.example apps/web/.env.local  # then fill in the local Supabase service key
pnpm --filter web dev
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm --filter web e2e                         # Playwright, iPhone viewport, needs both stacks up
```

Local signup uses the seeded invite code `heard-dev-invite`.

Design: `docs/plans/2026-09-19-heard-design.md`. Plan: `tasks/plan.md`.
