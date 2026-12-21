import { conversationCaches, type ConversationCacheEntry } from './conversation-cache.js'
import { watchDecryption as subscribeDecryption } from './watch-decryption.js'
import { hermesHistoryCutoff, inChatWindow } from './hermes-history.js'
import { projectHermesMirror } from './hermes-mirror.js'
import { startChatTiming } from './chat-performance.js'
import { cachedHistoryEvents, watchCachedHistory } from './history-cache.js'
import { managementImages } from './management-messages.js'
import { z } from 'zod'
import { isPersonaUserId } from './agents.js'
import {
  Direction,
  RoomStateEvent,
  ClientEvent,
  EventType,
  MsgType,
  RoomEvent,
  type MatrixClient,
  type MatrixEvent,
  type Room,
} from 'matrix-js-sdk'
import type { HeardMessage } from './client.js'
import { imageAttachmentOf, videoAttachmentOf } from './attachments.js'
import { messageLinkPreview } from './links.js'
import { sendStateOf } from './room-status.js'

const aiReplySchema = z.object({
  version: z.literal(1),
  sourceEventId: z.string().min(1).max(255),
  units: z.number().int().min(0).max(1000),
  mode: z.literal('preview'),
})

export function toHeardMessage(event: MatrixEvent): HeardMessage | null {
  if (
    event.getType() !== EventType.RoomMessage ||
    event.isDecryptionFailure() ||
    event.isRedacted()
  )
    return null
  const content = event.getContent<Record<string, unknown> & { msgtype?: string; body?: string }>()
  const image = imageAttachmentOf(content)
  const video = videoAttachmentOf(content)
  const images = event.isEncrypted() ? managementImages(content) : undefined
  if (!image && !video && content.msgtype !== MsgType.Text) return null
  if (typeof content.body !== 'string') return null
  const receipt =
    content['au.heard.ai_reply'] !== undefined &&
    event.isEncrypted() &&
    isPersonaUserId(event.getSender() ?? '')
      ? aiReplySchema.safeParse(content['au.heard.ai_reply'])
      : null
  const preview =
    content.msgtype === MsgType.Text ? messageLinkPreview(content, content.body) : undefined
  const sendState = sendStateOf(event)
  return {
    roomId: event.getRoomId() ?? '',
    eventId: event.getId() ?? '',
    sender: event.getSender() ?? '',
    body:
      images && typeof content['au.heard.caption'] === 'string'
        ? content['au.heard.caption']
        : content.body,
    wasEncrypted: event.isEncrypted(),
    ts: event.getTs(),
    ...(image ? { image } : {}),
    ...(images ? { images } : {}),
    ...(video ? { video } : {}),
    ...(preview ? { preview } : {}),
    ...(receipt?.success ? { aiReply: receipt.data } : {}),
    ...(sendState ? { sendState } : {}),
  }
}

/** Text messages currently loaded for a room, oldest first. Undecryptable events are skipped. */
/** Live timeline plus our own not-yet-acknowledged sends (detached pending events). */
export function timelineWithPending(room: Room, since = hermesHistoryCutoff(room)): MatrixEvent[] {
  let pending: MatrixEvent[] = []
  try {
    pending = room.getPendingEvents()
  } catch {
    // chronological ordering keeps them in the timeline already
  }
  const events = room.getLiveTimeline().getEvents()
  const live = since ? events.filter((event) => inChatWindow(event, since)) : events
  const history = cachedHistoryEvents(room)
  const cached = since ? history.filter((event) => inChatWindow(event, since)) : history
  if (!cached.length) return since && !pending.length ? live : [...live, ...pending]
  const ids = new Set(live.map((event) => event.getId()))
  const deleted = new Set(
    live
      .filter((event) => event.getType() === 'm.room.redaction')
      .map((event) => event.getAssociatedId()),
  )
  return [
    ...cached.filter((event) => !ids.has(event.getId()) && !deleted.has(event.getId())),
    ...live,
    ...pending,
  ].sort((a, b) => a.getTs() - b.getTs())
}

