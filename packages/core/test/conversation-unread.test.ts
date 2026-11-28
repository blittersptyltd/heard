import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { MatrixEvent, RoomEvent, type MatrixClient, type Room } from 'matrix-js-sdk'
import { markConversationRead, unreadConversationMessages } from '../src/conversation-unread.js'
import { markDmRead } from '../src/dm.js'
import { latestIncomingReceiptId, roomMessages, watchRooms } from '../src/timeline.js'

const cache = vi.hoisted(() => new WeakMap<object, MatrixEvent[]>())
vi.mock('../src/history-cache.js', async (original) => ({
  ...(await original<typeof import('../src/history-cache.js')>()),
  cachedHistoryEvents: (room: Room) => cache.get(room) ?? [],
}))
function message(id: string, ts: number, sender = '@other:test') {
  const event = new MatrixEvent({
    event_id: id,
    room_id: '!chat:test',
    sender,
    origin_server_ts: ts,
    type: 'm.room.encrypted',
    content: { algorithm: 'm.megolm.v1.aes-sha2', ciphertext: id },
  })
  event['setClearData']({
    clearEvent: { type: 'm.room.message', content: { msgtype: 'm.text', body: id } },
    senderCurve25519Key: null,
    claimedEd25519Key: null,
    forwardingCurve25519KeyChain: [],
  })
  return event
}
function fixture(events: MatrixEvent[], receipt?: { eventId: string; data?: { ts: number } }) {
  const room = Object.assign(new EventEmitter(), {
    roomId: '!chat:test',
    getMyMembership: () => 'join',
    currentState: { getStateEvents: () => ({ getContent: () => ({ kind: 'dm', version: 1 }) }) },
    getLiveTimeline: () => ({ getEvents: () => events }),
    getPendingEvents: () => [],
    getReadReceiptForUserId: () => receipt,
    compareEventOrdering: (a: string, b: string) => {
      const left = events.findIndex((e) => e.getId() === a),
        right = events.findIndex((e) => e.getId() === b)
      return left < 0 || right < 0 ? null : Math.sign(left - right)
    },
    findEventById: (id: string) => events.find((e) => e.getId() === id),
    setUnread: vi.fn(() => room.emit(RoomEvent.UnreadNotifications)),
  }) as unknown as Room
  const client = Object.assign(new EventEmitter(), {
    getUserId: () => '@me:test',
    getRoom: () => room,
    getRooms: () => [room],
    sendReadReceipt: vi.fn(async () => {}),
  }) as unknown as MatrixClient
  return { client, room, events }
}
describe('conversation unread state', () => {
  it('does not recount cached history before a live receipt, or own messages', () => {
    const x = fixture(
      [message('$read', 20), message('$new', 30), message('$own', 40, '@me:test')],
      { eventId: '$read' },
    )
    cache.set(x.room, [message('$old', 10)])
    expect(unreadConversationMessages(x.client, x.room)).toBe(1)
    cache.set(x.room, [message('$older', 5), message('$old', 10)])
    expect(unreadConversationMessages(x.client, x.room)).toBe(1)
  })
  it('uses a receipt in the display cache when SDK ordering cannot compare it', () => {
    const x = fixture([message('$new', 30)], { eventId: '$read' })
    cache.set(x.room, [message('$old', 10), message('$read', 20)])
    expect(unreadConversationMessages(x.client, x.room)).toBe(1)
  })
  it('does not treat unknown historical ordering as proof of unread messages', () => {
    const x = fixture([message('$old', 10), message('$new', 30)], {
      eventId: '$outside',
      data: { ts: 20 },
    })
    expect(unreadConversationMessages(x.client, x.room)).toBe(1)
    const unknown = fixture([message('$old', 10)], { eventId: '$outside' })
    expect(unreadConversationMessages(unknown.client, unknown.room)).toBe(0)
  })
  it('marks a decrypted cache-only DM read and immediately updates every inbox subscriber', async () => {
    const x = fixture([])
    cache.set(x.room, [message('$cached', 10)])
    const changed = vi.fn()
    const stop = watchRooms(x.client, changed)
    expect(unreadConversationMessages(x.client, x.room)).toBe(1)
    await markDmRead(x.client, x.room.roomId, '$cached')
    expect(unreadConversationMessages(x.client, x.room)).toBe(0)
    expect(changed).toHaveBeenCalled()
    stop()
    changed.mockClear()
    x.room.emit(RoomEvent.UnreadNotifications)
    expect(changed).not.toHaveBeenCalled()
  })
  it('deduplicates reads and preserves new arrivals while a read request is pending', async () => {
    const first = message('$first', 10),
      x = fixture([first])
    let finish!: () => void
    vi.mocked(x.client.sendReadReceipt).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }) as never,
    )
    const a = markConversationRead(x.client, x.room, first)
    const b = markConversationRead(x.client, x.room, first)
    expect(x.client.sendReadReceipt).toHaveBeenCalledTimes(1)
    x.events.push(message('$later', 20))
    finish()
    await Promise.all([a, b])
    expect(unreadConversationMessages(x.client, x.room)).toBe(1)
    expect(x.room.setUnread).toHaveBeenCalledWith('total', 1)
  })
  it('keeps unread messages after a failed read request', async () => {
    const first = message('$first', 10),
      x = fixture([first])
    vi.mocked(x.client.sendReadReceipt).mockRejectedValueOnce(new Error('offline'))
    await expect(markConversationRead(x.client, x.room, first)).rejects.toThrow('offline')
    expect(unreadConversationMessages(x.client, x.room)).toBe(1)
    await markConversationRead(x.client, x.room, first)
    expect(unreadConversationMessages(x.client, x.room)).toBe(0)
  })
})

