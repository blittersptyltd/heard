import { z } from 'zod'
import {
  ClientEvent,
  KnownMembership,
  MatrixEventEvent,
  RoomEvent,
  type MatrixClient,
  type MatrixEvent,
  type Room,
} from 'matrix-js-sdk'
import { HEARD_POST_EVENT_TYPE } from './constants.js'
import { getProfileRoom, heardGroupState, isValidPost } from './heard-rooms.js'
import { getPublicProfileRoom } from './public-profile.js'
import { loadOlder, timelineWithPending } from './timeline.js'
import type { Attachment } from './attachments.js'

/** Optional chip: the owner wrote the post, and this agent sent it for them. */
export interface PostVia {
  /** Matrix user id of the agent that published the post. */
  agentUserId: string
  /** Name for the chip. The Matrix profile may also say "(agent)". */
  displayName?: string
}

export interface HeardPost {
  roomId: string
  eventId: string
  /** Profile owner who wrote it. The Matrix sender. */
  author: string
  body: string
  ts: number
  wasEncrypted: boolean
  images: Attachment[]
  /** Set when an agent published this post as the owner. */
  via?: PostVia
}

export interface PostContent {
  body: string
  version: 1
  images?: Attachment[]
  via?: PostVia
}

export const MAX_POST_LENGTH = 25_000
export const postTextSchema = z.string().trim().max(MAX_POST_LENGTH)

const MATRIX_USER_ID = /^@[^\s:]+:[^\s]+$/

function visibleName(value: string): string {
  let out = ''
  for (const char of value) {
    if (char.charCodeAt(0) >= 32) out += char
  }
  return out.trim().slice(0, 64)
}

/** Reads optional via-agent metadata. Anything that is not a Matrix user id is dropped. */
export function viaFromContent(content: { via?: unknown }): PostVia | undefined {
  const via = content.via
  if (!via || typeof via !== 'object') return undefined
  const raw = via as { agentUserId?: unknown; displayName?: unknown }
  if (typeof raw.agentUserId !== 'string' || !MATRIX_USER_ID.test(raw.agentUserId)) return undefined
  const name = typeof raw.displayName === 'string' ? visibleName(raw.displayName) : ''
  return { agentUserId: raw.agentUserId, ...(name ? { displayName: name } : {}) }
}

/** Sends a post to a profile room. Only the owner's posts count (see isValidPost). */
export async function createPost(
  client: MatrixClient,
  roomId: string,
  body: string,
  images: Attachment[] = [],
): Promise<string> {
  const content: PostContent = {
    body: postTextSchema.parse(body),
    version: 1,
    ...(images.length ? { images } : {}),
  }
  const { event_id } = await client.sendEvent(
    roomId,
    HEARD_POST_EVENT_TYPE as never,
    content as never,
  )
  return event_id
}

export function toHeardPost(room: Room, event: MatrixEvent): HeardPost | null {
  if (event.isDecryptionFailure() || event.isBeingDecrypted()) return null
  if (!isValidPost(room, event)) return null
  const content = event.getContent<Partial<PostContent>>()
  if (typeof content.body !== 'string') return null
  const via = viaFromContent(content)
  return {
    roomId: room.roomId,
    eventId: event.getId() ?? '',
    author: event.getSender() ?? '',
    body: content.body,
    ts: event.getTs(),
    wasEncrypted: event.isEncrypted(),
    images: Array.isArray(content.images)
      ? content.images.filter((i) => i && (i.file?.url || i.url))
      : [],
    ...(via ? { via } : {}),
  }
}

/** Valid posts loaded for one profile room, newest first. */
export function roomPosts(room: Room): HeardPost[] {
  return timelineWithPending(room)
    .map((event) => toHeardPost(room, event))
    .filter((p): p is HeardPost => p !== null)
    .sort((a, b) => b.ts - a.ts)
}

/** Every profile room we can read: ours (both audiences) plus the ones we joined or follow. */
export function feedRooms(client: MatrixClient): Room[] {
  const own = getProfileRoom(client)
  const ownPublic = getPublicProfileRoom(client)
  const mine = new Set([own?.roomId, ownPublic?.roomId].filter(Boolean))
  const others = client
    .getRooms()
    .filter(
      (room) =>
        room.getMyMembership() === KnownMembership.Join &&
        heardGroupState(room)?.kind === 'profile',
    )
    .filter((room) => !mine.has(room.roomId))
  return [...[own, ownPublic].filter((r): r is Room => r !== null), ...others]
}

/** Merged feed across every profile room, newest first. */
export function feed(client: MatrixClient): HeardPost[] {
  return feedRooms(client)
    .flatMap(roomPosts)
    .sort((a, b) => b.ts - a.ts)
}

/** Loads older history for every feed room. Returns true if any room had more. */
export async function loadOlderFeed(client: MatrixClient, limit = 20): Promise<boolean> {
  let any = false
  for (const room of feedRooms(client)) {
    const before = room.getLiveTimeline().getEvents().length
    await loadOlder(client, room, limit).catch(() => undefined)
    if (room.getLiveTimeline().getEvents().length > before) any = true
  }
  return any
}

/** Calls onChange when any feed room's timeline changes, including late decryptions. */
export function watchFeed(client: MatrixClient, onChange: () => void): () => void {
  const watched = new Set<MatrixEvent>()
  const watchDecryption = (event: MatrixEvent): void => {
    if (watched.has(event) || !event.isEncrypted()) return
    watched.add(event)
    event.on(MatrixEventEvent.Decrypted, onChange)
  }
  for (const room of feedRooms(client)) room.getLiveTimeline().getEvents().forEach(watchDecryption)
  const onTimeline = (event: MatrixEvent, room: Room | undefined): void => {
    if (!room || heardGroupState(room)?.kind !== 'profile') return
    watchDecryption(event)
    onChange()
  }
  client.on(RoomEvent.Timeline, onTimeline)
  // Rooms can arrive after start (restored store catching up, a new connection).
  client.on(ClientEvent.Room, onChange)
  client.on(RoomEvent.MyMembership, onChange)
  return () => {
    client.off(RoomEvent.Timeline, onTimeline)
    client.off(ClientEvent.Room, onChange)
    client.off(RoomEvent.MyMembership, onChange)
    for (const event of watched) event.off(MatrixEventEvent.Decrypted, onChange)
    watched.clear()
  }
}
