import 'server-only'
import { matrixGet, resolvePublicPosts, type PublicEvent, type PublicPost } from '../public-profile'
import { pilot } from './store'
import { localMember } from './group-post'
import {
  everyoneState,
  discoverActor,
  publicGroup,
  profileVisible,
  resolveProfileRoom,
  type ActorRoom,
} from './actors'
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

export async function historicallyPublic(base: string, id: string, a: ActorRoom, read = matrixGet) {
  return (await publicContext(base, id, a, read)) !== null
}

async function publicContext(base: string, id: string, a: ActorRoom, read = matrixGet) {
  // A herd can enable public history after private posts already exist.
  // Check visibility at the original event as well as the current audience.
  const atEvent = await read(base + '/context/' + encodeURIComponent(id) + '?limit=0')
  if (atEvent.status === 403 || atEvent.status === 404) return null
  if (!atEvent.ok) throw Error('Historical room state unavailable')
  const result = (await atEvent.json()) as { state?: StateEvent[]; event?: PublicEvent }
  const { state } = result
  if (!Array.isArray(state)) return null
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
      return null
  } else if (!isEveryoneRoom(state, '@' + a.username + ':' + domain)) return null
  return result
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

async function replacements(room: string, id: string, next?: string, read = matrixGet) {
  const params = new URLSearchParams({ dir: 'b', limit: '100' })
  if (next) params.set('from', next)
  const res = await read(
    roomPath(room, 'v1') +
      '/relations/' +
      encodeURIComponent(id) +
      '/m.replace/au.heard.post?' +
      params,
  )
  if (!res.ok) throw new Error('Matrix replacements unavailable')
  return (await res.json()) as { chunk: PublicEvent[]; next_batch?: string }
}

// Read the canonical event directly, independent of the recent profile feed window. A retry
// must use today's room policy, redaction state and newest same-author replacement.
export async function publicPhoto(
  room: string,
  id: string,
  since: number,
  a?: ActorRoom,
  mode: 'serial' | 'signed' | 'discussion' | 'registeredProfile' = 'serial',
  workerRead?: typeof matrixGet,
): Promise<(PublicPost & { author: string; matrixTs?: number }) | null> {
  if (!id.startsWith('$') || id.length > 512) return null
  const base = roomPath(room)
  const read = workerRead ?? matrixGet
  if (
    workerRead &&
    !(mode === 'signed' && a?.kind === 'Person') &&
    !(mode === 'registeredProfile' && (a?.kind === 'Person' || a?.kind === 'Service'))
  )
    throw Error('Invalid worker scope')
  // The context response already carries the target event. Keep the direct
  // lookup for legacy rooms and servers which omit it from the context.
  let context: Awaited<ReturnType<typeof publicContext>> | undefined
  let firstPage: Awaited<ReturnType<typeof replacements>> | undefined
  if (mode === 'registeredProfile' && (!a || a.kind === 'Group' || a.room_id !== room)) return null
  if (mode !== 'serial' && a) {
    // Public discussion reads must pass today's room policy before fan-out.
    // A signed inbox request can start all three checks together. Neither
    // path can use edits or follow pagination until both access checks pass.
    if (mode === 'registeredProfile') {
      // The registry supplies only a candidate room. Require the live alias
      // and current policy to agree before reading any post or edits.
      const [live, visible] = await Promise.all([
        resolveProfileRoom(a.username, workerRead),
        workerRead ? profileVisible(a, workerRead) : visibleRoom(room, a),
      ])
      if (!visible || live?.room_id !== room || live.kind !== a.kind) return null
    } else if (mode === 'discussion' && !(await visibleRoom(room, a))) return null
    const [visible, historical, edits] = await Promise.allSettled([
      mode === 'signed'
        ? workerRead
          ? profileVisible(a, workerRead)
          : visibleRoom(room, a)
        : true,
      publicContext(base, id, a, read),
      replacements(room, id, undefined, read),
    ])
    if (visible.status === 'rejected') throw visible.reason
    if (!visible.value) return null
    if (historical.status === 'rejected') throw historical.reason
    if (!historical.value) return null
    context = historical.value
    if (edits.status === 'rejected') throw edits.reason
    firstPage = edits.value
  } else {
    if (!(await visibleRoom(room, a))) return null
    context = a ? await publicContext(base, id, a) : undefined
    if (context === null) return null
  }
  let original = context?.event
  if (!original) {
    const event = await read(base + '/event/' + encodeURIComponent(id))
    if (event.status === 403 || event.status === 404) return null
    if (!event.ok) throw new Error('Matrix event unavailable')
    original = (await event.json()) as PublicEvent
  }
  if (
    original.event_id !== id ||
    (a?.kind !== 'Group' && original.sender !== (a ? '@' + a.username + ':' + domain : owner)) ||
    original.type !== 'au.heard.post' ||
    !(original.origin_server_ts >= since) ||
    !original.content ||
    !('body' in original.content) ||
    original.content['m.relates_to']
  )
    return null
  const edits: PublicEvent[] = []
  let next: string | undefined
  do {
    const page = next || !firstPage ? await replacements(room, id, next, read) : firstPage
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
  return { ...post, author: original.sender, matrixTs: original.origin_server_ts }
}
