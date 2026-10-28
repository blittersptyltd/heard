/**
 * Public profile: an unencrypted, world-readable room. Non-members read it, the
 * server rejects posts from anyone but the owner, followers join to comment, and
 * switching it off stops new readers. Requires the local homeserver.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  HEARD_POST_EVENT_TYPE,
  HeardClient,
  comment,
  createPost,
  ensurePublicProfileRoom,
  feed,
  followPublic,
  isProfilePublic,
  publicAliasFor,
  relationTo,
  roomPosts,
  setProfilePublic,
  autoFollowConnections,
  findPublicProfileRoom,
  unfollowPublic,
  unfollowedPublic,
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

async function rawMessages(token: string, roomId: string): Promise<number> {
  const res = await fetch(
    `${HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=20`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  )
  return res.status
}

async function rawPost(token: string, roomId: string): Promise<number> {
  const txnId = `forbidden-${Date.now()}`
  const res = await fetch(
    `${HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/${HEARD_POST_EVENT_TYPE}/${txnId}`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'sneaky', version: 1 }),
    },
  )
  return res.status
}

describe.skipIf(!(await homeserverUp()))('public profile', () => {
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
    await alice.matrix.deleteAlias(publicAliasFor(alice.userId)).catch(() => undefined)
    await alice.matrix.setAccountData('au.heard.public_profile_room', {}).catch(() => undefined)
    await bob.matrix
      .setAccountData('au.heard.unfollowed_public' as never, {} as never)
      .catch(() => undefined)
    await Promise.all([alice.logout(), bob.logout(), agent.logout()])
  })

  it('is world readable, owner-only for posts, joinable to comment, and can be switched off', async () => {
    roomId = await ensurePublicProfileRoom(alice.matrix, 'Alice')
    expect(await ensurePublicProfileRoom(alice.matrix, 'Alice')).toBe(roomId)
    expect(isProfilePublic(alice.matrix)).toBe(true)
    const room = alice.matrix.getRoom(roomId)!
    expect(room.hasEncryptionStateEvent()).toBe(false)

    const postId = await createPost(alice.matrix, roomId, 'hello world')
    await waitFor(async () => roomPosts(room).some((p) => p.eventId === postId))

    // A non-member with an account can read it; the raw event is plaintext.
    expect(await rawMessages(bob.matrix.getAccessToken()!, roomId)).toBe(200)

    // A follower joins; the server, not the client, refuses their post.
    expect(await followPublic(bob.matrix, alice.userId)).toBe(roomId)
    await alice.waitForMember(roomId, bob.userId)
    expect(relationTo(bob.matrix, alice.userId)).toBe('none')
    expect(bob.connections()).not.toContainEqual(expect.objectContaining({ userId: alice.userId }))
    expect(await rawPost(bob.matrix.getAccessToken()!, roomId)).toBe(403)
    await comment(bob.matrix, roomId, postId, 'nice')
    // Following loads the existing public posts immediately.
    await waitFor(async () => feed(bob.matrix).some((p) => p.eventId === postId && !p.wasEncrypted))

    // Off: existing followers keep access, strangers are shut out.
    await setProfilePublic(alice.matrix, false)
    await waitFor(async () => !isProfilePublic(alice.matrix))
    expect(await rawMessages(bob.matrix.getAccessToken()!, roomId)).toBe(200)
    expect(await rawMessages(agent.matrix.getAccessToken()!, roomId)).toBe(403)
    await expect(agent.matrix.joinRoom(roomId)).rejects.toMatchObject({ httpStatus: 403 })

    // On again.
    await setProfilePublic(alice.matrix, true)
    await waitFor(async () => isProfilePublic(alice.matrix))
    expect(await rawMessages(agent.matrix.getAccessToken()!, roomId)).toBe(200)
  }, 60_000)

  it('auto-follows a connection, but respects an explicit unfollow until they follow again', async () => {
    const connected = () => [alice.userId]
    const joined = () =>
      findPublicProfileRoom(bob.matrix, alice.userId)?.getMyMembership() === 'join'
    // Bob follows from the first test; unfollowing is remembered on his account.
    await unfollowPublic(bob.matrix, alice.userId)
    await waitFor(async () => !joined() && unfollowedPublic(bob.matrix).has(alice.userId))
    expect(await autoFollowConnections(bob.matrix, { connected })).toEqual([])
    expect(joined()).toBe(false)

    // Following again by hand clears the opt-out.
    await followPublic(bob.matrix, alice.userId)
    await waitFor(async () => joined() && !unfollowedPublic(bob.matrix).has(alice.userId))

    // Joined already: nothing to do. Left without an opt-out (e.g. on another device): rejoined.
    expect(await autoFollowConnections(bob.matrix, { connected })).toEqual([])
    await bob.matrix.leave(roomId)
    await waitFor(async () => !joined())
    expect(await autoFollowConnections(bob.matrix, { connected })).toEqual([alice.userId])
    await waitFor(async () => joined())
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
