import { describe, expect, it, vi } from 'vitest'
import { fixture as hermesFixture, roomId } from './fixtures/hermes-chat.js'
import { EventEmitter } from 'node:events'
import {
  MatrixEvent,
  MatrixEventEvent,
  RoomEvent,
  RoomStateEvent,
  type MatrixClient,
  type Room,
} from 'matrix-js-sdk'
import {
  conversationSummary,
  markConversationRead,
  unreadConversationMessages,
} from '../src/conversation-unread.js'
import { markDmRead, unreadDmRoomCount } from '../src/dm.js'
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
describe('watched conversation summaries', () => {
  it('shares preview and unread work across subscribers, invalidating only the changed room', () => {
    const x = fixture([message('$one', 1)])
    const other = fixture([message('$two', 2)])
    Object.assign(other.room, { roomId: '!second:test' })
    x.client.getRooms = () => [x.room, other.room]
    const stop = watchRooms(x.client, vi.fn())
    const stopSecond = watchRooms(x.client, vi.fn())
    const read = vi.spyOn(x.events[0]!, 'getContent')
    const first = conversationSummary(x.client, x.room)
    expect(first).toEqual({ last: { body: '$one', ts: 1, sender: '@other:test' }, unreadCount: 1 })
    read.mockClear()
    expect(unreadDmRoomCount(x.client, x.room)).toBe(1)
    const second = conversationSummary(x.client, other.room)
    stop()
    stop()
    x.client.emit(RoomEvent.LocalEchoUpdated, other.events[0]!, other.room)
    expect(conversationSummary(x.client, other.room)).not.toBe(second)
    expect(conversationSummary(x.client, x.room)).toBe(first)
    expect(read).not.toHaveBeenCalled()
    stopSecond()
    expect(conversationSummary(x.client, x.room)).not.toBe(first)
    expect(read).toHaveBeenCalled()
  })

  it('keeps live controls separate and drops the mirrored preview if the room stops being private', () => {
    const chat = hermesFixture()
    const client = chat.heard.matrix
    const room = client.getRoom(roomId)!
    // The fixture includes a plain message with a later timestamp than the synthetic mirror.
    room.getLiveTimeline().getEvents().length = 0
    client.getRooms = () => [room]
    const stop = watchRooms(client, vi.fn())
    const ordinary = conversationSummary(client, room)
    chat.working()
    expect(conversationSummary(client, room)).toBe(ordinary)
    chat.finish()
    expect(conversationSummary(client, room).last?.body).toBe(
      'The complete saved reply stays here.',
    )
    const joined = new MatrixEvent({
      room_id: roomId,
      type: 'm.room.member',
      state_key: '@third:test',
      sender: '@third:test',
      event_id: '$third',
      content: { membership: 'join' },
    })
    room.currentState.setStateEvents([joined])
    client.emit(RoomStateEvent.Members, joined, room.currentState, room.getMember('@third:test')!)
    expect(conversationSummary(client, room)).toEqual(ordinary)
    stop()
  })

  it('tracks local and synced receipt changes without reprocessing unrelated receipts', async () => {
    const receipt = { eventId: '$a', data: { ts: 1 } }
    const x = fixture([message('$a', 1), message('$b', 2), message('$c', 3)], receipt)
    const stop = watchRooms(x.client, vi.fn())
    const before = conversationSummary(x.client, x.room)
    expect(before.unreadCount).toBe(2)
    x.client.emit(RoomEvent.Receipt, x.events[0]!, x.room)
    expect(conversationSummary(x.client, x.room)).toBe(before)
    receipt.eventId = '$b'
    expect(conversationSummary(x.client, x.room).unreadCount).toBe(1)
    await markConversationRead(x.client, x.room, x.events[2]!)
    expect(conversationSummary(x.client, x.room).unreadCount).toBe(0)
    stop()
  })

  it('refreshes in-place decryptions, redactions, membership changes and same-size resets', () => {
    const event = message('$one', 1)
    const x = fixture([event])
    const stop = watchRooms(x.client, vi.fn())
    const summary = () => conversationSummary(x.client, x.room)
    expect(summary().last?.body).toBe('$one')
    event['setClearData']({
      clearEvent: { type: 'm.room.message', content: { msgtype: 'm.text', body: 'decrypted' } },
      senderCurve25519Key: null,
      claimedEd25519Key: null,
      forwardingCurve25519KeyChain: [],
    })
    event.emit(MatrixEventEvent.Decrypted, event)
    expect(summary().last?.body).toBe('decrypted')
    const redacted = vi.spyOn(event, 'isRedacted').mockReturnValue(true)
    x.client.emit(RoomEvent.Redaction, event, x.room)
    expect(summary()).toEqual({ last: undefined, unreadCount: 0 })
    redacted.mockRestore()
    x.client.emit(RoomEvent.RedactionCancelled, event, x.room)
    const restored = summary()
    expect(restored.last?.body).toBe('decrypted')
    x.client.emit(RoomStateEvent.Members, event, x.room.currentState, {} as never)
    expect(summary()).not.toBe(restored)
    x.events[0] = message('$new', 2)
    x.client.emit(RoomEvent.TimelineReset, x.room, {} as never, true)
    expect(summary().last?.body).toBe('$new')
    stop()
  })
})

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

it('expires a cached Hermes preview and unread count without another sync', () => {
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  const x = fixture([message('$one', now - 7 * 86400000)])
  Object.assign(x.room, {
    currentState: {
      getStateEvents: () => ({
        getContent: () => ({ version: 1, owner: '@me:test', profile: 'desktop' }),
      }),
    },
    hasEncryptionStateEvent: () => true,
    getMembers: () => [],
  })
  const stop = watchRooms(x.client, vi.fn())
  try {
    expect(conversationSummary(x.client, x.room).unreadCount).toBe(1)
    clock.mockReturnValue(now + 1)
    expect(conversationSummary(x.client, x.room)).toEqual({ last: undefined, unreadCount: 0 })
  } finally {
    clock.mockRestore()
    stop()
  }
})
