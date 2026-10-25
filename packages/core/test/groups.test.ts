/**
 * Shared groups: create, join by link (approval), chat, roles, rotate link, leave.
 * Requires `pnpm homeserver:up && pnpm homeserver:seed`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  HeardClient,
  acceptGroupRequest,
  createGroup,
  createPost,
  roomPosts,
  comment,
  groupJoinMode,
  groupJoinRequests,
  groupLinkAlias,
  groupMembers,
  joinGroupByLink,
  leaveGroup,
  renameGroup,
  rotateGroupLink,
  setGroupJoinMode,
  setGroupRole,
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

describe.skipIf(!(await homeserverUp()))('shared groups', () => {
  const alice = new HeardClient(opts)
  const bob = new HeardClient(opts)
  const agent = new HeardClient(opts)
  let roomId: string

  beforeAll(async () => {
    await Promise.all([
      alice.login({ username: 'alice', password: PASSWORD }),
      bob.login({ username: 'bob', password: PASSWORD }),
      agent.login({ username: 'agent-1', password: PASSWORD }),
    ])
  })

  afterAll(async () => {
    for (const c of [bob, agent, alice]) {
      await c.matrix
        .leave(roomId)
        .then(() => c.matrix.forget(roomId))
        .catch(() => undefined)
    }
    await Promise.all([alice.logout(), bob.logout(), agent.logout()])
  })

  it('create, join by link with approval, chat, roles, rotate the link, leave', async () => {
    roomId = await createGroup(alice.matrix, 'Family')
    const room = alice.matrix.getRoom(roomId)!
    expect(room.hasEncryptionStateEvent()).toBe(true)
    expect(groupJoinMode(room)).toBe('approval')
    const link = groupLinkAlias(room)!
    expect(link).toMatch(/^#g\.[a-z0-9]{16}:localhost$/)
    expect(groupMembers(room)).toEqual([
      expect.objectContaining({ userId: alice.userId, role: 'admin' }),
    ])

    // bob follows the link: approval mode means a request.
    const invitedBob = bob.waitForInvite()
    expect(await joinGroupByLink(bob.matrix, link)).toEqual({ status: 'requested', roomId })
    await waitFor(async () => groupJoinRequests(room).some((r) => r.userId === bob.userId))
    await acceptGroupRequest(alice.matrix, roomId, bob.userId)
    expect(await invitedBob).toBe(roomId)
    expect(await joinGroupByLink(bob.matrix, link)).toEqual({ status: 'joined', roomId })
    await alice.waitForMember(roomId, bob.userId)
    await bob.waitForMember(roomId, bob.userId)
    expect(groupMembers(room).find((m) => m.userId === bob.userId)?.role).toBe('member')

    // bob chats, alice reads it decrypted.
    const got = new Promise<HeardMessage>((resolve) => {
      const stop = alice.onMessage((m) => {
        if (m.roomId === roomId && m.sender === bob.userId) {
          stop()
          resolve(m)
        }
      })
    })
    await bob.sendText(roomId, 'hello family')
    expect((await got).wasEncrypted).toBe(true)

    // Existing chat survives as cards; ordinary members can publish encrypted posts.
    expect(roomPosts(room)).toContainEqual(
      expect.objectContaining({ body: 'hello family', legacyMessage: true }),
    )
    const posted = await createPost(bob.matrix, roomId, 'A shared group post')
    await waitFor(async () => roomPosts(room).find((p) => p.eventId === posted))
    expect(roomPosts(room).find((p) => p.eventId === posted)).toMatchObject({
      author: bob.userId,
      wasEncrypted: true,
    })
    await comment(bob.matrix, roomId, posted, 'A reply, not another card')
    await waitFor(async () =>
      room
        .getLiveTimeline()
        .getEvents()
        .some((e) => e.getContent().body === 'A reply, not another card'),
    )
    expect(roomPosts(room).some((p) => p.body === 'A reply, not another card')).toBe(false)

    // Roles and rename. A member cannot rename; an admin can.
    await expect(renameGroup(bob.matrix, roomId, 'Nope')).rejects.toMatchObject({ httpStatus: 403 })
    await setGroupRole(alice.matrix, roomId, bob.userId, 'admin')
    await waitFor(
      async () => groupMembers(room).find((m) => m.userId === bob.userId)?.role === 'admin',
    )
    await renameGroup(bob.matrix, roomId, 'Downs')
    await waitFor(async () => room.name === 'Downs')

    // Open mode: agent joins straight away by link. Then rotate: the old link is dead.
    await setGroupJoinMode(alice.matrix, roomId, 'open')
    await waitFor(async () => groupJoinMode(room) === 'open')
    const oldLink = groupLinkAlias(room)!
    const newLink = await rotateGroupLink(alice.matrix, roomId)
    expect(newLink).not.toBe(oldLink)
    expect(await joinGroupByLink(agent.matrix, oldLink)).toEqual({ status: 'invalid' })
    expect(await joinGroupByLink(agent.matrix, newLink)).toEqual({ status: 'joined', roomId })
    await alice.waitForMember(roomId, agent.userId)

    // bob leaves: the server refuses him the room's later history.
    await leaveGroup(bob.matrix, roomId)
    await waitFor(async () => room.getMember(bob.userId)?.membership === 'leave')
    await alice.sendText(roomId, 'after bob left')
    const res = await fetch(
      `${HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=5`,
      {
        headers: { Authorization: `Bearer ${bob.matrix.getAccessToken()}` },
      },
    )
    expect(res.status).toBe(403)
  }, 90_000)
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
