import { visiblePosts } from '../automation'
import { federatedNote } from '@/lib/server/activitypub/quotes'
import { localMember } from '@/lib/server/activitypub/group-post'
import { apJson, context, requestedPostId } from '@/lib/server/activitypub/protocol'
import {
  actorPage,
  actorUrl,
  discoverActor,
  isHerdHandle,
  resolveProfileRoom,
  scopeOf,
} from '@/lib/server/activitypub/actors'
import { readPost } from './public-read'
import { publicPhoto } from '@/lib/server/activitypub/source'
import type { postRegistration } from '@/lib/server/activitypub/post-registration'
import { registerActor, registerDiscoveredActor } from '@/lib/server/activitypub/store'

// Reuse the verified registration for discovery and signed quote rendering.
export async function servePost(
  url: string,
  username: string,
  id: string,
  registered: Awaited<ReturnType<typeof postRegistration>>,
  start: number,
  firstInBundle: boolean,
  peerRead = false,
) {
  const herd = isHerdHandle(username)
  const missing = () => new Response(null, { status: 404 })
  if (registered && !registered.enabled) return missing()
  const a = herd
    ? (await discoverActor(username))?.actor
    : registered
      ? scopeOf(registered)
      : await resolveProfileRoom(username)
  if (!a || a.username !== username) return missing()
  const resolved = performance.now()
  const candidate =
    peerRead && registered && !herd
      ? await readPost(a.room_id, id, 0, a, true)
      : await publicPhoto(a.room_id, id, 0, a, registered ? 'registeredProfile' : 'discussion')
  const post = candidate ? (await visiblePosts([candidate]))[0] : undefined
  if (!post) return missing()
  if (!registered) {
    const saved = herd ? await registerActor(a) : await registerDiscoveredActor(a)
    if (!saved) return missing()
  }
  const checked = performance.now()
  const local = actorUrl(a.username)
  const response = apJson({
    '@context': context,
    ...(await federatedNote(
      post,
      local,
      actorPage(a),
      a.kind === 'Group' ? actorUrl(localMember(post.author)!) : local,
      requestedPostId(url, post.eventId, local),
    )),
  })
  // Compare handler duration to the platform request time. Never log post
  // contents, account identifiers, URLs, or request headers.
  const end = performance.now()
  if (firstInBundle || end - start >= 1000) {
    console.info('Fediverse post lookup', {
      firstInBundle,
      resolveMs: Math.round(resolved - start),
      checkMs: Math.round(checked - resolved),
      renderMs: Math.round(end - checked),
      handlerMs: Math.round(end - start),
    })
  }
  return response
}
