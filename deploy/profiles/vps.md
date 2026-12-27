# Heard on a standalone VPS

For guided setup run `./heard install --vps --domain example.org` from the release directory. Replace example.org with your domain. Use the manual commands below only if you prefer to prepare each step separately. Choose one setup method for a fresh instance.

Use a fresh Linux host with a current Node.js 22 release, Docker and Compose v2 or later. Use the Docker engine on the VPS itself. Allow outbound downloads during the build. Reserve TCP 80 and 443. Point the permanent domain and its matrix subdomain to this host. Check both IPv4 and IPv6 DNS records. Changing the domain changes account and actor identities.

From the extracted heard-server directory, substitute your actual domain and run

```sh
state="$HOME/.heard-vps"
node heard-server.mjs plan
node heard-server.mjs prepare --domain example.org --state "$state"
node heard-server.mjs check --state "$state"
```

Check validates Compose configuration only. Confirm public deployment with the operator before starting. Caddy will request certificates and bind both public ports.

```sh
node heard-server.mjs start --state "$state"
node heard-server.mjs status --state "$state"
curl -fsS https://example.org/.well-known/matrix/client
curl -fsS https://matrix.example.org/_matrix/client/versions
```

Verify seven services are running and discovery points at your HTTPS gateway. Only Caddy publishes ports. PostgreSQL and PostgREST stay on an internal network. Public federation uses ActivityPub. Matrix server federation is disabled. The scheduler runs in Compose. Discussions use the 30-second polling fallback.

## Set up the first administrator

After verification, run `./heard setup-link --vps` in a private interactive terminal in this directory. Include `--state "$state"` if using a custom state path. Open the private link on a trusted device within 30 minutes. Running the command again replaces any previous link. Keep the link, QR code, password and recovery codes out of chat, logs and screenshots.

Choose your public server name, optional logo and description. Confirm the owner details, choose a unique password and scan the QR code with an authenticator. Save the single-use recovery codes privately. You can skip delivery setup, decide whether to accept invitation requests, then select **Launch server**. This closes enrollment permanently. To resume after expiration, issue a new link and discard any unfinished authenticator entry.

Sign in at `/server-admin` with your username or email, password and a current authenticator code or unused recovery code. Each code can be used only once. A signed-in owner also sees **Settings → Server administration**. This login is separate from a member profile and the Matrix administrator. No Cloudflare account is required. Use **Email and SMS** to configure optional providers after launch. Keep your state and database backed up together.

The separate INVITE in first-run.env is for a member signup only. It expires after 24 hours. Never share this file.


Use `node heard-server.mjs stop --state "$state"` and the same start command to resume. Preserve the extracted files, domain and state directory. Back up the private state and stopped PostgreSQL, Matrix and certificate volumes off-host. Test restoring them before accepting real users. This preview installs the schema on fresh volumes only. It does not perform upgrades or migrations of existing installations.

### Live feed updates

New installations use one PostgreSQL listener per web process. Only the web service needs to reach the database. Keep PostgreSQL on the internal network. A reverse proxy in front of Heard must stream `/api/activitypub/live` without buffering and allow the 20-second heartbeat.

For an existing standalone installation, back up the database and private state before upgrading. Generate a random 32-byte hex value for `HEARD_LIVE_PASSWORD` in the private `compose.env`. Use the same value to create the `heard_live` login with a connection limit of 8, as in `deploy/standalone/init.sh`. It needs no table grants. Apply the pending migrations including `20261226084653_activitypub_feed_signals.sql` once, then recreate the web service. Verify the live endpoint returns an event stream and a heartbeat. If unavailable, the browser periodically checks for changes and retries the stream.
