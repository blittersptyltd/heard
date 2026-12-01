import {
  EventType,
  EventStatus,
  MsgType,
  RelationType,
  type MatrixClient,
  type MatrixEvent,
  type Room,
} from 'matrix-js-sdk'
import { z } from 'zod'
import { roomPosts, toHeardPost, type HeardPost } from './posts.js'
import { isGroupChat } from './group-chats.js'
import { feedRooms } from './posts.js'
import { timelineWithPending, toHeardMessage } from './timeline.js'
import type { HeardMessage } from './client.js'
import { sendImage, type UploadInput } from './attachments.js'
import { HEARD_POST_EVENT_TYPE } from './constants.js'
import {
  LINK_PREVIEW_KEY,
  linkPreviewContent,
  messageLinkPreview,
  type LinkPreview,
} from './links.js'

export interface HeardComment extends HeardMessage {
  postId: string
  mentions?: string[]
  editedAt?: number
}

const commentTextSchema = z.string().trim().min(1).max(20_000)
const editedCommentSchema = z.object({ msgtype: z.literal(MsgType.Text), body: commentTextSchema })

export interface ReactionTally {
  userIds: string[]
  key: string
  count: number
  /** True when this user reacted with this key. */
  mine: boolean
}

/** The single reaction the Heard UI offers. Any key remains readable on the wire. */
export const QUICK_REACTIONS = ['❤️'] as const

