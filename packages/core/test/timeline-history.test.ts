import { describe, expect, it, vi } from 'vitest'
import { MatrixEvent, type MatrixClient, type Room } from 'matrix-js-sdk'
import { loadOlder, loadOlderMessages, roomMessages } from '../src/timeline.js'

function fixture(pages: MatrixEvent[][], initial: MatrixEvent[] = []) {
  const events = [...initial]
  const room = {
    roomId: '!history:test',
    oldState: { paginationToken: null as string | null },
    getLiveTimeline: () => ({ getEvents: () => events }),
    getPendingEvents: () => [],
    addEventsToTimeline: (older: MatrixEvent[]) => events.unshift(...older),
  } as unknown as Room
  let page = 0
  const next = () => {
    const chunk = pages[page++] ?? []
    return { chunk, end: page < pages.length ? String(page) : undefined }
  }
  const client = {
    createMessagesRequest: vi.fn(async () => next()),
    getEventMapper: () => (event: MatrixEvent) => event,
    scrollback: vi.fn(async () => {
      const res = next()
      events.unshift(...res.chunk)
      room.oldState.paginationToken = res.end ?? null
    }),
    decryptEventIfNeeded: vi.fn(async () => {}),
  } as unknown as MatrixClient
  return { client, room }
}
let serial = 0
function event(message = false) {
  return new MatrixEvent({
    event_id: '$' + serial++,
    room_id: '!history:test',
    sender: '@elon:test',
    type: message ? 'm.room.message' : 'au.heard.management.progress',
    content: message ? { msgtype: 'm.text', body: 'Earlier message' } : { phase: 'working' },
    origin_server_ts: serial,
  })
}
describe('chat history pagination', () => {
  it('continues past progress-only pages to recover actual messages', async () => {
    const x = fixture([
      Array.from({ length: 50 }, () => event()),
      Array.from({ length: 50 }, () => event()),
      [event(true)],
    ])
    const result = await loadOlderMessages(x.client, x.room)
    expect(roomMessages(x.room)).toHaveLength(1)
    expect(x.client.scrollback).toHaveBeenCalledTimes(2)
    expect(result.hasMore).toBe(false)
  })
  it('restores a token even when the cached room has more than 50 hidden events', async () => {
    const x = fixture(
      [[event(true)]],
      Array.from({ length: 60 }, () => event()),
    )
    await loadOlderMessages(x.client, x.room)
    expect(x.client.createMessagesRequest).toHaveBeenCalledOnce()
    expect(roomMessages(x.room)).toHaveLength(1)
    await loadOlderMessages(x.client, x.room)
    expect(x.client.createMessagesRequest).toHaveBeenCalledOnce()
  })
  it('bounds empty-page scanning and leaves further history available', async () => {
    const x = fixture(Array.from({ length: 8 }, () => [event()]))
    expect((await loadOlderMessages(x.client, x.room, { maxPages: 5 })).hasMore).toBe(true)
    expect(x.client.scrollback).toHaveBeenCalledTimes(4)
  })
  it('propagates failure so callers can offer retry', async () => {
    const x = fixture([[event(true)]])
    vi.mocked(x.client.createMessagesRequest).mockRejectedValueOnce(new Error('offline'))
    await expect(loadOlderMessages(x.client, x.room)).rejects.toThrow('offline')
    await loadOlderMessages(x.client, x.room)
    expect(roomMessages(x.room)).toHaveLength(1)
  })
  it('stops paging when the conversation is left', async () => {
    const x = fixture([[event()], [event(true)]])
    await loadOlderMessages(x.client, x.room, { cancelled: () => true })
    expect(x.client.createMessagesRequest).not.toHaveBeenCalled()
  })
  it('waits for decryption before deciding another page is needed', async () => {
    const encrypted = event(true)
    const type = vi.spyOn(encrypted, 'getType').mockReturnValue('m.room.encrypted')
    vi.spyOn(encrypted, 'isEncrypted').mockReturnValue(true)
    const x = fixture([[encrypted], [event(true)]])
    vi.mocked(x.client.decryptEventIfNeeded).mockImplementation(async () => {
      await Promise.resolve()
      type.mockReturnValue('m.room.message')
    })
    const result = await loadOlderMessages(x.client, x.room, { count: 1 })
    expect(roomMessages(x.room)).toHaveLength(1)
    expect(result.hasMore).toBe(true)
    expect(x.client.scrollback).not.toHaveBeenCalled()
  })
})

