# Heard on this computer

For guided setup run `./heard install --local` from the release directory. Use the manual commands below only if you prefer to prepare each step separately. Choose one setup method for a fresh instance.

Use a current Node.js 22 release, Docker with Compose v2 or later, and the local Docker engine on a Linux machine. The first build needs internet access. Keep ports 3000 and 6167 free. From the extracted heard-server directory run

```sh
state="$HOME/.heard-local"
node heard-server.mjs plan
node heard-server.mjs prepare --state "$state"
node heard-server.mjs check --state "$state"
node heard-server.mjs start --state "$state"
node heard-server.mjs status --state "$state"
```

Open <http://localhost:3000> on this computer. Use localhost as written. The web server and Matrix gateway bind to IPv4 loopback only. Public ActivityPub federation is disabled. This is a separate local identity. Never expose these ports through a tunnel.

## Set up the first administrator

After verification, run `./heard setup-link --local` in a private interactive terminal in this directory. Include `--state "$state"` if using a custom state path. Open the private link on a trusted device within 30 minutes. Running the command again replaces any previous link. Keep the link, QR code, password and recovery codes out of chat, logs and screenshots.

Choose your public server name, optional logo and description. Confirm the owner details, choose a unique password and scan the QR code with an authenticator. Save the single-use recovery codes privately. You can skip delivery setup, decide whether to accept invitation requests, then select **Launch server**. This closes enrollment permanently. To resume after expiration, issue a new link and discard any unfinished authenticator entry.

Sign in at `/server-admin` with your username or email, password and a current authenticator code or unused recovery code. Each code can be used only once. A signed-in owner also sees **Settings → Server administration**. This login is separate from a member profile and the Matrix administrator. No Cloudflare account is required. Use **Email and SMS** to configure optional providers after launch. Keep your state and database backed up together.

The separate INVITE in first-run.env is for a member signup only. It expires after 24 hours. Never share this file.


Stop with `node heard-server.mjs stop --state "$state"`. Resume with the same start command. Keep the extracted files, private state and Docker volumes together. Back up state and the stopped database and Matrix volumes before changes. Never rerun prepare for an existing instance. The included schema installer handles fresh volumes only. Discussions use the 30-second polling fallback. This preview has no automatic upgrades or restore command.
