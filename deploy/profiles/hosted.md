# Heard with Supabase, Railway and Vercel

For guided setup run `./heard install --cloud --domain example.org` from the release directory. Replace example.org with your domain. Use the manual commands below only if you prefer to prepare each step separately. Choose one setup method for a fresh instance.

This package prepares an independent installation and validates the presence of the database settings. Provisioning, billing, DNS and deployment are separate provider operations. Use a current Node.js 22 release. Choose a permanent domain and reserve its matrix subdomain. From the extracted heard-server directory run

```sh
state="$HOME/.heard-hosted"
node heard-server.mjs plan
node heard-server.mjs prepare --domain example.org --state "$state"
node heard-server.mjs check --state "$state"
```

Replace example.org with the real domain. The first check exits nonzero and lists four empty settings. Keep state outside the source tree. Transfer values through private provider settings only. Never print env files or put them in a repo, command arguments or agent messages. Only NEXT_PUBLIC_ values may reach the browser.

1. Create a dedicated Supabase project. Apply supabase/migrations in order using the Supabase CLI with seeding disabled. In vercel.env set SUPABASE_URL and NEXT_PUBLIC_SUPABASE_URL to that project's URL. Add its server-only SUPABASE_SERVICE_ROLE_KEY and browser NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Run check again. It checks presence only.
2. Create a private Railway service named matrix from `ghcr.io/matrix-construct/tuwunel:v2.1.0` with matrix.env. Mount a persistent volume at /var/lib/tuwunel. Keep port 8008 private. Confirm the internal URL in gateway.env resolves on the same Railway network.
3. Before opening access, run `node --experimental-strip-types apps/homeserver/scripts/register.ts admin` from a Node.js 22 job on that network, then repeat with service in place of admin. Supply HEARD_HOMESERVER_URL from MATRIX_UPSTREAM and HEARD_REGISTRATION_TOKEN from TUWUNEL_REGISTRATION_TOKEN. Use ADMIN_PASSWORD from first-run.env as HEARD_PASSWORD for admin and HOMESERVER_SERVICE_PASSWORD from vercel.env for service. Stop if the fresh instance unexpectedly has existing users.
4. Deploy apps/auth-gateway on Railway using its Dockerfile and gateway.env. Route only the gateway at matrix.example.org to port 8008. Deploy the package workspace to Vercel with apps/web as project root, include files outside that root and use vercel.env for production. Review apps/web/vercel.json for region and minute-level cron plan requirements. Point example.org to Vercel.
5. Check HTTPS, /.well-known/matrix/client and the gateway's /_matrix/client/versions. Using a private parameterized database client, bind INVITE from first-run.env to $1 in `insert into public.invites(code,uses_left,expires_at) values ($1,1,now()+interval '1 day')`. The operator can use it once for web signup. Check sign-in and scheduled delivery.

Back up state, Supabase and the Matrix volume. External notifications and optional worker infrastructure require separate setup.

## Set up the first administrator

After verification, run `./heard setup-link --cloud` in a private interactive terminal in this directory. Include `--state "$state"` if using a custom state path. Run the displayed SQL as the operator of your dedicated Supabase database first. Continue only if the result is true. Open the private link on a trusted device within 30 minutes. Running the command again replaces any previous link. Keep the link, QR code, password and recovery codes out of chat, logs and screenshots.

Choose your public server name, optional logo and description. Confirm the owner details, choose a unique password and scan the QR code with an authenticator. Save the single-use recovery codes privately. You can skip delivery setup, decide whether to accept invitation requests, then select **Launch server**. This closes enrollment permanently. To resume after expiration, issue a new link and discard any unfinished authenticator entry.

Sign in at `/server-admin` with your username or email, password and a current authenticator code or unused recovery code. Each code can be used only once. A signed-in owner also sees **Settings → Server administration**. This login is separate from a member profile and the Matrix administrator. No Cloudflare account is required. Use **Email and SMS** to configure optional providers after launch. Keep your state and database backed up together.
