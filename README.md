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
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

Design: `docs/plans/2026-09-19-heard-design.md`. Plan: `tasks/plan.md`.
