/**
 * Shared groups: create, join by link (approval), chat, roles, rotate link, leave.
 * Requires `pnpm homeserver:up && pnpm homeserver:seed`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  HeardClient,
  acceptGroupRequest,
  createGroup,
  createPost,
  editPost,
  deletePost,
  canDeletePost,
  comments,
  roomPosts,
  feed,
  comment,
  groupJoinMode,
  groupFeed,
  groupCoverImage,
  uploadAttachment,
  downloadAttachment,
  isFavouriteGroup,
  setGroupFavourite,
  followedHerds,
  isFollowingHerd,
  setHerdFollow,
  explicitHerdFollows,
  unfollowedHerds,
  setHerdPublicHistory,
  groupJoinRequests,
  groupLinkAlias,
  groupMembers,
  joinGroupByLink,
  leaveGroup,
  renameGroup,
  rotateGroupLink,
  setGroupJoinMode,
  setGroupRole,
  setHerdProfile,
  herdProfile,
  HerdPostError,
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

it('leaves version and creator power to Matrix for new herds', async () => {
  const createRoom = vi.fn().mockResolvedValue({ room_id: '!' + 'a'.repeat(43) })
  const client = {
    getUserId: () => '@me:test',
    createRoom,
    getRoom: () => ({
      currentState: { getStateEvents: () => ({ getContent: () => ({ kind: 'shared' }) }) },
    }),
  }
  await createGroup(client as never, 'Friends')
  const request = createRoom.mock.calls[0]![0]
  expect(request).not.toHaveProperty('room_version')
  expect(request.power_level_content_override).not.toHaveProperty('users')
})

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
    // New herds are unencrypted by default; private herds may opt in to encryption.
    const open = await createGroup(alice.matrix, 'Birdwatchers')
    expect(alice.matrix.getRoom(open)!.hasEncryptionStateEvent()).toBe(false)
    await alice.matrix.leave(open)
    roomId = await createGroup(alice.matrix, 'Family', { encrypted: true })
    const room = alice.matrix.getRoom(roomId)!
    expect(room.hasEncryptionStateEvent()).toBe(true)
    expect(groupCoverImage(alice.matrix, roomId)).toBeNull()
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
    // Home leaves herd posts out; the option a future setting would use brings back our own.
    expect(feed(bob.matrix).some((p) => p.eventId === posted)).toBe(false)
    expect(feed(bob.matrix, { includeHerdPosts: true })).toContainEqual(
      expect.objectContaining({ eventId: posted }),
    )
    expect(feed(alice.matrix, { includeHerdPosts: true }).some((p) => p.eventId === posted)).toBe(
      false,
    )
    // Favourites are account-private, persisted by the server and include other members' posts.
    await setGroupFavourite(alice.matrix, roomId, true)
    await waitFor(async () => isFavouriteGroup(room))
    expect((await alice.matrix.getRoomTags(roomId)).tags).toHaveProperty('m.favourite')
    expect(isFavouriteGroup(bob.matrix.getRoom(roomId)!)).toBe(false)
    expect(groupFeed(alice.matrix, true, 'new')).toContainEqual(
      expect.objectContaining({ eventId: posted }),
    )
    await setGroupFavourite(alice.matrix, roomId, false)
    await waitFor(async () => !isFavouriteGroup(room))
    expect((await alice.matrix.getRoomTags(roomId)).tags).not.toHaveProperty('m.favourite')
    expect(groupFeed(alice.matrix, true, 'new').some((p) => p.eventId === posted)).toBe(false)
    // Members follow their herds implicitly; explicit follows (private account data) need no
    // membership, so a public herd can be followed before joining.
    expect(isFollowingHerd(alice.matrix, roomId)).toBe(true)
    expect(isFollowingHerd(bob.matrix, roomId)).toBe(true)
    expect(explicitHerdFollows(alice.matrix).has(roomId)).toBe(false)
    // Unfollow mutes a joined herd from Followed without leaving; Follow brings it back.
    await setHerdFollow(alice.matrix, roomId, false)
    await waitFor(async () => !isFollowingHerd(alice.matrix, roomId))
    expect(room.getMyMembership()).toBe('join')
    expect(unfollowedHerds(alice.matrix).has(roomId)).toBe(true)
    await setHerdFollow(alice.matrix, roomId, true)
    await waitFor(async () => isFollowingHerd(alice.matrix, roomId))
    expect(unfollowedHerds(alice.matrix).has(roomId)).toBe(false)
    expect(explicitHerdFollows(alice.matrix).has(roomId)).toBe(false)
    const elsewhere = '!not-joined:example.org'
    await setHerdFollow(alice.matrix, elsewhere, true)
    await waitFor(async () => followedHerds(alice.matrix).has(elsewhere))
    await setHerdFollow(alice.matrix, elsewhere, false)
    await waitFor(async () => !followedHerds(alice.matrix).has(elsewhere))
    // This herd is encrypted, so its history can never be made public.
    await expect(setHerdPublicHistory(alice.matrix, roomId, true)).rejects.toThrow('encrypted')
    await expect(
      setGroupFavourite(alice.matrix, await alice.ensureProfileRoom(), true),
    ).rejects.toThrow('Join this herd')

    await comment(bob.matrix, roomId, posted, 'A reply, not another card')
    await waitFor(async () =>
      room
        .getLiveTimeline()
        .getEvents()
        .some((e) => e.getContent().body === 'A reply, not another card'),
    )
    expect(roomPosts(room).some((p) => p.body === 'A reply, not another card')).toBe(false)

    const bobRoom = bob.matrix.getRoom(roomId)!
    // Covers use readable encrypted photos and disappear when the source post is removed.
    const bytes = new Blob(['private group photo'], { type: 'image/png' })
    const photo = await uploadAttachment(bob.matrix, bobRoom, {
      blob: bytes,
      mimetype: 'image/png',
    })
    const photoId = await createPost(bob.matrix, roomId, 'Cover photo', [photo])
    await waitFor(async () => groupCoverImage(alice.matrix, roomId))
    expect(groupCoverImage(alice.matrix, roomId)?.file).toBeDefined()
    expect(
      await (await downloadAttachment(alice.matrix, groupCoverImage(alice.matrix, roomId)!)).text(),
    ).toBe('private group photo')
    const stableCover = groupCoverImage(alice.matrix, roomId)
    await comment(bob.matrix, roomId, photoId, 'Nice photo')
    expect(groupCoverImage(alice.matrix, roomId)).toEqual(stableCover)
    await deletePost(
      bob.matrix,
      roomPosts(bobRoom).find((p) => p.eventId === photoId)!,
    )
    await waitFor(async () => groupCoverImage(alice.matrix, roomId) === null)
    const legacy = roomPosts(bobRoom).find((p) => p.body === 'hello family')!
    await editPost(bob.matrix, legacy, 'Edited older group post', [])
    await waitFor(
      async () =>
        roomPosts(room).find((p) => p.eventId === legacy.eventId)?.body ===
        'Edited older group post',
    )
    expect(roomPosts(room).filter((p) => p.eventId === legacy.eventId)).toHaveLength(1)
    const original = roomPosts(bobRoom).find((p) => p.eventId === posted)!
    await editPost(bob.matrix, original, 'Edited group post', [])
    await waitFor(
      async () => roomPosts(room).find((p) => p.eventId === posted)?.body === 'Edited group post',
    )
    expect(comments(room, posted)).toHaveLength(1)
    await expect(editPost(alice.matrix, original, 'Forged edit', [])).rejects.toThrow('own posts')
    const ownerPostId = await createPost(alice.matrix, roomId, 'Admin post')
    await waitFor(async () => roomPosts(bobRoom).find((p) => p.eventId === ownerPostId))
    const ownerPost = roomPosts(bobRoom).find((p) => p.eventId === ownerPostId)!
    expect(canDeletePost(bob.matrix, ownerPost)).toBe(false)
    await expect(deletePost(bob.matrix, ownerPost)).rejects.toThrow('cannot delete')
    await deletePost(bob.matrix, legacy)
    await waitFor(async () => !roomPosts(room).some((p) => p.eventId === legacy.eventId))
    // The group creator can remove a member's post, but cannot rewrite it.
    await deletePost(
      alice.matrix,
      roomPosts(room).find((p) => p.eventId === posted)!,
    )
    await waitFor(async () => !roomPosts(bobRoom).some((p) => p.eventId === posted))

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

    await setGroupFavourite(bob.matrix, roomId, true)
    await createPost(bob.matrix, roomId, 'Another photo', [photo])
    await waitFor(async () => groupCoverImage(bob.matrix, roomId))
    await waitFor(async () => isFavouriteGroup(bob.matrix.getRoom(roomId)!))
    // bob unfollows, then leaves: the server refuses him the room's later history.
    await setHerdFollow(bob.matrix, roomId, false)
    await waitFor(async () => unfollowedHerds(bob.matrix).has(roomId))
    await leaveGroup(bob.matrix, roomId)
    await waitFor(async () => room.getMember(bob.userId)?.membership === 'leave')
    // Leaving ends the implicit follow; nothing stale is left behind.
    await waitFor(async () => !isFollowingHerd(bob.matrix, roomId))
    // The unfollow is forgotten too, so rejoining would follow again by default.
    await waitFor(async () => !unfollowedHerds(bob.matrix).has(roomId))
    expect(groupFeed(bob.matrix, true, 'new').some((p) => p.roomId === roomId)).toBe(false)
    expect(groupCoverImage(bob.matrix, roomId)).toBeNull()
    await expect(setGroupFavourite(bob.matrix, roomId, true)).rejects.toThrow('Join this herd')
    await alice.sendText(roomId, 'after bob left')
    const res = await fetch(
      `${HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=5`,
      {
        headers: { Authorization: `Bearer ${bob.matrix.getAccessToken()}` },
      },
    )
    expect(res.status).toBe(403)
  }, 90_000)

  it('a public herd is readable before joining; making it private stops new posts showing', async () => {
    const herd = await createGroup(alice.matrix, 'Public trail herd', { publicHistory: true })
    await expect(
      createGroup(alice.matrix, 'Never', { encrypted: true, publicHistory: true }),
    ).rejects.toThrow('encrypted')
    const visible = await createPost(alice.matrix, herd, 'Readable by anyone signed in')
    // bob has not joined, yet can read the post (the herds feed server reads the same way).
    const read = async () =>
      (
        (await bob.matrix.http.authedRequest(
          'GET' as never,
          `/rooms/${encodeURIComponent(herd)}/messages`,
          { dir: 'b', limit: '20' },
        )) as { chunk: { event_id: string }[] }
      ).chunk.map((event) => event.event_id)
    expect(await read()).toContain(visible)
    await waitFor(async () => alice.matrix.getRoom(herd))
    await setHerdPublicHistory(alice.matrix, herd, false)
    await waitFor(
      async () =>
        alice.matrix
          .getRoom(herd)
          ?.currentState.getStateEvents('m.room.history_visibility', '')
          ?.getContent().history_visibility === 'shared',
    )
    const hidden = await createPost(alice.matrix, herd, 'Members only from now on')
    const after = await read().catch(() => [] as string[])
    expect(after).not.toContain(hidden)
    await leaveGroup(alice.matrix, herd).catch(() => undefined)
  })

  it('a herd profile limits content types and is readable from room state', async () => {
    const herd = await createGroup(alice.matrix, 'Text only', {
      profile: { topic: 'Short notes', contentTypes: ['text'], aiPosts: false },
    })
    try {
      const room = alice.matrix.getRoom(herd)!
      expect(herdProfile(room)).toEqual({
        topic: 'Short notes',
        contentTypes: ['text'],
        aiPosts: false,
      })
      await createPost(alice.matrix, herd, 'Hello')
      await expect(
        createPost(alice.matrix, herd, 'Look', [], undefined, [], [], { question: true }),
      ).rejects.toBeInstanceOf(HerdPostError)
      await setHerdProfile(alice.matrix, herd, {
        topic: 'Short notes',
        contentTypes: ['text', 'questions'],
        aiPosts: false,
      })
      await expect
        .poll(() => herdProfile(alice.matrix.getRoom(herd)!).contentTypes)
        .toEqual(['text', 'questions'])
      await createPost(alice.matrix, herd, 'Why?', [], undefined, [], [], { question: true })
      await expect
        .poll(() => roomPosts(alice.matrix.getRoom(herd)!).map((p) => [p.body, !!p.question]))
        .toEqual([
          ['Why?', true],
          ['Hello', false],
        ])
    } finally {
      await alice.matrix.leave(herd).catch(() => undefined)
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
