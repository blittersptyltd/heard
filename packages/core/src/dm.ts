import type { HeardMessage } from './client.js'
import {
  EventType,
  KnownMembership,
  MatrixEventEvent,
  Preset,
  ReceiptType,
  RoomEvent,
  RoomMemberEvent,
  Visibility,
  type MatrixClient,
  type MatrixEvent,
  type Room,
} from 'matrix-js-sdk'
import { z } from 'zod'
import { markConversationRead, unreadConversationMessages } from './conversation-unread.js'
import { HEARD_GROUP_EVENT_TYPE, MEGOLM_ALGORITHM } from './constants.js'
import { heardGroupState, waitForRoom, type HeardGroupState } from './heard-rooms.js'
import { roomMessages, timelineWithPending } from './timeline.js'

export const DIRECT_ACCOUNT_DATA = EventType.Direct
export const HEARD_DM_RECEIVED_EVENT_TYPE = 'au.heard.dm.received'
const acceptingConnectedInvites = new WeakSet<MatrixClient>()

const receivedAcknowledgementSchema = z.object({
  version: z.literal(1),
  eventId: z.string().min(1).max(255),
})

export const HEARD_DM_LIKE_EVENT_TYPE = 'au.heard.dm.like'
const dmLikeSchema = z.object({
  version: z.literal(1),
  eventId: z.string().min(1).max(255),
  liked: z.boolean(),
})

type DmLikes = { count: number; mine: boolean; userIds: string[] }

/** Fold feedback once for the whole timeline, sorting only encrypted like events. */
export function dmLikesByMessage(room: Room, me: string | null) {
  const events = timelineWithPending(room)
  const likes = events.filter(
    (event) =>
      event.getType() === HEARD_DM_LIKE_EVENT_TYPE &&
      !event.isRedacted() &&
      event.isEncrypted() &&
      !event.isDecryptionFailure(),
  )
  const result = new Map<string, DmLikes>()
  if (!likes.length) return result
  const targets = new Map<string, MatrixEvent>()
  for (const event of events) {
    const id = event.getId()
    if (id && !targets.has(id)) targets.set(id, event)
  }
  const latest = new Map<string, Map<string, boolean>>()
  for (const event of likes.sort((a, b) => a.getTs() - b.getTs())) {
    const sender = event.getSender()
    const parsed = dmLikeSchema.safeParse(event.getContent())
    if (!sender || !parsed.success) continue
    const { eventId, liked } = parsed.data
    const target = targets.get(eventId)
    if (
      !target ||
      target.isRedacted() ||
      target.getType() !== EventType.RoomMessage ||
      sender === target.getSender()
    )
      continue
    const bySender = latest.get(eventId) ?? new Map<string, boolean>()
    bySender.set(sender, liked)
    latest.set(eventId, bySender)
  }
  for (const [id, bySender] of latest) {
    const userIds = [...bySender].filter(([, liked]) => liked).map(([sender]) => sender)
    result.set(id, { userIds, count: userIds.length, mine: me ? bySender.get(me) === true : false })
  }
  return result
}

export function dmLikes(room: Room, eventId: string, me: string | null) {
  return dmLikesByMessage(room, me).get(eventId) ?? { count: 0, mine: false, userIds: [] }
}

export async function toggleDmLike(client: MatrixClient, roomId: string, eventId: string) {
  const room = client.getRoom(roomId)
  const kind = room ? heardGroupState(room)?.kind : null
  if (
    !room ||
    (kind !== 'dm' && kind !== 'shared') ||
    !room.hasEncryptionStateEvent() ||
    room.getMyMembership() !== KnownMembership.Join
  )
    throw new Error('Likes require an encrypted direct or group conversation.')
  const message = roomMessages(room).find((item) => item.eventId === eventId)
  if (
    !message ||
    !message.wasEncrypted ||
    message.sender === client.getUserId() ||
    eventId.startsWith('~')
  )
    throw new Error('Choose a received message to like.')
  const content = dmLikeSchema.parse({
    version: 1,
    eventId,
    liked: !dmLikes(room, eventId, client.getUserId()).mine,
  })
  return client.sendEvent(
    roomId,
    HEARD_DM_LIKE_EVENT_TYPE as never,
    {
      ...content,
      // Only a generic routing hint is public; the message ID and like state stay encrypted.
      'm.relates_to': { rel_type: 'au.heard.feedback' },
    } as never,
  )
}

