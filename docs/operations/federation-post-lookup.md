# Public ActivityPub post lookup

The dedicated GET route for `/ap/[username]/posts/[eventId]` is configured for Singapore, near the Matrix gateway and homeserver. The other ActivityPub routes keep their Sydney placement. The route still checks the actor registration, live alias, present and historical visibility, redactions and edits. It does not cache posts or access decisions. In-flight and warm reads can share an ordinary Matrix login within the same deployment, account and process.

## Baseline and local replay

On production revision `1773ab2`, the Sydney first lookup took 1,803 ms. The handler measured 908 ms for Matrix session setup. Railway recorded 46 ms at the gateway for that login. The handler's first two warm requests took about 760 ms end to end. These measurements cover Heard returning an ActivityPub Note. Mastodon's preview generation is separate.

A local replay loaded the compiled Next handler in five fresh Node processes per scenario. Each issued a cold and a warm GET using loopback fixtures. The totals include local module loading and a fixed allowance for other overhead from the caller and hosting platform. All durations below are in milliseconds. The two Singapore scenarios are estimates.

| Scenario           | Login | Per Matrix read | Actor cold / warm | Allowance | Median cold / warm |
| ------------------ | ----: | --------------: | ----------------: | --------: | -----------------: |
| Sydney replay      |   908 |             330 |          103 / 43 |        50 |         1759 / 761 |
| Singapore estimate |   120 |              25 |         350 / 110 |       150 |          678 / 317 |
| Slow database path |   200 |              60 |         600 / 180 |       180 |         1027 / 487 |

The login overlaps the registration request. Two pairs of parallel reads follow. For the ordinary registered profile case, the cold dependency budget is the slower of login and registration plus two Matrix round trips. The post-lookup test fixes this at 400 ms under the middle scenario, excluding overhead. New actors, Herds, quotes and paginated edits can require more work.

## Production verification

1. Check the generated Vercel function configurations. The post function should specify `sin1` and the catch-all should specify `syd1`.
2. Request the same public article with `Accept: application/activity+json` three times. Record first byte, total time and the response's Vercel request ID for each. Verify status 200, the expected Note ID, author, audience, link and no-store response. No new post is required.
3. Match each request ID to the new deployment in Vercel request logs. Exclude requests served by the previous deployment during the switch. Confirm the function region in runtime logs. Use `firstInBundle` to identify first reads and check the separate session setup log for logins lasting at least 250 ms. Session time overlaps actor resolution and must not be added to handler time.
4. Compare cold requests and repeats separately. Check more than one fresh instance before treating sub-second reads as consistent. Revert the post function region to `syd1` and rebuild to reverse the placement independently.

## Sydney registration read

On revision `9f78baa`, first lookups through Singapore took 1,128 and 1,075 ms end to end. Handler resolution took 701 and 514 ms. Supabase edge logs for the lookup window showed 413–589 ms origin times for the slow group and 1–2 ms upstream service time. A read-only plan for the four projected columns on the ten-row primary table took 0.119 ms to execute. Adding another username index would not address this delay.

The Singapore post handler calls a fixed server-only POST on Heard in Sydney. Sydney checks the time-limited, purpose-specific request signature and reads the primary for every request. Only the four registration fields and timing information are needed. A disabled row still stops the lookup. A missing row still goes through normal public discovery and registration. The Sydney route inherits the project default region so it can use the main web function alongside existing traffic. The Singapore route remains separate. Concurrent reads for a username share only a pending request in each process. Completed room bindings and enabled flags are never cached.

The Sydney query has a 1.5 second deadline with automatic retries off. Singapore waits up to two seconds for its response. A missing route or a refusal before database access (403, 404, 405) can use a direct read immediately. An ambiguous failure such as a timeout or a mismatched receipt returns HTTP 503 with a one-second Retry-After and no second database read. For 15 seconds after a failure, subsequent requests on that instance go directly to the primary, then resume regional reads. An unregistered profile still needs verified public discovery, a conflict-safe insert and a check of the winning row.

### Local replay including cold process startup

The fixture used five fresh Node processes per scenario, each issuing a first GET and a repeat. The two-process experiment launched the compiled Sydney POST in a separate child process on its first call. The time budget includes simulated request travel, local service fixtures, and process and handler initialisation. These are estimates, not Vercel timings.

| Scenario                  | Extra caller and hosting time | Regional round trip | Primary read | Median first lookup |
| ------------------------- | ----------------------------: | ------------------: | -----------: | ------------------: |
| Direct baseline A         |                        250 ms |                   — |       700 ms |            1,114 ms |
| Direct baseline B         |                        400 ms |                   — |       514 ms |            1,079 ms |
| Both handlers cold A      |                        250 ms |              230 ms |        95 ms |              845 ms |
| Both handlers cold B      |                        400 ms |              230 ms |        95 ms |              998 ms |
| Both cold, slower network |                        400 ms |              350 ms |       105 ms |            1,124 ms |

All scenarios used 140 ms for Matrix login, overlapping registration, and 18 ms per Matrix request. With one shared local process, the corresponding regional medians were 741, 891 and 1,020 ms. A separate Sydney cold start can consume most of the remaining margin.

### Verification after release

