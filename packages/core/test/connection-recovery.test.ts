import { describe, expect, it, vi } from 'vitest'
import type { MatrixClient, Room } from 'matrix-js-sdk'
import {
  acceptConnection,
  acceptPendingProfileInvites,
  connectionProgress,
  connectionActivity,
  disconnectConnection,
  relationTo,
  requestConnection,
  retryConnectionSync,
} from '../src/connections.js'

const ME = '@alice:test',
  BOB = '@bob:test',
  CAROL = '@carol:test'
const REQUESTS = 'au.heard.connection_requests'
function fixture() {
  const data = new Map<string, { users?: string[]; accepted?: string[] }>()
  const rooms: Room[] = []
  const members = new Map<string, string>()
  const event = (content: object, sender: string) => ({
    getContent: () => content,
    getSender: () => sender,
    getTs: () => 1,
    getId: () => sender + ':' + JSON.stringify(content),
  })
  const member = (userId: string, membership: string) => ({
    userId,
    membership,
    rawDisplayName: userId,
    getMxcAvatarUrl: () => null,
    events: { member: event({ membership }, ME) },
  })
  const encryption = (type: string) =>
    type === 'm.room.encryption'
      ? event({ algorithm: 'm.megolm.v1.aes-sha2' }, ME)
      : type === 'm.room.history_visibility'
        ? event({ history_visibility: 'shared' }, ME)
        : null
  const own = {
    roomId: '!alice:test',
    getMyMembership: () => 'join',
    currentState: {
      getStateEvents: (type: string) =>
        type === 'au.heard.group'
          ? event({ kind: 'profile' }, ME)
          : type === 'm.room.create'
            ? event({}, ME)
            : encryption(type),
    },
    getJoinedMembers: () =>
      [...members].filter(([, m]) => m === 'join').map(([id, m]) => member(id, m)),
    getMembersWithMembership: (membership: string) =>
      [...members].filter(([, m]) => m === membership).map(([id, m]) => member(id, m)),
    getMember: (id: string) => (members.has(id) ? member(id, members.get(id)!) : null),
  } as unknown as Room
  rooms.push(own)
  function remote(userId = BOB, membership = 'knock', audience = 'connections') {
    let current = membership
    const room = {
      roomId: `!${userId}:feed`,
      getMyMembership: () => current,
      currentState: {
        getStateEvents: (type: string) =>
          type === 'au.heard.group'
            ? event({ kind: 'profile', audience }, userId)
            : type === 'm.room.create'
              ? event({}, userId)
              : encryption(type),
      },
      getMember: (id: string) => ({
        ...member(id, id === ME ? current : 'join'),
        events: { member: event({ membership: current }, userId) },
      }),
    } as unknown as Room
    rooms.push(room)
    return {
      room,
      set: (next: string) => {
        current = next
      },
    }
  }
  const matrix = {
    getUserId: () => ME,
    getRooms: () => rooms,
    getRoom: (id: string) => rooms.find((r) => r.roomId === id),
    getAccountData: (key: string) => (data.has(key) ? event(data.get(key)!, ME) : null),
    getAccountDataFromServer: vi.fn(async (key: string) => data.get(key)),
    setAccountData: vi.fn(
      async (key: string, content: { users?: string[]; accepted?: string[] }) => {
        data.set(key, content)
      },
    ),
    isUserIgnored: () => false,
    getCrypto: () => undefined,
    invite: vi.fn(async (_roomId: string, id: string) => {
      members.set(id, 'invite')
    }),
    joinRoom: vi.fn(async () => ({})),
    knockRoom: vi.fn(async () => ({})),
    getRoomIdForAlias: vi.fn(async (alias: string) => ({ room_id: `!${alias.slice(3)}:feed` })),
    leave: vi.fn(async () => ({})),
    forget: vi.fn(async () => ({})),
    kick: vi.fn(async (_rid: string, id: string) => {
      members.set(id, 'leave')
    }),
  } as unknown as MatrixClient
  return { matrix, rooms, members, data, remote, own }
}