/** Transcript order can differ from Matrix delivery order. Receipt the newest carrier on display. */
export function latestIncomingReceiptId(messages: HeardMessage[], me: string): string | null {
  let latest: HeardMessage | undefined
  for (const message of messages) {
    if (message.sender === me || !message.eventId || message.eventId.startsWith('~')) continue
    if (!latest || (message.receiptTs ?? message.ts) >= (latest.receiptTs ?? latest.ts))
      latest = message
  }
  return latest?.eventId ?? null
}

export function hasHermesMirror(room: Room): boolean {
  return projectHermesMirror(room, timelineWithPending(room), []) !== null
}

/** A chat needs the mirror switch and the displayed transcript from the same projection. */
export function roomMessageSnapshot(room: Room, since = hermesHistoryCutoff(room)) {
  const events = timelineWithPending(room, since)
  const ordinary = events.map(toHeardMessage).filter((m): m is HeardMessage => m !== null)
  const mirror = projectHermesMirror(room, events, ordinary, since)
  return { ordinary, mirror }
}

export function roomMessages(
  room: Room,
  options: { mirror?: boolean; fullHistory?: boolean } = {},
): HeardMessage[] {
  const since = options.fullHistory ? 0 : hermesHistoryCutoff(room)
  if (options.mirror === false)
    return timelineWithPending(room, since)
      .map(toHeardMessage)
      .filter((m): m is HeardMessage => m !== null)
  const { mirror, ordinary } = roomMessageSnapshot(room, since)
  return mirror ?? ordinary
}

/**
 * Loads older history into the live timeline. Returns how many events are loaded now.
 *
 * A room restored from the persistent store has no backwards pagination token, and
 * the SDK's scrollback treats that as "already at the start". In that case we ask the
 * server for the most recent messages explicitly, seed the token, and carry on.
 */
const historyStarted = new WeakSet<Room>()

async function loadOlderPage(client: MatrixClient, room: Room, limit = 30): Promise<number> {
  if (room.oldState.paginationToken === null && !historyStarted.has(room)) {
    const res = await client.createMessagesRequest(room.roomId, null, limit, Direction.Backward)
    const events = res.chunk.map(client.getEventMapper())
    room.addEventsToTimeline(events, true, true, room.getLiveTimeline())
    room.oldState.paginationToken = res.chunk.length === 0 ? null : (res.end ?? null)
  } else {
    await client.scrollback(room, limit)
  }
  historyStarted.add(room)
  return room.getLiveTimeline().getEvents().length
}

const pageLoads = new WeakMap<Room, Promise<number>>()
export async function loadOlder(client: MatrixClient, room: Room, limit = 30): Promise<number> {
  const current = pageLoads.get(room)
  if (current) return current
  const finishTiming = startChatTiming('history-page')
  const work = loadOlderPage(client, room, limit)
  pageLoads.set(room, work)
  try {
    return await work
  } finally {
    finishTiming()
    if (pageLoads.get(room) === work) pageLoads.delete(room)
  }
}

/** Only the live Matrix cursor defines the boundary. Detached cache entries,
 * state events and timestamps inside a replayed transcript can be much older. */
function reachedHistoryLimit(room: Room, since: number) {
  if (!since) return false
  // A restored timeline without a cursor may have missed newer messages.
  if (room.oldState.paginationToken === null && !historyStarted.has(room)) return false
  const oldest = room
    .getLiveTimeline()
    .getEvents()
    .find((event) => !event.isState() && !sendStateOf(event) && !event.getId()?.startsWith('~'))
  return !!oldest && oldest.getTs() < since
}

export function chatHistoryState(room: Room) {
  const since = hermesHistoryCutoff(room)
  const events = room.getLiveTimeline().getEvents()
  const reachedLimit = reachedHistoryLimit(room, since)
  const undecryptable = events.filter(
    (event) => inChatWindow(event, since) && event.isDecryptionFailure(),
  ).length
  return { reachedLimit, undecryptable }
}

