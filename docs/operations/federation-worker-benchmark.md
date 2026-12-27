# Persistent ActivityPub inbox feasibility

The question is whether the time from Heard receiving an inbox POST at the edge to an open browser requesting the updated discussion can stay below 1,000 ms. This excludes Mastodon's queue before delivery, the browser's subsequent GET response and rendering. A fast HTTP 202 alone cannot establish success.

## Reproduce the experiment

Run from the repository root with web dependencies installed.

```sh
cd apps/web
HEARD_WORKER_BENCH=1 pnpm exec vitest run src/lib/server/activitypub/latency.test.ts
```

One process listens on a random loopback port and invokes Heard's actual POST handler. It sends seven sets of five signed test requests. It checks signature verification calls, actor fetches, current and historical visibility reads, edit lookups and the five intended database operations. The delivery clock starts after the fixture signs each request. The test uses generated keys and local fixtures. No test posts leave the machine. The normal suite skips the slower replay.

The test measures local HTTP and handler work with **simulated dependencies**. It assumes an established Matrix session and unloaded worker. The first sender in each set needs a fresh key. The next four actions normally use the existing short-lived key, with separate signature verification for every request. In the last set every action has a different sender. The test simulates the writes and checks their arguments, without committing to Postgres.

## Results in milliseconds

The previous production run on f26730d measured 1,724 / 791 / 1,130 / 409 / 272 ms from inbox to browser request. The following replay numbers cover the worker only.

| Placement model                     | Key fetch |  Like | Boost | Reply | Undo boost | Unlike |
| ----------------------------------- | --------: | ----: | ----: | ----: | ---------: | -----: |
| Sydney                              |       442 |   989 |   541 |   540 |        141 |    141 |
| Sydney                              |       544 | 1,084 |   540 |   540 |        141 |    141 |
| Sydney                              |       900 | 1,441 |   539 |   540 |        141 |    141 |
| Near Matrix                         |       442 |   764 |   322 |   322 |        202 |    202 |
| Near Matrix                         |       544 |   867 |   322 |   322 |        202 |    201 |
| Near Matrix                         |       900 | 1,223 |   321 |   322 |        202 |    202 |
| Near Matrix, five different senders |  544 each |   866 |   867 |   867 |        747 |    746 |

- Sydney replays the last live reply's 114 ms preparation, 373 ms parallel visibility check and 51 ms total write budget split across two calls. Withdrawals require one write and no Matrix reads. A separate public gateway check from the development machine saw 326 ms median across five warm batches of three concurrent version requests. Version responses do not measure real room checks.
- Both Railway services are in Singapore. The near-Matrix scenario assumes 20 ms for parallel gateway reads and 100 ms per Sydney database round trip. These are sensitivity inputs. Railway SSH was unavailable, so actual private network times remain unmeasured.
- The 442 and 544 ms key budgets came from two live first interactions. The 900 ms case is a stress test. Geography, TLS setup, remote load, Matrix login renewal and queuing can all change timings.
- The last live database broadcast to discussion GET took 64–65 ms. Allowing 65 ms leaves **171 ms** for routing on a 764 ms first like and **68 ms** on an 867 ms like to reach the 1,000 ms boundary. At an illustrative 120 ms routing cost those likes become 949 and 1,052 ms. The remaining four warm actions would take about 387–507 ms. Real ingress needs to be measured.

## Pilot design

1. Pilot a separate always-running Node service in the gateway's Railway region. Use the existing gateway over private networking and the ordinary Matrix service account. Keep Tuwunel private. Do not reuse visibility decisions. Scope runtime configuration to federation needs, excluding unrelated web secrets.
2. Route the pilot actor's existing inbox URL through a direct edge rewrite. Preserve the original signed host and request target, raw body, digest and date. Avoid a second serverless function in front. Keep all other routes and outbound delivery unchanged. Verify that a failed pilot can be routed back to the current handler without simultaneous writes.
3. Combine event-to-actor registration and interaction persistence in one database transaction to remove a serial round trip on new interactions. Preserve conflict handling, withdrawal tombstones, moderation and the existing realtime trigger. Check duplicate deliveries and out-of-order Undo events before switching live traffic.
4. Compare the original edge timestamp, worker receipt, verification, Matrix reads, database broadcast and browser request. Measure repeated cold-key, warm-key, post-idle and restart cases separately. Keep the five-action live test and track tail latency. Exclude payloads, keys and account identifiers from timing logs. A slow remote key lookup can exhaust the budget even with a warm worker.

## Live delivery audit, 24–25 December 2026 UTC

Eight runs from mastodon.social had one matching POST to the pilot inbox between each action's creation and the first database write. For boosts and replies only, derive creation time from the [Mastodon status ID](https://github.com/mastodon/mastodon/blob/main/lib/mastodon/snowflake.rb) using `Number(BigInt(statusId) >> 16n)` in milliseconds. Use the boost's own status ID, never the original post or a favourite ID. The eight reply times agreed with publication times to within a second. Match the first edge POST in that interval and exclude ambiguous matches.

| Creation to Heard edge | Samples | Minimum |   Median |   Maximum |
| ---------------------- | ------: | ------: | -------: | --------: |
| Boost                  |       8 |  856 ms | 7,031 ms | 36,049 ms |
| Reply                  |       8 |  678 ms | 1,764 ms | 14,867 ms |

The slowest boost was created at 04:22:54.973 UTC on 25 December. Edge receipt was 04:23:31.022, persistence 04:23:31.847 and the browser's discussion request 04:23:31.925. No earlier HTTP rejection was visible for that delivery. These logs cannot rule out failed connection attempts before ingress.

For future direct pilot logs, compare two approximate intervals after authentication.

- `publishedToDateMs` measures publication to the signed HTTP Date on this attempt when a Create or Announce supplies a publication time. It includes any previous retries. Do not infer queue depth from this value.
- `signedDateAgeMs` measures the signed Date to the worker, including transit, edge routing and gateway forwarding. HTTP Date has whole-second precision. Clock skew can produce negative values. Compare large outliers against edge logs before attributing delays to the network.

The [delivery worker](https://github.com/mastodon/mastodon/blob/main/app/workers/activitypub/delivery_worker.rb) prepares a new request for delivery. These intervals help distinguish waits before request preparation from slow transfer on the successful attempt. Neither affects acceptance, retries or visibility.