export type DmDeliveryStatus = 'sent' | 'received' | 'read'

function receivedAcknowledgementId(room: Room, senderId: string, eventId: string): string | null {
  const acknowledgement = room
    .getLiveTimeline()
    .getEvents()
    .find((event) => {
      if (
        event.getType() !== HEARD_DM_RECEIVED_EVENT_TYPE ||
        event.getSender() !== senderId ||
        event.isDecryptionFailure()
      )
        return false
      const parsed = receivedAcknowledgementSchema.safeParse(event.getContent())
      return parsed.success && parsed.data.eventId === eventId
    })
  return acknowledgement?.getId() ?? null
}

function directMap(client: MatrixClient): Record<string, string[]> {
  return (client.getAccountData(DIRECT_ACCOUNT_DATA)?.getContent<Record<string, string[]>>() ??
    {}) as Record<string, string[]>
}

/** Existing DM room with this person, if any. Prefers m.direct, falls back to a scan. */
export function findDm(client: MatrixClient, userId: string): Room | null {
  for (const roomId of directMap(client)[userId] ?? []) {
    const room = client.getRoom(roomId)
    if (room && room.getMyMembership() === KnownMembership.Join) return room
  }
  return (
    client.getRooms().find((room) => {
      if (heardGroupState(room)?.kind !== 'dm') return false
      if (room.getMyMembership() !== KnownMembership.Join) return false
      const members = room
        .getMembers()
        .filter(
          (m) => m.membership === KnownMembership.Join || m.membership === KnownMembership.Invite,
        )
      return members.length === 2 && members.some((m) => m.userId === userId)
    }) ?? null
  )
}

/** All DM rooms we are in, most recent activity first. */
export function dms(client: MatrixClient): Room[] {
  return client
    .getRooms()
    .filter(
      (room) =>
        room.getMyMembership() === KnownMembership.Join && heardGroupState(room)?.kind === 'dm',
    )
    .sort((a, b) => b.getLastActiveTimestamp() - a.getLastActiveTimestamp())
}

/** Decrypted incoming DM messages after this account's latest read receipt. */
export function unreadDmCount(client: MatrixClient): number {
  return dms(client).reduce((count, room) => {
    const partner = dmPartner(client, room)
    return count + (partner && client.isUserIgnored(partner) ? 0 : unreadDmRoomCount(client, room))
  }, 0)
}

/** Shared unread source for inbox rows and the navigation total. */
export function unreadDmRoomCount(
  client: MatrixClient,
  room: Room,
  messages?: readonly HeardMessage[],
): number {
  const userId = client.getUserId()
  if (
    !userId ||
    room.getMyMembership() !== KnownMembership.Join ||
    heardGroupState(room)?.kind !== 'dm'
  )
    return 0
  return unreadConversationMessages(client, room, messages)
}

/** The other person in a DM room. */
export function dmPartner(client: MatrixClient, room: Room): string | null {
  const me = client.getUserId()
  return (
    room.getMembers().find((m) => m.userId !== me && m.membership !== KnownMembership.Leave)
      ?.userId ?? null
  )
}

/** Existing DM or a new encrypted one, flagged direct on both sides. */
export async function ensureDm(client: MatrixClient, userId: string): Promise<string> {
  const existing = findDm(client, userId)
  if (existing) return existing.roomId
  const state: HeardGroupState = { kind: 'dm', version: 1, allowAgents: true }
  const { room_id } = await client.createRoom({
    visibility: Visibility.Private,
    preset: Preset.TrustedPrivateChat,
    is_direct: true,
    invite: [userId],
    initial_state: [
      { type: EventType.RoomEncryption, state_key: '', content: { algorithm: MEGOLM_ALGORITHM } },
      { type: HEARD_GROUP_EVENT_TYPE, state_key: '', content: state },
    ],
  })
  const map = directMap(client)
  map[userId] = [...new Set([...(map[userId] ?? []), room_id])]
  await client.setAccountData(DIRECT_ACCOUNT_DATA, map)
  await waitForRoom(client, room_id)
  return room_id
}

