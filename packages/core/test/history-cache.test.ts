import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { MatrixEvent, type MatrixClient, type Room } from 'matrix-js-sdk'
import {
  cachedHistoryEvents,
  clearHistoryCache,
  forgetHistoryCache,
  historyCiphertext,
  restoreHistoryCache,
  saveHistoryCache,
  HISTORY_CACHE_DB,
} from '../src/history-cache.js'
import { roomMessages } from '../src/timeline.js'
const chat = '!chat:test'
function encrypted(id: string, ts: number, type = 'm.room.message') {
  const event = new MatrixEvent({
    event_id: id,
    room_id: chat,
    sender: '@bot:test',
    origin_server_ts: ts,
    type: 'm.room.encrypted',
    content: { algorithm: 'm.megolm.v1.aes-sha2', ciphertext: `cipher-${id}` },
  })
  event['setClearData']({
    clearEvent: { type, content: { msgtype: 'm.text', body: 'PRIVATE BODY' } },
    senderCurve25519Key: null,
    claimedEd25519Key: null,
    forwardingCurve25519KeyChain: [],
  })
  return event
}
function fixture(events: MatrixEvent[] = [], user = '@owner:test', device = 'device') {
  const room = {
    roomId: chat,
    getLiveTimeline: () => ({ getEvents: () => events }),
    getPendingEvents: () => [],
    oldState: { paginationToken: 'original' },
  } as unknown as Room
  const client = {
    getHomeserverUrl: () => 'https://test',
    getUserId: () => user,
    getDeviceId: () => device,
    getEventMapper: () => (e: ConstructorParameters<typeof MatrixEvent>[0]) => new MatrixEvent(e),
  } as unknown as MatrixClient
  return { room, client, events }
}
afterEach(clearHistoryCache)
it('persists original ciphertext, excludes controls and pending messages', () => {
  const x = fixture([
    encrypted('$one', 1),
    encrypted('$control', 2, 'au.heard.management.controls'),
    encrypted('~pending', 3),
  ])
  const data = historyCiphertext(x.room)
  expect(data).toHaveLength(1)
  expect(JSON.stringify(data)).not.toContain('PRIVATE BODY')
  expect(data[0]?.content.ciphertext).toBe('cipher-$one')
})
it('restores without changing the live timeline or its cursor; isolates accounts/devices', async () => {
  const x = fixture([encrypted('$one', 1)])
  await saveHistoryCache(x.client, x.room)
  for (const y of [fixture([], '@other:test'), fixture([], '@owner:test', 'other')])
    expect(await restoreHistoryCache(y.client, y.room)).toBe(0)
  const y = fixture()
  expect(await restoreHistoryCache(y.client, y.room)).toBe(1)
  expect(y.events).toHaveLength(0)
  expect(y.room.oldState.paginationToken).toBe('original')
  expect(cachedHistoryEvents(y.room)[0]?.getType()).toBe('m.room.encrypted')
})
it('deduplicates network events and orders cached messages while retaining redactions', async () => {
  const x = fixture([encrypted('$one', 1), encrypted('$two', 2)])
  await saveHistoryCache(x.client, x.room)
  const y = fixture([encrypted('$two', 2)])
  await restoreHistoryCache(y.client, y.room)
  for (const e of cachedHistoryEvents(y.room))
    e['setClearData']({
      clearEvent: { type: 'm.room.message', content: { msgtype: 'm.text', body: 'PRIVATE BODY' } },
      senderCurve25519Key: null,
      claimedEd25519Key: null,
      forwardingCurve25519KeyChain: [],
    })
  expect(roomMessages(y.room).map((e) => e.eventId)).toEqual(['$one', '$two'])
  y.events.push(
    new MatrixEvent({
      event_id: '$redact',
      type: 'm.room.redaction',
      room_id: chat,
      redacts: '$one',
      content: {},
      origin_server_ts: 3,
    }),
  )
  expect(roomMessages(y.room).map((e) => e.eventId)).toEqual(['$two'])
  await saveHistoryCache(y.client, y.room)
  const z = fixture()
  await restoreHistoryCache(z.client, z.room)
  expect(cachedHistoryEvents(z.room).map((e) => e.getId())).toEqual(['$two'])
})
it('bounds each window and prevents logout cleanup from repopulating it', async () => {
  const x = fixture(Array.from({ length: 220 }, (_, i) => encrypted(`$${i}`, i)))
  await saveHistoryCache(x.client, x.room)
  const y = fixture()
  expect(await restoreHistoryCache(y.client, y.room)).toBe(200)
  forgetHistoryCache(x.client)
  await clearHistoryCache()
  await saveHistoryCache(x.client, x.room)
  expect(await restoreHistoryCache(fixture().client, fixture().room)).toBe(0)
})
it('does not store clear message bodies anywhere in IndexedDB', async () => {
  const x = fixture([encrypted('$one', 1)])
  await saveHistoryCache(x.client, x.room)
  const rows = await new Promise<unknown[]>((resolve, reject) => {
    const open = indexedDB.open(HISTORY_CACHE_DB)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const get = db.transaction('windows').objectStore('windows').getAll()
      get.onsuccess = () => {
        resolve(get.result)
        db.close()
      }
      get.onerror = () => {
        reject(get.error)
        db.close()
      }
    }
  })
  expect(JSON.stringify(rows)).not.toContain('PRIVATE BODY')
})

