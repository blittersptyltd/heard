# Running an independent Heard server

Each installation needs a permanent HTTPS domain, its own Matrix homeserver and authentication gateway, its own Supabase database and Data API, and its own web service running this repository. A server operator controls its accounts, actor signing keys, media and deliveries. Two installations can use different hosting providers.

| Component                     | Operator configuration                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public identity and discovery | Set `NEXT_PUBLIC_SERVER_NAME` to the installation’s DNS name at build and runtime. Serve the Heard app at that origin. Route `/.well-known/webfinger`, `/ap/*`, public post links and the public media API through the same HTTPS frontend. Preserve the Host header and request path on inbox POSTs because both participate in signature verification.               |
| Matrix                        | Choose the same permanent Matrix server name before creating accounts. Point `NEXT_PUBLIC_HOMESERVER_URL` and `HOMESERVER_URL` at this installation’s gateway. Only the gateway should reach the underlying homeserver on its internal network. ActivityPub delivery runs over HTTPS independently of Matrix server-to-server federation.                              |
| Database                      | Apply the repository migrations in order to the installation’s own Supabase project. Supply its `SUPABASE_URL` and server-only service-role key. Generic Postgres alone also needs the PostgREST API and the roles the migrations use.                                                                                                                                 |
| Keys                          | Generate an independent `APP_ENCRYPTION_KEY`. Back it up along with the database containing encrypted actor keys. Restoring both preserves actor identity. Generate independent gateway, push, registration and cron secrets for this installation.                                                                                                                    |
| Delivery                      | Run the web process and call `GET /api/activitypub/deliver` once per minute with the installation’s cron bearer token. Hosted Vercel deployments use the schedule in `apps/web/vercel.json`. On another host, configure a system timer or equivalent scheduler using a secret file readable by that service. An HTTP 503 leaves pending deliveries eligible for retry. |
| Public reachability           | Allow outbound HTTPS and DNS resolution for remote actor documents and inboxes. Serve WebFinger as JRD and actor, object and collection URLs as ActivityStreams JSON. Keep reverse-proxy caching disabled for those routes so withdrawals take effect.                                                                                                                 |

Build from the repository root with `corepack pnpm install --frozen-lockfile` followed by `corepack pnpm turbo run build --filter=web`. Run `corepack pnpm --filter web start` behind the public HTTPS proxy. The [Compose configuration](../../deploy/compose.yaml) sets the web and gateway URLs for the operator's domain. Use a 32-byte hex encryption key, independent random secrets for registration, IP hashing, the gateway and scheduler, and a VAPID key pair. Generate the pair with `pnpm --filter web exec web-push generate-vapid-keys` after installing dependencies.

## Verify two installations

1. Create a fixture public profile on each server. Run `node scripts/check-federation.mjs alice@one.example` and the equivalent command for the second domain. Each actor, key owner and inbox should use its own origin.
2. Discover a public actor from an independent ActivityPub client. Follow it, publish a fixture post, and verify the original author's handle, permalink, attachments and alternate text. Check a second actor followed by the same remote reader.
3. Test a like, reply, boost and undo against the same original. Save a post on one account and check from a second account that the bookmark is private. Sharing a link should lead to the original post under its existing access rules.
4. Make the post unavailable, then check the object URL and delivery of the withdrawal. Repeat with an encrypted room, a connections-only profile room, an unlisted herd and a private chat. None should produce a public object.

A full second-site acceptance test requires a separately provisioned domain, TLS, storage, signing keys and a running delivery scheduler at both ends.

## Deploy on a host with Docker Compose

Point the apex domain and its `matrix` subdomain at the host. The Compose configuration runs HTTPS via Caddy, the Heard web app, the authentication gateway, Tuwunel with a persistent volume, and the delivery scheduler. An external Supabase project supplies the database and Data API.

1. Apply the repository migrations to the new Supabase project. Copy [the environment template](../../deploy/server.env.example) to an absolute path outside the checkout and restrict it to mode 600. Supply the web service variables in the template, including a new Matrix registration token, service account password, VAPID pair, gateway key, cron secret, and encryption key. Set `HEARD_DOMAIN`, `HEARD_ENV_FILE` (the absolute path to this file), and `TUWUNEL_IMAGE` (a tested Tuwunel tag or digest). Use this server’s own domain for the service user, VAPID subject and operator IDs.
2. From the checkout run `docker compose --env-file /absolute/path/server.env -f deploy/compose.yaml config --quiet`, then run the same command with `up -d --build` in place of `config --quiet`. Only the reverse proxy publishes host ports. Back up the Matrix volume and Supabase database together with the encryption key.
3. Bootstrap the Matrix administrator and ordinary service account in that order, using the new installation’s private network for initial registration. Set the new administrator token in the web environment for recovery and apply the configuration with Compose. Create an invite for the first user in the new database, for example with `insert into public.invites (code, uses_left, expires_at) values (gen_random_uuid()::text, 1, now() + interval '1 day') returning code`. Deliver the code privately to that user.
4. Publish an Everyone post from a fixture account and run the discovery check above against the new domain. The scheduler runs the same two cron endpoints as the hosted deployment.

For the initial registration inside Compose, export `HEARD_PASSWORD` in the operator shell using the administrator’s password, then run this from the checkout. Repeat with `service` as the final argument and its own password matching `HOMESERVER_SERVICE_PASSWORD`. Remove `HEARD_PASSWORD` from the shell afterwards.

```sh
docker compose --env-file /absolute/path/server.env -f deploy/compose.yaml exec -T \
  -e HEARD_PASSWORD -e HEARD_HOMESERVER_URL=http://matrix:8008 web \
  sh -c 'export HEARD_REGISTRATION_TOKEN="$HOMESERVER_REGISTRATION_TOKEN"; exec node --experimental-strip-types --input-type=module-typescript - "$1"' sh admin \
  < apps/homeserver/scripts/register.ts
```

On another Heard server, open **Home → Find people → Follow a Fediverse account**. Enter the public account handle, or the Herd handle shown on its visitor page. New deliveries appear in Home and Following after acceptance. Each entry links to the original post. A Herd announces a public member’s Note and credits the member as its author. A member needs a public profile to publish under their own identity.

## Give an operator a source bundle

From a maintainer checkout run `scripts/package-server.sh /absolute/path/heard-server.tar.gz`. It packages the committed web app, gateway, migrations, build inputs, licence and operator guide. An operator can extract the archive, enter `heard-server` and follow the Compose steps above without access to the maintainer repository. The application is distributed under AGPL-3.0-or-later. Heard’s name and branding are outside that licence.
