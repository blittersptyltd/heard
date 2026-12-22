import { describe, expect, it, vi } from 'vitest'
import { EventType, type MatrixClient, type Room } from 'matrix-js-sdk'
import { acceptProfileHistory, shareJoinedProfileHistory } from '../src/history.js'

function fixture({
  membership = 'join',
  kind = 'profile',
  audience = 'connections',
  owner = '@charles:test',
  encrypted = true,
  ignored = false,
  visibility = 'shared',
  peerMembership = 'join',
} = {}) {
  const state = {
    [EventType.RoomHistoryVisibility]: { getContent: () => ({ history_visibility: visibility }) },
    [EventType.RoomCreate]: { getSender: () => owner },
    [EventType.RoomEncryption]: encrypted ? { getContent: () => ({}) } : null,
    'au.heard.group': { getContent: () => ({ kind, audience }) },
  }
  const peer = { membership: peerMembership, events: { member: {} } }
  const room = {
    getMember: () => peer,
    roomId: '!profile:test',
    getMyMembership: () => membership,
    currentState: { getStateEvents: (type: string) => state[type as keyof typeof state] },
  } as unknown as Room
  const share = vi.fn(async () => {})
  const accept = vi.fn(async () => true)
  const client = {
    getRoom: () => room,
    getUserId: () => '@brad:test',
    isUserIgnored: () => ignored,
    getCrypto: () => ({ maybeAcceptKeyBundle: accept, shareRoomHistoryWithUser: share }),
  } as unknown as MatrixClient
  return { client, room, accept, share, peer }
}

describe('profile history recovery', () => {
  it('retries the owner bundle for an existing joined connection without an invite event', async () => {
    const x = fixture()
    expect(await acceptProfileHistory(x.client, x.room.roomId)).toBe(true)
    expect(x.accept).toHaveBeenCalledWith(x.room.roomId, '@charles:test')
  })
  it.each(['invite', 'knock', 'leave', 'ban'])(
    'never imports before access is granted: %s',
    async (membership) => {
      const x = fixture({ membership })
      expect(await acceptProfileHistory(x.client, x.room.roomId)).toBe(false)
      expect(x.accept).not.toHaveBeenCalled()
    },
  )
  it.each([
    { kind: 'shared' },
    { audience: 'everyone' },
    { encrypted: false },
    { ignored: true },
    { owner: '@brad:test' },
  ])('does not recover unrelated, public, own or blocked profiles: %j', async (options) => {
    const x = fixture(options)
    expect(await acceptProfileHistory(x.client, x.room.roomId)).toBe(false)
    expect(x.accept).not.toHaveBeenCalled()
  })
  it('leaves trust and signature checks to the SDK and surfaces a failed import', async () => {
    const x = fixture()
    x.accept.mockRejectedValueOnce(new Error('untrusted bundle'))
    await expect(acceptProfileHistory(x.client, x.room.roomId)).rejects.toThrow('untrusted bundle')
    expect(await acceptProfileHistory(x.client, x.room.roomId)).toBe(true)
  })
  it('handles missing crypto support without claiming a successful recovery', async () => {
    const x = fixture()
    vi.spyOn(x.client, 'getCrypto').mockReturnValue(undefined)
    expect(await acceptProfileHistory(x.client, x.room.roomId)).toBe(false)
  })
})

it('shares once per join, retries failed shares and handles a later rejoin', async () => {
  const x = fixture({ owner: '@brad:test' })
  const share = () => shareJoinedProfileHistory(x.client, x.room.roomId, '@person:test')
  x.share.mockRejectedValueOnce(new Error('temporarily unavailable'))
  await share()
  await Promise.all([share(), share()])
  expect(x.share).toHaveBeenCalledTimes(2)
  x.peer.events.member = {}
  await share()
  expect(x.share).toHaveBeenCalledTimes(3)
})
it.each([
  { ignored: true },
  { peerMembership: 'invite' },
  { peerMembership: 'leave' },
  { membership: 'leave' },
  { owner: '@someone:test' },
  { visibility: 'joined' },
  { audience: 'everyone' },
  { encrypted: false },
])('guards shared profile history on reconciliation %j', async (options) => {
  const x = fixture({ owner: '@brad:test', ...options })
  await shareJoinedProfileHistory(x.client, x.room.roomId, '@person:test')
  expect(x.share).not.toHaveBeenCalled()
})
