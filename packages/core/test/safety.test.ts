/**
 * Block and ban. Requires the local homeserver.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { EventType } from 'matrix-js-sdk'
import {
  HeardClient,
  banFromGroup,
  bannedFromGroup,
  blockUser,
  ensurePublicProfileRoom,
  blockedUsers,
  blockedByNotices,
  isBlockedBy,
  createGroup,
  groupLinkAlias,
  isBlocked,
  isProfileRoomOf,
  joinGroupByLink,
  leaveGroup,
  profileAliasFor,
  roomMessages,
  setGroupJoinMode,
  unbanFromGroup,
  unblockUser,
} from '../src/index.js'

const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'

async function homeserverUp(): Promise<boolean> {
  try {
    return (await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok
  } catch {
    return false
  }
}

const opts = {
  homeserverUrl: HOMESERVER_URL,
  cryptoStore: 'memory' as const,
  logLevel: 'silent' as const,
}

describe.skipIf(!(await homeserverUp()))('block and ban', () => {
  const alice = new HeardClient(opts)
  const bob = new HeardClient(opts)
  let groupId = ''

  beforeAll(async () => {
    await Promise.all([
      alice.login({ username: 'alice', password: PASSWORD }),
      bob.login({ username: 'bob', password: PASSWORD }),
    ])
    // Seed accounts are reused across integration suites; connection consent is durable.
    for (const client of [alice, bob]) {
      await client.matrix.setAccountData('au.heard.connection_requests', { users: [] })
      await client.matrix.setAccountData('au.heard.disconnected_users', { users: [] })
    }
  })

  afterAll(async () => {
    await unblockUser(alice.matrix, bob.userId).catch(() => undefined)
    for (const room of alice.matrix.getRooms().filter((r) => isProfileRoomOf(r, alice.userId))) {
      await alice.matrix.unban(room.roomId, bob.userId).catch(() => undefined)
      for (const c of [bob, alice]) {
        await c.matrix
          .leave(room.roomId)
          .then(() => c.matrix.forget(room.roomId))
          .catch(() => undefined)
      }
    }
    await alice.matrix.deleteAlias(profileAliasFor(alice.userId)).catch(() => undefined)
    await alice.matrix.setAccountData('au.heard.profile_room', {}).catch(() => undefined)
    if (groupId) {
      await alice.matrix.unban(groupId, bob.userId).catch(() => undefined)
      for (const c of [bob, alice]) await leaveGroup(c.matrix, groupId).catch(() => undefined)
    }
    for (const c of [alice, bob])
      await c.matrix.setAccountData(EventType.Direct, {}).catch(() => undefined)
    await Promise.all([alice.logout(), bob.logout()])
  })

  it('blocking silences a person, ends the conversation and puts them out of the profile', async () => {
    const profile = await alice.ensureProfileRoom('Alice')
    await bob.requestConnection(alice.userId)
    await waitFor(async () => alice.connectionRequests().some((r) => r.userId === bob.userId))
    await alice.acceptConnection(bob.userId)
    await waitFor(
      async () =>
        (await bob.acceptPendingProfileInvites()).length > 0 ||
        bob.relationTo(alice.userId) === 'connected',
    )
    await alice.waitForMember(profile, bob.userId)

    const invited = alice.waitForInvite()
    const dm = await bob.ensureDm(alice.userId)
    expect(await invited).toBe(dm)
    await alice.acceptDm(dm)
    await bob.waitForMember(dm, alice.userId)

    const publicRoom = await ensurePublicProfileRoom(alice.matrix, 'Alice')
    await bob.matrix.joinRoom(publicRoom)
    await blockUser(alice.matrix, bob.userId)
    for (const [type, content] of [
      [
        'm.reaction',
        { 'm.relates_to': { rel_type: 'm.annotation', event_id: '$post', key: '❤️' } },
      ],
      ['m.room.message', { msgtype: 'm.text', body: 'Blocked comment' }],
    ] as const) {
      const response = await fetch(
        `${HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(publicRoom)}/send/${type}/${Date.now()}`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${bob.matrix.getAccessToken()}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(content),
        },
      )
      expect(response.status).toBe(403)
    }
    const rejoin = await fetch(
      `${HOMESERVER_URL}/_matrix/client/v3/join/${encodeURIComponent(publicRoom)}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${bob.matrix.getAccessToken()}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
    )
    expect(rejoin.status).toBe(403)
    expect(blockedUsers(alice.matrix)).toContain(bob.userId)
    expect(isBlocked(alice.matrix, bob.userId)).toBe(true)
    await waitFor(
      async () => alice.matrix.getRoom(profile)?.getMember(bob.userId)?.membership === 'ban',
    )
    await waitFor(async () => alice.matrix.getRoom(dm)?.getMyMembership() !== 'join')

    // A new conversation from bob is dropped on alice's side: nothing arrives.
    const dm2 = await bob.ensureDm(alice.userId)
    await bob.sendText(dm2, 'still there?').catch(() => undefined)
    await new Promise((r) => setTimeout(r, 2000))
    const seen = alice.matrix.getRoom(dm2)
    expect(seen === null || roomMessages(seen).length === 0).toBe(true)

    // Bob's own client can tell he is blocked, for the profile card and the feed notice.
    await waitFor(async () => isBlockedBy(bob.matrix, alice.userId))
    await waitFor(async () =>
      blockedByNotices(bob.matrix).some((notice) => notice.userId === alice.userId),
    )
    expect(await isBlockedBy(alice.matrix, bob.userId)).toBe(false)
    expect(blockedByNotices(alice.matrix)).toEqual([])

    await unblockUser(alice.matrix, bob.userId)
    expect(isBlocked(alice.matrix, bob.userId)).toBe(false)
    await waitFor(async () => !(await isBlockedBy(bob.matrix, alice.userId)))
  }, 60_000)

  it('a banned member cannot come back through the link', async () => {
    groupId = await createGroup(alice.matrix, 'Ban test')
    await setGroupJoinMode(alice.matrix, groupId, 'open')
    const room = alice.matrix.getRoom(groupId)!
    await waitFor(async () => groupLinkAlias(room) !== null)
    const link = groupLinkAlias(room)!
    expect(await joinGroupByLink(bob.matrix, link)).toMatchObject({ status: 'joined' })
    await alice.waitForMember(groupId, bob.userId)

    await banFromGroup(alice.matrix, groupId, bob.userId, 'rude')
    await waitFor(async () => room.getMember(bob.userId)?.membership === 'ban')
    expect(bannedFromGroup(alice.matrix, groupId).map((b) => b.userId)).toEqual([bob.userId])
    await waitFor(async () => bob.matrix.getRoom(groupId)?.getMyMembership() !== 'join')
    // The server refuses the rejoin and the knock; the link reports it as refused for bob.
    expect(await joinGroupByLink(bob.matrix, link)).toEqual({ status: 'refused', roomId: groupId })

    await unbanFromGroup(alice.matrix, groupId, bob.userId)
    await waitFor(async () => room.getMember(bob.userId)?.membership !== 'ban')
    expect(await joinGroupByLink(bob.matrix, link)).toMatchObject({ status: 'joined' })
  }, 60_000)
})

async function waitFor<T>(
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('waitFor: timed out')
    await new Promise((r) => setTimeout(r, 200))
  }
}
