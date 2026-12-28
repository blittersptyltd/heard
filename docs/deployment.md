# Deploying heard

For an independent installation, use the [self-hosting guide](operations/federated-servers.md). The providers and regions below describe the hosted deployment.

heard is three services: a Tuwunel homeserver (Railway), the web app plus its small service (Vercel), and a Postgres for that service (Supabase). This is the runbook for the first hosted alpha. Nothing here is automated yet; every step is deliberate, and nothing deploys from Git until the environment exists.

Blitters accounts only. The Kudosity Vercel and Supabase organisations are not to be used for heard.

## Account security routing (23 October 2026)

Password recovery and optional authenticator/SMS MFA are enabled in production.
`matrix.heardme.app` now routes through the Railway `heard-auth-gateway` service,
which reaches Tuwunel only over `http://tuwunel.railway.internal:8008`. Tuwunel
has no public custom domain, Railway service domain or TCP proxy. Do not recreate
a direct public route: it would bypass MFA.

VentraIP's `matrix` CNAME is `9cr75vtx.up.railway.app` (TTL 300). The existing
`_railway-verify.matrix` TXT record is unchanged. The domain attachment is now
`cb722072-1aca-48e3-b66e-2af972eecf14` on gateway service
`7e2e90c8-4898-4d35-9eec-9ecf100a87b0`. The original direct URLs and bootstrap
steps below are historical; preserve the gateway boundary on future deploys.

Vercel production has `AUTH_SECURITY_ENABLED=true` and a sensitive
`AUTH_GATEWAY_KEY` shared with the gateway. Operator-assisted initial recovery
requires a separate server-only `OPERATOR_RECOVERY_KEY` and an explicit
`OPERATOR_RECOVERY_ENABLED=true`. Remove the key and disable the flag after use. See the [rollout and recovery procedure](plans/2026-10-23-account-security-rollout.md).

## Server ownership and web administration

New self-hosted configurations use `OPERATOR_ACCESS_MODE=server-only`. This closes
the operator pages, their browser APIs and the reports list. Members can still
submit reports. Infrastructure administrators can manage the deployment through
their existing server and database controls.

Existing deployments with an explicit Matrix allowlist retain their current
access until cutover. Set `OPERATOR_ACCESS_MODE=server-only` to close browser
administration even if the allowlist still contains an old operator. Clear
`OPERATOR_USER_IDS` when retiring those accounts from the operator role.

Provision the intended owner through an infrastructure database connection in
`heard_admin.primary_owner`. The singleton row records the operator's display
name, contact email and immutable ID. It starts pending with no issuer, subject
or activation time. Ordinary sign-up, email recovery and the application
service role cannot claim or transfer it. Provisioning this row alone does
not provide an interactive admin login. Before retiring the last working
operator, verify the new gateway sign-in and recovery using a spare key.

## Decisions that must be made first

| Decision                       | Why it matters                                                                                                                                     |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server name (the domain)       | It is the suffix of every user id (`@brad:heardme.app`). Tuwunel cannot change it without a database wipe. Choose it before the first real signup. |
| Federation on or off           | Off keeps every account on our server and every message inside it. On lets people talk to the wider Matrix network but exposes the server to it.   |
| Where the homeserver lives     | Users are `@name:<server name>`; the homeserver itself runs at `matrix.<server name>`. Delegation (below) joins the two.                           |
| Security and conduct addresses | `SECURITY.md` and `CODE_OF_CONDUCT.md` carry placeholders until real Blitters addresses exist.                                                     |

## Provisioned so far (2026-09-20)

