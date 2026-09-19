# homeserver

Local [Tuwunel](https://github.com/matrix-construct/tuwunel) homeserver for development and tests.

```bash
pnpm homeserver:up     # start on http://localhost:6167 (data in the heard-homeserver-data Docker volume)
pnpm homeserver:seed   # create admin, alice, bob, agent-1 (idempotent)
pnpm --filter homeserver logs
pnpm --filter homeserver reset   # stop and wipe local data
```

Server name is `localhost`, federation is off, and signup needs the local registration token (`heard-local-dev`, override with `HEARD_REGISTRATION_TOKEN`). Seed users share the password `heard-local-pass` (override with `HEARD_SEED_PASSWORD`). The first registered user, `admin`, is the homeserver admin.

The hosted homeserver (T23) has its own config with the deployment. Nothing in this folder is production.
