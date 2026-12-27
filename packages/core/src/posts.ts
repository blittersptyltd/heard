import { watchDecryption as subscribeDecryption } from './watch-decryption.js'
import { truncateGraphemes } from './text.js'
import {
  firstLink,
  linkPreviewSchema,
  matrixImageSchema as PREVIEW_IMAGE,
  type LinkPreview,
} from './links.js'
import { z } from 'zod'
import {
  ClientEvent,
  EventStatus,
  EventType,
  KnownMembership,
  RoomEvent,
  SyncState,
  type MatrixClient,
  type MatrixEvent,
  type Room,
} from 'matrix-js-sdk'
import { HEARD_POST_EVENT_TYPE } from './constants.js'
import { getProfileRoom, heardGroupState, isValidPost } from './heard-rooms.js'
import { isGroupChat } from './group-chats.js'
import { getPublicProfileRoom } from './public-profile.js'
import { loadOlder, timelineWithPending } from './timeline.js'
import { herdProfileSince, herdRoomPostProblem } from './herds.js'
import { imageAttachmentOf, videoAttachmentOf, type Attachment } from './attachments.js'

import {
  POST_AUDIENCE_POINTER,
  postOrigin,
  postQuote,
  postWarnings,
  warningFields,
  type PostWarnings,
  type PostQuote,
} from './post-identity.js'
import { profileVideoSchema } from './profile-content.js'
export { profileVideoSchema } from './profile-content.js'
export { linkPreviewSchema, type LinkPreview } from './links.js'

/** Only explicit web links; trailing prose punctuation is not part of the address. */
export function firstPostLink(body: string): string | undefined {
  return firstLink(body)
}

/** Internal provenance: the owner wrote the post, and this agent sent it for them. */
export interface PostVia {
  /** Matrix user id of the agent that published the post. */
  agentUserId: string
  /** Assistant name retained in metadata. Not displayed beside the post author. */
  displayName?: string
}

export interface HeardPost extends PostWarnings {
  roomId: string
  eventId: string
  /** Original permalink across audience changes. */
  originalId?: string
  quote?: PostQuote
  allowQuotes?: boolean
  /** Device-local reference to the original Connections discussion. Never sent publicly. */
  connectionsThread?: { roomId: string; eventId: string }
  /** Profile owner who wrote it. The Matrix sender. */
  author: string
  body: string
  ts: number
  wasEncrypted: boolean
  images: Attachment[]
  videos?: Attachment[]
  /** Set when an agent published this post as the owner. */
  via?: PostVia
  preview?: LinkPreview
  editedAt?: number
  /** Matrix users explicitly tagged in the post. */
  mentions: string[]
  /** Public-directory fallback when the author's room is not joined. */
  authorName?: string
  authorAvatarUrl?: string | null
  /** Imported public Note. Only its authenticated subscription can act on it. */
  remote?: {
    author: string
    href: string
    subscription: string
    /** The followed actor who announced this Note. The original author owns the discussion. */
    repostedBy?: { actor: string; handle: string }
    photos: { src: string; alt: string }[]
    /** Public link metadata from the origin. Thumbnails use the authenticated media proxy. */
    preview?: {
      url: string
      title: string
      description: string
      provider?: string
      hasImage: boolean
    }
    replyCount?: number
    /** Refresh an open remote thread after an activity signal, even when totals match. */
    discussionRevision?: number
    /** Public origin totals. visible counts only direct replies from outside Heard. */
    totals?: { likes?: number; reposts?: number; visible?: number }
    engagement?: {
      likes: number
      comments: number
      reposts: number
      liked: boolean
      liked_at?: string | null
      reposted: boolean
    }
  }
  /** A public boost points readers and all engagement to the original post. */
  repost?: PostWarnings & {
    remoteRepostId?: string
    author: string
    href: string
    displayName?: string
    avatarUrl?: string | null
    preview?: { url: string; title: string; description: string; image?: string }
    photos?: { src: string; alt: string; width?: number; height?: number }[]
  }
  /** Original chat event displayed as a card, not editable as a post. */
  legacyMessage?: boolean
  /** The author asked this as a question (a herd content type). */
  question?: boolean
  /** Herd name from the server when this device has not joined the herd. */
  herdName?: string
  /** Like and comment counts from the server when this device has not joined the herd. */
  publicCounts?: { likes: number; comments: number }
}

