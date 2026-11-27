import { expect, it, vi } from 'vitest'
import { MatrixEventEvent } from 'matrix-js-sdk'
import { fixture, roomId } from './fixtures/hermes-chat.js'
import { watchRoom, watchRooms } from '../src/timeline.js'

it('shares decryption subscriptions and releases them when all consumers leave', () => {
  const client = fixture().heard.matrix
  client.getRooms = () => [client.getRoom(roomId)!]
  const event = client
    .getRoom(roomId)!
    .getLiveTimeline()
    .getEvents()
    .find((e) => e.isEncrypted())!
  const before = event.listenerCount(MatrixEventEvent.Decrypted)
  const callbacks = Array.from({ length: 12 }, () => vi.fn())
  const stops = callbacks.map((callback, i) =>
    i % 2 ? watchRoom(client, roomId, callback) : watchRooms(client, callback),
  )
  expect(event.listenerCount(MatrixEventEvent.Decrypted)).toBe(before + 1)
  event.emit(MatrixEventEvent.Decrypted, event)
  for (const callback of callbacks) expect(callback).toHaveBeenCalledOnce()
  stops.forEach((stop) => stop())
  expect(event.listenerCount(MatrixEventEvent.Decrypted)).toBe(before)
  event.emit(MatrixEventEvent.Decrypted, event)
  for (const callback of callbacks) expect(callback).toHaveBeenCalledOnce()
})