| Piece    | State                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Supabase | Project `heard` (ref `ofrahpygjtgbkypojgiu`, Blitters org, Sydney). Migrations 0001 to 0004 applied. First invite code inserted (10 uses, 60 days).                                                                                                                                                                                                                                                                                        |
| Vercel   | Project `heard` in the Blitters team: GitHub connected, Root Directory `apps/web`, Next.js preset, all 15 production env vars set, `https://heardme.app` live with TLS; delegation, signup page, PWA files and push gateway verified through it. First production deploy is Ready; the `*.vercel.app` URL sits behind Vercel Authentication, the custom domain will not. Functions pinned to Sydney (`regions` in `apps/web/vercel.json`). |
| Railway  | Project `heard` (Blitters workspace), service `tuwunel` from the official image, volume at `/var/lib/tuwunel`, live at `https://tuwunel-production-87da.up.railway.app`. `https://matrix.heardme.app` live with TLS. Accounts `admin` and `service` registered. Backups schedule and image pin still to do.                                                                                                                                |
| DNS      | Done 2026-09-20 at nameserver.net.au: A `heardme.app` and `www` (Vercel), CNAME `matrix` and the ownership TXT (Railway). Both hosts serve Let's Encrypt certificates. `www` redirects to the apex.                                                                                                                                                                                                                                        |

## Layout

```
heardme.app            Vercel: web app + heard service, serves /.well-known/matrix/*
matrix.heardme.app     Railway: Tuwunel, volume for the database, bucket for media
<supabase project>       Supabase: invites, signup_attempts, agents, reports, push_subscriptions
```

Delegation: `heardme.app/.well-known/matrix/client` tells clients the homeserver is at `https://matrix.heardme.app`, and `/.well-known/matrix/server` tells other homeservers the same (only used once federation is on). Both are served by the web app from `NEXT_PUBLIC_HOMESERVER_URL`; nothing to configure beyond that variable.

## 1. Supabase

1. Create a project in the Blitters organisation. Region: Sydney.
2. Apply the migrations from the repo root:

   ```bash
   supabase link --project-ref <ref>
   supabase db push
   ```

3. Confirm with the table editor that `invites`, `signup_attempts`, `agents`, `reports` and `push_subscriptions` exist, RLS is on, and only `service_role` has grants. The migrations do this; check anyway.
4. Insert the first invite codes (the web app has no admin UI for this yet):

   ```sql
   supabase db query --linked --project-ref ofrahpygjtgbkypojgiu \
     "insert into public.invites (code, created_by, uses_left, expires_at) values ('<random code>', null, 5, now() + interval '30 days')"
   ```

5. Copy the project URL and the **legacy `service_role` JWT** for step 3 (`supabase projects api-keys --project-ref <ref>`). The newer `sb_secret_...` key is rejected by this project's API with "Invalid API key", which surfaces as "something went wrong" on signup. The key is never sent to the browser and lives only in Vercel's server env.

## 2. Homeserver on Railway

The community "Tuwunel" template on Railway is unverified, has no deployments and prompts interactively, so heard runs the official image as a plain service instead. From a logged-in terminal (`railway whoami`) in `apps/homeserver`:

```bash
railway init --name heard --workspace 309d6383-8fb8-46fe-8355-2930ebe3eac4   # Blitters workspace (done 2026-09-20)
railway add --image ghcr.io/matrix-construct/tuwunel:latest --service tuwunel --json \
  --variables "TUWUNEL_SERVER_NAME=heardme.app" --variables "TUWUNEL_REGISTRATION_TOKEN=<token>" \
  --variables "TUWUNEL_ADDRESS=0.0.0.0" --variables "TUWUNEL_PORT=8008" --variables "PORT=8008" \
  --variables "TUWUNEL_DATABASE_PATH=/var/lib/tuwunel" \
  --variables "TUWUNEL_ALLOW_REGISTRATION=true" --variables "TUWUNEL_ALLOW_GUEST_REGISTRATION=false" \
  --variables "TUWUNEL_ALLOW_FEDERATION=false" \
  --variables "TUWUNEL_ALLOW_PUBLIC_ROOM_DIRECTORY_OVER_FEDERATION=false" \
  --variables "TUWUNEL_ALLOW_PUBLIC_ROOM_DIRECTORY_WITHOUT_AUTH=false" \
  --variables "TUWUNEL_WELL_KNOWN__CLIENT=https://matrix.heardme.app" \
  --variables "TUWUNEL_WELL_KNOWN__SERVER=matrix.heardme.app:443" \
  --variables "TUWUNEL_MAX_REQUEST_SIZE=25165824" --variables "TUWUNEL_DB_POOL_MAX_WORKERS=64" \
  --variables "TUWUNEL_ROCKSDB_DIRECT_IO=false" --variables "TUWUNEL_LOG=info" --variables "TUWUNEL_LOG_COLORS=false"
railway service link tuwunel
railway volume add --mount-path /var/lib/tuwunel --json     # database and media
railway domain --port 8008 --json                            # Railway-provided domain, for testing before DNS
railway domain matrix.heardme.app --port 8008 --json         # prints the CNAME for the registrar
```

