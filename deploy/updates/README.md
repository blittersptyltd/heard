# Owner-approved updates (web pilot)

Heard Admin → Overview shows the installed version, release notes, update progress and recovery status for primary owners. Each installation checks public GitHub Releases approximately twice per day. The runner only installs a matching signed release after a click or explicit CLI approval. Preview is opt-in. No membership list or registration is sent to the publisher. Update checks require GitHub access.

## Connect a runner once

Use a clean universal package with this updater, Node 22 or later, Linux flock and tar. Keep the package separate from secrets. Existing installations first need a normal web deployment of the baseline and its additive heard_updates migration. Keep the old web image or deployment and a database backup. Run checks on the live installation before enrollment.

On a VPS, use the same account that manages the Compose project. Keep the private runner directory alongside the source on the same filesystem. The directory must be new. For local installations substitute local, ~/.heard-local and http://localhost:3000.

    ./heard update init --profile vps --origin https://social.example.org --state "$HOME/.heard-vps" --src "$PWD" --dir /opt/heard-updates

For hosted installations use a dedicated operator machine with the authenticated Vercel CLI and explicit project and team IDs. Keep automatic production domain assignment and production Git builds disabled. Keep the extracted baseline clean and outside the runner directory.

    ./heard update init --profile hosted --origin https://social.example.org --src "$PWD" --dir "$HOME/.heard-updates" --team team_EXAMPLE --scope example-team --project prj_EXAMPLE

Append --channel preview only for testing. Bind the returned runnerHash once through your database administrator. The private reporting token remains in runner.json and cannot approve an update.

    update public.heard_updates set runner_hash = '<runnerHash>' where runner_hash is null;

Schedule this command every minute under the same account using a systemd timer or cron. Set PATH to include Node and the provider CLI. The runner needs outbound HTTPS. The web process needs neither a Docker socket nor provider credentials.

    /opt/heard-server/heard update once --dir /opt/heard-updates

Use check to refresh immediately. Use status for the current revision, job status and rollback diagnosis. Use plan to read the exact digest. For operator recovery without a browser, use apply --digest DIGEST --yes. Every command needs --dir. Approvals expire after 15 minutes. A failed health check restores the previous web image or Vercel deployment. An interrupted switch is recovered on the next invocation. Keep the previous deployment and stage folder until verified. If blocked, pause the timer, inspect the service journal, verify the live deployment and resolve any local drift before retrying. Use rollback --yes to restore the last verified predecessor. No database rollback is performed.

The pilot accepts consecutive web source updates only. Handle database changes, workers, new dependencies and changes to the runner or its pinned public key as separately reviewed upgrades. For key rotation, pause checks, verify the replacement baseline independently and enroll again. For withdrawal, unpublish the affected release and notify operators. Release discovery is limited to the most recent 100 GitHub releases.

## Publish

From a reviewed, clean commit descended from BASE, bump apps/web/src/lib/server-version.ts. Package using scripts/package-server.sh --profiles /absolute/new-folder. With HEARD_SIGNING_KEY pointing to the publisher's private Ed25519 key outside the repository, run node scripts/sign-server.mjs /absolute/new-folder BASE preview "Release summary". Publish the universal archive, manifest.json and manifest.sig together on a GitHub prerelease tagged server-vX.Y.Z at that exact commit. The matching channel is signed. Stable requires an explicitly signed stable manifest and a regular release. Keep private signing material off both deployments.

### Pilot runner maintenance

The web package and the host runner have separate lifetimes. Keep the runner directory outside the extracted web release when servicing the updater itself. The managed pilot requires the standalone runner revision with structured Vercel CLI output support. Copy the reviewed deploy/updates directory including publisher.pub to an operator-only location. Run node /path/to/runner/cli.mjs in place of ./heard update in the commands above, keeping the same --dir and original baseline. Verify the public key matches the independently trusted original. Replacing files inside an enrolled installation triggers its drift check.

The standalone timer runs on the VPS. A managed timer runs only while the chosen operator machine and its Vercel CLI authorization are available. The site continues to serve its existing version if the runner is unavailable. Polling does not grant installation approval.