/** Fill the gap behind a cached display without moving the network cursor into the cache. */
export async function catchUpHistory(client: MatrixClient, room: Room, cancelled: () => boolean) {
  const since = hermesHistoryCutoff(room)
  const cached = cachedHistoryEvents(room).filter((event) => inChatWindow(event, since))
  if (!cached.length) return
  const anchor = cached[cached.length - 1]!.getId()
  // A bounded pass avoids runaway scans of the legacy heartbeat backlog.
  for (let page = 0; page < 8 && !cancelled(); page++) {
    if (
      room
        .getLiveTimeline()
        .getEvents()
        .some((event) => event.getId() === anchor)
    )
      return
    const result = await loadOlderMessages(client, room, { maxPages: 1, cancelled })
    if (!result.hasMore) return
  }
}

/** Fetch a page of visible messages, scanning past hidden progress/reaction events. */
export async function loadOlderMessages(
  client: MatrixClient,
  room: Room,
  options: {
    count?: number
    maxPages?: number
    preview?: boolean
    initial?: boolean
    cancelled?: () => boolean
    mirror?: boolean
  } = {},
): Promise<{ hasMore: boolean; undecryptable: number }> {
  const since = hermesHistoryCutoff(room)
  const result = () => {
    const { reachedLimit, undecryptable } = chatHistoryState(room)
    return {
      hasMore:
        !reachedLimit && (room.oldState.paginationToken !== null || !historyStarted.has(room)),
      undecryptable,
    }
  }
  const decryptForDisplay = async (events: MatrixEvent[]) => {
    if (options.initial && roomMessages(room, { mirror: options.mirror }).length > 0) {
      // Restored ciphertext is detached from normal sync. One readable message
      // should unblock the UI while the rest of this window decrypts.
      for (const event of events)
        if (event.getType() === EventType.RoomMessageEncrypted)
          void client.decryptEventIfNeeded(event).catch(() => undefined)
      return true
    }
    // A slow/missing key on an unrelated event must not hold visible messages hostage.
    let ready: (() => void) | undefined
    const visible = new Promise<void>((resolve) => {
      ready = resolve
    })
    const work = Promise.all(
      events.map(async (event) => {
        try {
          await client.decryptEventIfNeeded(event)
        } catch {
          /* Key recovery can retry later. */
        }
        if (
          toHeardMessage(event) ||
          (event.getType() === 'au.heard.hermes.mirror' &&
            event.getContent()?.commit === true &&
            projectHermesMirror(room, [event], [], since)?.length)
        )
          ready?.()
      }),
    )
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        work,
        ...(options.initial ? [visible] : []),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Message keys are still loading; retry history')),
            10000,
          )
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
    return false
  }
  // Existing readable messages require neither a network request nor more decryption.
  if (options.initial) {
    // Reuse the result of the initial check. Only project again if we waited for keys.
    const readable = await decryptForDisplay(
      timelineWithPending(room).filter((event) => event.isEncrypted()),
    )
    if (
      readable ||
      options.cancelled?.() ||
      roomMessages(room, { mirror: options.mirror }).length > 0
    ) {
      return result()
    }
  }
  if (reachedHistoryLimit(room, since)) return result()
  const initial = roomMessages(room, { mirror: options.mirror }).length
  // An empty chat needs its first visible reply, not 30 additional messages before settling.
  const count = options.count ?? (options.initial ? 1 : 30)
  const visitedTokens = new Map<string, number>()
  const decrypted = new Set<MatrixEvent>()
  for (let page = 0; page < (options.maxPages ?? 10); page++) {
    if (options.cancelled?.()) break
    const before = room.oldState.paginationToken
    const beforeCount = room.getLiveTimeline().getEvents().length
    if (before !== null) {
      if (visitedTokens.get(before) === beforeCount)
        throw new Error('Chat history pagination did not advance')
      visitedTokens.set(before, beforeCount)
    }
    // Management rooms contain frequent encrypted capability snapshots. Fetch a larger
    // batch to avoid one network round trip per few minutes of idle connector history.
    const management =
      room.currentState?.getStateEvents('au.heard.management', '')?.getContent()?.version === 1
    await loadOlder(client, room, management && !(options.preview && page === 0) ? 500 : 50)
    // Mapping starts decryption asynchronously; wait before counting visible messages.
    const pending = room
      .getLiveTimeline()
      .getEvents()
      .filter(
        (event) =>
          inChatWindow(event, since) &&
          event.getType() === EventType.RoomMessageEncrypted &&
          !decrypted.has(event),
      )
    pending.forEach((event) => decrypted.add(event))
    await decryptForDisplay(pending)
    if (
      room.oldState.paginationToken !== null &&
      room.oldState.paginationToken === before &&
      room.getLiveTimeline().getEvents().length === beforeCount
    )
      throw new Error('Chat history pagination did not advance')
    if (
      options.cancelled?.() ||
      room.oldState.paginationToken === null ||
      reachedHistoryLimit(room, since) ||
      roomMessages(room, { mirror: options.mirror }).length >= initial + count
    )
      break
  }
  return result()
}