it('reads the latest displayed Hermes carrier even when the transcript has a different order', async () => {
  const owner = '@me:test',
    bot = '@other:test'
  const snapshot = (id: string, ts: number, role: 'assistant' | 'user') => {
    const event = message(id, ts)
    event['setClearData']({
      clearEvent: {
        type: 'au.heard.hermes.mirror',
        content: {
          version: 1,
          commit: true,
          recent: true,
          session: 'summer',
          epoch: ts,
          startedAt: 1,
          total: 1,
          rows: [{ rowId: 'answer', role, timestamp: 5, text: 'Hello', sourceEventIds: [] }],
        },
      },
      senderCurve25519Key: null,
      claimedEd25519Key: null,
      forwardingCurve25519KeyChain: [],
    })
    return event
  }
  const x = fixture([message('$plain', 15), snapshot('$snapshot', 20, 'assistant')])
  Object.assign(x.room, {
    hasEncryptionStateEvent: () => true,
    getMembers: () => [owner, bot].map((userId) => ({ userId, membership: 'join' })),
    currentState: {
      getStateEvents: (type: string) => ({
        getContent: () =>
          type === 'au.heard.management' ? { version: 1, owner } : { kind: 'dm', version: 1 },
      }),
    },
  })
  const displayed = roomMessages(x.room)
  expect(displayed.at(-1)?.eventId).toBe('$plain')
  expect(latestIncomingReceiptId(displayed, owner)).toBe('$snapshot')
  expect(unreadConversationMessages(x.client, x.room)).toBe(2)
  await markDmRead(x.client, x.room.roomId, '$snapshot')
  expect(unreadConversationMessages(x.client, x.room)).toBe(0)
  x.events.push(snapshot('$refresh', 30, 'assistant'))
  expect(unreadConversationMessages(x.client, x.room)).toBe(0)
  x.events.push(snapshot('$user-only', 40, 'user'))
  await expect(markDmRead(x.client, x.room.roomId, '$user-only')).rejects.toThrow(
    'incoming message',
  )
})
