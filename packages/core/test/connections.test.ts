/**
 * Connect and DM: bob opens alice's link (alias), knocks, alice accepts, bob joins,
 * bob starts an encrypted DM, alice reads it, and a second DM request reuses the room.
 * Requires `pnpm homeserver:up && pnpm homeserver:seed`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { EventType } from 'matrix-js-sdk'
import {
  HEARD_DM_RECEIVED_EVENT_TYPE,
  HeardClient,
  connectionActivity,
  isProfileRoomOf,
  profileAliasFor,
  unreadDmCount,
  unreadDmRoomCount,
  type HeardMessage,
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

describe.skipIf(!(await homeserverUp()))('connections and dm', () => {
  const alice = new HeardClient(opts)
  const bob = new HeardClient(opts)
  const cleanup: string[] = []

  beforeAll(async () => {
    await Promise.all([
      alice.login({ username: 'alice', password: PASSWORD }),
      bob.login({ username: 'bob', password: PASSWORD }),
    ])
  })

  afterAll(async () => {
    const rooms = new Set(cleanup)
    for (const room of alice.matrix.getRooms())
      if (isProfileRoomOf(room, alice.userId)) rooms.add(room.roomId)
    for (const roomId of rooms) {
      for (const c of [bob, alice]) {
        await c.matrix
          .leave(roomId)
          .then(() => c.matrix.forget(roomId))
          .catch(() => undefined)
      }
    }
    await alice.matrix.deleteAlias(profileAliasFor(alice.userId)).catch(() => undefined)
    await bob.matrix.deleteAlias(profileAliasFor(bob.userId)).catch(() => undefined)
    await bob.matrix.setAccountData('au.heard.profile_room', {}).catch(() => undefined)
    for (const c of [alice, bob])
      await c.matrix.setAccountData('au.heard.connection_requests', { users: [] })
    for (const c of [alice, bob])
      await c.matrix.setAccountData('au.heard.disconnected_users', { users: [] })
    await alice.matrix.setAccountData('au.heard.profile_room', {}).catch(() => undefined)
    await alice.matrix.setAccountData(EventType.Direct, {}).catch(() => undefined)
    await bob.matrix.setAccountData(EventType.Direct, {}).catch(() => undefined)
    await Promise.all([alice.logout(), bob.logout()])
  })

  it('bob connects through the alias, alice accepts, and they exchange an encrypted DM once', async () => {
    const profileRoom = await alice.ensureProfileRoom('Alice')
    const bobProfile = await bob.ensureProfileRoom('Bob')
    cleanup.push(bobProfile)
    expect(alice.relationTo(bob.userId)).toBe('none')

    // Anyone can resolve the alias; nobody is inside yet.
    const resolved = await bob.matrix.getRoomIdForAlias(profileAliasFor(alice.userId))
    expect(resolved.room_id).toBe(profileRoom)

    const knocked = await bob.requestConnection(alice.userId, 'hi')
    expect(knocked).toBe(profileRoom)
    await waitFor(async () => alice.connectionRequests().some((r) => r.userId === bob.userId))
    expect(alice.connectionRequests().find((r) => r.userId === bob.userId)?.reason).toBe('hi')
    await waitFor(async () => bob.relationTo(alice.userId) === 'requested')

    await alice.acceptConnection(bob.userId)
    await waitFor(async () => alice.pendingConnections().some((c) => c.userId === bob.userId))
    expect(alice.pendingConnections().find((c) => c.userId === bob.userId)?.status).toBe(
      'connecting',
    )
    expect(connectionActivity(alice.matrix).filter((entry) => entry.userId === bob.userId)).toEqual(
      [expect.objectContaining({ kind: 'connecting' })],
    )
    await waitFor(
      async () =>
        (await bob.acceptPendingProfileInvites()).length > 0 ||
        bob.relationTo(alice.userId) === 'connected',
    )
    await waitFor(async () => {
      await bob.acceptPendingProfileInvites()
      await alice.acceptPendingProfileInvites()
      return (
        bob.relationTo(alice.userId) === 'connected' && alice.relationTo(bob.userId) === 'connected'
      )
    })
    await waitFor(async () => alice.relationTo(bob.userId) === 'connected')
    expect(alice.connections().map((c) => c.userId)).toContain(bob.userId)
    expect(bob.connections().find((c) => c.userId === alice.userId)?.theirProfileRoomId).toBe(
      profileRoom,
    )

    await waitFor(async () => {
      await bob.acceptPendingProfileInvites()
      await alice.acceptPendingProfileInvites()
      return (
        alice.connections().find((c) => c.userId === bob.userId)?.theirProfileRoomId === bobProfile
      )
    })
    expect(alice.connections().find((c) => c.userId === bob.userId)?.inOurProfile).toBe(true)
    expect(connectionActivity(alice.matrix).filter((entry) => entry.userId === bob.userId)).toEqual(
      [expect.objectContaining({ kind: 'connected' })],
    )

    // DM
    const invited = alice.waitForInvite()
    const dmRoom = await bob.ensureDm(alice.userId)
    cleanup.push(dmRoom)
    expect(await invited).toBe(dmRoom)
    expect(await alice.acceptConnectedDmInvites()).toContain(dmRoom)
    await bob.waitForMember(dmRoom, alice.userId)
    const got = new Promise<HeardMessage>((resolve) => {
      const stop = alice.onMessage((m) => {
        if (m.roomId === dmRoom) {
          stop()
          resolve(m)
        }
      })
    })
    const secret = `dm ${Date.now()}`
    const eventId = await bob.sendText(dmRoom, secret)
    expect(bob.dmDeliveryStatus(dmRoom, eventId)).toBe('sent')
    let deliveryStatus = bob.dmDeliveryStatus(dmRoom, eventId)
    const stopDelivery = bob.onDmDeliveryStatus(dmRoom, eventId, (status) => {
      deliveryStatus = status
    })
    const message = await got
    expect(message.body).toBe(secret)
    expect(message.wasEncrypted).toBe(true)
    expect(unreadDmCount(alice.matrix)).toBe(1)
    expect(unreadDmRoomCount(alice.matrix, alice.matrix.getRoom(dmRoom)!)).toBe(1)

    await waitFor(async () => deliveryStatus === 'received')
    const receivedEvent = bob.matrix
      .getRoom(dmRoom)
      ?.getLiveTimeline()
      .getEvents()
      .find((event) => event.getType() === HEARD_DM_RECEIVED_EVENT_TYPE)
    expect(receivedEvent?.getWireType()).toBe(EventType.RoomMessageEncrypted)
    expect(await alice.acknowledgeDmReceived(dmRoom, message.eventId)).toBe(receivedEvent?.getId())
    expect(unreadDmCount(alice.matrix)).toBe(1)
    expect(unreadDmRoomCount(alice.matrix, alice.matrix.getRoom(dmRoom)!)).toBe(1)
    expect(
      bob.matrix
        .getRoom(dmRoom)
        ?.getLiveTimeline()
        .getEvents()
        .filter((event) => event.getType() === HEARD_DM_RECEIVED_EVENT_TYPE),
    ).toHaveLength(1)

    let typingUsers: string[] = []
    const stopTyping = bob.onDmTyping(dmRoom, (userIds) => {
      typingUsers = userIds
    })
    await alice.setDmTyping(dmRoom, true, 5_000)
    await waitFor(async () => typingUsers.includes(alice.userId))
    expect(bob.dmTypingUsers(dmRoom)).toContain(alice.userId)
    await alice.setDmTyping(dmRoom, false)
    await waitFor(async () => !bob.dmTypingUsers(dmRoom).includes(alice.userId))

    await alice.markDmRead(dmRoom, message.eventId)
    expect(unreadDmCount(alice.matrix)).toBe(0)
    expect(unreadDmRoomCount(alice.matrix, alice.matrix.getRoom(dmRoom)!)).toBe(0)
    await waitFor(async () => deliveryStatus === 'read')
    stopTyping()
    stopDelivery()

    // Reuse, from both sides.
    expect(await bob.ensureDm(alice.userId)).toBe(dmRoom)
    expect(await alice.ensureDm(bob.userId)).toBe(dmRoom)
    expect(alice.dms().map((r) => r.roomId)).toContain(dmRoom)
    expect(alice.dmPartner(alice.matrix.getRoom(dmRoom)!)).toBe(bob.userId)

    await alice.disconnectConnection(bob.userId)
    await waitFor(async () => alice.relationTo(bob.userId) === 'none')
    expect(alice.dms().map((room) => room.roomId)).not.toContain(dmRoom)

    // A late profile invitation from the old connection cannot silently restore it.
    await bob.matrix.invite(bobProfile, alice.userId)
    await waitFor(async () => alice.matrix.getRoom(bobProfile)?.getMyMembership() === 'invite')
    await alice.acceptPendingProfileInvites()
    await waitFor(async () => {
      const room = alice.matrix.getRoom(bobProfile)
      return !room || room.getMyMembership() === 'leave'
    })
    expect(alice.relationTo(bob.userId)).toBe('none')
  }, 60_000)

  it('an unsolicited profile invite never grants access to the recipient profile', async () => {
    const outsider = new HeardClient(opts)
    await outsider.login({ username: 'agent-1', password: PASSWORD })
    const own = await outsider.ensureProfileRoom('Outsider')
    try {
      const aliceProfile = await alice.ensureProfileRoom('Alice')
      await alice.matrix.invite(aliceProfile, outsider.userId)
      await waitFor(
        async () => outsider.matrix.getRoom(aliceProfile)?.getMyMembership() === 'invite',
      )
      await outsider.acceptPendingProfileInvites()
      expect(outsider.matrix.getRoom(aliceProfile)?.getMyMembership()).toBe('invite')
      expect(outsider.matrix.getRoom(own)?.getMember(alice.userId)?.membership).not.toBe('invite')
      expect(outsider.matrix.getRoom(own)?.getMember(alice.userId)?.membership).not.toBe('join')
      await outsider.matrix.leave(aliceProfile)
    } finally {
      await outsider.matrix.leave(own)
      await outsider.matrix.deleteAlias(profileAliasFor(outsider.userId))
      await outsider.matrix.setAccountData('au.heard.profile_room', {})
      await outsider.logout()
    }
  })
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