/** Matrix can replace a live timeline after a limited sync. Drop references to
 * the displaced events while retaining pending sends and the detached cache. */
function resetSubscriptions(
  room: Room,
  watched: Map<MatrixEvent, () => void>,
  watch: (event: MatrixEvent) => void,
) {
  const active = new Set(timelineWithPending(room))
  for (const [event, stop] of watched) {
    if (event.getRoomId() !== room.roomId || active.has(event)) continue
    stop()
    watched.delete(event)
  }
  active.forEach(watch)
}

/**
 * Calls `onChange` whenever the room's message list may have changed: new
 * events, decryptions finishing (including late retries when a key arrives),
 * or history loading. Returns an unsubscribe.
 */
export function watchRoom(client: MatrixClient, roomId: string, onChange: () => void): () => void {
  const watched = new Map<MatrixEvent, () => void>()
  const watchDecryption = (event: MatrixEvent): void => {
    if (watched.has(event) || !event.isEncrypted()) return
    watched.set(event, subscribeDecryption(event, onChange))
  }
  const room = client.getRoom(roomId)
  if (room) timelineWithPending(room).forEach(watchDecryption)
  const onTimeline = (event: MatrixEvent, room: Room | undefined): void => {
    if (room?.roomId !== roomId || !inChatWindow(event, hermesHistoryCutoff(room))) return
    watchDecryption(event)
    // Sync can leave events before the latest read receipt encrypted. The open
    // timeline needs those messages too, including Hermes transcript updates.
    if (event.shouldAttemptDecryption())
      void client.decryptEventIfNeeded(event).catch(() => undefined)
    onChange()
  }
  const onReset = (changed: Room | undefined) => {
    if (changed?.roomId !== roomId) return
    resetSubscriptions(changed, watched, watchDecryption)
    onChange()
  }
  const stopCache = watchCachedHistory(client, (changed) => {
    if (changed.roomId !== roomId) return
    cachedHistoryEvents(changed).forEach(watchDecryption)
    onChange()
  })
  client.on(RoomEvent.Timeline, onTimeline)
  client.on(RoomEvent.TimelineReset, onReset)
  client.on(RoomEvent.LocalEchoUpdated, onTimeline)
  client.on(RoomEvent.Redaction, onChange)
  return () => {
    stopCache()
    client.off(RoomEvent.Timeline, onTimeline)
    client.off(RoomEvent.TimelineReset, onReset)
    client.off(RoomEvent.LocalEchoUpdated, onTimeline)
    client.off(RoomEvent.Redaction, onChange)
    for (const stop of watched.values()) stop()
    watched.clear()
  }
}

// Share one set of SDK subscriptions across header, inbox and background observers.
// Reopening a chat must not register another listener for every historical event.
const roomObservers = new WeakMap<
  MatrixClient,
  {
    listeners: Set<() => void>
    stop: () => void
  }
>()

/**
 * Calls `onChange` when anything about the room list may have changed: new rooms,
 * our membership, member lists, timelines or account data. Returns an unsubscribe.
 */
