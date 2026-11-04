import { describe, expect, it, vi } from 'vitest'
import { MatrixEvent, type MatrixClient, type Room } from 'matrix-js-sdk'
import { loadOlderMessages, roomMessages } from '../src/timeline.js'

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
    expect((await loadOlderMessages(x.client, x.room)).hasMore).toBe(true)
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
