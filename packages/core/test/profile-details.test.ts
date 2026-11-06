import { EventEmitter } from 'node:events'
import { RoomStateEvent, type MatrixClient } from 'matrix-js-sdk'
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
  const client = {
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
