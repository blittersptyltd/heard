import 'server-only'
import { matrixGet, resolvePublicPosts, type PublicEvent, type PublicPost } from '../public-profile'
import { pilot } from './store'
import { localMember } from './group-post'
import { everyoneState, discoverActor, publicGroup, profileVisible, type ActorRoom } from './actors'
import { domain, owner } from './protocol'

const roomPath = (room: string, version = 'v3') =>
  '/_matrix/client/' + version + '/rooms/' + encodeURIComponent(room)
type StateEvent = {
  type: string
  state_key: string
  sender: string
  content: Record<string, unknown>
}
export function localPublicMediaUrl(mxc?: string) {
  const prefix = 'mxc://' + domain + '/'
  return mxc?.startsWith(prefix) && /^[A-Za-z0-9_-]+$/.test(mxc.slice(prefix.length))
    ? '/api/public-media?mxc=' + encodeURIComponent(mxc)
    : undefined
}

export function publicLinkPreview(preview: PublicPost['linkPreview']) {
  if (!preview) return undefined
  return {
    url: preview.url,
    title: preview.title,
    description: preview.description,
    image: localPublicMediaUrl(preview.imageMxc),
  }
}

export function isEveryoneRoom(state: StateEvent[], expectedOwner = owner) {
  return everyoneState(state, expectedOwner)
}
export async function visibleRoom(room: string, a?: ActorRoom) {
  if (a) return a.kind === 'Group' ? Boolean(await publicGroup(room)) : profileVisible(a)
  const res = await matrixGet(roomPath(room) + '/state')
  if (res.status === 403 || res.status === 404) return false
  if (!res.ok) throw new Error('Matrix room state unavailable')
  return isEveryoneRoom(await res.json())
}

export async function historicallyPublic(base: string, id: string, a: ActorRoom) {
  // A herd can enable public history after private posts already exist.
  // Check visibility at the original event as well as the current audience.
  const atEvent = await matrixGet(base + '/context/' + encodeURIComponent(id) + '?limit=0')
  if (atEvent.status === 403 || atEvent.status === 404) return false
  if (!atEvent.ok) throw Error('Historical room state unavailable')
  const { state } = (await atEvent.json()) as { state?: StateEvent[] }
  if (!Array.isArray(state)) return false
  if (a.kind === 'Group') {
    const group = state.find((e) => e.type === 'au.heard.group' && e.state_key === '')?.content
    if (
      group?.kind !== 'shared' ||
      group.archived === true ||
      state.some(
        (e) =>
          e.type === 'm.room.encryption' ||
          (e.type === 'm.room.create' && e.content['au.heard.chat'] === true),
      ) ||
      !state.some((e) => e.type === 'm.room.create' && e.state_key === '') ||
      !state.some(
        (e) =>
          e.type === 'm.room.history_visibility' &&
          e.state_key === '' &&
          e.content.history_visibility === 'world_readable',
      )
    )
      return false
  } else if (!isEveryoneRoom(state, '@' + a.username + ':' + domain)) return false
  return true
}
export type Change = PublicEvent & { redacts?: string }
export async function changes(room: string, from?: string) {
  const query = new URLSearchParams({ dir: from ? 'f' : 'b', limit: from ? '10' : '1' })
  if (from) query.set('from', from)
  const res = await matrixGet(roomPath(room) + '/messages?' + query)
  if (!res.ok) throw new Error('Matrix timeline unavailable')
  return (await res.json()) as { start: string; end?: string; chunk: Change[] }
}
export function changedPost(e: Change, a?: ActorRoom) {
  if (e.type === 'm.room.redaction')
    return e.redacts ?? (typeof e.content.redacts === 'string' ? e.content.redacts : null)
  if (
    e.type !== 'au.heard.post' ||
    (a?.kind !== 'Group' && e.sender !== (a ? '@' + a.username + ':' + domain : owner))
  )
    return null
  const rel = e.content['m.relates_to'] as { rel_type?: string; event_id?: string } | undefined
  return rel?.rel_type === 'm.replace' ? rel.event_id : e.event_id
}

// Read the canonical event directly, independent of the recent profile feed window. A retry
// must use today's room policy, redaction state and newest same-author replacement.
export async function publicPhoto(room: string, id: string, since: number, a?: ActorRoom) {
  if (!id.startsWith('$') || id.length > 512 || !(await visibleRoom(room, a))) return null
  const base = roomPath(room)
  const event = await matrixGet(base + '/event/' + encodeURIComponent(id))
  if (event.status === 403 || event.status === 404) return null
  if (!event.ok) throw new Error('Matrix event unavailable')
  const original = (await event.json()) as PublicEvent
  if (
    original.event_id !== id ||
    (a?.kind !== 'Group' && original.sender !== (a ? '@' + a.username + ':' + domain : owner)) ||
    original.type !== 'au.heard.post' ||
    !(original.origin_server_ts >= since) ||
    !('body' in original.content) ||
    original.content['m.relates_to']
  )
    return null
  if (a && !(await historicallyPublic(base, id, a))) return null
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
    edits.push(
      ...page.chunk.filter((e) => e.sender === original.sender && e.content['m.new_content']),
    )
    next = page.next_batch
  } while (next)
  const post = resolvePublicPosts([original, ...edits], original.sender, a?.kind !== 'Group')[0]
  if (
    !post ||
    (!a && !post.images.length) ||
    (!post.body.trim() && !post.images.length && !post.videos?.length) ||
    post.images.some(
      (i) =>
        !i.url.startsWith('mxc://' + domain + '/') ||
        !/^[A-Za-z0-9_-]+$/.test(i.url.slice(('mxc://' + domain + '/').length)) ||
        !['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'].includes(i.mimetype),
    )
  )
    return null
  if (
    post.videos?.some(
      (video) =>
        !video.url.startsWith('mxc://' + domain + '/') ||
        !/^[A-Za-z0-9_-]+$/.test(video.url.slice(('mxc://' + domain + '/').length)),
    )
  )
    return null
  if (a?.kind === 'Group') {
    const member = localMember(original.sender)
    if (!member || !(await discoverActor(member)) || (await pilot(member))?.enabled === false)
      return null
  }
  return { ...post, author: original.sender }
}