export interface PostContent extends PostWarnings {
  quote?: PostQuote
  allowQuotes?: boolean
  body: string
  version: 1
  images?: Attachment[]
  videos?: Attachment[]
  via?: PostVia
  preview?: LinkPreview
  'm.mentions'?: { user_ids: string[] }
  /** Set on the original post only; edits keep it. */
  question?: true
}

export function canSetQuotePolicy(room: Room | null) {
  return (
    !!room &&
    !room.hasEncryptionStateEvent() &&
    room.currentState.getStateEvents(EventType.RoomHistoryVisibility, '')?.getContent()
      .history_visibility === 'world_readable'
  )
}

export const MAX_POST_LENGTH = 25_000
export const postTextSchema = z.string().trim().max(MAX_POST_LENGTH)

const MATRIX_USER_ID = /^@[^\s:]+:[^\s]+$/

export function validMentionUserIds(values: readonly string[]): string[] {
  return Array.from(new Set(values.filter((value) => MATRIX_USER_ID.test(value)))).slice(0, 20)
}

export function mentionsFromContent(content: { 'm.mentions'?: unknown }): string[] {
  const parsed = z
    .object({ user_ids: z.array(z.string()).max(20) })
    .safeParse(content['m.mentions'])
  return parsed.success ? validMentionUserIds(parsed.data.user_ids) : []
}

function visibleName(value: string): string {
  let out = ''
  for (const char of value) {
    if (char.charCodeAt(0) >= 32) out += char
  }
  return truncateGraphemes(out.trim(), 64)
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
  preview?: LinkPreview,
  videos: Attachment[] = [],
  mentions: string[] = [],
  options: PostWarnings & { question?: boolean; allowQuotes?: boolean } = {},
): Promise<string> {
  const mentionedUserIds = validMentionUserIds(mentions)
  const content: PostContent = {
    ...postWarnings(options),
    body: postTextSchema.parse(body),
    version: 1,
    videos: validateVideos(client, roomId, videos),
    ...(images.length ? { images } : {}),
    ...(preview ? { preview: linkPreviewSchema.parse(preview) } : {}),
    ...(mentionedUserIds.length ? { 'm.mentions': { user_ids: mentionedUserIds } } : {}),
    ...(options.allowQuotes && { allowQuotes: true }),
    ...(options.question ? { question: true as const } : {}),
  }
  const room = client.getRoom(roomId)
  const problem =
    room &&
    herdRoomPostProblem(
      room,
      { body: content.body, images, videos, preview, question: options.question },
      client.getUserId() ?? '',
    )
  if (problem) throw new HerdPostError(problem)
  const { event_id } = await client.sendEvent(
    roomId,
    HEARD_POST_EVENT_TYPE as never,
    content as never,
  )
  return event_id
}

/** Edits are replacement events; comments/reactions keep targeting the original event. */
export async function editPost(
  client: MatrixClient,
  post: HeardPost,
  body: string,
  images: Attachment[],
  preview?: LinkPreview,
  videos: Attachment[] = [],
  mentions: string[] = post.mentions,
  allowQuotes = post.allowQuotes === true,
  warnings: PostWarnings = post,
): Promise<string> {
  const room = client.getRoom(post.roomId)
  let original = room?.findEventById(post.eventId)
  if (!original && room && canSetQuotePolicy(room) && post.author === client.getUserId()) {
    const wire = await client.fetchRoomEvent(room.roomId, post.eventId)
    original = client.getEventMapper()({ ...wire, room_id: room.roomId })
  }
  if (
    !room ||
    !original ||
    original.getSender() !== client.getUserId() ||
    !(isValidPost(room, original) || isLegacyGroupPost(room, original)) ||
    original.isRedacted() ||
    original.getOriginalContent()['m.relates_to']?.rel_type === 'm.replace'
  )
    throw new Error('You can only edit your own posts.')
  const text = postTextSchema.parse(body)
  if (!text && !images.length && !videos.length)
    throw new Error('A post needs text, a photo or a video.')
  const validatedImages = z.array(PREVIEW_IMAGE).max(6).parse(images)
  if (room.hasEncryptionStateEvent() && validatedImages.some((image) => !image.file))
    throw new Error('Private photos must be encrypted.')
  const problem = herdRoomPostProblem(
    room,
    { body: text, images, videos, preview, question: post.question },
    client.getUserId() ?? '',
  )
  if (problem) throw new HerdPostError(problem)
  const content: PostContent = {
    body: text,
    version: 1,
    allowQuotes,
    ...postWarnings(warnings),
    images: validatedImages,
    videos: validateVideos(client, post.roomId, videos),
    ...(preview ? { preview: linkPreviewSchema.parse(preview) } : {}),
    ...(validMentionUserIds(mentions).length
      ? { 'm.mentions': { user_ids: validMentionUserIds(mentions) } }
      : {}),
  }
  if (room.hasEncryptionStateEvent() && content.preview?.image && !content.preview.image.file)
    throw new Error('Private previews must be encrypted.')
  if (heardGroupState(room)?.kind === 'profile') {
    const publicRoom = getPublicProfileRoom(client)
    const id = post.originalId ?? post.eventId
    if (publicRoom) {
      const state = await client
        .getStateEvent(publicRoom.roomId, POST_AUDIENCE_POINTER, id)
        .catch((error: { errcode?: string }) => {
          if (error.errcode === 'M_NOT_FOUND') return null
          throw error
        })
      if (
        state?.event_id &&
        (publicRoom.roomId === post.roomId
          ? state.withdrawn || state.event_id !== post.eventId
          : !state.withdrawn)
      )
        throw Error('The audience changed. Reopen the post before editing.')
    }
    const wire = await client.fetchRoomEvent(room.roomId, post.eventId)
    if (wire.unsigned?.redacted_because || !Object.keys(wire.content ?? {}).length)
      throw Error('This version of the post has been removed.')
  }
  const { event_id } = await client.sendEvent(
    post.roomId,
    original.getType() as never,
    {
      ...content,
      'm.new_content': {
        ...content,
        ...(isLegacyGroupPost(room, original) ? { msgtype: 'm.text' } : {}),
      },
      'm.relates_to': { rel_type: 'm.replace', event_id: post.eventId },
    } as never,
  )
  return event_id
}