Two of those variables are what make Tuwunel run on Railway at all. Railway caps a container at 1000 tasks and Tuwunel's database pool defaults to 1024 worker threads, so it dies at start with "Resource temporarily unavailable" until `TUWUNEL_DB_POOL_MAX_WORKERS` is lowered. `PORT=8008` is how Railway's proxy learns the port; without it every request is a 502. The sandbox has no io_uring, so RocksDB logs "CreateIOUring failed" once and carries on; direct I/O is off to match. Keep the default `ip_range_denylist`; the local override in `apps/homeserver/tuwunel.toml` exists only because the dev gateway is on a private address.

Variables can be changed later with `railway variable set KEY=value --service tuwunel`. Nested keys use double underscores. `TUWUNEL_NEW_USER_DISPLAYNAME_SUFFIX` must be set to an empty string in the dashboard (the CLI refuses empty values); Tuwunel's default appends an emoji to every display name.

DNS for the homeserver, at nameserver.net.au (zone `heardme.app`), as printed by the custom-domain command on 2026-09-20:

| Type  | Host                     | Value                                                                             |
| ----- | ------------------------ | --------------------------------------------------------------------------------- |
| CNAME | `matrix`                 | `uj34bfzt.up.railway.app`                                                         |
| TXT   | `_railway-verify.matrix` | `railway-verify=88baf7e7864671a9611a7bc3a7c77f5e585c6c091567fd9af462d4d6c023a3df` |

Both are required: the CNAME routes traffic, the TXT proves ownership. Railway answers 404 on the domain until the TXT is verified, then issues the certificate. `railway domain status matrix.heardme.app` shows progress.

Then, in the dashboard:

1. Nothing more for the domain once DNS is in place.
2. Turn on volume backups: daily and weekly schedules on the service's volume.
3. Pin the image to the current release tag (`v1.9.1` at the time of writing) so an upstream change never lands unreviewed.
4. Register the first two accounts, in this order. `admin` first, because the first account becomes the homeserver admin; then `service`, a plain account the heard service uses to read public profiles for logged-out visitors. Each gets its own strong password (the service one goes into `HOMESERVER_SERVICE_PASSWORD` on Vercel). Until DNS moves, use the Railway-provided URL in place of `https://matrix.heardme.app`.

   ```bash
   cd apps/homeserver
   HEARD_HOMESERVER_URL=https://matrix.heardme.app HEARD_REGISTRATION_TOKEN=<token> HEARD_PASSWORD=<admin password> pnpm register admin
   HEARD_HOMESERVER_URL=https://matrix.heardme.app HEARD_REGISTRATION_TOKEN=<token> HEARD_PASSWORD=<service password> pnpm register service
   ```

5. Check:

   ```bash
   curl https://matrix.heardme.app/_matrix/client/versions
   curl https://matrix.heardme.app/_matrix/client/v3/register -X POST -d '{}'   # expect a UIA 401 listing m.login.registration_token
   ```

## 3. Web app and heard service on Vercel

