import { EventEmitter } from 'node:events'
import {
  RoomStateEvent,
  RoomEvent,
  MatrixEvent,
  MatrixEventEvent,
  type MatrixClient,
} from 'matrix-js-sdk'
import { describe, expect, it, vi } from 'vitest'
import {
  EMPTY_PROFILE_DETAILS,
  profileDetailsSchema,
  loadProfileDetails,
  watchProfileDetailsPointer,
  ProfileDetailsKeyMissingError,
} from '../src/profile-details.js'

describe('profileDetailsSchema', () => {
  it('has no animated avatar field', () => {
    expect(EMPTY_PROFILE_DETAILS).toEqual({ version: 1, bio: '', intro: null })
  })

  it('still reads older details that carried an animation, dropping it', () => {
    const older = {
      version: 1,
      bio: 'Hello',
      intro: null,
      animation: { url: 'mxc://example/old', info: { duration: 4000, mimetype: 'video/mp4' } },
    }
    expect(profileDetailsSchema.parse(older)).toEqual({ version: 1, bio: 'Hello', intro: null })
  })
})

function encryptedProfile(manager = '@owner:test') {
  const state = (type: string) => ({
    getSender: () => '@ai.elon:test',
    getContent: () => (type === 'au.heard.group' ? { kind: 'profile' } : { event_id: '$details' }),
  })
  const room = {
    currentState: { getStateEvents: state },
    getMyMembership: () => 'join',
    hasEncryptionStateEvent: () => true,
    getMember: () => ({
      events: { member: { getContent: () => ({ 'au.heard.agent': { owner: manager } }) } },
    }),
  }
  const event = { isDecryptionFailure: () => true }
  const emitter = new EventEmitter()
  const client = {
    on: emitter.on.bind(emitter),
    getRoom: () => room,
    getRooms: () => [room],
    getUserId: () => '@owner:test',
    getEventMapper: () => () => event,
    fetchRoomEvent: async () => ({}),
    decryptEventIfNeeded: async () => undefined,
    sendEvent: vi.fn(async () => ({ event_id: '$request' })),
  }
  return client
}
it('requests encrypted current-introduction recovery once rather than flooding the agent', async () => {
  const client = encryptedProfile()
  for (let i = 0; i < 3; i++)
    await expect(
      loadProfileDetails(client as unknown as MatrixClient, '!profile:test'),
    ).rejects.toBeInstanceOf(ProfileDetailsKeyMissingError)
  expect(client.sendEvent).toHaveBeenCalledExactlyOnceWith(
    '!profile:test',
    'au.heard.profile_details_request',
    { version: 1, event_id: '$details' },
  )
})
it('does not ask an agent managed by somebody else to recover an introduction', async () => {
  const client = encryptedProfile('@somebody:test')
  await expect(
    loadProfileDetails(client as unknown as MatrixClient, '!profile:test'),
  ).rejects.toBeInstanceOf(ProfileDetailsKeyMissingError)
  expect(client.sendEvent).not.toHaveBeenCalled()
})

it('refreshes on the current profile pointer, not unrelated state, and unsubscribes', () => {
  const client = new EventEmitter()
  const changed = vi.fn()
  const stop = watchProfileDetailsPointer(
    client as unknown as MatrixClient,
    '!profile:test',
    changed,
  )
  const emit = (room: string, type: string) =>
    client.emit(RoomStateEvent.Events, { getRoomId: () => room, getType: () => type })
  emit('!other:test', 'au.heard.profile_details_pointer')
  emit('!profile:test', 'm.room.name')
  expect(changed).not.toHaveBeenCalled()
  emit('!profile:test', 'au.heard.profile_details_pointer')
  expect(changed).toHaveBeenCalledTimes(1)
  stop()
  emit('!profile:test', 'au.heard.profile_details_pointer')
  expect(changed).toHaveBeenCalledTimes(1)
})