/** The herd's profile refuses this post; the message says why and what it allows. */
export class HerdPostError extends Error {}

function replacementTarget(event: MatrixEvent): string | undefined {
  const relation = event.getOriginalContent()['m.relates_to']
  return relation?.rel_type === 'm.replace' ? relation.event_id : undefined
}

const EDIT_CONTENT = z
  .object({
    version: z.literal(1),
    body: postTextSchema,
    ...warningFields,
    allowQuotes: z.boolean().optional(),
    images: z.array(PREVIEW_IMAGE).max(6).optional(),
    videos: z.array(profileVideoSchema).max(1).optional(),
    preview: linkPreviewSchema.optional(),
    'm.mentions': z.object({ user_ids: z.array(z.string()).max(20) }).optional(),
  })
  .refine((value) => !!value.body || !!value.images?.length || !!value.videos?.length)

function isLegacyGroupPost(room: Room, event: MatrixEvent): boolean {
  const content = event.getOriginalContent()
  return (
    heardGroupState(room)?.kind === 'shared' &&
    // A Messages group chat is also a shared room, but its messages are a conversation.
    !isGroupChat(room) &&
    event.getType() === 'm.room.message' &&
    ['m.text', 'm.image', 'm.video'].includes(content.msgtype ?? '') &&
    !['m.thread', 'm.replace'].includes(content['m.relates_to']?.rel_type ?? '')
  )
}

export function canDeletePost(client: MatrixClient, post: HeardPost): boolean {
  const room = client.getRoom(post.roomId)
  const event = room?.findEventById(post.eventId)
  return (
    !!room &&
    !!event &&
    !event.isRedacted() &&
    room.getMyMembership() === 'join' &&
    (isValidPost(room, event) || isLegacyGroupPost(room, event)) &&
    room.currentState.maySendRedactionForEvent(event, client.getUserId() ?? '')
  )
}