/** Comments on a post are thread replies (m.thread), so other Matrix clients show them too. */
export async function comment(
  client: MatrixClient,
  roomId: string,
  postId: string,
  body: string,
  mentions: string[] = [],
  preview?: LinkPreview,
): Promise<string> {
  const encrypted = Boolean(client.getRoom(roomId)?.hasEncryptionStateEvent())
  const { event_id } = await client.sendMessage(roomId, {
    msgtype: MsgType.Text,
    body,
    ...linkPreviewContent(encrypted, body, preview),
    'm.relates_to': {
      rel_type: RelationType.Thread,
      event_id: postId,
      is_falling_back_to_reply: true,
      'm.in_reply_to': { event_id: postId },
    },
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
): Promise<string> {
  return sendImage(client, roomId, input, body, {
    'm.relates_to': {
      rel_type: RelationType.Thread,
      event_id: postId,
      is_falling_back_to_reply: true,
      'm.in_reply_to': { event_id: postId },
    },
  })
}

/** Replace only our own text comment; reactions and links retain the original ID. */
export async function editComment(
  client: MatrixClient,
  roomId: string,
  commentId: string,
  body: string,
): Promise<string> {
  const room = client.getRoom(roomId)
  const original = room?.findEventById(commentId)
  const content = original?.getOriginalContent()
  if (
    !room ||
    !original ||
    original.isRedacted() ||
    original.isDecryptionFailure() ||
    original.getSender() !== client.getUserId() ||
    original.getType() !== EventType.RoomMessage ||
    content?.msgtype !== MsgType.Text ||
    content?.['m.relates_to']?.rel_type !== RelationType.Thread ||
    typeof content?.['m.relates_to']?.event_id !== 'string'
  )
    throw new Error('You can only edit your own comments.')
  const text = commentTextSchema.parse(body)
  // Keep the original card while its link is still in the comment; otherwise drop it.
  const kept = messageLinkPreview(content, text)
  const { event_id } = await client.sendMessage(roomId, {
    msgtype: MsgType.Text,
    body: `* ${text}`,
    'm.new_content': {
      msgtype: MsgType.Text,
      body: text,
      'm.relates_to': content['m.relates_to'],
      ...(kept ? { [LINK_PREVIEW_KEY]: kept } : {}),
      ...(original.getContent()['m.mentions']
        ? { 'm.mentions': original.getContent()['m.mentions'] }
        : {}),
    },
    'm.relates_to': { rel_type: RelationType.Replace, event_id: commentId },
  } as never)
  return event_id
}

function threadReplies(room: Room, postId: string): MatrixEvent[] {
  return (
    room.relations
      .getChildEventsForEvent(postId, RelationType.Thread, EventType.RoomMessage)
      ?.getRelations() ?? []
  )
}

/** Decrypted comments on a post, oldest first. */
export function comments(room: Room, postId: string): HeardComment[] {
  const edits = [...timelineWithPending(room), ...(room.getThread(postId)?.events ?? [])].filter(
    (event) => event.getOriginalContent()['m.relates_to']?.rel_type === RelationType.Replace,
  )
  return threadReplies(room, postId)
    .map((event) => {
      if (event.isRedacted() || event.isDecryptionFailure()) return null
      const original = event.getOriginalContent()
      if (
        event.getType() !== EventType.RoomMessage ||
        typeof original.body !== 'string' ||
        original['m.relates_to']?.rel_type !== RelationType.Thread
      )
        return null
      if (original.msgtype !== MsgType.Text) {
        const message = toHeardMessage(event)
        return message ? { ...message, postId } : null
      }
      let body = original.body
      let content: Record<string, unknown> = original
      const mentions = z.array(z.string()).safeParse(original['m.mentions']?.user_ids)
      let editedAt: number | undefined
      let editId = ''
      const related =
        room.relations
          .getChildEventsForEvent(event.getId()!, RelationType.Replace, EventType.RoomMessage)
          ?.getRelations() ?? []
      const bundled = event.replacingEvent()
      for (const edit of [...edits, ...related, ...(bundled ? [bundled] : [])]) {
        const raw = edit.getOriginalContent()
        if (
          edit.isRedacted() ||
          edit.isDecryptionFailure() ||
          edit.isBeingDecrypted() ||
          edit.status === EventStatus.NOT_SENT ||
          edit.status === EventStatus.CANCELLED ||
          edit.getType() !== EventType.RoomMessage ||
          edit.getSender() !== event.getSender() ||
          raw['m.relates_to']?.rel_type !== RelationType.Replace ||
          raw['m.relates_to']?.event_id !== event.getId() ||
          (event.isEncrypted() && !edit.isEncrypted()) ||
          edit.getTs() < event.getTs()
        )
          continue
        const parsed = editedCommentSchema.safeParse(raw['m.new_content'])
        if (!parsed.success) continue
        const id = edit.getId() ?? ''
        if (
          editedAt === undefined ||
          edit.getTs() > editedAt ||
          (edit.getTs() === editedAt && id > editId)
        ) {
          body = parsed.data.body
          content = raw['m.new_content'] as Record<string, unknown>
          editedAt = edit.getTs()
          editId = id
        }
      }
      // An edit's own preview wins; an older card survives only while its link is still there.
      const preview = messageLinkPreview(content, body) ?? messageLinkPreview(original, body)
      return {
        roomId: room.roomId,
        eventId: event.getId() ?? '',
        sender: event.getSender() ?? '',
        body,
        ...(preview ? { preview } : {}),
        wasEncrypted: event.isEncrypted(),
        ts: event.getTs(),
        postId,
        mentions: mentions.success ? mentions.data : [],
        ...(editedAt === undefined ? {} : { editedAt }),
      } satisfies HeardComment
    })
    .filter((c): c is HeardComment => c !== null)
    .sort((a, b) => a.ts - b.ts)
}

/** Number of comments, counting ones not yet decrypted. */
export function commentCount(room: Room, postId: string): number {
  return threadReplies(room, postId).filter((e) => !e.isRedacted()).length
}

export async function react(
  client: MatrixClient,
  roomId: string,
  postId: string,
  key: string,
): Promise<string> {
  const { event_id } = await client.sendEvent(roomId, EventType.Reaction, {
    'm.relates_to': { rel_type: RelationType.Annotation, event_id: postId, key },
  })
  return event_id
}

/** Removes this user's reaction with `key`, if any. */
export async function unreact(
  client: MatrixClient,
  roomId: string,
  postId: string,
  key: string,
): Promise<void> {
  const me = client.getUserId()
  const relations = client
    .getRoom(roomId)
    ?.relations.getChildEventsForEvent(postId, RelationType.Annotation, EventType.Reaction)
  for (const event of relations?.getRelations() ?? []) {
    if (event.getSender() === me && event.getRelation()?.key === key && !event.isRedacted()) {
      await client.redactEvent(roomId, event.getId() ?? '')
    }
  }
}

/** Reaction tallies for a post. */
export function reactions(room: Room, postId: string, me: string | null): ReactionTally[] {
  const relations = room.relations.getChildEventsForEvent(
    postId,
    RelationType.Annotation,
    EventType.Reaction,
  )
  const sorted = relations?.getSortedAnnotationsByKey() ?? []
  return sorted
    .map(([key, events]) => {
      const live = [...events].filter((e) => !e.isRedacted())
      const userIds = [
        ...new Set(live.map((event) => event.getSender()).filter((id): id is string => !!id)),
      ]
      return { key, count: userIds.length, mine: me !== null && userIds.includes(me), userIds }
    })
    .filter((t) => t.count > 0)
}

/** Toggle: add the reaction if we have not, remove it if we have. */
export async function toggleReaction(
  client: MatrixClient,
  roomId: string,
  postId: string,
  key: string,
): Promise<void> {
  const room = client.getRoom(roomId)
  const mine = room
    ? reactions(room, postId, client.getUserId()).some((t) => t.key === key && t.mine)
    : false
  if (mine) await unreact(client, roomId, postId, key)
  else await react(client, roomId, postId, key)
}

/**
 * One Activity item. `postId` is the post a comment, reaction or comment mention belongs to.
 * `targetId` is the post or message the activity is about (what was commented on, reacted to or
 * replied to), so the client can quote it. Group chat items (`chat: true`) have no post.
 */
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
  /** A reply in a Messages group chat to one of our messages. */
  | { kind: 'reply'; postId: null }
)

export const NOTIFICATIONS_ACCOUNT_DATA = 'au.heard.notifications'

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
      if (mentionsMe(event, me)) {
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

export function notificationsSeenAt(client: MatrixClient): number {
  return (
    client.getAccountData(NOTIFICATIONS_ACCOUNT_DATA)?.getContent<{ seen_ts?: number }>().seen_ts ??
    0
  )
}

export function unseenNotificationCount(client: MatrixClient): number {
  const seen = notificationsSeenAt(client)
  return notifications(client).filter((n) => n.ts > seen).length
}

export async function markNotificationsSeen(client: MatrixClient): Promise<void> {
  await client.setAccountData(NOTIFICATIONS_ACCOUNT_DATA, { seen_ts: Date.now() })
}

export { toHeardPost }