1. The project `heard` exists in the Blitters Vercel team with `blittersptyltd/heard` connected (`vercel link --project heard --scope blitters-540bbe21` in `apps/web`, then `vercel git connect https://github.com/blittersptyltd/heard`). Two settings have no CLI and were set through the REST API (`PATCH /v9/projects/heard`; the dashboard equivalent is Settings, General): Root Directory `apps/web` and Framework Preset Next.js. The build command lives in `apps/web/vercel.json`: `cd ../.. && pnpm turbo run build --filter=web`, so the workspace packages (`@heard/core`, `@heard/ui`) build before the app. Vercel reads `packageManager` from the root `package.json`, so pnpm 11 is used without extra settings. Production deploys come from `main` after that.
2. Set the Production environment variables. Every key in `apps/web/.env.example` is required; the service refuses to start with a missing one and names the key, never the value.

   | Variable                                            | Production value                                                                                      |
   | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
   | `NEXT_PUBLIC_HOMESERVER_URL`, `HOMESERVER_URL`      | `https://matrix.heardme.app`                                                                          |
   | `ACCOUNT_SECURITY_APP_URL`                          | `https://heardme.app` (trusted origin for recovery-email links)                                       |
   | `NEXT_PUBLIC_SERVER_NAME`                           | `heardme.app`                                                                                         |
   | `HOMESERVER_REGISTRATION_TOKEN`                     | The Tuwunel token                                                                                     |
   | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`         | From step 1                                                                                           |
   | `IP_HASH_SALT`                                      | `openssl rand -hex 24`                                                                                |
   | `SIGNUP_RATE_LIMIT_MAX`                             | Leave unset (default 10 per IP per 15 minutes)                                                        |
   | `HOMESERVER_SERVICE_USER` / `_PASSWORD`             | `service` and its password                                                                            |
   | `APP_ENCRYPTION_KEY`                                | `openssl rand -hex 32`                                                                                |
   | `OPERATOR_USER_IDS`                                 | Explicit legacy web operator IDs during migration                                                     |
   | `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | `pnpm --filter web exec web-push generate-vapid-keys`, once                                           |
   | `VAPID_SUBJECT`                                     | `mailto:` a real Blitters address                                                                     |
   | `PUSH_GATEWAY_URL`                                  | `https://heardme.app/api/push/_matrix/push/v1/notify`                                                 |
   | `RESEND_INBOUND_WEBHOOK_SECRET`                     | Optional. Resend webhook signing secret (`whsec_…`), see [support email](operations/support-email.md) |
   | `RESEND_INBOUND_API_KEY`                            | Optional. Resend Full access key for forwarding support mail                                          |

   From a terminal in `apps/web` after linking, each value goes in with `printf '%s' "<value>" | vercel env add <KEY> production`.

   Preview deployments get their own set, pointed at a separate homeserver and Supabase project, or none at all. Never point a preview at production data.

3. The domain `heardme.app` is attached to the project (`vercel domains add heardme.app heard`). DNS at nameserver.net.au, as printed by `vercel domains verify heardme.app` on 2026-09-20:

   | Type | Host | Value          |
   | ---- | ---- | -------------- |
   | A    | `@`  | `216.150.1.1`  |
   | A    | `@`  | `216.150.16.1` |

4. Pushes to `main` deploy production. Deployment URLs under `*.vercel.app` are behind Vercel Authentication by default (Standard Protection), so probes go through the custom domain once DNS resolves. Check delegation and the gateway:

   ```bash
   curl https://heardme.app/.well-known/matrix/client     # {"m.homeserver":{"base_url":"https://matrix.heardme.app"}}
   curl https://heardme.app/.well-known/matrix/server     # {"m.server":"matrix.heardme.app:443"}
   curl -X POST https://heardme.app/api/push/_matrix/push/v1/notify -H 'content-type: application/json' -d '{"notification":{"devices":[]}}'   # {"rejected":[]}
   ```

## 4. Smoke test (a real phone)

On an iPhone in Safari:

1. Open `https://heardme.app/signup`, use an invite code, write down the recovery key. Land on `/home`.
2. Add to Home Screen, open from there, turn on Notifications on `/home` (Web Push on iOS works only for the installed app over HTTPS).
3. From a second account: connect, accept, send a DM, post with a reaction and a comment, create a herd and join by link, invite an agent (`heard-mcp`) and see it answer.
4. Sign out, sign in on a second browser: approve the device from the first, or use the recovery key.
5. Close the app; send a DM from the other account; a notification arrives; tapping it opens the DM.
6. Export and delete a throwaway account from `/settings/data`; confirm the homeserver and Supabase hold nothing for it.

## 5. Backup rehearsal

Before anyone real signs up:

1. In Railway, take a manual backup of the Tuwunel volume.
2. Restore it. Railway mounts the restored copy as a new volume at `/data` and keeps the old one; review, then deploy.
3. Sign in and read a message that existed before the backup.
4. Record the date and outcome in Linear (BLI-1024).