function readPost(room: Room, event: MatrixEvent, edits: MatrixEvent[]): HeardPost | null {
  if (event.isDecryptionFailure() || event.isBeingDecrypted() || event.isRedacted()) return null
  if (
    !(isValidPost(room, event) || isLegacyGroupPost(room, event)) ||
    event.getOriginalContent()['m.relates_to']?.rel_type === 'm.replace'
  )
    return null
  const raw = event.getOriginalContent<Partial<PostContent>>()
  const legacy = isLegacyGroupPost(room, event)
  const image = legacy ? imageAttachmentOf(event.getOriginalContent()) : null
  const video = legacy ? videoAttachmentOf(event.getOriginalContent()) : null
  const original = legacy
    ? {
        ...raw,
        body: image || video ? '' : raw.body,
        images: image ? [image] : [],
        videos: video ? [video] : [],
      }
    : raw
  if (typeof original.body !== 'string') return null
  let content = original
  let editedAt: number | undefined
  let editId = ''
  const bundled = event.replacingEvent()
  for (const edit of bundled ? [...edits, bundled] : edits) {
    if (
      edit.isDecryptionFailure() ||
      edit.isBeingDecrypted() ||
      edit.isRedacted() ||
      edit.status === EventStatus.NOT_SENT ||
      edit.status === EventStatus.CANCELLED ||
      edit.getType() !== event.getType() ||
      edit.getSender() !== event.getSender() ||
      replacementTarget(edit) !== event.getId() ||
      (event.isEncrypted() && !edit.isEncrypted()) ||
      edit.getTs() < event.getTs()
    )
      continue
    const parsed = EDIT_CONTENT.safeParse(edit.getOriginalContent()['m.new_content'])
    if (!parsed.success) continue
    const id = edit.getId() ?? ''
    if (
      editedAt === undefined ||
      edit.getTs() > editedAt ||
      (edit.getTs() === editedAt && id > editId)
    ) {
      content = parsed.data
      editedAt = edit.getTs()
      editId = id
    }
  }
  const via = viaFromContent(original)
  const preview = linkPreviewSchema.safeParse(content.preview)
  const origin =
    heardGroupState(room)?.kind === 'profile'
      ? postOrigin(event.getOriginalContent()['au.heard.origin'])
      : undefined
  const question = original.question === true
  // heard clients refuse posts the herd's profile does not allow; hide any sent around that
  // (an older or modified client). Posts from before the current profile stay visible.
  const since = herdProfileSince(room)
  if (
    since !== null &&
    Math.max(event.getTs(), editedAt ?? 0) >= since &&
    herdRoomPostProblem(
      room,
      {
        body: content.body ?? '',
        images: content.images,
        videos: content.videos,
        preview: preview.success ? preview.data : undefined,
        question,
      },
      event.getSender() ?? '',
    )
  )
    return null
  return {
    roomId: room.roomId,
    eventId: event.getId() ?? '',
    author: event.getSender() ?? '',
    body: content.body!,
    ...postWarnings(content),
    quote: postQuote(original.quote),
    ...(content.allowQuotes === true && { allowQuotes: true }),
    ts: origin?.ts ?? event.getTs(),
    ...(origin && { originalId: origin.id }),
    wasEncrypted: event.isEncrypted(),
    ...(legacy ? { legacyMessage: true } : {}),
    images: Array.isArray(content.images)
      ? content.images.filter((i) => i && (i.file?.url || i.url))
      : [],
    videos: z
      .array(profileVideoSchema)
      .max(1)
      .catch([])
      .parse(content.videos ?? []),
    ...(via ? { via } : {}),
    ...(preview.success ? { preview: preview.data } : {}),
    ...(editedAt !== undefined ? { editedAt } : {}),
    mentions: mentionsFromContent(content),
    ...(question ? { question: true } : {}),
  }
}

export function toHeardPost(
  room: Room,
  event: MatrixEvent,
  replacements: MatrixEvent[] = [],
): HeardPost | null {
  return readPost(room, event, [
    ...timelineWithPending(room).filter((edit) => replacementTarget(edit) === event.getId()),
    ...replacements,
  ])
}

/** Valid posts loaded for one profile room, newest first, with edits folded into originals. */
export function roomPosts(room: Room): HeardPost[] {
  const events = timelineWithPending(room)
  const edits = new Map<string, MatrixEvent[]>()
  for (const event of events) {
    const target = replacementTarget(event)
    if (target) edits.set(target, [...(edits.get(target) ?? []), event])
  }
  const posts = events
    .map((event) => readPost(room, event, edits.get(event.getId() ?? '') ?? []))
    .filter((p): p is HeardPost => p !== null)
  return posts.sort((a, b) => b.ts - a.ts)
}

/** Fold the public edition and its encrypted discussion into one item for a connected reader. */
export function profilePostEditions(posts: readonly HeardPost[]): HeardPost[] {
  const merged = new Map<string, HeardPost>()
  for (const post of posts) {
    const key = JSON.stringify([post.author, post.originalId ?? post.eventId])
    const other = merged.get(key)
    if (
      other &&
      post.wasEncrypted !== other.wasEncrypted &&
      (post.originalId || other.originalId)
    ) {
      const [published, privatePost] = post.wasEncrypted ? [other, post] : [post, other]
      merged.set(key, {
        ...published,
        connectionsThread: { roomId: privatePost.roomId, eventId: privatePost.eventId },
      })
    } else if (!other || post.eventId !== other.eventId) {
      merged.set(key, post)
    }
  }
  return [...merged.values()]
}

