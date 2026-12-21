# Messages performance audit, 15 December 2026

## Findings

A switch between already loaded conversations could block on the browser even when no Matrix history requests occurred. The old view mounted every loaded row and sorted the room timeline for every row's reactions on each render, including draft edits. It also projected Hermes history repeatedly to calculate the mirror toggle, inbox preview and unread count. Saving the encrypted cache copied every stored room into JavaScript to evict the oldest. At the configured limits, 32 windows could hold up to 128 MB of serialized events.

The new view starts with 60 rows, indexes feedback once per refresh and reuses the transcript for the inbox unread count. Earlier rows already in memory are revealed before requesting another page. Explicit message links and readers scrolling back can keep more rows mounted. Receipt calculations continue to use the full loaded history. Matrix events displaced by a timeline reset lose their obsolete decryption subscriptions. Control channel updates and expiry checks remain active, with fewer idle timers. An unselected agent room starts with a 50-event preview page and can still fetch 500-event pages through older status traffic.

IndexedDB retains its original ciphertext-only format and limits. The upgrade adds a time index for eviction by key. The byte budget is calculated in one pass, and continuous incoming events no longer postpone the next cache save indefinitely.

## Local results

Production builds of revision `316abef` and the optimized branch ran against a disposable loopback Tuwunel server. Playwright used Chromium at 1440 × 850. Each run switched eight times across four rooms, alternating two ordinary Matrix agent conversations with two Hermes transcript mirrors. The test seeded pre-decrypted synthetic text events in the browser to isolate rendering. All eight switches in each run needed zero additional Matrix history GETs.

| Messages per room | Build      | Median switch | Median draft exercise | Median JS heap | Median DOM nodes | Idle main-thread time over 3.5 s |
| ----------------: | ---------- | ------------: | --------------------: | -------------: | ---------------: | -------------------------------: |
|               400 | Before     |        672 ms |                532 ms |       23.7 MiB |           14,981 |                           391 ms |
|               400 | After      |        259 ms |                147 ms |       17.1 MiB |            2,566 |                            78 ms |
|             1,000 | Before     |      1,843 ms |              2,103 ms |       37.7 MiB |           36,881 |                         1,165 ms |
|             1,000 | After      |        325 ms |                185 ms |       20.8 MiB |            2,566 |                           130 ms |
|             3,867 | After only |        601 ms |                275 ms |       39.0 MiB |            2,566 |                           288 ms |

Switch time includes Playwright clicking an inbox row and waiting for the latest message to be in view. The draft exercise types five characters, clears the draft and waits two animation frames. Heap and DOM measurements use Chromium DevTools after forced garbage collection at each switch. Heap excludes browser process overhead, native crypto, media and GPU allocations. One local run per case gives directional comparisons. It cannot establish whether a particular Brave session has a memory leak or predict remote model response times.

Separate checks used real encryption on disposable accounts. A 90-message burst left 29 messages visible after a limited sync, and pagination recovered all 90. In a paced test, expanding from 60 to 90 rows moved the visible anchor by under a pixel. A new incoming message during scrollback preserved the reading position. Reopening at the latest message and jumping to an older linked message passed at 320, 390, 820, 1180 and 1440 pixels, with light and dark themes and reduced motion included.

Hermes tests covered transcript replay, cursor recovery, recent-snapshot deduplication, bridge timeout recovery and an encrypted Matrix control channel. GrokBot tests exercised local callbacks, claim expiry, retries and restart recovery. No live agent, customer chat or external model was used.

## Repeat the browser benchmark

Use a disposable loopback homeserver with registration enabled. Each run creates five accounts and four rooms. Build and start the web app with `NEXT_PUBLIC_HOMESERVER_URL=http://127.0.0.1:26451` and `NEXT_PUBLIC_SERVER_NAME=localhost`. With Chromium installed through Playwright, set `HEARD_REGISTRATION_TOKEN` for the local server and run these commands from the project root. The first argument is the web port. Set `MATRIX_PORT` when using a different local homeserver port.

```sh
node scripts/benchmark-messages.cjs 26455 400
node scripts/benchmark-messages.cjs 26455 1000
node scripts/benchmark-messages.cjs 26455 3867
```

The benchmark uses the Matrix SDK test fixture technique to inject already decrypted events. Rerun the real encrypted channel checks separately when changing decryption or pagination.

## Remaining costs

The SDK retains loaded room history, and inbox updates still process timelines across rooms. A 60-row initial view bounds rendering but does not cap SDK memory or the number of rows a reader can explicitly expand. The next performance investigation should profile per-room incremental projections, large attachments, and prolonged multi-tab activity. Keep remote model latency separate from time to display an existing chat.

## Typing and sending follow-up, 17 December 2026

