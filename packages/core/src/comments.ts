import {
  EventType,
  MsgType,
  RelationType,
  type MatrixClient,
  type MatrixEvent,
  type Room,
} from 'matrix-js-sdk'
import { roomPosts, toHeardPost, type HeardPost } from './posts.js'
import { feedRooms } from './posts.js'
import { toHeardMessage } from './timeline.js'
import type { HeardMessage } from './client.js'
import { HEARD_POST_EVENT_TYPE } from './constants.js'

export interface HeardComment extends HeardMessage {
  postId: string
}

export interface ReactionTally {
  key: string
  count: number
  /** True when this user reacted with this key. */
  mine: boolean
}

/** Quick reactions the UI offers. Any key is accepted on the wire. */
export const QUICK_REACTIONS = ['❤️', '👍', '😂', '😮', '😢'] as const

/** Comments on a post are thread replies (m.thread), so other Matrix clients show them too. */
export async function comment(
  client: MatrixClient,
  roomId: string,
  postId: string,
  body: string,
  mentions: string[] = [],
): Promise<string> {
  const { event_id } = await client.sendMessage(roomId, {
    msgtype: MsgType.Text,
    body,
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

function threadReplies(room: Room, postId: string): MatrixEvent[] {
  return (
    room.relations
      .getChildEventsForEvent(postId, RelationType.Thread, EventType.RoomMessage)
      ?.getRelations() ?? []
  )
}

/** Decrypted comments on a post, oldest first. */
export function comments(room: Room, postId: string): HeardComment[] {
  return threadReplies(room, postId)
    .map((event) => {
      const message = toHeardMessage(event)
      return message ? { ...message, postId } : null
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
      return { key, count: live.length, mine: live.some((e) => e.getSender() === me) }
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

export type HeardNotification =
  | {
      kind: 'comment'
      ts: number
      roomId: string
      postId: string
      eventId: string
      from: string
      body: string
    }
  | {
      kind: 'mention'
      ts: number
      roomId: string
      postId: string | null
      eventId: string
      from: string
      body: string
    }
  | {
      kind: 'reaction'
      ts: number
      roomId: string
      postId: string
      eventId: string
      from: string
      body: string
    }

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
    const myPosts = new Map<string, HeardPost>()
    for (const post of roomPosts(room)) if (post.author === me) myPosts.set(post.eventId, post)
    for (const event of room.getLiveTimeline().getEvents()) {
      const sender = event.getSender() ?? ''
      if (sender === me || event.isRedacted() || event.isDecryptionFailure()) continue
      const relation = event.getRelation()
      const eventId = event.getId() ?? ''
      if (
        event.getType() === EventType.Reaction &&
        relation?.rel_type === RelationType.Annotation &&
        relation.event_id &&
        myPosts.has(relation.event_id)
      ) {
        out.push({
          kind: 'reaction',
          ts: event.getTs(),
          roomId: room.roomId,
          postId: relation.event_id,
          eventId,
          from: sender,
          body: relation.key ?? '',
        })
        continue
      }
      if (event.getType() === HEARD_POST_EVENT_TYPE && mentionsMe(event, me)) {
        const post = toHeardPost(room, event)
        if (post) {
          out.push({
            kind: 'mention',
            ts: post.ts,
            roomId: room.roomId,
            postId: post.eventId,
            eventId: post.eventId,
            from: sender,
            body: post.body,
          })
        }
        continue
      }
      if (event.getType() !== EventType.RoomMessage) continue
      const body = event.getContent<{ body?: string }>().body ?? ''
      const postId = relation?.rel_type === RelationType.Thread ? (relation.event_id ?? null) : null
      if (mentionsMe(event, me)) {
        out.push({
          kind: 'mention',
          ts: event.getTs(),
          roomId: room.roomId,
          postId,
          eventId,
          from: sender,
          body,
        })
      } else if (postId && myPosts.has(postId)) {
        out.push({
          kind: 'comment',
          ts: event.getTs(),
          roomId: room.roomId,
          postId,
          eventId,
          from: sender,
          body,
        })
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