it('finds messages beyond five pages of Hermes progress events on normal load', async () => {
  const x = fixture([
    ...Array.from({ length: 8 }, () => Array.from({ length: 50 }, () => event())),
    [event(true)],
  ])
  const result = await loadOlderMessages(x.client, x.room)
  expect(roomMessages(x.room)).toHaveLength(1)
  expect(result.hasMore).toBe(false)
})

it('stops when pagination repeats a token rather than showing a false end of history', async () => {
  const x = fixture([[event()], [event()], [event(true)]])
  vi.mocked(x.client.scrollback).mockResolvedValue(x.room)
  await expect(loadOlderMessages(x.client, x.room)).rejects.toThrow('did not advance')
  expect(x.client.scrollback).toHaveBeenCalledTimes(1)
})
it('cancels a long hidden-event scan after the current request', async () => {
  const x = fixture(Array.from({ length: 10 }, () => [event()]))
  let cancelled = false
  const original = x.client.scrollback
  vi.mocked(x.client.scrollback).mockImplementationOnce(async () => {
    cancelled = true
    x.room.oldState.paginationToken = 'next'
    return x.room
  })
  await loadOlderMessages(x.client, x.room, { cancelled: () => cancelled })
  expect(original).toHaveBeenCalledTimes(1)
})

it('continues when the SDK adds cached events without changing its server token', async () => {
  const x = fixture([[event()], [event(true)]])
  const next = x.client.scrollback
  vi.mocked(x.client.scrollback).mockImplementationOnce(async () => {
    x.room.getLiveTimeline().getEvents().unshift(event())
    return x.room
  })
  await loadOlderMessages(x.client, x.room)
  expect(roomMessages(x.room)).toHaveLength(1)
  expect(next).toHaveBeenCalledTimes(2)
})

it('opens from cached visible messages without requesting older history', async () => {
  const x = fixture([[event(true)]], [event(true)])
  const result = await loadOlderMessages(x.client, x.room, { initial: true })
  expect(x.client.createMessagesRequest).not.toHaveBeenCalled()
  expect(result.hasMore).toBe(true)
  await loadOlderMessages(x.client, x.room)
  expect(x.client.createMessagesRequest).toHaveBeenCalledOnce()
})

it('decrypts cached messages locally before deciding whether to fetch history', async () => {
  const encrypted = event(true)
  const type = vi.spyOn(encrypted, 'getType').mockReturnValue('m.room.encrypted')
  vi.spyOn(encrypted, 'isEncrypted').mockReturnValue(true)
  const x = fixture([], [encrypted])
  vi.mocked(x.client.decryptEventIfNeeded).mockImplementation(async () => {
    type.mockReturnValue('m.room.message')
  })
  await loadOlderMessages(x.client, x.room, { initial: true })
  expect(roomMessages(x.room)).toHaveLength(1)
  expect(x.client.createMessagesRequest).not.toHaveBeenCalled()
})

it('stops the initial scan at the first message while leaving older pages available', async () => {
  const x = fixture([[event()], [event(true)], [event(true)]])
  const result = await loadOlderMessages(x.client, x.room, { initial: true })
  expect(roomMessages(x.room)).toHaveLength(1)
  expect(result.hasMore).toBe(true)
  expect(x.client.scrollback).toHaveBeenCalledTimes(1)
})

it('does not wait on unrelated encrypted events when cached messages are readable', async () => {
  const blocked = event()
  vi.spyOn(blocked, 'isEncrypted').mockReturnValue(true)
  const x = fixture([], [blocked, event(true)])
  vi.mocked(x.client.decryptEventIfNeeded).mockImplementation(() => new Promise(() => {}))
  await loadOlderMessages(x.client, x.room, { initial: true })
  expect(x.client.decryptEventIfNeeded).not.toHaveBeenCalled()
  expect(x.client.createMessagesRequest).not.toHaveBeenCalled()
})