/** Accept a DM invite and record it as direct for us too. */
export async function acceptDm(client: MatrixClient, roomId: string): Promise<void> {
  await client.joinRoom(roomId)
  const room = await waitForRoom(client, roomId)
  const partner = dmPartner(client, room)
  if (!partner) return
  const map = directMap(client)
  map[partner] = [...new Set([...(map[partner] ?? []), roomId])]
  await client.setAccountData(DIRECT_ACCOUNT_DATA, map)
}

/** Accept pending direct-message rooms only from people whose connection is already approved. */
export async function acceptConnectedDmInvites(
  client: MatrixClient,
  isConnected: (userId: string) => boolean,
): Promise<string[]> {
  if (acceptingConnectedInvites.has(client)) return []
  acceptingConnectedInvites.add(client)
  const joined: string[] = []
  try {
    for (const room of client.getRooms()) {
      if (room.getMyMembership() !== KnownMembership.Invite) continue
      const inviter = room.getDMInviter()
      if (!inviter || client.isUserIgnored(inviter) || !isConnected(inviter)) continue
      await acceptDm(client, room.roomId)
      joined.push(room.roomId)
    }
    return joined
  } finally {
    acceptingConnectedInvites.delete(client)
  }
}

function joinedDm(client: MatrixClient, roomId: string): Room {
  const room = client.getRoom(roomId)
  if (
    !room ||
    room.getMyMembership() !== KnownMembership.Join ||
    heardGroupState(room)?.kind !== 'dm'
  )
    throw new Error('Heard DM: room is not a joined direct message')
  return room
}

function decryptedIncomingMessage(
  client: MatrixClient,
  roomId: string,
  eventId: string,
  allowMirrorRead = false,
): MatrixEvent {
  const room = joinedDm(client, roomId)
  const event = timelineWithPending(room).find((event) => event.getId() === eventId)
  if (!event || event.getSender() === client.getUserId())
    throw new Error('Heard DM: event is not an incoming message')
  if (event.getType() !== EventType.RoomMessage) {
    const visibleReply =
      allowMirrorRead &&
      event.getType() === 'au.heard.hermes.mirror' &&
      roomMessages(room).some(
        (message) =>
          message.hermesMirror &&
          message.eventId === eventId &&
          message.sender !== client.getUserId(),
      )
    if (!visibleReply) throw new Error('Heard DM: event is not an incoming message')
  }
  if (
    !event.isEncrypted() ||
    event.isDecryptionFailure() ||
    event.isBeingDecrypted() ||
    event.shouldAttemptDecryption()
  )
    throw new Error('Heard DM: message has not been decrypted')
  return event
}

/**
 * Confirms that this device has synced and decrypted an incoming DM. The
 * acknowledgement is itself encrypted by Matrix because DM rooms are encrypted.
 */
export async function acknowledgeDmReceived(
  client: MatrixClient,
  roomId: string,
  eventId: string,
): Promise<string> {
  const room = joinedDm(client, roomId)
  decryptedIncomingMessage(client, roomId, eventId)
  const existing = receivedAcknowledgementId(room, client.getUserId() ?? '', eventId)
  if (existing) return existing
  const { event_id } = await client.sendEvent(
    roomId,
    HEARD_DM_RECEIVED_EVENT_TYPE as never,
    { version: 1, eventId } as never,
  )
  return event_id
}

/** Latest known delivery state for one outgoing DM. Read takes precedence over received. */
export function dmDeliveryStatus(
  client: MatrixClient,
  roomId: string,
  eventId: string,
  recipientId = dmPartner(client, joinedDm(client, roomId)),
): DmDeliveryStatus {
  const room = joinedDm(client, roomId)
  if (!recipientId) return 'sent'
  const receipt = room.getReadReceiptForUserId(recipientId, true, ReceiptType.Read)
  if (
    receipt &&
    (receipt.eventId === eventId || room.compareEventOrdering(eventId, receipt.eventId) === -1)
  )
    return 'read'
  return receivedAcknowledgementId(room, recipientId, eventId) ? 'received' : 'sent'
}

/** Send a standard, unthreaded Matrix read receipt for a decrypted incoming DM. */
export async function markDmRead(
  client: MatrixClient,
  roomId: string,
  eventId: string,
): Promise<void> {
  const event = decryptedIncomingMessage(client, roomId, eventId, true)
  await markConversationRead(client, joinedDm(client, roomId), event)
}

