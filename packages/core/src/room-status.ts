/**
 * Conversation status for any joined room (DMs and Messages group chats): standard Matrix typing
 * notifications and read receipts. Nothing here is inferred; every value comes from sync state.
 */
import {
  EventStatus,
  KnownMembership,
  ReceiptType,
  RoomEvent,
  RoomMemberEvent,
  type MatrixClient,
  type MatrixEvent,
  type Room,
} from 'matrix-js-sdk'

/** Local send state of our own message: still going to the server, or rejected by it. */
export type MessageSendState = 'sending' | 'failed'

export function sendStateOf(event: MatrixEvent): MessageSendState | undefined {
  switch (event.status) {
    case EventStatus.SENDING:
    case EventStatus.QUEUED:
    case EventStatus.ENCRYPTING:
      return 'sending'
    case EventStatus.NOT_SENT:
    case EventStatus.CANCELLED:
      return 'failed'
    default:
      return undefined
  }
}

function joinedRoom(client: MatrixClient, roomId: string): Room {
  const room = client.getRoom(roomId)
  if (!room || room.getMyMembership() !== KnownMembership.Join)
    throw new Error('Heard: room is not joined')
  return room
}

/** Advertise or clear this user's Matrix typing state in a joined room. */
export async function setRoomTyping(
  client: MatrixClient,
  roomId: string,
  isTyping: boolean,
  timeoutMs = 30_000,
): Promise<void> {
  joinedRoom(client, roomId)
  await client.sendTyping(roomId, isTyping, timeoutMs)
}

/** Other joined members currently typing, according to the homeserver's typing notifications. */
export function roomTypingUsers(client: MatrixClient, roomId: string): string[] {
  return joinedRoom(client, roomId)
    .getJoinedMembers()
    .filter((member) => member.userId !== client.getUserId() && member.typing)
    .map((member) => member.userId)
}

export function watchRoomTyping(
  client: MatrixClient,
  roomId: string,
  handler: (userIds: string[]) => void,
): () => void {
  joinedRoom(client, roomId)
  const onTyping = (_event: MatrixEvent, member: { roomId: string }): void => {
    if (member.roomId === roomId) handler(roomTypingUsers(client, roomId))
  }
  client.on(RoomMemberEvent.Typing, onTyping)
  queueMicrotask(() => handler(roomTypingUsers(client, roomId)))
  return () => client.off(RoomMemberEvent.Typing, onTyping)
}

/**
 * Other joined members whose public read receipt is at or after this event. Members who hide
 * receipts (private receipts) never appear, so this can undercount but never overclaims.
 */
export function roomReadBy(client: MatrixClient, roomId: string, eventId: string): string[] {
  const room = joinedRoom(client, roomId)
  if (eventId.startsWith('~')) return []
  const me = client.getUserId()
  return room
    .getJoinedMembers()
    .filter((member) => member.userId !== me)
    .filter((member) => {
      const receipt = room.getReadReceiptForUserId(member.userId, true, ReceiptType.Read)
      if (!receipt) return false
      return (
        receipt.eventId === eventId || room.compareEventOrdering(eventId, receipt.eventId) === -1
      )
    })
    .map((member) => member.userId)
}

/** Re-evaluates `roomReadBy` whenever a receipt arrives in the room. */
export function watchRoomReadBy(
  client: MatrixClient,
  roomId: string,
  eventId: string,
  handler: (userIds: string[]) => void,
): () => void {
  const room = joinedRoom(client, roomId)
  const emit = (): void => handler(roomReadBy(client, roomId, eventId))
  room.on(RoomEvent.Receipt, emit)
  queueMicrotask(emit)
  return () => room.off(RoomEvent.Receipt, emit)
}
