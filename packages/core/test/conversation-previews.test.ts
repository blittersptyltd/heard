import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { ClientEvent, type MatrixClient } from 'matrix-js-sdk'
import { watchConversationPreviews } from '../src/conversation-previews.js'
import { loadOlderMessages } from '../src/timeline.js'
vi.mock('../src/dm.js', () => ({ dms: (client: { rooms: unknown[] }) => client.rooms }))
vi.mock('../src/group-chats.js', () => ({ groupChats: () => [] }))
vi.mock('../src/history-cache.js', () => ({ restoreHistoryCache: vi.fn(async () => 0) }))
vi.mock('../src/timeline.js', () => ({ loadOlderMessages: vi.fn() }))
it('warms unselected conversations two at a time, bounds history and stops queued work', async () => {
  const rooms = Array.from({ length: 5 }, (_, i) => ({
    roomId: String(i),
    getMyMembership: () => 'join',
  }))
  const client = Object.assign(new EventEmitter(), { rooms }) as unknown as MatrixClient
  const finishes: (() => void)[] = []
  vi.mocked(loadOlderMessages).mockImplementation(
    () =>
      new Promise((resolve) => finishes.push(() => resolve({ hasMore: true, undecryptable: 0 }))),
  )
  const stop = watchConversationPreviews(client)
  await vi.waitFor(() => expect(loadOlderMessages).toHaveBeenCalledTimes(2))
  expect(loadOlderMessages).toHaveBeenCalledWith(
    client,
    rooms[0],
    expect.objectContaining({ initial: true, maxPages: 4 }),
  )
  finishes[0]!()
  await vi.waitFor(() => expect(loadOlderMessages).toHaveBeenCalledTimes(3))
  client.emit(ClientEvent.Sync, 'SYNCING' as never, null)
  expect(loadOlderMessages).toHaveBeenCalledTimes(3)
  stop()
  finishes.forEach((finish) => finish())
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(loadOlderMessages).toHaveBeenCalledTimes(3)
  expect(vi.mocked(loadOlderMessages).mock.calls[2]![2]!.cancelled!()).toBe(true)
})
