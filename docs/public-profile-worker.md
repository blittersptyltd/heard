# Public profile reads on Heard

On the hosted installation, the web process in Sydney can ask the existing private federation worker in Singapore to load a public profile. The worker resolves the alias, checks current public state, resolves the owner's posts and edits, and checks the audience at the time of each post. It returns only the checked first page. The viewer can start rendering before reposts and older posts are ready.

The first page checks four candidates. If none are visible, the worker checks the rest of the existing 50-event window before reporting an empty profile. Older posts are requested after the last visible event. The worker resolves the room and checks current access again. If the cursor disappears or the room changes, the page does not append stale posts. There is no persistent cache of profiles or access decisions.

## Rollout

1. Build the federation worker from the same source revision as the web change using the [worker build instructions](../apps/web/scripts/federation/README.md). Roll out the worker before the web release. The existing gateway forwards the read operation without new settings. An older worker can reject the new request, causing the web process to repeat the checks itself.
2. Apply the signed web release through the owner update interface. Self-hosted servers continue to use their own Matrix server. The web archive does not update the Railway worker.
3. Confirm the worker reports `Public Matrix read timeline` on public profile visits. Compare the time to the first four posts and their lead images in fresh mobile and desktop browser contexts. Check private profiles, older posts, original post permalinks and reposts separately.
4. If needed, revert the web release first. The worker remains compatible with previous reads. The existing `HEARD_PUBLIC_READS=0` setting also disables the hosted public read path, including other public reads.

Ordinary public visits use this path. Requests with a post permalink keep the existing exact-match and audience-pointer logic. A negative visibility result is final. An unavailable worker falls back to the local checks.

## First-screen image previews

The hosted web app requests previews with the first timeline page. Upgrade the private worker first. Use the [separate worker source](https://github.com/blittersptyltd/heard/tree/f9e66424bc89707842e78633f17b28804e5f9ff0/apps/web/scripts/federation) for this version. Use its Dockerfile and build command in the federation README so Sharp loads from the Alpine image. Existing web releases omit the optional field. An old worker will reject the new field, which causes a slower local visibility check. Set HEARD_PROFILE_PREVIEWS=0 on web to restore the previous request format.

After fresh visibility checks the worker reads only local Heard media through the fixed Matrix gateway using the existing read-only session. It prepares a 160px avatar and the first image of up to four eligible posts, scaled to fit within 512px. A 96-entry memory cache reuses only the reduced WebP bytes for up to one hour. No profile or visibility result is cached. Animated, sensitive, warned, remote, oversized and unavailable images retain the original delivery path. Preview preparation has a shared 180ms budget. Slow images can finish for a later request. Enlarging the avatar still uses the original.

Inline images increase the streamed page size and are sent again on each profile load. Compare the total bytes and time for the first four lead images, including repeat visits. The page and the response from the private worker remain uncached.

When the existing Sydney keepalive is enabled, the authenticated production callback also makes an anonymous GET to /u/_warm at most once every five minutes per callback instance. The name fails profile validation before any lookup. This can warm the route on one instance, but newly allocated instances may still start cold. Set HEARD_PROFILE_WARMUP=0 on web to disable this part independently. Neither setting is needed for self-hosted installs.