Media lives in the bucket, not the volume; it is not part of a volume backup. Bucket versioning or a periodic copy is the media backup and is a follow-up once media volume is known.

## Security checklist

From the BOS security baseline, applied to heard:

- [ ] `SUPABASE_SERVICE_ROLE_KEY`, `HOMESERVER_REGISTRATION_TOKEN`, `APP_ENCRYPTION_KEY`, `VAPID_PRIVATE_KEY` and the service password are set only as server env vars, only in the intended environment.
- [ ] RLS on every table; only `service_role` has grants (migrations 0001 to 0004).
- [ ] Preview and Production env vars are separate. Previews never see production data.
- [ ] Registration stays token-only; `TUWUNEL_ALLOW_REGISTRATION` is on only because the heard service registers through the token.
- [ ] Federation matches the decision above. Off means `TUWUNEL_ALLOW_FEDERATION=false` and the server well-known is inert.
- [ ] Verify the intended operator access mode and confirm an ordinary account cannot access admin APIs.
- [ ] Volume backups scheduled and one restore rehearsed.
- [ ] Tuwunel image pinned to a release tag.
- [ ] Smoke test above completed on a phone.
- [ ] Rotate any secret that was ever pasted anywhere other than the platform's env settings.

## Local development stays separate

`apps/homeserver` is the local Tuwunel, server name `localhost`, and never production. The dev push gateway address (`172.17.0.1`) and the cleared `ip_range_denylist` there are local-only.

### Cloudflare Access owner sign-in

Create a dedicated SaaS OIDC application in Cloudflare One. Register the exact
HTTPS redirect URL `https://<instance>/api/operator/sso/callback`, enable S256
PKCE and request the `openid` and `email` scopes. Allow only the intended
operator's verified mailbox. Require WebAuthn on this application and enroll a
second key. Test each key in a fresh Access session. Scope the policy to this
application so the social login at `/login` keeps working during enrollment.

Set server-only variables `OPERATOR_CF_TEAM` (team name), `OPERATOR_CF_CLIENT_ID`
and `OPERATOR_CF_CLIENT_SECRET`. The redirect origin comes from
`ACCOUNT_SECURITY_APP_URL`. Use `/server-admin` for the independent sign-in.
An exact email match to the pending owner permits an enrollment screen only.
Compare the subject from both successful key tests. The infrastructure operator
can then bind the directory row to the exact issuer and subject. In a database
console use bound parameters for this conditional update:

```sql
update heard_admin.primary_owner
set issuer = $1, subject = $2, activated_at = now()
where email = $3 and activated_at is null
returning id;
```

Use the app-specific Cloudflare issuer shown in its OIDC settings. After the
binding, sign in again, verify the independent console, and then clear
`OPERATOR_USER_IDS` to retire Matrix operator access. `server-only` disables
both browser paths. Clear the owner binding at the database to revoke all owner
sessions immediately. Cloudflare sign-in sessions last up to 30 minutes for the primary
owner and 10 minutes for delegated staff. An earlier identity token expiry takes
precedence. Local owner sessions last one hour. An approved update continues
on the runner even if the browser session expires.

### Delegate staff access

Sign in as the primary owner at `/server-admin` and open **Administrators and moderators**.
Add the person's sign-in email address and choose a role. Include that mailbox in
the existing Heard Admin Access policy with the same MFA requirement. The staff member
uses `/server-admin` for their first sign-in, which binds their Cloudflare identity.

Moderators can review and resolve reports. Administrators also manage accounts,
invitations and server settings. The primary owner controls the staff directory.
Removing a staff member revokes Heard access on their next request. Remove their
mailbox from the Cloudflare application policy when offboarding them.

**Alerts** shows the primary owner and administrators new invitation requests,
issued invitations, completed signups, AI account requests and reports. Each
operator has their own unread count. Alerts begin when the database migration runs.

### Infrastructure on the admin overview

On Vercel the web app reports its runtime region automatically. For other services,
set `HEARD_INFRASTRUCTURE` in the web server environment to a JSON array of display
labels. For example:

```json
[{ "service": "Matrix homeserver", "provider": "Self-hosted", "location": "London, UK" }]
```

Update these labels when moving a service. Only the authenticated operator overview
returns them. Use a distinct service name for each row.