Check the build output for `/api/activitypub/post-registration` in Sydney and the post handler in Singapore. Match a successful registration POST to each first public lookup by timestamp. Review the duration-only regional registration logs for calls of at least 250 ms and check for endpoint unavailable or interrupted registration warnings. Recheck both cold and warm latency as described above. Match sequential test requests to database read counts and report any 503 responses separately. Simultaneous lookups may share a single read. Roll back the web release if the new path regresses production timings.

## Persistent Railway profile lookup

Production builds with the direct inbox enabled route public profile Note reads through the gateway to the persistent worker. The gateway accepts GET and HEAD and preserves the requested dollar spelling. It passes only the validated username, event ID and spelling over the authenticated private channel. The worker reuses the ordinary inbox Matrix session. It checks registration on every lookup through the authenticated Sydney pilot callback, reads the alias and current policy together, then reads historical context and edits together. Only overlapping requests for the same Note ID share a promise. Nothing is cached after completion.

Herd routes retain their web membership and listing checks. Web handles registration discovery, session recovery before lookup and quote signing. For quotes, web independently revalidates the original before signing. No database or signing key belongs in the worker. Missing or private posts return 404. A worker failure returns a non-cacheable 503 with Retry-After instead of retrying an uncertain read.

Stage the callback with HEARD_POST_DIRECT=0 at build time. Deploy the worker bundle and gateway separately, compare the public Note at the gateway with the original, then rebuild without the override. To roll back routing, restore the staged release. Verify both literal and encoded public URLs, compare the complete Note, and time sequential, idle and concurrent reads. Correlate gateway HTTP timings with the worker's registrationMs, matrixAndRenderMs and totalMs fields. These measure public object retrieval, excluding any subsequent Mastodon processing.

## Sydney keep-alive

The single persistent Railway federation worker starts a timer at startup and calls the authenticated pilot route every 20 seconds. Keep this scheduler on one replica. The Vercel function in Sydney (syd1) sends one anonymous OPTIONS through the public profile rewrite per tick. This uses about 4,320 callbacks and 4,320 probes per day. The gateway answers before any Matrix, post or database read. HEAD performs a real lookup and should not be used here.

Set HEARD_FEDERATION_KEEPALIVE_EVENT in the production web deployment to the public test Note's event suffix without the dollar sign. The pilot actor and origin are fixed in code. Deploy web first, then the worker. The callback rejects other regions and never follows redirects. The probe times out after 6.5 seconds and the worker callback after 10 seconds. Failures wait until the next tick. The worker resumes automatically after a restart.

Check worker logs for `Sydney keepalive syd1 <edge> 204 <ms>` every 20 seconds and gateway logs for matching OPTIONS requests. The first region identifies the function. The optional edge hint comes from the response ID. Confirm the actual edge in Vercel request logs using the Heard-Sydney-Keepalive/1.0 user agent. Disable probes by unsetting the event suffix and redeploying web. To stop the timer itself, revert the worker deployment. Verify cloud probes have stopped before enabling the fallback.

### Manual fallback on Omarchy

The local user timer is disabled during normal operation. If needed, use the existing installed unit with `systemctl --user enable --now heard-federation-keepalive.timer`. The template uses a synthetic path. The installed service overrides only the URL line with the public test Note. Keep the target outside the repository.

Run this in Bash from the repository root on the Sydney host. The user manager must run at boot for unattended operation. Verify `Linger=yes` first. Use only one timer per intended location. A sleeping or disconnected machine cannot send probes. Connection reuse depends on the Vercel edge and upstream pool selected for each request.

```bash
loginctl show-user "$(id -un)" -p Linger
systemd-analyze --user verify deploy/sydney/heard-federation-keepalive.service deploy/sydney/heard-federation-keepalive.timer
mkdir -p "$HOME/.config/systemd/user"
# On first install, set HEARD_PROBE_URL to the public test Note URL, single-quoted.
# Preserve the installed target on upgrades.
unit="$HOME/.config/systemd/user/heard-federation-keepalive.service"
if ! test -e "$unit"; then
  [[ "${HEARD_PROBE_URL:-}" =~ ^https://heardme\.app/ap/[a-z0-9._-]+/posts/\$[a-zA-Z0-9_-]+$ ]] || exit 1
  sed "s|https://heardme.app/ap/heard/posts/.*|$HEARD_PROBE_URL'|" deploy/sydney/heard-federation-keepalive.service > "$unit"
fi
install -m 0644 deploy/sydney/heard-federation-keepalive.timer "$HOME/.config/systemd/user/"
systemd-analyze --user verify "$unit" "$HOME/.config/systemd/user/heard-federation-keepalive.timer"
systemctl --user daemon-reload
systemctl --user enable --now heard-federation-keepalive.timer
systemctl --user list-timers heard-federation-keepalive.timer
journalctl --user -u heard-federation-keepalive.service --since '5 minutes ago' -o cat
```

Check for `status=204 edge=syd1::` at 20-second intervals and corresponding Railway gateway OPTIONS responses on the matching `/_heard/public-post/<profile>/literal/<event>` route. Time first public GETs after at least 90 seconds without reading the post, using a new client connection each time. Compare the entire Note and report slow responses as well as successes. Disable with `systemctl --user disable --now heard-federation-keepalive.timer` before retiring the rewrite.


In the Sydney trial, first reads after 90 seconds without a GET took 1,308 / 1,124 / 751 ms with the synthetic path and 680 / 594 / 667 ms with the public test URL. All five repeat reads on the latter took 503–828 ms. These small sequential samples do not prove routing affinity or guarantee a bound on other posts or regions.
