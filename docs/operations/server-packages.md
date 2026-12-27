# Heard CLI and guided installer

Use the **universal** archive for a new installation. It contains all three choices. The smaller profile archives use the same interface and lock the hosting choice. On Linux, use a current Node.js 22 release or later. No npm install is needed for the CLI. Docker builds require internet access. Use a local Docker engine with Compose v2 or newer on the target machine for VPS or local hosting.

Verify the chosen archive against a trusted SHA256SUMS file, then extract it into an empty directory. From the extracted heard-server directory run

```sh
./heard install
```

Select a hosting option, enter a permanent domain if requested and choose a new private state directory. Review the summary before confirming. To use `heard` from another directory, add the absolute release directory to your PATH. Keep the extracted files in place for Docker bind mounts. Avoid placing state or any secrets in the source or release directory.

| Hosting                                              | Direct command                                        | Result                                                                                      |
| ---------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [Recommended cloud](../../deploy/profiles/hosted.md) | `./heard install --cloud --domain social.example.org` | Private provider settings and setup instructions for Supabase, Railway and Vercel           |
| [Standalone VPS](../../deploy/profiles/vps.md)       | `./heard install --vps --domain social.example.org`   | Docker services, public HTTPS and ActivityPub on this VPS                                   |
| [Local](../../deploy/profiles/local.md)              | `./heard install --local`                             | Seven services with loopback access only at http://localhost:3000 and http://localhost:6167 |

Replace social.example.org with your permanent domain. Set up DNS for it and its matrix subdomain before public startup. A VPS start opens TCP 80 and 443. Local mode disables public federation. Both Docker options include private PostgreSQL and PostgREST. They currently use 30-second discussion polling.

## Guided cloud setup

The wizard prepares settings for each provider. It never opens accounts, changes DNS or creates paid resources. Complete the [provider steps](../../deploy/profiles/hosted.md) to deploy. Read the reported stage. `needs-settings` means that you must complete vercel.env privately. `provider-setup` means the settings passed local validation. Neither stage confirms a live deployment.

To supply existing Supabase settings at setup, choose a private env file in the wizard or pass `--supabase-env /absolute/path/to/db.env`. Use a file owned by you, mode 0600, outside the extracted tree. It should contain SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY on separate lines using KEY=value syntax. The CLI copies SUPABASE_URL to NEXT_PUBLIC_SUPABASE_URL. Use separate server and publishable keys. Transfer secrets privately to their respective providers.

## Agent commands

```sh
./heard plan --json
./heard install --vps --domain social.example.org --dry-run --json
./heard install --local --prepare-only --yes --json
./heard doctor --local --json
./heard start --local --json
./heard verify --local --json
./heard status --local --json
./heard stop --local --json
```

- `--dry-run` previews without writing files or starting services. `--prepare-only` writes private state and validates Compose without launching services.
- `--json` disables prompts and emits one result on stdout. Check the exit code, ok, stage, next and missing fields. A successful preparation can still need provider setup. Use `--yes` for authorised installation and public startup. Docker build progress can appear on stderr.
- State defaults to ~/.heard-local, ~/.heard-vps or ~/.heard-hosted. Use `--state /absolute/path` for a custom directory with an existing parent and no spaces. The CLI detects a single default installation. Specify a profile or state if several exist.
- `doctor` checks the Docker engine and Compose configuration or the local provider settings. `status` lists running services or cloud setup progress. `verify` contacts the selected web and Matrix endpoints and checks client discovery and gateway versions.
- `start`, `stop` and `restart` manage Docker installations. Stop preserves data. If the first build fails after preparation, correct the issue and run start using the same state. Installation refuses to overwrite state.
- Run `./heard setup-link` with the appropriate profile flag in a private terminal after verification. Open the single-use link within 30 minutes. The owner completes the browser wizard and saves recovery codes privately. See the profile guide for the hosted database step.
- For an optional member profile, use INVITE privately from first-run.env for the initial web signup within 24 hours of the first Docker start. Avoid sharing the file with an agent. The Matrix administrator password is separate. Back up the private state and persistent volumes together.

Only fresh installations are supported. There is no automatic migration, upgrade or restore command. The original `node heard-server.mjs` interface remains available for existing scripts.

## Build and verify from the repository

Use a reviewed commit, Git, GNU coreutils and tar. Only committed files enter the archives. Run from the repository root with a new output directory.

```sh
out="$PWD/dist/heard-preview"
mkdir -p "$PWD/dist"
scripts/package-server.sh --profiles "$out"
node scripts/test-server-packages.mjs "$out"
```

