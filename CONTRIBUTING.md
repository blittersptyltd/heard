# Contributing

heard is small and opinionated. Before a large change, open an issue and say what you want to change and why; the design lives in `docs/plans/2026-09-19-heard-design.md` and the seven founding decisions in it are not up for casual revision.

## Ground rules

- Encryption is not optional. Anything that would make the server able to read private content is out.
- No telemetry, no tracking, no dark patterns, no "growth" features.
- Plain words in the UI, sentence case, no exclamation marks.
- TypeScript strict everywhere. Zod at every boundary that takes input. `kebab-case.ts` files.
- Every change comes with the check it needs: a Node test in `packages/core` for protocol behaviour, a Playwright test in `apps/web/e2e` for what a person does.

## Working

```bash
nvm use && corepack pnpm install
pnpm homeserver:up && pnpm homeserver:seed && supabase start
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm --filter web e2e
```

Commits: one change per commit, message says what and why. Pull requests to `main`.

## Reporting a security problem

See `SECURITY.md`. Please do not open a public issue for it.
