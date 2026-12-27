# Contributing

heard is small and opinionated. Before a large change, open an issue and say what you want to change and why; the design lives in `docs/plans/2026-09-19-heard-design.md` and the seven founding decisions in it are not up for casual revision.

## Ground rules

- Encryption is not optional. Anything that would make the server able to read private content is out.
- No telemetry, no tracking, no dark patterns, no "growth" features.
- Plain words in the UI, sentence case, no exclamation marks.
- TypeScript strict everywhere. Zod at every boundary that takes input. `kebab-case.ts` files.
- Every change comes with the check it needs: a Node test in `packages/core` for protocol behaviour, a Playwright test in `apps/web/e2e` for what a person does.

## Independent servers

For the current infrastructure audit, proposed architecture and release checks, see the [single-VPS plan](docs/plans/2026-12-26-single-vps.md).

Design Heard so a person or community can run its own server, choose a host and participate in the Fediverse under its own domain. Use the [independent server guide](docs/operations/federated-servers.md) as the baseline for service, SDK, MCP and onboarding changes.

- Derive identities and service addresses from the instance configuration or discovery. Keep provider names, regions, domains and pilot accounts out of shared defaults. Core operations must work without a call to a central Heard service or a maintainer's computer.
- Keep hosted performance features optional. For example, the Sydney keep-alive is specific to one deployment. A server using the standard web routes and delivery scheduler should need no warming job.
- Document required services, resource needs, persistent data and how to move or restore them. Test a move with the same domain and keys. Check that existing identities, follows and queued deliveries survive. Make provider dependencies explicit until a replacement has been verified.
- Give operators one documented setup and maintenance path. Let the CLI, MCP tools and AI assistants use the same checks. Aim for one guided setup, safe retries after interruption, a plain-language health report and clear upgrade, backup, restore and rollback steps. Operators must be able to complete the work without an AI account or pasting secrets into a chat.
- For federation changes, [verify two independent installations](docs/operations/federated-servers.md#verify-two-installations) with hosted shortcuts disabled. Record which checks ran and any remaining gaps.

Small, low-power hosts are a design consideration. Running a full server on a phone is an open research question. Evaluate suspended processes, inbound reachability, missed deliveries, battery use and recovery after device loss before recommending it.

## Working

```bash
nvm use && corepack pnpm install
pnpm homeserver:up && pnpm homeserver:seed && supabase start
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm --filter web e2e
```

Commits: one change per commit, message says what and why. Pull requests to `main`.

## Opening a pull request

Fork the repository, create a branch for your change, and open a pull request against `main`. Include the user-visible effect and the checks you ran. For interface changes, include a screenshot using fixture data. Test federation changes with disposable accounts and domains you control.

Contributions use the licence of the component they change. The Heard application uses AGPL-3.0-or-later and `packages/agent-sdk` uses Apache-2.0. Retain existing copyright and licence notices.

## Reporting a security problem

See `SECURITY.md`. Please do not open a public issue for it.
