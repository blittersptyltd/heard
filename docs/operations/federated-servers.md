# Running an independent Heard server

Each installation needs a permanent HTTPS domain, its own Matrix homeserver and authentication gateway, its own Supabase database and Data API, and its own web service running this repository. A server operator controls its accounts, actor signing keys, media and deliveries. Two installations can use different hosting providers.

## Deploy on a host with Docker Compose

Start with a host running Docker Engine and the Compose plugin, such as a VPS. Choose a permanent domain before creating accounts. Point that domain and its `matrix` subdomain at the host and allow inbound TCP traffic on ports 80 and 443. Run the commands below from the repository root or the extracted `heard-server` directory. The Compose configuration runs HTTPS via Caddy, the Heard web app, the authentication gateway, Tuwunel with a persistent volume, and the delivery scheduler. An external Supabase project supplies the database and Data API.

1. Apply the [repository migrations](../../supabase/migrations) to the new Supabase project. Copy [the environment template](../../deploy/server.env.example) to an absolute path outside the checkout and restrict it to mode 600. Supply the web service variables in the template, including a new Matrix registration token, service account password, VAPID pair, gateway key, cron secret, and encryption key. Set `HEARD_DOMAIN`, `HEARD_ENV_FILE` (the absolute path to this file), and `TUWUNEL_IMAGE` (a tested Tuwunel tag or digest). Use this server’s own domain for the service user, VAPID subject and operator IDs.
2. Replace the example path with the location of your environment file. Validate the configuration and start the services.

   ```sh
   docker compose --env-file /absolute/path/server.env -f deploy/compose.yaml config --quiet
   docker compose --env-file /absolute/path/server.env -f deploy/compose.yaml up -d --build
   ```

   Only the reverse proxy publishes host ports. Back up the Matrix volume and Supabase database together with the encryption key.

3. Register the Matrix administrator first. Export `HEARD_PASSWORD` in your shell with the administrator’s password. Run the following command from the checkout. It registers the account on the private Compose network.

   ```sh
   docker compose --env-file /absolute/path/server.env -f deploy/compose.yaml exec -T \
     -e HEARD_PASSWORD -e HEARD_HOMESERVER_URL=http://matrix:8008 web \
     sh -c 'export HEARD_REGISTRATION_TOKEN="$HOMESERVER_REGISTRATION_TOKEN"; exec node --experimental-strip-types --input-type=module-typescript - "$1"' sh admin \
     < apps/homeserver/scripts/register.ts
   ```

   Repeat with `service` in place of `admin` and set `HEARD_PASSWORD` to the value of `HOMESERVER_SERVICE_PASSWORD` for that run. Then run `unset HEARD_PASSWORD`. Set `HOMESERVER_ADMIN_ACCESS_TOKEN` in the environment file for account recovery and rerun the Compose startup command to apply it.

4. Create a single-use invite in this server’s database and deliver the returned code privately to the first user.

   ```sql
   insert into public.invites (code, uses_left, expires_at)
   values (gen_random_uuid()::text, 1, now() + interval '1 day')
   returning code;
   ```

5. Enable a public profile on a test account and publish an Everyone post. From a checkout with Node.js installed, run the discovery check with that account’s handle.

   ```sh
   node scripts/check-federation.mjs alice@your-domain.example
   ```

## Verify two installations

1. Create a fixture public profile on each server. Run `node scripts/check-federation.mjs alice@one.example` and the equivalent command for the second domain. Each actor, key owner and inbox should use its own origin.
2. Discover a public actor from an independent ActivityPub client. Follow it, publish a fixture post, and verify the original author's handle, permalink, attachments and alternate text. Check a second actor followed by the same remote reader.
3. Test a like, reply, boost and undo against the same original. Save a post on one account and check from a second account that the bookmark is private. Sharing a link should lead to the original post under its existing access rules.
4. Make the post unavailable, then check the object URL and delivery of the withdrawal. Repeat with an encrypted room, a connections-only profile room, an unlisted herd and a private chat. None should produce a public object.

A full second-site acceptance test requires a separately provisioned domain, TLS, storage, signing keys and a running delivery scheduler at both ends.

On another Heard server, open **Home → Find people → Follow a Fediverse account**. Enter the public account handle, or the Herd handle shown on its visitor page. New deliveries appear in Home and Following after acceptance. Each entry links to the original post. A Herd announces a public member’s Note and credits the member as its author. A member needs a public profile to publish under their own identity.

## Server configuration reference

| Component                     | Operator configuration                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public identity and discovery | Set `NEXT_PUBLIC_SERVER_NAME` to the installation’s DNS name at build and runtime. Serve the Heard app at that origin. Route `/.well-known/webfinger`, `/ap/*`, public post links and the public media API through the same HTTPS frontend. Preserve the Host header and request path on inbox POSTs because both participate in signature verification.               |
| Matrix                        | Choose the same permanent Matrix server name before creating accounts. Point `NEXT_PUBLIC_HOMESERVER_URL` and `HOMESERVER_URL` at this installation’s gateway. Only the gateway should reach the underlying homeserver on its internal network. ActivityPub delivery runs over HTTPS independently of Matrix server-to-server federation.                              |
| Database                      | Apply the repository migrations in order to the installation’s own Supabase project. Supply its `SUPABASE_URL` and server-only service-role key. Generic Postgres alone also needs the PostgREST API and the roles the migrations use.                                                                                                                                 |
| Keys                          | Generate an independent `APP_ENCRYPTION_KEY`. Back it up along with the database containing encrypted actor keys. Restoring both preserves actor identity. Generate independent gateway, push, registration and cron secrets for this installation.                                                                                                                    |
| Delivery                      | Run the web process and call `GET /api/activitypub/deliver` once per minute with the installation’s cron bearer token. Hosted Vercel deployments use the schedule in `apps/web/vercel.json`. On another host, configure a system timer or equivalent scheduler using a secret file readable by that service. An HTTP 503 leaves pending deliveries eligible for retry. |
| Public reachability           | Allow outbound HTTPS and DNS resolution for remote actor documents and inboxes. Serve WebFinger as JRD and actor, object and collection URLs as ActivityStreams JSON. Keep reverse-proxy caching disabled for those routes so withdrawals take effect.                                                                                                                 |

Build from the repository root with `corepack pnpm install --frozen-lockfile` followed by `corepack pnpm turbo run build --filter=web`. Run `corepack pnpm --filter web start` behind the public HTTPS proxy. The [Compose configuration](../../deploy/compose.yaml) sets the web and gateway URLs for the operator's domain. Use a 32-byte hex encryption key, independent random secrets for registration, IP hashing, the gateway and scheduler, and a VAPID key pair. Generate the pair with `pnpm --filter web exec web-push generate-vapid-keys` after installing dependencies.

## Give an operator a source bundle

From a maintainer checkout run `scripts/package-server.sh /absolute/path/heard-server.tar.gz`. It packages the committed web app, gateway, migrations, build inputs, licence and operator guide. An operator can extract the archive, enter `heard-server` and follow the Compose steps above without access to the maintainer repository. The application is distributed under AGPL-3.0-or-later. Heard’s name and branding are outside that licence.

## Optional integrations

Operators can add a profile provider to their own deployment. See [optional profile plugins](profile-plugins.md) for installation boundaries and existing Liven deployments.

Instances can also offer [OpenID Connect sign-in](openid-sign-in.md) for existing human accounts.