describe('one-acceptance connection recovery', () => {
  it('keeps a pending connection visible when the public feed was followed first', async () => {
    const x = fixture()
    x.remote(BOB, 'join', 'everyone')
    expect(relationTo(x.matrix, BOB)).toBe('none')
    await requestConnection(x.matrix, BOB)
    // Account data arrives before stripped room state. It must survive a reload too.
    expect(relationTo({ ...x.matrix } as MatrixClient, BOB)).toBe('requested')
    expect(connectionProgress(x.matrix)[0]).toMatchObject({ userId: BOB, status: 'requested' })
    const privateFeed = x.remote(BOB, 'knock')
    expect(relationTo(x.matrix, BOB)).toBe('requested')
    privateFeed.set('invite')
    expect(relationTo(x.matrix, BOB)).toBe('invited')
    privateFeed.set('join')
    x.members.set(BOB, 'join')
    expect(relationTo(x.matrix, BOB)).toBe('connected')
  })

  it('persists approval before an invitation fails and retries it after restart', async () => {
    const x = fixture()
    x.members.set(BOB, 'knock')
    vi.mocked(x.matrix.invite).mockRejectedValueOnce(new Error('offline'))
    await acceptConnection(x.matrix, BOB)
    expect(x.data.get(REQUESTS)).toMatchObject({ users: [BOB], accepted: [BOB] })
    expect(connectionProgress(x.matrix)[0]).toMatchObject({
      status: 'connecting',
      failed: true,
      needsConfirmation: false,
    })
    // New client object = restarted runtime; persisted account data still carries approval.
    const resumed = { ...x.matrix } as MatrixClient
    await acceptPendingProfileInvites(resumed)
    expect(x.matrix.invite).toHaveBeenCalledTimes(2)
    expect(x.matrix.knockRoom).toHaveBeenCalledOnce()
  })
  it('never sends invitations when saving consent fails', async () => {
    const x = fixture()
    vi.mocked(x.matrix.setAccountData).mockRejectedValueOnce(new Error('offline'))
    await expect(acceptConnection(x.matrix, BOB)).rejects.toThrow('offline')
    expect(x.matrix.invite).not.toHaveBeenCalled()
  })
  it('keeps the intent until both sides have joined', async () => {
    const x = fixture()
    const theirs = x.remote(BOB, 'join')
    x.data.set(REQUESTS, { users: [BOB] })
    await acceptPendingProfileInvites(x.matrix)
    expect(x.matrix.invite).toHaveBeenCalledWith(x.own.roomId, BOB)
    expect(x.data.get(REQUESTS)?.users).toEqual([BOB])
    expect(relationTo(x.matrix, BOB)).toBe('connecting')
    expect(connectionActivity(x.matrix).find((p) => p.userId === BOB)?.kind).toBe('connecting')
    x.members.set(BOB, 'join')
    theirs.set('join')
    await acceptPendingProfileInvites(x.matrix)
    expect(x.data.get(REQUESTS)?.users).toEqual([])
    expect(relationTo(x.matrix, BOB)).toBe('connected')
    expect(connectionProgress(x.matrix)).toEqual([])
  })
  it('recovers shared profile history on mutual join after missing the membership event', async () => {
    const x = fixture()
    const theirs = x.remote(BOB, 'join')
    const share = vi.fn(async () => {})
    const accept = vi.fn(async () => true)
    vi.spyOn(x.matrix, 'getCrypto').mockReturnValue({
      shareRoomHistoryWithUser: share,
      maybeAcceptKeyBundle: accept,
    } as never)
    x.data.set(REQUESTS, { users: [BOB] })
    x.members.set(BOB, 'invite')
    await acceptPendingProfileInvites(x.matrix)
    expect(share).not.toHaveBeenCalled()
    expect(accept).not.toHaveBeenCalled()
    x.members.set(BOB, 'join')
    await acceptPendingProfileInvites(x.matrix)
    await acceptPendingProfileInvites(x.matrix)
    expect(share).toHaveBeenCalledExactlyOnceWith(x.own.roomId, BOB)
    expect(accept).toHaveBeenCalledExactlyOnceWith(theirs.room.roomId, BOB)
  })
  it('accepts the return knock automatically after one original request', async () => {
    const x = fixture()
    x.data.set(REQUESTS, { users: [BOB] })
    x.members.set(BOB, 'knock')
    x.remote(BOB, 'join')
    await acceptPendingProfileInvites(x.matrix)
    expect(x.matrix.invite).toHaveBeenCalledOnce()
    expect(x.members.get(BOB)).toBe('invite')
  })
  it('does not join an unsolicited invitation or share the recipient profile', async () => {
    const x = fixture()
    x.remote(BOB, 'invite')
    await acceptPendingProfileInvites(x.matrix)
    expect(x.matrix.joinRoom).not.toHaveBeenCalled()
    expect(x.matrix.invite).not.toHaveBeenCalled()
  })
  it('isolates failures and backs off while another connection completes', async () => {
    const x = fixture()
    x.data.set(REQUESTS, { users: [BOB, CAROL] })
    x.remote(BOB, 'invite')
    x.remote(CAROL, 'invite')
    vi.mocked(x.matrix.joinRoom).mockRejectedValueOnce(new Error('offline'))
    await acceptPendingProfileInvites(x.matrix)
    expect(x.matrix.joinRoom).toHaveBeenCalledTimes(2)
    expect(x.matrix.invite).toHaveBeenCalledWith(x.own.roomId, CAROL)
    await acceptPendingProfileInvites(x.matrix)
    expect(
      vi.mocked(x.matrix.joinRoom).mock.calls.filter(([id]) => id === `!${BOB}:feed`),
    ).toHaveLength(1)
    await retryConnectionSync(x.matrix)
    expect(
      vi.mocked(x.matrix.joinRoom).mock.calls.filter(([id]) => id === `!${BOB}:feed`),
    ).toHaveLength(2)
  })
  it.each(['leave', 'ban'])('never revives a revoked membership: %s', async (membership) => {
    const x = fixture()
    x.data.set(REQUESTS, { users: [BOB], accepted: [BOB] })
    x.remote(BOB, membership)
    await acceptPendingProfileInvites(x.matrix)
    expect(x.matrix.invite).not.toHaveBeenCalled()
    expect(x.matrix.knockRoom).not.toHaveBeenCalled()
  })
  it('never restores a locally disconnected or blocked connection', async () => {
    for (const blocked of [false, true]) {
      const x = fixture()
      x.data.set(REQUESTS, { users: [BOB], accepted: [BOB] })
      x.remote(BOB, 'invite')
      if (blocked) x.matrix.isUserIgnored = () => true
      else x.data.set('au.heard.disconnected_users', { users: [BOB] })
      await acceptPendingProfileInvites(x.matrix)
      expect(x.matrix.joinRoom).not.toHaveBeenCalled()
      expect(x.matrix.invite).not.toHaveBeenCalled()
    }
  })
  it('serializes concurrent requests so neither consent record is lost', async () => {
    const x = fixture()
    await Promise.all([requestConnection(x.matrix, BOB), requestConnection(x.matrix, CAROL)])
    expect(x.data.get(REQUESTS)?.users).toEqual([BOB, CAROL])
    expect(relationTo(x.matrix, BOB)).toBe('requested')
  })
  it('disconnect wins over an in-flight reconciliation', async () => {
    const x = fixture()
    x.data.set(REQUESTS, { users: [BOB] })
    x.remote(BOB, 'invite')
    await Promise.all([acceptPendingProfileInvites(x.matrix), disconnectConnection(x.matrix, BOB)])
    expect(x.data.get(REQUESTS)?.users).toEqual([])
    expect(x.data.get('au.heard.disconnected_users')?.users).toEqual([BOB])
    const count = vi.mocked(x.matrix.invite).mock.calls.length
    await retryConnectionSync(x.matrix)
    expect(x.matrix.invite).toHaveBeenCalledTimes(count)
  })
  it('does not call a one-way legacy connection connected or invent consent', async () => {
    const x = fixture()
    x.members.set(BOB, 'join')
    expect(relationTo(x.matrix, BOB)).toBe('connecting')
    expect(connectionProgress(x.matrix)[0]).toMatchObject({ needsConfirmation: true })
    await acceptPendingProfileInvites(x.matrix)
    expect(x.matrix.knockRoom).not.toHaveBeenCalled()
  })
  it('allows a fresh explicit request to reconnect after an earlier leave', async () => {
    const x = fixture()
    x.members.set(BOB, 'leave')
    x.remote(BOB, 'join')
    await requestConnection(x.matrix, BOB)
    await acceptPendingProfileInvites(x.matrix)
    expect(x.matrix.invite).toHaveBeenCalledWith(x.own.roomId, BOB)
  })
  it('does not invite twice while the first invitation is still syncing', async () => {
    const x = fixture()
    x.members.set(BOB, 'knock')
    x.remote(BOB, 'join')
    x.data.set(REQUESTS, { users: [BOB], accepted: [BOB] })
    vi.mocked(x.matrix.invite).mockResolvedValue({} as never)
    await acceptPendingProfileInvites(x.matrix)
    expect(x.matrix.invite).toHaveBeenCalledOnce()
  })
  it('does not clear consent before the joined room appears in sync', async () => {
    const x = fixture()
    x.members.set(BOB, 'join')
    x.remote(BOB, 'invite')
    x.data.set(REQUESTS, { users: [BOB] })
    await acceptPendingProfileInvites(x.matrix)
    expect(x.data.get(REQUESTS)?.users).toEqual([BOB])
  })
})
