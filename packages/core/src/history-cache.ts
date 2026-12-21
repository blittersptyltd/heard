import { hermesHistoryCutoff } from './hermes-history.js'
import { startChatTiming } from './chat-performance.js'
import type { MatrixClient, MatrixEvent, Room } from 'matrix-js-sdk'
import { z } from 'zod'

export const HISTORY_CACHE_DB = 'heard-message-windows-v1'
const DB_NAME = HISTORY_CACHE_DB
const MAX_EVENTS = 200
const MAX_BYTES = 4_000_000
const wireSchema = z.object({
  event_id: z.string(),
  room_id: z.string(),
  sender: z.string(),
  origin_server_ts: z.number(),
  type: z.literal('m.room.encrypted'),
  content: z.record(z.string(), z.unknown()),
})

const rowSchema = z.object({
  key: z.string(),
  at: z.number(),
  events: z.array(wireSchema).max(MAX_EVENTS),
})
type Row = z.infer<typeof rowSchema>
const durableTypes = new Set([
  'm.room.message',
  'm.reaction',
  'm.room.redaction',
  'au.heard.hermes.mirror',
])
const queues = new Map<string, Promise<void>>()
let generation = 0
const restored = new WeakMap<Room, MatrixEvent[]>()
const disabled = new WeakSet<MatrixClient>()
const restores = new WeakMap<Room, Promise<number>>()
const listeners = new WeakMap<MatrixClient, Set<(room: Room) => void>>()

export function watchCachedHistory(
  client: MatrixClient,
  listener: (room: Room) => void,
): () => void {
  const entries = listeners.get(client) ?? new Set()
  entries.add(listener)
  listeners.set(client, entries)
  return () => {
    entries.delete(listener)
  }
}

/** A display cache never mutates the SDK timeline or its pagination boundaries. */
export function cachedHistoryEvents(room: Room): MatrixEvent[] {
  return restored.get(room) ?? []
}
export function forgetHistoryCache(client: MatrixClient) {
  disabled.add(client)
}

/** Store only the original ciphertext. Never serialize getContent() (decrypted bodies). */
export function historyCiphertext(room: Room): Row['events'] {
  const since = hermesHistoryCutoff(room)
  return room
    .getLiveTimeline()
    .getEvents()
    .filter(
      (event) =>
        (!since || event.getTs() >= since) &&
        event.isEncrypted() &&
        !event.isRedacted() &&
        durableTypes.has(event.getType()) &&
        !event.isDecryptionFailure() &&
        !event.getId()?.startsWith('~'),
    )
    .map((event) => ({
      event_id: event.getId()!,
      room_id: room.roomId,
      sender: event.getSender()!,
      origin_server_ts: event.getTs(),
      type: 'm.room.encrypted' as const,
      content: event.getWireContent(),
    }))
    .filter((event) => wireSchema.safeParse(event).success)
}
function key(client: MatrixClient, room: Room) {
  return JSON.stringify([
    client.getHomeserverUrl(),
    client.getUserId(),
    client.getDeviceId(),
    room.roomId,
  ])
}
async function database(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return null
  return new Promise((resolve, reject) => {
    let expired = false
    const timer = setTimeout(() => {
      expired = true
      reject(new Error('Message cache unavailable'))
    }, 500)
    const request = indexedDB.open(DB_NAME, 2)
    request.onupgradeneeded = () => {
      const store = request.result.objectStoreNames.contains('windows')
        ? request.transaction!.objectStore('windows')
        : request.result.createObjectStore('windows', { keyPath: 'key' })
      store.createIndex('byTime', 'at')
    }
    request.onsuccess = () => {
      clearTimeout(timer)
      request.result.onversionchange = () => request.result.close()
      if (expired) request.result.close()
      else resolve(request.result)
    }
    request.onerror = () => {
      clearTimeout(timer)
      reject(request.error)
    }
    request.onblocked = () => {
      clearTimeout(timer)
      expired = true
      reject(new Error('Message cache unavailable'))
    }
  })
}
async function read(db: IDBDatabase, id: string): Promise<Row | null> {
  return new Promise((resolve, reject) => {
    const request = db.transaction('windows', 'readonly').objectStore('windows').get(id)
    request.onsuccess = () => {
      const parsed = rowSchema.safeParse(request.result)
      resolve(parsed.success ? parsed.data : null)
    }
    request.onerror = () => reject(request.error)
  })
}
export function restoreHistoryCache(client: MatrixClient, room: Room): Promise<number> {
  const existing = restores.get(room)
  if (existing) return existing
  const work = readHistoryCache(client, room)
  restores.set(room, work)
  return work
}