it('finishes initial loading as soon as a message decrypts even if another event stalls', async () => {
  const blocked = event()
  const message = event(true)
  vi.spyOn(blocked, 'isEncrypted').mockReturnValue(true)
  vi.spyOn(message, 'isEncrypted').mockReturnValue(true)
  const type = vi.spyOn(message, 'getType').mockReturnValue('m.room.encrypted')
  const x = fixture([], [blocked, message])
  vi.mocked(x.client.decryptEventIfNeeded).mockImplementation(async (candidate) => {
    if (candidate === blocked) await new Promise(() => {})
    else type.mockReturnValue('m.room.message')
  })
  await loadOlderMessages(x.client, x.room, { initial: true })
  expect(roomMessages(x.room)).toHaveLength(1)
  expect(x.client.createMessagesRequest).not.toHaveBeenCalled()
})

it('uses larger history batches for management rooms with encrypted status traffic', async () => {
  const x = fixture([[event(true)]])
  Object.assign(x.room, {
    currentState: { getStateEvents: () => ({ getContent: () => ({ version: 1 }) }) },
  })
  await loadOlderMessages(x.client, x.room, { initial: true })
  expect(x.client.createMessagesRequest).toHaveBeenCalledWith(
    x.room.roomId,
    null,
    500,
    expect.anything(),
  )
})

it('shares a history page request when background and manual loads overlap', async () => {
  const x = fixture([[event(true)]])
  await Promise.all([loadOlder(x.client, x.room), loadOlder(x.client, x.room)])
  expect(x.client.createMessagesRequest).toHaveBeenCalledTimes(1)
})

it('bounds the default hidden-event scan and lets the next click continue', async () => {
  const x = fixture([...Array.from({ length: 12 }, () => [event()]), [event(true)]])
  expect((await loadOlderMessages(x.client, x.room)).hasMore).toBe(true)
  expect(x.client.scrollback).toHaveBeenCalledTimes(9)
  expect((await loadOlderMessages(x.client, x.room)).hasMore).toBe(false)
  expect(roomMessages(x.room)).toHaveLength(1)
})

it('decrypts the rest of a restored window even when one message is already readable', async () => {
  const restored = event(true)
  vi.spyOn(restored, 'isEncrypted').mockReturnValue(true)
  const type = vi.spyOn(restored, 'getType').mockReturnValue('m.room.encrypted')
  const x = fixture([], [event(true), restored])
  vi.mocked(x.client.decryptEventIfNeeded).mockImplementation(async () => {
    type.mockReturnValue('m.room.message')
  })
  await loadOlderMessages(x.client, x.room, { initial: true })
  expect(roomMessages(x.room)).toHaveLength(2)
  expect(x.client.createMessagesRequest).not.toHaveBeenCalled()
})

it('starts with a small agent preview and expands only for hidden status history', async () => {
  const x = fixture([[event()], [event(true)]])
  Object.assign(x.room, {
    currentState: { getStateEvents: () => ({ getContent: () => ({ version: 1 }) }) },
  })
  await loadOlderMessages(x.client, x.room, { preview: true, initial: true })
  expect(x.client.createMessagesRequest).toHaveBeenCalledWith(
    x.room.roomId,
    null,
    50,
    expect.anything(),
  )
  expect(x.client.scrollback).toHaveBeenCalledWith(x.room, 500)
  expect(roomMessages(x.room)).toHaveLength(1)
})

function managementRoom(room: Room, meta: object = { profile: 'desktop' }) {
  Object.assign(room, {
    hasEncryptionStateEvent: () => true,
    currentState: {
      getStateEvents: () => ({ getContent: () => ({ version: 1, owner: '@owner:test', ...meta }) }),
    },
    getMembers: () =>
      ['@owner:test', '@bot:test'].map((userId) => ({ userId, membership: 'join' })),
  })
}

