import 'server-only'
import { matrixGet, resolvePublicPosts, type PublicEvent } from '../public-profile'
import { owner } from './protocol'

const roomPath = (room: string, version = 'v3') =>
  '/_matrix/client/' + version + '/rooms/' + encodeURIComponent(room)
type StateEvent = {
  type: string
  state_key: string
  sender: string
  content: Record<string, unknown>
}
export function isEveryoneRoom(state: StateEvent[]) {
  const event = (type: string) => state.find((e) => e.type === type && e.state_key === '')
  const group = event('au.heard.group')
  return (
    group?.sender === owner &&
    group.content.kind === 'profile' &&
    group.content.audience === 'everyone' &&
    event('m.room.join_rules')?.content.join_rule === 'public' &&
    event('m.room.history_visibility')?.content.history_visibility === 'world_readable' &&
    !event('m.room.encryption')
  )
}
export async function visibleRoom(room: string) {
  const res = await matrixGet(roomPath(room) + '/state')
  if (res.status === 403 || res.status === 404) return false
  if (!res.ok) throw new Error('Matrix room state unavailable')
  return isEveryoneRoom(await res.json())
}

export type Change = PublicEvent & { redacts?: string }
export async function changes(room: string, from?: string) {
  const query = new URLSearchParams({ dir: from ? 'f' : 'b', limit: from ? '10' : '1' })
  if (from) query.set('from', from)
  const res = await matrixGet(roomPath(room) + '/messages?' + query)
  if (!res.ok) throw new Error('Matrix timeline unavailable')
  return (await res.json()) as { start: string; end?: string; chunk: Change[] }
}
export function changedPost(e: Change) {
  if (e.type === 'm.room.redaction')
    return e.redacts ?? (typeof e.content.redacts === 'string' ? e.content.redacts : null)
  if (e.type !== 'au.heard.post' || e.sender !== owner) return null
  const rel = e.content['m.relates_to'] as { rel_type?: string; event_id?: string } | undefined
  return rel?.rel_type === 'm.replace' ? rel.event_id : e.event_id
}

// Read the canonical event directly, independent of the recent profile feed window. A retry
// must use today's room policy, redaction state and newest same-author replacement.
export async function publicPhoto(room: string, id: string, since: number) {
  if (!id.startsWith('$') || id.length > 512 || !(await visibleRoom(room))) return null
  const base = roomPath(room)
  const event = await matrixGet(base + '/event/' + encodeURIComponent(id))
  if (event.status === 403 || event.status === 404) return null
  if (!event.ok) throw new Error('Matrix event unavailable')
  const original = (await event.json()) as PublicEvent
  if (
    original.event_id !== id ||
    original.sender !== owner ||
    original.type !== 'au.heard.post' ||
    !(original.origin_server_ts >= since) ||
    !('body' in original.content) ||
    original.content['m.relates_to']
  )
    return null
  const edits: PublicEvent[] = []
  let next: string | undefined
  do {
    const params = new URLSearchParams({ dir: 'b', limit: '100' })
    if (next) params.set('from', next)
    const res = await matrixGet(
      roomPath(room, 'v1') +
        '/relations/' +
        encodeURIComponent(id) +
        '/m.replace/au.heard.post?' +
        params,
    )
    if (!res.ok) throw new Error('Matrix replacements unavailable')
    const page = (await res.json()) as { chunk: PublicEvent[]; next_batch?: string }
    edits.push(...page.chunk.filter((e) => e.sender === owner && e.content['m.new_content']))
    next = page.next_batch
  } while (next)
  const post = resolvePublicPosts([original, ...edits], owner)[0]
  if (
    !post?.images.length ||
    post.images.some(
      (i) =>
        !/^mxc:\/\/heardme\.app\/[A-Za-z0-9_-]+$/.test(i.url) ||
        !['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'].includes(i.mimetype),
    )
  )
    return null
  return post
}
