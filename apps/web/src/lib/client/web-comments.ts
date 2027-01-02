// The signed web channel runs on the 0.1.29 core. Keep the post as the Matrix
// thread root until the native parent-aware core is installed on both targets.
import {
  EventType,
  MsgType,
  RelationType,
  type MatrixClient,
  type MatrixEvent,
  type Room,
} from '../../../../../packages/core/node_modules/matrix-js-sdk'
import {
  comments as readComments,
  linkPreviewContent,
  sendImage,
  feedRooms,
  roomPosts,
  toHeardPost,
  isGroupChat,
  notificationsSeenAt,
  HEARD_POST_EVENT_TYPE,
  type HeardPost,
  type LinkPreview,
  type UploadInput,
  type HeardComment as CoreComment,
} from '@heard/core'
export type HeardComment = CoreComment & { parentId?: string }
// Matrix keeps the post as the thread root. Fallbacks can reference
// the last message and do not express a deliberate reply.
function parentOf(content: Record<string, unknown>, root: string) {
  const rel = content['m.relates_to'] as
    | {
        is_falling_back?: boolean
        is_falling_back_to_reply?: boolean
        'm.in_reply_to'?: { event_id?: string }
      }
    | undefined
  const id = rel?.['m.in_reply_to']?.event_id
  if (
    !rel?.is_falling_back &&
    !rel?.is_falling_back_to_reply &&
    typeof id === 'string' &&
    id &&
    id !== root
  )
    return id
}

function threadRelation(client: MatrixClient, roomId: string, root: string, parent?: string) {
  if (parent !== undefined) {
    const room = client.getRoom(roomId)
    const event = room && threadReplies(room, root).find((e) => e.getId() === parent)
    if (
      !event ||
      event.isRedacted() ||
      event.isDecryptionFailure() ||
      event.status ||
      event.getOriginalContent()['m.relates_to']?.event_id !== root
    )
      throw new Error('This comment is no longer available.')
  }
  return {
    rel_type: RelationType.Thread,
    event_id: root,
    ...(parent ? {} : { is_falling_back: true, is_falling_back_to_reply: true }),
    'm.in_reply_to': { event_id: parent ?? root },
  }
}

/** Comments on a post are thread replies (m.thread), so other Matrix clients show them too. */
export async function comment(
  client: MatrixClient,
  roomId: string,
  postId: string,
  body: string,
  mentions: string[] = [],
  preview?: LinkPreview,
  parentId?: string,
): Promise<string> {
  const encrypted = Boolean(client.getRoom(roomId)?.hasEncryptionStateEvent())
  const { event_id } = await client.sendMessage(roomId, {
    msgtype: MsgType.Text,
    body,
    ...linkPreviewContent(encrypted, body, preview),
    'm.relates_to': threadRelation(client, roomId, postId, parentId),
    ...(mentions.length ? { 'm.mentions': { user_ids: mentions } } : {}),
  } as never)
  return event_id
}

/** A photo comment: an image message in the post's thread, encrypted like the room. */
export async function commentImage(
  client: MatrixClient,
  roomId: string,
  postId: string,
  input: UploadInput,
  body = 'Photo',
  parentId?: string,
): Promise<string> {
  return sendImage(client, roomId, input, body, {
    'm.relates_to': threadRelation(client, roomId, postId, parentId),
  })
}

function threadReplies(room: Room, postId: string): MatrixEvent[] {
  return (
    room.relations
      .getChildEventsForEvent(postId, RelationType.Thread, EventType.RoomMessage)
      ?.getRelations() ?? []
  )
}

export function comments(room: Room, postId: string): HeardComment[] {
  const parents = new Map(
    threadReplies(room, postId).map((e) => [e.getId(), parentOf(e.getOriginalContent(), postId)]),
  )
  return readComments(room, postId).map((comment) => ({
    ...comment,
    parentId: parents.get(comment.eventId),
  }))
}
export type HeardNotification = {
  ts: number
  roomId: string
  eventId: string
  from: string
  /** Comment or reply text, the reaction key, or the mentioning text. */
  body: string
  targetId: string | null
  chat: boolean
} & (
  | { kind: 'comment'; postId: string }
  | { kind: 'mention'; postId: string | null }
  | { kind: 'reaction'; postId: string | null }
  /** A direct reply to our comment or group chat message. */
  | { kind: 'reply'; postId: string | null }
)

