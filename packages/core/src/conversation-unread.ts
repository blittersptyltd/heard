import type { HeardMessage } from './client.js'
import {
  NotificationCountType,
  ReceiptType,
  type MatrixClient,
  type MatrixEvent,
  type Room,
} from 'matrix-js-sdk'
import { roomMessages, timelineWithPending } from './timeline.js'

// Keep a successful local receipt until sync catches up, including cache-only events.
const pendingReads = new WeakMap<Room, Map<string, Promise<void>>>()
const readThrough = new WeakMap<MatrixClient, Map<string, { id: string; ts: number }>>()

export function unreadConversationMessages(
  client: MatrixClient,
  room: Room,
  messages?: readonly HeardMessage[],
): number {
  const me = client.getUserId()
  if (!me) return 0
  const receipt = room.getReadReceiptForUserId(me, true, ReceiptType.Read)
  const local = readThrough.get(client)?.get(room.roomId)
  const receiptEvent = receipt
    ? timelineWithPending(room).find((event) => event.getId() === receipt.eventId)
    : undefined
  // A receipt can point outside the SDK's limited window. Its send time is a
  // conservative fallback until the actual event is available; unknown order
  // must not turn restored historical messages into fresh unread messages.
  const remoteTs = receiptEvent?.getTs() ?? receipt?.data?.ts
  return (messages ?? roomMessages(room)).filter((message) => {
    if (message.sender === me || message.eventId.startsWith('~')) return false
    if (
      local &&
      (message.eventId === local.id ||
        (message.receiptTs ?? message.ts) < local.ts ||
        (message.hermesMirror && message.ts <= local.ts) ||
        ((message.receiptTs ?? message.ts) === local.ts &&
          (room.compareEventOrdering(message.eventId, local.id) ?? 0) < 0))
    )
      return false
    if (!receipt) return true
    if (message.eventId === receipt.eventId) return false
    // A refreshed transcript snapshot can carry already-read replies under a new event ID.
    if (message.hermesMirror && remoteTs !== undefined && message.ts <= remoteTs) return false
    const order = room.compareEventOrdering(message.eventId, receipt.eventId)
    if (order !== null) return order > 0
    return typeof remoteTs === 'number' && message.ts > remoteTs
  }).length
}

export function markConversationRead(
  client: MatrixClient,
  room: Room,
  event: MatrixEvent,
): Promise<void> {
  const pending = pendingReads.get(room) ?? new Map<string, Promise<void>>()
  const id = event.getId()!
  const existing = pending.get(id)
  if (existing) return existing
  const work = sendConversationRead(client, room, event).finally(() => pending.delete(id))
  pending.set(id, work)
  pendingReads.set(room, pending)
  return work
}

async function sendConversationRead(
  client: MatrixClient,
  room: Room,
  event: MatrixEvent,
): Promise<void> {
  const previous = readThrough.get(client)?.get(room.roomId)
  if (
    previous &&
    (previous.id === event.getId() ||
      previous.ts > event.getTs() ||
      (previous.ts === event.getTs() &&
        (room.compareEventOrdering(event.getId()!, previous.id) ?? 0) < 0))
  )
    return
  const me = client.getUserId()
  const remote = me && room.getReadReceiptForUserId(me, true, ReceiptType.Read)
  if (
    remote &&
    (remote.eventId === event.getId() ||
      (room.compareEventOrdering(event.getId()!, remote.eventId) ?? 0) < 0)
  )
    return
  await client.sendReadReceipt(event, ReceiptType.Read, true)
  const receipts = readThrough.get(client) ?? new Map()
  const latest = receipts.get(room.roomId)
  // A slower response for an earlier message cannot move the read position back.
  if (
    !latest ||
    latest.ts < event.getTs() ||
    (latest.ts === event.getTs() && (room.compareEventOrdering(event.getId()!, latest.id) ?? 0) > 0)
  )
    receipts.set(room.roomId, { id: event.getId()!, ts: event.getTs() })
  readThrough.set(client, receipts)
  // Emit the SDK's unread update after our local watermark is stored. New messages
  // arriving during the request remain unread; don't blindly clear their count.
  room.setUnread(NotificationCountType.Total, unreadConversationMessages(client, room))
  room.setUnread(NotificationCountType.Highlight, 0)
}
