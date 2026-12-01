import { federatedNote } from './quotes'
import { z } from 'zod'
import { createAdminClient } from '../supabase-admin'
import { matrixGet } from '../public-profile'
import { actorPage, actorUrl, type ActorRoom } from './actors'
import { announce, boostReference, type Boost } from './boosts'
import { groupAnnounce } from './group-post'
import { context, publication } from './protocol'
import { publicPhoto } from './source'

const limit = 8
const cursorSchema = z.object({
  from: z.string().max(1024).nullable(),
  start: z.boolean(),
  pending: z.array(z.string().startsWith('$').max(255)).max(limit),
  boost: z.object({ time: z.iso.datetime({ offset: true }), id: z.uuid() }).nullable(),
  boostDone: z.boolean(),
})
type Cursor = z.infer<typeof cursorSchema>
function parse(cursor: string): Cursor | null {
  if (cursor === 'first')
    return { from: null, start: true, pending: [], boost: null, boostDone: false }
  if (cursor.length > 7000) return null
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString()))
  } catch {
    return null
  }
}
export async function outboxPage(a: ActorRoom, token: string) {
  const c = parse(token)
  if (!c) return null
  const actor = actorUrl(a.username),
    url = actor + '/outbox'
  if (!c.pending.length && (c.start || c.from)) {
    const query = new URLSearchParams({
      dir: 'b',
      limit: String(limit),
      filter: JSON.stringify({ types: ['au.heard.post'] }),
    })
    if (c.from) query.set('from', c.from)
    const res = await matrixGet(
      '/_matrix/client/v3/rooms/' + encodeURIComponent(a.room_id) + '/messages?' + query,
    )
    if (!res.ok) throw Error('Outbox timeline unavailable')
    const page = (await res.json()) as {
      chunk: { event_id: string; content: Record<string, unknown> }[]
      end?: string
    }
    c.pending = page.chunk.filter((e) => !e.content['m.relates_to']).map((e) => e.event_id)
    c.from = page.end && page.end !== c.from ? page.end : null
    c.start = false
  }
  // Stop a page when either source needs another batch; the following page resumes both cursors.
  const originals = await Promise.all(c.pending.map((id) => publicPhoto(a.room_id, id, 0, a)))
  const posts = originals.filter((p) => p !== null).sort((a, b) => b.ts - a.ts)
  let boosts: Boost[] = []
  if (!c.boostDone) {
    let query = createAdminClient()
      .from('activitypub_boosts')
      .select('*')
      .eq('publisher', a.username)
      .eq('withdrawn', false)
    if (c.boost)
      query = query.or(
        'created_at.lt.' +
          c.boost.time +
          ',and(created_at.eq.' +
          c.boost.time +
          ',id.lt.' +
          c.boost.id +
          ')',
      )
    const { data } = await query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit)
      .throwOnError()
    boosts = data ?? []
  }
  const moreBoosts = boosts.length === limit
  const items: object[] = []
  while (items.length < limit && (posts.length || boosts.length)) {
    if ((!posts.length && c.from) || (!boosts.length && moreBoosts)) break
    const post = posts[0],
      boost = boosts[0]
    if (boost && (!post || Date.parse(boost.created_at) >= post.ts)) {
      if (await boostReference(boost)) items.push(announce(boost))
      boosts.shift()
      c.boost = { time: boost.created_at, id: boost.id }
    } else if (post) {
      items.push(
        a.kind === 'Group'
          ? groupAnnounce(a, post.eventId, new Date(post.ts).toISOString())
          : publication(
              'Create',
              post.eventId,
              '',
              await federatedNote(post, actor, actorPage(a)),
              actor,
            ),
      )
      posts.shift()
    }
  }
  c.pending = posts.map((p) => p.eventId)
  c.boostDone = !boosts.length && !moreBoosts
  return {
    '@context': context,
    id: url + '?page=' + encodeURIComponent(token),
    type: 'OrderedCollectionPage',
    partOf: url,
    orderedItems: items,
    ...(c.pending.length || c.from || !c.boostDone
      ? { next: url + '?page=' + Buffer.from(JSON.stringify(c)).toString('base64url') }
      : {}),
  }
}
