# Private federation pilot

Heard accepts inbound activity at the original URL. Only the braddown personal inbox delegates eligible signed interactions when HEARD_FEDERATION_PILOT=braddown. Remove the flag and redeploy web or roll web back to the preceding deployment to disable. All subscription handling, signing keys and writes stay in the web app. No database migration or public Railway domain is required.

The authenticated gateway forwards one server-only POST over Railway private networking. The worker reuses its ordinary read-only Matrix session for the matching pilot room. Older web deployments can still supply their own service session. It receives a pre-signed actor GET, validates the original delivery and reads current and historical access and edits. It returns a request-bound decision. When the service is unavailable the original handler performs full checks. An explicit visibility denial or invalid signature is final.

The gateway and worker share a separate random FEDERATION_WORKER_KEY of at least 32 bytes. Keep the gateway credential out of the worker. Use one always-on replica in the gateway region on port 8080 with health check /health. Deploy only the generated directory to heard-federation-pilot. Build from the root after the normal workspace install and core build.

```sh
out=$(mktemp -d)
cp apps/web/scripts/federation/Dockerfile "$out/"
node_modules/.pnpm/esbuild@*/node_modules/esbuild/bin/esbuild apps/web/scripts/federation/worker.ts \
  --bundle --external:sharp --platform=node --target=node22 --format=cjs \
  --alias:server-only=./apps/web/src/lib/server/server-only-stub.ts \
  --define:process.env.NEXT_PUBLIC_SERVER_NAME='"heardme.app"' --outfile="$out/worker.cjs"
node --check "$out/worker.cjs"
```

Deploy the worker first, then gateway, then enable the web flag. Verify a 403 for an unauthenticated POST to /_heard/federation/check on the gateway. Compare worker check times with web pilot delivery logs and the original inbox-to-discussion interval. Check for fallback warnings. Do not log headers, tokens or bodies.

## Direct inbox pilot

When HEARD_INBOX_DIRECT=1 in a production build, signed delivery to the existing personal inbox goes through an edge rewrite to the same path on the Railway gateway. Only POST on that exact path goes to the private worker. It reconstructs the canonical signed destination, verifies each signature and checks the public post through the private Matrix gateway. The separate HEARD_INBOX_SECRET authenticates worker calls to the web callback. The web app signs remote reads and remains the only database writer. Its callback re-parses the original bytes and checks the current pilot room before commit. Unrelated activities use the regular inbox handler. Failed commits propagate to the sender for retry.

Set a fresh shared HEARD_INBOX_SECRET on web and worker only. First deploy the callback with the direct flag unset, then the private worker and gateway. Confirm the session push and key refresh in worker logs before enabling the flag and rebuilding. The web app sends the ordinary service session only via the authenticated gateway on a one-time worker challenge. The worker refreshes up to three recently active public senders every 100 seconds from up to 24 non-withdrawn interactions in the last six hours, scoped to this actor's posts. Cache entries still expire in 120 seconds. A new sender or signature mismatch requires a fresh signed lookup.

To roll back routing, restore the staged web release or unset HEARD_INBOX_DIRECT and rebuild. Keep the callback available for in-flight requests. To remove the pilot entirely, roll back the gateway and worker too and unset the pilot flag and dedicated callback credential. Compare edge POST timestamps with the next live discussion GET. Worker durations exclude edge and browser travel.

## Persistent outbound delivery

The hosted configuration above also enables outbound delivery for personal profile posts, likes, replies, reposts and reversals. Deploy the worker first. The existing authenticated gateway carries two commands to the private worker. No additional Railway credentials or public endpoint are required.

1. The worker checks the requesting user's session against the fixed Matrix whoami route. It resolves the actor or verifies the specific public post with the separate read-only service session. The caller's token is used only for whoami.
2. The web service applies subscription and recipient policy, including fresh repost checks, records the action or claims the follow, and signs the exact payload locally. Keep the database, signing keys and application encryption key on web.
3. The worker checks current visibility again, verifies the publication revision and follow cutoff for posts, then delivers the signed bytes over pinned HTTPS. The web service commits successful receipts under the original lease. A lost write response leaves the job for the normal scheduled retry. A failed read can use the original verifier. Denials are final.

Standalone VPS installs run the same worker functions in the persistent web process using the local homeserver. Local-only installs keep federation disabled. Group distribution and account administration retain their existing handlers.

Check the anonymous Outbound worker start and deliver logs on Railway, and Federation delivery on web. For rollback set HEARD_OUTBOUND_WORKER=0 on web and redeploy web before downgrading the worker. Keep scheduled retries enabled throughout.

## Optional direct Heard peers (experimental)

Keep this disabled by default. For a two-server trial, install a worker supporting the read-only `verify` command first, then build and run each web app with `HEARD_DIRECT_PEERS` set to the other server's exact DNS name. For multiple peers use comma-separated names without schemes, wildcards or paths. The existing outbound worker mode must be enabled. Standalone servers run verification locally. Clear the variable and rebuild both web apps to revert before downgrading the worker. Leave durable retries enabled.

For a matching personal inbox, web requests the same final visibility and revision checks, then sends the signed ActivityPub activity straight to the canonical inbox. The worker receives only the verification inputs. The destination, activity ID, digest, signature and retry policy stay the same. The hosted inbox rewrite lets a request carrying `X-Heard-Route: direct-v1` go through the normal web inbox. Anyone can supply that hint. It conveys no authority. The receiver must still verify the sender and apply the ordinary audience and subscription checks. Older servers can ignore the header. Mastodon and other unlisted peers keep the existing delivery path.

### Regional reads

Upgrade the persistent worker first, followed by hosted web and then the standalone peer. No gateway change is needed. Roll back hosted web before downgrading the worker. The routing hint on signed peer post reads selects the Sydney web handler for local registration and one fresh worker lookup for registered profiles. A missing worker still requires the full web checks. A disabled profile or a denied read stops the request. Unhinted public lookups keep the existing Railway rewrite.

With the Sydney keep-alive enabled, each tick also requests the fixed public gateway health endpoint anonymously through the current instance’s worker connection pool when idle. This cannot warm other instances. Compare `Sydney check pool ms` with `Federation worker timing` for the actual action. The latter includes the observed edge, total duration and worker time. The difference includes gateway and scheduling costs as well as transit.

### Measuring a trial

Compare click to first remote render with both browsers already open, in both directions. Record local persistence, first dispatch, peer verification and round trip, destination commit and UI notification separately. The `Heard peer delivery` log only covers preparation and the acknowledged HTTP round trip. An HTTP acknowledgement alone cannot establish when the remote screen updated. Keep the same follower mix and separate cold and warm runs.

The earlier live run had the following cumulative web-handler times in milliseconds at the first dispatch marker. These exclude the client and any preceding Matrix post creation, final checks, network delivery, remote persistence and rendering.

| Sender   | Post | Like | Reply | Repost |
| -------- | ---: | ---: | ----: | -----: |
| Heard    |  577 |  913 |   501 |   1043 |
| Blitters |   77 |  164 |    53 |    950 |

The direct route changes work after this marker. It may help a standalone post avoid a hosted forwarding hop. For interactions the web inbox can still delegate to Railway, and hosted senders must wait for verification before sending. Measure both directions before enabling it broadly. Prioritise reducing hosted identity and profile lookup latency and the fresh public Note lookup on reposts. Keep the final live authorisation checks.