/** Advertise or clear this user's standard Matrix typing state in a DM. */
export async function setDmTyping(
  client: MatrixClient,
  roomId: string,
  isTyping: boolean,
  timeoutMs = 30_000,
): Promise<void> {
  joinedDm(client, roomId)
  await client.sendTyping(roomId, isTyping, timeoutMs)
}

/** Other joined members currently typing in a DM according to Matrix sync state. */
export function dmTypingUsers(client: MatrixClient, roomId: string): string[] {
  return joinedDm(client, roomId)
    .getJoinedMembers()
    .filter((member) => member.userId !== client.getUserId() && member.typing)
    .map((member) => member.userId)
}

/** Observe standard Matrix typing changes for one DM. */
export function watchDmTyping(
  client: MatrixClient,
  roomId: string,
  handler: (userIds: string[]) => void,
): () => void {
  joinedDm(client, roomId)
  const onTyping = (_event: MatrixEvent, member: { roomId: string }): void => {
    if (member.roomId === roomId) handler(dmTypingUsers(client, roomId))
  }
  client.on(RoomMemberEvent.Typing, onTyping)
  queueMicrotask(() => handler(dmTypingUsers(client, roomId)))
  return () => client.off(RoomMemberEvent.Typing, onTyping)
}

/** Observe received acknowledgements and standard read receipts for one outgoing DM. */
export function watchDmDeliveryStatus(
  client: MatrixClient,
  roomId: string,
  eventId: string,
  handler: (status: DmDeliveryStatus) => void,
): () => void {
  const room = joinedDm(client, roomId)
  const emit = (): void => handler(dmDeliveryStatus(client, roomId, eventId))
  const onTimeline = (event: MatrixEvent, eventRoom: Room | undefined): void => {
    if (eventRoom?.roomId !== roomId) return
    const emitAcknowledgement = (): void => {
      if (event.getType() === HEARD_DM_RECEIVED_EVENT_TYPE) emit()
    }
    if (event.isBeingDecrypted() || event.shouldAttemptDecryption()) {
      event.once(MatrixEventEvent.Decrypted, emitAcknowledgement)
      return
    }
    emitAcknowledgement()
  }
  const onReceipt = (_event: MatrixEvent, eventRoom: Room): void => {
    if (eventRoom.roomId === roomId) emit()
  }
  client.on(RoomEvent.Timeline, onTimeline)
  room.on(RoomEvent.Receipt, onReceipt)
  queueMicrotask(emit)
  return () => {
    client.off(RoomEvent.Timeline, onTimeline)
    room.off(RoomEvent.Receipt, onReceipt)
  }
}

/**
 * Automatically acknowledge incoming DMs after decryption succeeds, including
 * messages restored by the first sync after this device was offline.
 */
export function watchIncomingDmReceived(
  client: MatrixClient,
  onError?: (error: unknown) => void,
): () => void {
  const inFlight = new Set<string>()
  const acknowledge = async (event: MatrixEvent, room: Room): Promise<void> => {
    const eventId = event.getId()
    if (!eventId || inFlight.has(eventId)) return
    if (
      heardGroupState(room)?.kind !== 'dm' ||
      event.getType() !== EventType.RoomMessage ||
      event.getSender() === client.getUserId() ||
      event.isDecryptionFailure()
    )
      return
    inFlight.add(eventId)
    try {
      await acknowledgeDmReceived(client, room.roomId, eventId)
    } catch (error) {
      onError?.(error)
    } finally {
      inFlight.delete(eventId)
    }
  }
  const schedule = (event: MatrixEvent, room: Room): void => {
    if (event.isBeingDecrypted() || event.shouldAttemptDecryption()) {
      event.once(MatrixEventEvent.Decrypted, () => void acknowledge(event, room))
      return
    }
    void acknowledge(event, room)
  }
  const onTimeline = (
    event: MatrixEvent,
    room: Room | undefined,
    toStartOfTimeline: boolean | undefined,
    removed: boolean,
    data: { liveEvent?: boolean },
  ): void => {
    if (!room || toStartOfTimeline || removed || !data.liveEvent) return
    schedule(event, room)
  }
  client.on(RoomEvent.Timeline, onTimeline)
  for (const room of client.getRooms()) {
    if (room.getMyMembership() !== KnownMembership.Join || heardGroupState(room)?.kind !== 'dm')
      continue
    for (const event of room.getLiveTimeline().getEvents()) schedule(event, room)
  }
  return () => client.off(RoomEvent.Timeline, onTimeline)
}
