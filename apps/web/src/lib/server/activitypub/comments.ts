import { actorPage, actorUrl, discoverActor, type ActorRoom } from './actors'
import { localMember } from './group-post'
import { context, noteContent, objectId } from './protocol'
import { matrixGet, type PublicEvent } from '../public-profile'
import { historicallyPublic, publicPhoto } from './source'
import { pilot } from './store'

function relation(event: PublicEvent) {
  return event.content['m.relates_to'] as
    | {
        rel_type?: string
        event_id?: string
        is_falling_back?: boolean
        is_falling_back_to_reply?: boolean
        'm.in_reply_to'?: { event_id?: string }
      }
    | undefined
}
export function changedComment(event: PublicEvent) {
  if (event.type !== 'm.room.message') return null
  const rel = relation(event)
  return rel?.rel_type === 'm.replace'
    ? rel.event_id
    : rel?.rel_type === 'm.thread'
      ? event.event_id
      : null
}
export function commentId(a: ActorRoom, id: string) {
  return actorUrl(a.username) + '/comments/' + encodeURIComponent(id)
}
export async function publicComment(a: ActorRoom, id: string, since = 0) {
  if (!/^\$[\w-]{1,255}$/.test(id)) return null
  const base = '/_matrix/client/v3/rooms/' + encodeURIComponent(a.room_id)
  const res = await matrixGet(base + '/event/' + encodeURIComponent(id))
  if (res.status === 403 || res.status === 404) return null
  if (!res.ok) throw Error('Public comment unavailable')
  const e: PublicEvent = await res.json(),
    rel = relation(e)
  const member = localMember(e.sender)
  if (
    !member ||
    e.type !== 'm.room.message' ||
    e.event_id !== id ||
    e.origin_server_ts < since ||
    rel?.rel_type !== 'm.thread' ||
    !rel.event_id ||
    typeof e.content.body !== 'string' ||
    !(await publicPhoto(a.room_id, rel.event_id, 0, a)) ||
    !(await historicallyPublic(base, id, a))
  )
    return null
  const writer = await discoverActor(member)
  if (!writer || (await pilot(member))?.enabled === false) return null
  // Read replacements in reverse order, and ignore edits from a different account.
  let content = e.content,
    updated = 0,
    next: string | undefined
  do {
    const params = new URLSearchParams({ dir: 'b', limit: '50' })
    if (next) params.set('from', next)
    const edits = await matrixGet(
      '/_matrix/client/v1/rooms/' +
        encodeURIComponent(a.room_id) +
        '/relations/' +
        encodeURIComponent(id) +
        '/m.replace/m.room.message?' +
        params,
    )
    if (!edits.ok) throw Error('Comment edits unavailable')
    const page = (await edits.json()) as { chunk: PublicEvent[]; next_batch?: string }
    for (const edit of page.chunk) {
      const replacement = edit.content['m.new_content'] as Record<string, unknown> | undefined
      if (
        edit.sender === e.sender &&
        replacement &&
        typeof replacement.body === 'string' &&
        edit.origin_server_ts > updated
      ) {
        content = replacement
        updated = edit.origin_server_ts
      }
    }
    next = page.next_batch
  } while (next)
  if (content.msgtype !== 'm.text' || typeof content.body !== 'string' || !content.body.trim())
    return null
  let parent: string | undefined
  const target = rel['m.in_reply_to']?.event_id
  if (
    !rel.is_falling_back &&
    !rel.is_falling_back_to_reply &&
    typeof target === 'string' &&
    target !== id &&
    target !== rel.event_id &&
    /^\$[\w-]{1,255}$/.test(target)
  ) {
    // Only point at another published comment in this same public thread.
    const previous = await matrixGet(base + '/event/' + encodeURIComponent(target))
    if (previous.ok) {
      const event: PublicEvent = await previous.json()
      const relationToPost = relation(event)
      if (
        event.event_id === target &&
        event.type === 'm.room.message' &&
        event.content.msgtype === 'm.text' &&
        relationToPost?.rel_type === 'm.thread' &&
        relationToPost.event_id === rel.event_id &&
        (await historicallyPublic(base, target, a))
      )
        parent = commentId(a, target)
    }
  }
  const author = actorUrl(member),
    local = actorUrl(a.username)
  return {
    member,
    root: rel.event_id,
    writer: writer.actor,
    object: {
      id: commentId(a, id),
      type: 'Note',
      attributedTo: author,
      inReplyTo: parent ?? objectId(rel.event_id, local),
      to: [context + '#Public'],
      cc: [local + '/followers'],
      content: noteContent(content.body),
      published: new Date(e.origin_server_ts).toISOString(),
      ...(updated && { updated: new Date(updated).toISOString() }),
      url:
        actorPage(a) +
        '?post=' +
        encodeURIComponent(rel.event_id) +
        '#comment-' +
        encodeURIComponent(id),
    },
  }
}