function mentionsMe(event: MatrixEvent, me: string): boolean {
  const ids = event.getContent<{ 'm.mentions'?: { user_ids?: string[] } }>()['m.mentions']?.user_ids
  return Array.isArray(ids) && ids.includes(me)
}

/**
 * In-app notifications from loaded history: comments and reactions on our
 * posts, and mentions of us in comments or chat. Newest first.
 */
export function notifications(client: MatrixClient): HeardNotification[] {
  const me = client.getUserId()
  if (!me) return []
  const out: HeardNotification[] = []
  const rooms = new Map<string, Room>()
  for (const room of feedRooms(client)) rooms.set(room.roomId, room)
  for (const room of client.getRooms())
    if (room.getMyMembership() === 'join') rooms.set(room.roomId, room)

  for (const room of rooms.values()) {
    const chat = isGroupChat(room)
    const myPosts = new Map<string, HeardPost>()
    for (const post of roomPosts(room)) if (post.author === me) myPosts.set(post.eventId, post)
    const events = room.getLiveTimeline().getEvents()
    // In a group chat, what others react or reply to is one of our messages.
    const myMessages = new Set(
      chat
        ? events
            .filter((e) => e.getSender() === me && e.getType() === EventType.RoomMessage)
            .map((e) => e.getId() ?? '')
        : [],
    )
    const mine = (id: string | undefined): boolean =>
      !!id && (chat ? myMessages.has(id) : myPosts.has(id))
    for (const event of events) {
      const sender = event.getSender() ?? ''
      if (sender === me || event.isRedacted() || event.isDecryptionFailure()) continue
      // An edit updates its original comment; it is not another activity item.
      if (event.getOriginalContent()['m.relates_to']?.rel_type === RelationType.Replace) continue
      const relation = event.getRelation()
      const eventId = event.getId() ?? ''
      const base = { ts: event.getTs(), roomId: room.roomId, eventId, from: sender, chat }
      if (
        event.getType() === EventType.Reaction &&
        relation?.rel_type === RelationType.Annotation &&
        mine(relation.event_id)
      ) {
        const target = relation.event_id!
        out.push({
          ...base,
          kind: 'reaction',
          postId: chat ? null : target,
          targetId: target,
          body: relation.key ?? '',
        })
        continue
      }
      if (!chat && event.getType() === HEARD_POST_EVENT_TYPE && mentionsMe(event, me)) {
        const post = toHeardPost(room, event)
        if (post) {
          out.push({
            ...base,
            kind: 'mention',
            ts: post.ts,
            postId: post.eventId,
            targetId: post.eventId,
            body: post.contentWarning || post.body,
          })
        }
        continue
      }
      if (event.getType() !== EventType.RoomMessage) continue
      const body = event.getContent<{ body?: string }>().body ?? ''
      const threadRoot =
        relation?.rel_type === RelationType.Thread ? (relation.event_id ?? null) : null
      const replyTo =
        threadRoot ??
        event.getContent<{ 'm.relates_to'?: { 'm.in_reply_to'?: { event_id?: string } } }>()[
          'm.relates_to'
        ]?.['m.in_reply_to']?.event_id ??
        null
      const parentId = threadRoot && parentOf(event.getOriginalContent(), threadRoot)
      const parent = parentId && room.findEventById(parentId)
      if (
        !chat &&
        parentId &&
        parent &&
        !parent.isRedacted() &&
        parent.getSender() === me &&
        parent.getOriginalContent()['m.relates_to']?.rel_type === RelationType.Thread &&
        parent.getOriginalContent()['m.relates_to']?.event_id === threadRoot
      ) {
        out.push({ ...base, kind: 'reply', postId: threadRoot, targetId: parentId, body })
      } else if (mentionsMe(event, me)) {
        out.push({
          ...base,
          kind: 'mention',
          postId: chat ? null : threadRoot,
          targetId: chat ? (replyTo && mine(replyTo) ? replyTo : null) : threadRoot,
          body,
        })
      } else if (chat && replyTo && mine(replyTo)) {
        out.push({ ...base, kind: 'reply', postId: null, targetId: replyTo, body })
      } else if (!chat && threadRoot && myPosts.has(threadRoot)) {
        out.push({ ...base, kind: 'comment', postId: threadRoot, targetId: threadRoot, body })
      }
    }
  }
  return out.sort((a, b) => b.ts - a.ts)
}

export function unseenNotificationCount(client: MatrixClient): number {
  const seen = notificationsSeenAt(client)
  return notifications(client).filter((n) => n.ts > seen).length
}