async function readHistoryCache(client: MatrixClient, room: Room): Promise<number> {
  const finishTiming = startChatTiming('cache-read')
  let db: IDBDatabase | null = null
  try {
    db = await database()
    if (!db) return 0
    const row = await read(db, key(client, room))
    if (!row) return 0
    const current = room.getLiveTimeline().getEvents()
    const ids = new Set(current.map((e) => e.getId()))
    const since = hermesHistoryCutoff(room)
    const events = row.events.filter(
      (e) => e.origin_server_ts >= since && e.room_id === room.roomId && !ids.has(e.event_id),
    )
    if (disabled.has(client)) return 0
    restored.set(
      room,
      events.map((e) => client.getEventMapper()({ ...e, unsigned: {} })),
    )
    listeners.get(client)?.forEach((listener) => listener(room))
    return events.length
  } catch {
    restores.delete(room)
    return 0
  } finally {
    finishTiming()
    db?.close()
  }
}
export function saveHistoryCache(client: MatrixClient, room: Room): Promise<void> {
  if (disabled.has(client)) return Promise.resolve()
  const id = key(client, room),
    epoch = generation
  const snapshot = historyCiphertext(room)
  const removed = new Set(
    room
      .getLiveTimeline()
      .getEvents()
      .filter((e) => e.isRedacted())
      .map((e) => e.getId()),
  )
  for (const event of room.getLiveTimeline().getEvents()) {
    if (event.getType() === 'm.room.redaction') removed.add(event.getAssociatedId())
  }
  const previous = queues.get(id) ?? Promise.resolve()
  const work = previous.then(async () => {
    let db: IDBDatabase | null = null
    try {
      if (epoch !== generation || disabled.has(client)) return
      db = await database()
      if (!db) return
      const old = await read(db, id)
      if (epoch !== generation || disabled.has(client)) return
      const byId = new Map((old?.events ?? []).map((e) => [e.event_id, e]))
      for (const event of snapshot) byId.set(event.event_id, event)
      for (const deleted of removed) if (deleted) byId.delete(deleted)
      const since = hermesHistoryCutoff(room)
      const ordered = [...byId.values()]
        .filter((e) => e.origin_server_ts >= since)
        .sort((a, b) => a.origin_server_ts - b.origin_server_ts)
        .slice(-MAX_EVENTS)
      // Count each ciphertext once, including the array brackets and separating commas.
      const encoder = new TextEncoder()
      let bytes = 2
      let start = ordered.length
      while (start > 0) {
        bytes +=
          encoder.encode(JSON.stringify(ordered[start - 1])).byteLength +
          (start === ordered.length ? 0 : 1)
        if (bytes > MAX_BYTES) break
        start--
      }
      const events = ordered.slice(start)
      await new Promise<void>((resolve, reject) => {
        const tx = db!.transaction('windows', 'readwrite'),
          store = tx.objectStore('windows')
        store.put({ key: id, at: Date.now(), events })
        // Evict by key. Reading every room's encrypted payload here could clone 128 MB.
        const count = store.count()
        count.onsuccess = () => {
          let excess = count.result - 32
          if (excess <= 0) return
          const oldest = store.index('byTime').openKeyCursor()
          oldest.onsuccess = () => {
            const cursor = oldest.result
            if (!cursor) return
            store.delete(cursor.primaryKey)
            if (--excess > 0) cursor.continue()
          }
        }
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      })
    } catch {
      /* Cache quota/eviction does not interrupt chat. */
    } finally {
      db?.close()
    }
  })
  queues.set(id, work)
  void work.finally(() => {
    if (queues.get(id) === work) queues.delete(id)
  })
  return work
}
export async function clearHistoryCache() {
  generation++
  await Promise.all([...queues.values()])
  if (typeof indexedDB === 'undefined') return
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME)
    req.onsuccess = () => resolve()
    req.onerror = () => resolve()
    req.onblocked = () => resolve()
  })
}
