import { expect, it, vi } from 'vitest'
import { MatrixEvent, MatrixEventEvent, RoomEvent } from 'matrix-js-sdk'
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

it('decrypts a live reply in the open room even when sync leaves it encrypted', async () => {
  const client = fixture().heard.matrix
  const room = client.getRoom(roomId)!
  const event = new MatrixEvent({
    room_id: roomId,
    event_id: '$new-reply',
    sender: '@ai.helper:example.test',
    type: 'm.room.encrypted',
    content: { algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'fixture' },
  })
  client.decryptEventIfNeeded = vi.fn(async (pending) => {
    await Promise.resolve()
    pending.emit(MatrixEventEvent.Decrypted, pending)
  })
  const refresh = vi.fn()
  const stop = watchRoom(client, roomId, refresh)
  client.emit(RoomEvent.Timeline, event, room, false, false, {
    liveEvent: true,
    timeline: room.getLiveTimeline(),
  })
  expect(client.decryptEventIfNeeded).toHaveBeenCalledWith(event)
  refresh.mockClear()
  await Promise.resolve()
  expect(refresh).toHaveBeenCalledOnce()
  stop()
})

it('releases displaced timeline events on limited sync without losing new key notifications', () => {
  const client = fixture().heard.matrix
  const room = client.getRoom(roomId)!
  client.getRooms = () => [room]
  const events = room.getLiveTimeline().getEvents()
  const old = events.find((e) => e.isEncrypted())!
  const before = old.listenerCount(MatrixEventEvent.Decrypted)
  const update = vi.fn()
  const stop = watchRoom(client, roomId, update)
  const stopAll = watchRooms(client, update)
  const next = new MatrixEvent({ type: 'm.room.encrypted', room_id: roomId, event_id: '$next' })
  events.splice(0, events.length, next)
  client.emit(RoomEvent.TimelineReset, room, room.getUnfilteredTimelineSet(), true)
  expect(old.listenerCount(MatrixEventEvent.Decrypted)).toBe(before)
  update.mockClear()
  next.emit(MatrixEventEvent.Decrypted, next)
  expect(update).toHaveBeenCalledTimes(2)
  stop()
  stopAll()
  expect(next.listenerCount(MatrixEventEvent.Decrypted)).toBe(0)
})
