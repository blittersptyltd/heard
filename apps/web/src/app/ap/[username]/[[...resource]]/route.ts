import { publicReply } from '@/lib/server/activitypub/persona-replies'
import {
  actor,
  apJson,
  context,
  domain,
  identity,
  note,
  publication,
  personaReplyNote,
  username,
} from '@/lib/server/activitypub/protocol'
import { receive } from '@/lib/server/activitypub/inbox'
import { publicPhoto, visibleRoom } from '@/lib/server/activitypub/source'
import { pilot, publicKey, signingKey } from '@/lib/server/activitypub/store'
import { InvalidActivity } from '@/lib/server/activitypub/transport'
import { loadPublicProfile } from '@/lib/server/public-profile'

type Route = { params: Promise<{ username: string; resource?: string[] }> }
export const dynamic = 'force-dynamic'
const missing = () => new Response(null, { status: 404 })
export async function GET(_req: Request, route: Route) {
  const params = await route.params
  if (params.username !== username) return missing()
  const [part, id, extra] = params.resource ?? []
  if (extra || (id && part !== 'posts' && part !== 'replies')) return missing()
  const p = await pilot()
  if (!p?.enabled) return missing()
  if (part === 'replies' && id) {
    const row = await publicReply(p, id)
    return row ? apJson({ '@context': context, ...personaReplyNote(row) }) : missing()
  }
  const since = Date.parse(p.enabled_at)
  if (part === 'posts' && id) {
    const post = await publicPhoto(p.room_id, id, since)
    return post ? apJson({ '@context': context, ...note(post) }) : missing()
  }
  if (part && part !== 'outbox' && part !== 'followers') return missing()
  if (!(await visibleRoom(p.room_id))) return missing()
  if (part === 'followers')
    return apJson({
      '@context': context,
      id: actor + '/followers',
      type: 'OrderedCollection',
      orderedItems: [],
    })
  const profile = await loadPublicProfile(username, domain)
  if (!profile || profile.roomId !== p.room_id) return missing()
  if (part === 'outbox') {
    const candidates = profile.posts
      .filter((post) => post.ts >= since && post.images.length)
      .slice(0, 10)
    const posts = await Promise.all(
      candidates.map((post) => publicPhoto(p.room_id, post.eventId, since)),
    )
    return apJson({
      '@context': context,
      id: actor + '/outbox',
      type: 'OrderedCollection',
      orderedItems: posts.flatMap((post) =>
        post ? [publication('Create', post.eventId, '', note(post))] : [],
      ),
    })
  }
  return apJson(identity(profile, publicKey(await signingKey(p))))
}
export async function POST(req: Request, route: Route) {
  const params = await route.params
  if (params.username !== username || params.resource?.join('/') !== 'inbox') return missing()
  try {
    return await receive(req)
  } catch (error) {
    if (
      error instanceof InvalidActivity ||
      error instanceof SyntaxError ||
      error instanceof TypeError
    )
      return new Response(null, { status: 400 })
    return new Response(null, { status: 503 })
  }
}