A draft edit used to render the entire open conversation. Only the composer now subscribes to the draft. The timeline reuses date formatters and skips validation for absent optional metadata. Hermes uses a simpler path for complete single-part messages, and progress checks scan backwards without copying the timeline. These changes leave the Matrix send, retry transaction and receipt rules in place.

Using the same local setup, compare a production build of `be17761` with the updated build. Both used four encrypted agent rooms with 3,867 synthetic messages each, including two Hermes mirrors. Eight switches required zero history GETs. The optional send check posts one real encrypted message to each disposable room, checks for a successful Matrix response and verifies a single matching row.

| Median, one local run per build                 | Before |  After |
| ----------------------------------------------- | -----: | -----: |
| Switch to a loaded conversation                 | 618 ms | 313 ms |
| Type five characters, clear and wait two frames | 239 ms |  38 ms |
| Main-thread work during that exercise           | 236 ms |  28 ms |
| Enter to empty field                            | 125 ms |  45 ms |
| Enter to outgoing bubble                        | 256 ms | 102 ms |
| Enter to visible message and editable field     | 622 ms | 244 ms |
| JS heap after collection during switches        | 39 MiB | 39 MiB |

Send timings sample DOM state on animation frames from Enter. The last timing includes the local Matrix round trip. Real network delays can keep the Direct Chat field locked longer while the send is pending. This test excludes a remote agent's response time.

```sh
node scripts/benchmark-messages.cjs 26455 3867 --send
node scripts/benchmark-messages.cjs 26455 3867 --sustained --send
```

The second command also tests ten consecutive 101-character drafts with 120 rows mounted after loading earlier messages. On the updated build, all 1,010 characters matched. The collected JS heap rose from 39.7 MiB before the first burst to 47.7 MiB after it, then ranged from 47.0 to 48.1 MiB and ended at 47.1 MiB. This short test cannot rule out memory growth over a full session.

## Inbox previews and unread counts in Brave

The inbox and navigation badge now share the last visible message's body, timestamp, sender and unread count for each watched room. Each Matrix client has its own in-memory summaries. Timeline events, pending sends, late decryption, membership and management state changes, redactions, cache restores and timeline resets invalidate the affected room. Reads check the current account's local and synced receipts. The last room-list subscriber releases the cache and shared SDK listeners. The open chat still projects its own transcript.

Run the same setup as above on Linux with Brave installed. The first command records process memory and the second samples JavaScript allocations separately.

```sh
BROWSER_PATH=/opt/brave-bin/brave node scripts/benchmark-messages.cjs 26455 3867 --soak
BROWSER_PATH=/opt/brave-bin/brave node scripts/benchmark-messages.cjs 26455 3867 --allocations
```

In isolated headless Brave profiles, each production build opened four encrypted rooms containing 3,867 synthetic messages each, including two Hermes mirrors. Each run switched 248 times, typed and checked a sentence on every switch, and sent 164 encrypted messages to the loopback server. All appeared once and no history pages were fetched after warm-up. No remote agent or model was involved.

| Measurement in MiB                               | 51c677d | Optimised |
| ------------------------------------------------ | ------: | --------: |
| Median browser memory during activity            |   720.8 |     686.8 |
| Peak sampled browser memory                      |   762.1 |     706.7 |
| Median JavaScript heap during activity           |   147.3 |      92.4 |
| Browser memory after 90 seconds idle             |   722.4 |     360.1 |
| Browser memory after forced collection           |   348.5 |     338.3 |
| JavaScript heap after forced collection          |    43.1 |      39.4 |
| Estimated allocations per switch and draft       |   243.7 |      59.9 |
| Estimated allocations per switch, draft and send |   537.3 |     109.6 |

Browser memory is the sum of Linux proportional set sizes across the isolated browser processes, sampled every eight switches. Brave collected garbage during the optimised idle period. Collection timing varies, so the idle difference can change between runs. Allocation estimates include objects already collected and measure cumulative work over eight cycles per case after eight warm-up cycles. They cannot be added to resident memory.

CPU contention increased during the optimised long run. The median time to type and verify a whole sentence increased from 71 to 145.5 ms in those separate runs. To control for changing load, a second check kept both builds open in separate Brave profiles and alternated blocks of four switches, reversing order each pair. After eight warm-up switches per build, the next 40 switches each included typing and sending a sentence.

| Median over 40 paired cycles, ms            | 51c677d | Optimised |
| ------------------------------------------- | ------: | --------: |
| Click to latest message in view             |   355.5 |     247.5 |
| Type and verify the full draft              |     154 |     131.5 |
| Main-thread work while typing               |   132.5 |       109 |
| Enter to cleared field                      |    42.5 |        19 |
| Enter to outgoing bubble                    |    96.5 |        48 |
| Enter to visible message and editable field |   233.5 |      80.5 |

These timings include browser automation and local network delays. They do not predict production delivery time or memory use in an all-day, multi-tab session.