The suite verifies all four archives and runs the interactive and JSON flows in temporary directories. Add `--smoke` on a disposable Docker host with ports 3000 and 6167 free to validate Caddy, install locally, sign up, test persistence after stopping and starting, and remove the test project. The single-file packaging command remains available for existing hybrid installations.

## Choose email and SMS providers

You can skip this during setup. Open **Heard Admin → Email and SMS** after launch. Choose an email service for invitations and security codes, and an SMS service for security codes. You can use either channel independently.

| Channel | Service | Details to enter |
| --- | --- | --- |
| Email | Resend (recommended) | Sender address and API key |
| Email | SendGrid | Sender address, API region and API key |
| Email | SMTP (own mail server) | Sender address, hostname, security mode, port and optional login |
| Email | Mailgun | Sender address, sending domain, API region and API key |
| SMS | Kudosity (recommended) | API key and secret, then choose a sender |
| SMS | Twilio | Sender number or ID, account SID and auth token |
| SMS | Sinch | Sender number or ID, service plan ID, API region and API token |

Use a sender approved by your provider. Choose the region for your provider account, which can differ from the server country. Enter secrets only in the private admin form. Saving without enabling leaves the active service unchanged. Enabling a new service pauses the old one on that channel and keeps its settings. After saving, use **Test email** or **Test SMS** with an address or number you control. Checks send real messages and may incur charges. Check the inbox or handset to confirm delivery.

### Connect your mail server

Select **SMTP (own mail server)**. Enter a sender address your server accepts and the hostname on its TLS certificate. Choose **STARTTLS** (default port 587) or **Direct TLS** (default port 465). You can also use ports 25 or 2525 if your mail server supports encrypted submission there. Heard requires a trusted certificate and TLS 1.2 or later. If your mail server authorizes this Heard host without a login, clear **Mail server requires a login**. Otherwise enter your SMTP username and password or app password.

Select **Enable email**, save, then use **Test email**. Check your inbox. Test messages, invitations, account security codes and password resets use this connection. The web server must be able to reach the selected SMTP port. Heard stores the connection details together, encrypted. To change them, open **Manage connection → Replace SMTP settings** and re-enter the complete connection. Changing the sender alone keeps the existing connection.

Public mail hostnames work by default. For a private network service or another port, the host operator must explicitly allow the exact endpoint in the web service environment. For example, add `HEARD_SMTP_ENDPOINT=mail.internal.example.org:2525` to the private `web.env` on a VPS or local installation, then recreate the web container. Use a hostname the web container can resolve and reach. Inside Docker, localhost refers to the web container itself. The same certificate and TLS requirements apply.

### Other providers

Choose **Custom email relay** or **Custom SMS relay** to connect a service through a trusted adapter. The relay receives confidential contents, including invitation links and one-time codes. Use a dedicated random bearer token of 16–512 visible ASCII characters. Provide a public HTTPS URL on port 443 without credentials, query parameters or redirects.

Heard sends JSON by POST with Authorization (Bearer) and Idempotency-Key headers. The body contains string fields channel (email or sms), from, to and text. Email also includes subject and may include html and replyTo. Verify the token, deduplicate the idempotency key for at least 24 hours, forward to your provider and return HTTP 2xx with application/json and a nonempty string id on acceptance. Return a non-2xx response on rejection. Keep tokens, idempotency keys, recipients and message bodies out of logs. Check provider records before retrying an uncertain send. Some services may send duplicate messages on retry.

For existing installations, apply any missing migrations in order before switching to this web build. Apply `20261226020000_delivery_providers.sql` before `20261226030000_smtp_delivery.sql`. New installations include both automatically.

### Finding people across Heard servers

Existing servers need the migration `20261226040000_heard_discovery.sql`. Fresh installations include it. On public deployments, open **Heard Admin → Overview → Heard discovery**. Both options start off.

- Enable **Allow discovery by other Heard servers** to let anyone search your public profiles by name or username. Disabling this leaves exact Fediverse handle lookup available for public profiles.
- In **Other Heard servers to search**, enter up to four trusted Heard domains. Each destination must enable discovery independently. For two-way discovery, each admin enables discovery and adds the other domain.
- Members can select the listed servers in **People → Find people** when searching a name of 3–64 characters. Each selected search sends the search text to those servers. They see the requesting server's address. Local results stay available if another server fails.
- **Settings → Profile** shows the full handle. Members control their own public visibility in **Settings → Overview → Public profile**. A public profile is required to follow across servers.

Discovery uses public HTTPS and existing ActivityPub follows. It does not enable Matrix federation, private connections, messaging or private Herd access across servers. Local-only installations keep federation disabled.