function readableProfile() {
  const emitter = new EventEmitter()
  let pointer = '$first'
  let failed = false
  let redacted = false
  const room = {
    roomId: '!profile:test',
    currentState: {
      getStateEvents: (type: string) =>
        new MatrixEvent({
          type,
          sender: '@owner:test',
          content: type === 'au.heard.group' ? { kind: 'profile' } : { event_id: pointer },
        }),
    },
    hasEncryptionStateEvent: () => false,
  }
  const fetchRoomEvent = vi.fn(async (_room: string, id: string) => ({
    type: 'au.heard.profile_details',
    sender: '@owner:test',
    event_id: id,
    content: redacted ? {} : { version: 1, bio: id, intro: null },
    ...(redacted ? { unsigned: { redacted_because: {} } } : {}),
  }))
  const client = Object.assign(emitter, {
    getRoom: () => room,
    getRooms: () => [],
    getUserId: () => '@reader:test',
    getEventMapper: () => (raw: ConstructorParameters<typeof MatrixEvent>[0]) => {
      const event = new MatrixEvent(raw)
      event.isDecryptionFailure = () => failed
      return event
    },
    fetchRoomEvent,
    decryptEventIfNeeded: vi.fn(async () => undefined),
  }) as unknown as MatrixClient
  return {
    client,
    emitter,
    room,
    fetchRoomEvent,
    setPointer: (value: string) => {
      pointer = value
    },
    fail: (value: boolean) => {
      failed = value
    },
    redact: () => {
      redacted = true
    },
  }
}
it('shares concurrent introduction reads and reuses a repeated open, isolated per client', async () => {
  const a = readableProfile()
  const read = () => loadProfileDetails(a.client, a.room.roomId)
  const values = await Promise.all([read(), read(), read()])
  expect(values.every((value) => value.bio === '$first')).toBe(true)
  await read()
  expect(a.fetchRoomEvent).toHaveBeenCalledTimes(1)
  expect(a.client.decryptEventIfNeeded).toHaveBeenCalledTimes(1)
  const b = readableProfile()
  await loadProfileDetails(b.client, b.room.roomId)
  expect(b.fetchRoomEvent).toHaveBeenCalledTimes(1)
  a.setPointer('$second')
  expect((await read()).bio).toBe('$second')
  expect(a.fetchRoomEvent).toHaveBeenCalledTimes(2)
})
it('does not retain missing keys and invalidates a redacted introduction', async () => {
  const a = readableProfile()
  a.fail(true)
  await expect(loadProfileDetails(a.client, a.room.roomId)).rejects.toBeInstanceOf(
    ProfileDetailsKeyMissingError,
  )
  a.fail(false)
  expect((await loadProfileDetails(a.client, a.room.roomId)).bio).toBe('$first')
  a.redact()
  a.emitter.emit(RoomEvent.Redaction, new MatrixEvent({ room_id: a.room.roomId }), a.room)
  expect(await loadProfileDetails(a.client, a.room.roomId)).toEqual(EMPTY_PROFILE_DETAILS)
  expect(a.fetchRoomEvent).toHaveBeenCalledTimes(3)
})
it('only refreshes for the introduction decryption/redaction and removes listeners', () => {
  const a = readableProfile()
  const changed = vi.fn()
  const stop = watchProfileDetailsPointer(a.client, a.room.roomId, changed)
  a.emitter.emit(
    MatrixEventEvent.Decrypted,
    new MatrixEvent({ room_id: a.room.roomId, event_id: '$chat' }),
  )
  a.emitter.emit(RoomEvent.Timeline, new MatrixEvent({ room_id: a.room.roomId, event_id: '$chat' }))
  expect(changed).not.toHaveBeenCalled()
  a.emitter.emit(
    MatrixEventEvent.Decrypted,
    new MatrixEvent({ room_id: a.room.roomId, event_id: '$first' }),
  )
  expect(changed).toHaveBeenCalledTimes(1)
  stop()
  a.emitter.emit(
    MatrixEventEvent.Decrypted,
    new MatrixEvent({ room_id: a.room.roomId, event_id: '$first' }),
  )
  expect(changed).toHaveBeenCalledTimes(1)
})