it('stops Hermes pagination at seven days even with an older Matrix cursor and skips stale decrypts', async () => {
  const old = event(true)
  vi.spyOn(old, 'getType').mockReturnValue('m.room.encrypted')
  vi.spyOn(old, 'isEncrypted').mockReturnValue(true)
  vi.spyOn(old, 'isDecryptionFailure').mockReturnValue(true)
  const current = event(true)
  vi.spyOn(current, 'getTs').mockReturnValue(Date.now())
  const x = fixture([[old, current], [event(true)]])
  managementRoom(x.room)
  expect(await loadOlderMessages(x.client, x.room)).toEqual({ hasMore: false, undecryptable: 0 })
  expect(x.client.createMessagesRequest).toHaveBeenCalledWith(x.room.roomId, null, 500, 'b')
  expect(x.room.oldState.paginationToken).toBe('1')
  expect(await loadOlderMessages(x.client, x.room, { initial: true })).toEqual({
    hasMore: false,
    undecryptable: 0,
  })
  expect(x.client.decryptEventIfNeeded).not.toHaveBeenCalled()
  expect(x.client.scrollback).not.toHaveBeenCalled()
  expect(roomMessages(x.room)).toHaveLength(1)
})

it('ignores old state events and keeps pending sends and the full export path', async () => {
  const state = event()
  vi.spyOn(state, 'isState').mockReturnValue(true)
  const pending = event(true)
  vi.spyOn(pending, 'getId').mockReturnValue('~pending')
  const x = fixture([[event(true)], [event(true)]], [state, pending])
  managementRoom(x.room)
  expect((await loadOlderMessages(x.client, x.room)).hasMore).toBe(false)
  expect(x.client.createMessagesRequest).toHaveBeenCalledOnce()
  expect(roomMessages(x.room, { mirror: false }).map((m) => m.eventId)).toEqual(['~pending'])
  expect(roomMessages(x.room, { fullHistory: true })).toHaveLength(2)
})

it('does not scan any older pages in a dormant Hermes chat', async () => {
  const x = fixture([[event(true)]], [event(true)])
  managementRoom(x.room)
  x.room.oldState.paginationToken = 'next'
  expect(await loadOlderMessages(x.client, x.room, { initial: true, preview: true })).toEqual({
    hasMore: false,
    undecryptable: 0,
  })
  expect(x.client.scrollback).not.toHaveBeenCalled()
  expect(roomMessages(x.room)).toEqual([])
})

it.each([{ harness: 'GrokBot', profile: 'local' }, {}])(
  'keeps other management histories intact %o',
  async (meta) => {
    const x = fixture([[event(true)]], [event(true)])
    managementRoom(x.room, meta)
    await loadOlderMessages(x.client, x.room)
    expect(roomMessages(x.room)).toHaveLength(2)
  },
)

it('checks for new messages when a restored Hermes timeline only contains old events', async () => {
  const fresh = event(true)
  vi.spyOn(fresh, 'getTs').mockReturnValue(Date.now())
  const x = fixture([[fresh]], [event(true)])
  managementRoom(x.room)
  await loadOlderMessages(x.client, x.room, { initial: true })
  expect(x.client.createMessagesRequest).toHaveBeenCalledOnce()
  expect(roomMessages(x.room).map((message) => message.eventId)).toEqual([fresh.getId()])
})

it('finds recent Hermes messages behind dense status traffic without extra pages', async () => {
  const recent = (message = false) => {
    const e = event(message)
    vi.spyOn(e, 'getTs').mockReturnValue(Date.now())
    return e
  }
  const x = fixture([
    ...Array.from({ length: 3 }, () => Array.from({ length: 500 }, () => recent())),
    [recent(true)],
    [event(true)],
  ])
  managementRoom(x.room)
  await loadOlderMessages(x.client, x.room, { initial: true })
  expect(roomMessages(x.room)).toHaveLength(1)
  expect(x.client.scrollback).toHaveBeenCalledTimes(3)
  expect(x.client.scrollback).toHaveBeenLastCalledWith(x.room, 500)
})