/** Readable profile rooms and joined groups. DMs never enter Home. */
export function feedRooms(client: MatrixClient): Room[] {
  const own = getProfileRoom(client)
  const ownPublic = getPublicProfileRoom(client)
  const mine = new Set([own?.roomId, ownPublic?.roomId].filter(Boolean))
  const others = client
    .getRooms()
    .filter(
      (room) =>
        room.getMyMembership() === KnownMembership.Join &&
        ['profile', 'shared'].includes(heardGroupState(room)?.kind ?? '') &&
        // Messages group chats are conversations, not feeds.
        !isGroupChat(room),
    )
    .filter((room) => !mine.has(room.roomId))
  return [...[own, ownPublic].filter((r): r is Room => r !== null), ...others]
}

export interface FeedOptions {
  /**
   * Home leaves herd posts out: herds have their own feed at /herds. A future per-user setting can
   * pass true to bring back the posts we wrote in herds.
   */
  includeHerdPosts?: boolean
}

/** Profile feed (ours and our connections'), newest first. */
export function feed(client: MatrixClient, options: FeedOptions = {}): HeardPost[] {
  return profilePostEditions(
    feedRooms(client).flatMap((room) =>
      heardGroupState(room)?.kind === 'shared'
        ? options.includeHerdPosts
          ? roomPosts(room).filter((post) => post.author === client.getUserId())
          : []
        : roomPosts(room),
    ),
  ).sort((a, b) => b.ts - a.ts)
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

/** A restored timeline can be readable before the first server response. */
export function feedSyncState(client: Pick<MatrixClient, 'getSyncState' | 'getSyncStateData'>) {
  const state = client.getSyncState()
  if (state === SyncState.Stopped) return 'stopped'
  if (state === SyncState.Error || state === SyncState.Reconnecting) return 'reconnecting'
  const data = client.getSyncStateData()
  if (state !== SyncState.Syncing || data?.fromCache || data?.catchingUp) return 'checking'
  return 'live'
}

/** A sync with no new posts must also clear the refresh indicator. */
export function watchFeedSync(client: MatrixClient, onChange: () => void): () => void {
  client.on(ClientEvent.Sync, onChange)
  return () => client.off(ClientEvent.Sync, onChange)
}

/** Calls onChange when any feed room's timeline changes, including late decryptions. */
export function watchFeed(client: MatrixClient, onChange: () => void): () => void {
  const watched = new Map<MatrixEvent, () => void>()
  const watchDecryption = (event: MatrixEvent): void => {
    if (watched.has(event) || !event.isEncrypted()) return
    watched.set(event, subscribeDecryption(event, onChange))
  }
  for (const room of feedRooms(client)) room.getLiveTimeline().getEvents().forEach(watchDecryption)
  const onTimeline = (event: MatrixEvent, room: Room | undefined): void => {
    if (
      !room ||
      !['profile', 'shared'].includes(heardGroupState(room)?.kind ?? '') ||
      isGroupChat(room)
    )
      return
    watchDecryption(event)
    onChange()
  }
  client.on(RoomEvent.Timeline, onTimeline)
  client.on(RoomEvent.LocalEchoUpdated, onTimeline)
  client.on(RoomEvent.Redaction, onChange)
  // Rooms can arrive after start (restored store catching up, a new connection).
  client.on(ClientEvent.Room, onChange)
  client.on(RoomEvent.MyMembership, onChange)
  return () => {
    client.off(RoomEvent.Timeline, onTimeline)
    client.off(RoomEvent.LocalEchoUpdated, onTimeline)
    client.off(RoomEvent.Redaction, onChange)
    client.off(ClientEvent.Room, onChange)
    client.off(RoomEvent.MyMembership, onChange)
    for (const stop of watched.values()) stop()
    watched.clear()
  }
}

function validateVideos(client: MatrixClient, roomId: string, videos: Attachment[]): Attachment[] {
  const parsed = z.array(profileVideoSchema).max(1).parse(videos)
  if (
    client.getRoom(roomId)?.hasEncryptionStateEvent() &&
    parsed.some((v) => !v.file || (v.thumbnail && !v.thumbnail.file))
  )
    throw new Error('Private videos and thumbnails must be encrypted.')
  return parsed
}