it('renders the cached window before any history request, then catches up to its anchor', async () => {
  const x = fixture([encrypted('$one', 1)])
  await saveHistoryCache(x.client, x.room)
  const y = fixture()
  await restoreHistoryCache(y.client, y.room)
  const { loadOlderMessages, catchUpHistory } = await import('../src/timeline.js')
  let requests = 0
  y.client.decryptEventIfNeeded = async (event) => {
    event['setClearData']({
      clearEvent: { type: 'm.room.message', content: { msgtype: 'm.text', body: 'cached reply' } },
      senderCurve25519Key: null,
      claimedEd25519Key: null,
      forwardingCurve25519KeyChain: [],
    })
  }
  y.client.scrollback = async () => {
    requests++
    y.events.push(encrypted('$one', 1), encrypted('$new', 2))
    return y.room
  }
  await loadOlderMessages(y.client, y.room, { initial: true })
  expect(requests).toBe(0)
  expect(roomMessages(y.room).map((e) => e.eventId)).toEqual(['$one'])
  await catchUpHistory(y.client, y.room, () => false)
  expect(requests).toBe(1)
  expect(roomMessages(y.room).map((e) => e.eventId)).toEqual(['$one', '$new'])
})

it('upgrades legacy windows and evicts the oldest by key without copying other ciphertext', async () => {
  const legacy = fixture([encrypted('$one', 1)])
  await new Promise<void>((resolve, reject) => {
    const open = indexedDB.open(HISTORY_CACHE_DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore('windows', { keyPath: 'key' })
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('windows', 'readwrite')
      tx.objectStore('windows').put({
        key: JSON.stringify(['https://test', '@owner:test', 'device', chat]),
        at: 1,
        events: historyCiphertext(legacy.room),
      })
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => reject(tx.error)
    }
  })
  const loaded = fixture()
  expect(await restoreHistoryCache(loaded.client, loaded.room)).toBe(1)
  const readAll = vi.spyOn(IDBObjectStore.prototype, 'getAll')
  try {
    for (let i = 0; i < 32; i++) {
      const x = fixture([encrypted('$' + i, i)], '@member' + i + ':test')
      await saveHistoryCache(x.client, x.room)
    }
    expect(readAll).not.toHaveBeenCalled()
    const evicted = fixture()
    expect(await restoreHistoryCache(evicted.client, evicted.room)).toBe(0)
    const newest = fixture([], '@member31:test')
    expect(await restoreHistoryCache(newest.client, newest.room)).toBe(1)
  } finally {
    readAll.mockRestore()
  }
})

it('excludes old Hermes ciphertext before mapping and prunes it on the next save', async () => {
  const x = fixture([encrypted('$old', 1), encrypted('$new', Date.now())])
  await saveHistoryCache(x.client, x.room)
  const y = fixture()
  const state = {
    hasEncryptionStateEvent: () => true,
    currentState: {
      getStateEvents: () => ({
        getContent: () => ({ version: 1, owner: '@owner:test', profile: 'local' }),
      }),
    },
  }
  Object.assign(y.room, state)
  Object.assign(x.room, state)
  expect(historyCiphertext(x.room).map((event) => event.event_id)).toEqual(['$new'])
  const mapper = vi.spyOn(y.client, 'getEventMapper')
  expect(await restoreHistoryCache(y.client, y.room)).toBe(1)
  expect(mapper).toHaveBeenCalledOnce()
  expect(cachedHistoryEvents(y.room)[0]?.getId()).toBe('$new')
  await saveHistoryCache(y.client, y.room)
  const z = fixture()
  expect(await restoreHistoryCache(z.client, z.room)).toBe(1)
})