export function watchRooms(client: MatrixClient, onChange: () => void): () => void {
  let observer = roomObservers.get(client)
  if (!observer) {
    const listeners = new Set<() => void>()
    const stop = observeRooms(client, () => {
      for (const notify of [...listeners]) if (listeners.has(notify)) notify()
    })
    observer = { listeners, stop }
    roomObservers.set(client, observer)
  }
  // Repeated registrations of the same callback are independent.
  const notify = () => onChange()
  observer.listeners.add(notify)
  return () => {
    if (!observer.listeners.delete(notify) || observer.listeners.size) return
    observer.stop()
    roomObservers.delete(client)
  }
}

function observeRooms(client: MatrixClient, onChange: () => void): () => void {
  const cache = new WeakMap<Room, { entry?: ConversationCacheEntry }>()
  conversationCaches.set(client, cache)
  const invalidate = (room: Room | undefined | null) => {
    if (room) {
      const slot = cache.get(room)
      if (slot) delete slot.entry
    }
    onChange()
  }
  const onEvent = (event: MatrixEvent, room?: Room) => {
    const id = event.getRoomId()
    invalidate(room ?? (id ? client.getRoom(id) : null))
  }
  const onMember = (event: MatrixEvent) => onEvent(event)
  const onState = (event: MatrixEvent) => {
    if (event.getType() === 'au.heard.management' || event.getType() === EventType.RoomEncryption)
      onEvent(event)
  }
  const watched = new Map<MatrixEvent, () => void>()
  const rooms = new Set<Room>()
  const watchUnread = (room: Room) => {
    if (rooms.has(room)) return
    rooms.add(room)
    cache.set(room, {})
    room.on(RoomEvent.UnreadNotifications, onChange)
  }
  const watchDecryption = (event: MatrixEvent): void => {
    if (watched.has(event) || !event.isEncrypted()) return
    watched.set(
      event,
      subscribeDecryption(event, () => onEvent(event)),
    )
  }
  for (const room of client.getRooms()) {
    watchUnread(room)
    timelineWithPending(room).forEach(watchDecryption)
  }
  const onTimeline = (event: MatrixEvent, room: Room | undefined): void => {
    if (room && !inChatWindow(event, hermesHistoryCutoff(room))) return
    watchDecryption(event)
    onEvent(event, room)
  }
  const stopCache = watchCachedHistory(client, (room) => {
    cachedHistoryEvents(room).forEach(watchDecryption)
    invalidate(room)
  })
  const onReset = (room: Room | undefined) => {
    if (!room) return
    resetSubscriptions(room, watched, watchDecryption)
    invalidate(room)
  }
  const onRoom = (room: Room) => {
    watchUnread(room)
    timelineWithPending(room).forEach(watchDecryption)
    invalidate(room)
  }
  client.on(RoomEvent.LocalEchoUpdated, onTimeline)
  client.on(RoomEvent.Redaction, onEvent)
  client.on(RoomEvent.RedactionCancelled, onEvent)
  client.on(RoomEvent.Tags, onChange)
  client.on(ClientEvent.Room, onRoom)
  client.on(ClientEvent.AccountData, onChange)
  client.on(RoomEvent.MyMembership, invalidate)
  client.on(RoomEvent.Timeline, onTimeline)
  client.on(RoomEvent.TimelineReset, onReset)
  client.on(RoomEvent.Receipt, onChange)
  client.on(RoomStateEvent.Members, onMember)
  client.on(RoomStateEvent.Events, onState)
  return () => {
    conversationCaches.delete(client)
    stopCache()
    for (const room of rooms) room.off(RoomEvent.UnreadNotifications, onChange)
    client.off(RoomEvent.LocalEchoUpdated, onTimeline)
    client.off(RoomEvent.Redaction, onEvent)
    client.off(RoomEvent.RedactionCancelled, onEvent)
    client.off(RoomEvent.Tags, onChange)
    client.off(ClientEvent.Room, onRoom)
    client.off(ClientEvent.AccountData, onChange)
    client.off(RoomEvent.MyMembership, invalidate)
    client.off(RoomEvent.Timeline, onTimeline)
    client.off(RoomEvent.TimelineReset, onReset)
    client.off(RoomEvent.Receipt, onChange)
    client.off(RoomStateEvent.Members, onMember)
    client.off(RoomStateEvent.Events, onState)
    for (const stop of watched.values()) stop()
    watched.clear()
  }
}
