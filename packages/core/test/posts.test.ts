/**
 * Posts: the owner posts to their profile room, a connection sees it in the feed,
 * and a connection's own "post" never appears. Requires the local homeserver.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { EventType } from 'matrix-js-sdk'
import {
  HeardClient,
  saveProfileDetails,
  loadProfileDetails,
  EMPTY_PROFILE_DETAILS,
  PROFILE_DETAILS_POINTER,
  postTextSchema,
  linkPreviewSchema,
  firstPostLink,
  createPost,
  editPost,
  comment,
  comments,
  toggleReaction,
  reactions,
  feed,
  isProfileRoomOf,
  loadOlderFeed,
  profileAliasFor,
  roomPosts,
} from '../src/index.js'
import { HEARD_POST_EVENT_TYPE } from '../src/constants.js'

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

describe.skipIf(!(await homeserverUp()))('posts and feed', () => {
  const alice = new HeardClient(opts)
  const bob = new HeardClient(opts)
  let roomId: string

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
    for (const room of alice.matrix.getRooms().filter((r) => isProfileRoomOf(r, alice.userId))) {
      for (const c of [bob, alice]) {
        await c.matrix
          .leave(room.roomId)
          .then(() => c.matrix.forget(room.roomId))
          .catch(() => undefined)
      }
    }
    await alice.matrix.deleteAlias(profileAliasFor(alice.userId)).catch(() => undefined)
    await alice.matrix.setAccountData('au.heard.profile_room', {}).catch(() => undefined)
    await bob.matrix.setAccountData(EventType.Direct, {}).catch(() => undefined)
    await Promise.all([alice.logout(), bob.logout()])
  })

  it('owner posts appear in a connection feed; a connection cannot post', async () => {
    roomId = await alice.ensureProfileRoom('Alice')
    // History bundles travel only between cross-signed devices: alice's must be signed to
    // send, bob's to receive. The app does this at signup; tests do it here.
    await Promise.all([alice.setupRecovery(PASSWORD), bob.setupRecovery(PASSWORD)])

    // alice posts before anyone follows her.
    const first = `first post ${Date.now()}`
    await createPost(alice.matrix, roomId, first, [], {
      url: 'https://example.com/',
      title: 'Example',
      description: 'Encrypted preview',
    })
    const second = `second post ${Date.now()}`
    await createPost(alice.matrix, roomId, second)

    // bob connects; accepting shares the room's history keys with him.
    await bob.requestConnection(alice.userId)
    await waitFor(async () => alice.connectionRequests().some((r) => r.userId === bob.userId))
    await alice.acceptConnection(bob.userId)
    await waitFor(
      async () =>
        (await bob.acceptPendingProfileInvites()).length > 0 ||
        bob.relationTo(alice.userId) === 'connected',
    )
    await waitFor(async () =>
      bob
        .connections()
        .some((person) => person.userId === alice.userId && person.theirProfileRoomId),
    )
    await alice.waitForMember(roomId, bob.userId)
    await loadOlderFeed(bob.matrix, 20)

    // bob's feed shows both earlier posts, newest first, decrypted.
    const bobFeed = await waitFor(async () => {
      const posts = feed(bob.matrix).filter((p) => p.roomId === roomId)
      return posts.length >= 2 ? posts : null
    })
    expect(bobFeed.find((p) => p.body === first)?.preview?.title).toBe('Example')
    expect(bobFeed.map((p) => p.body)).toEqual([second, first])
    expect(bobFeed.every((p) => p.author === alice.userId && p.wasEncrypted)).toBe(true)

    // bob's own "post" is ignored by everyone, including himself.
    await bob.matrix.sendEvent(
      roomId,
      HEARD_POST_EVENT_TYPE as never,
      { body: 'sneaky', version: 1 } as never,
    )
    await new Promise((r) => setTimeout(r, 1000))
    expect(feed(bob.matrix).some((p) => p.body === 'sneaky')).toBe(false)
    await waitFor(
      async () => alice.matrix.getRoom(roomId)!.getLiveTimeline().getEvents().length > 0,
    )
    expect(roomPosts(alice.matrix.getRoom(roomId)!).some((p) => p.body === 'sneaky')).toBe(false)
    expect(roomPosts(alice.matrix.getRoom(roomId)!).map((p) => p.body)).toEqual([second, first])

    // Older history can be loaded without breaking anything.
    await loadOlderFeed(bob.matrix, 10)
    expect(
      feed(bob.matrix)
        .filter((p) => p.roomId === roomId)
        .map((p) => p.body),
    ).toEqual([second, first])
  }, 60_000)

  it('only the author can edit; encrypted edits retain identity, order and replies', async () => {
    const original = roomPosts(alice.matrix.getRoom(roomId)!)[0]!
    await comment(bob.matrix, roomId, original.eventId, 'Keep this comment')
    await toggleReaction(bob.matrix, roomId, original.eventId, '❤️')
    await expect(editPost(bob.matrix, original, 'forged edit', [])).rejects.toThrow('own posts')
    const editId = await editPost(
      alice.matrix,
      original,
      'Updated with a link https://example.com/',
      [],
      { url: 'https://example.com/', title: 'Updated preview', description: '' },
    )
    await waitFor(async () =>
      feed(bob.matrix)
        .find((p) => p.eventId === original.eventId)
        ?.body.startsWith('Updated'),
    )
    const updated = feed(bob.matrix).find((p) => p.eventId === original.eventId)!
    expect(updated.ts).toBe(original.ts)
    expect(updated.editedAt).toBeDefined()
    expect(updated.preview?.title).toBe('Updated preview')
    expect(updated.wasEncrypted).toBe(true)
    expect(bob.matrix.getRoom(roomId)!.findEventById(editId)?.isEncrypted()).toBe(true)
    expect(feed(bob.matrix).filter((p) => p.roomId === roomId)).toHaveLength(2)
    await waitFor(async () =>
      comments(bob.matrix.getRoom(roomId)!, original.eventId).some(
        (c) => c.body === 'Keep this comment',
      ),
    )
    expect(
      reactions(bob.matrix.getRoom(roomId)!, original.eventId, bob.userId).find(
        (r) => r.key === '❤️',
      )?.count,
    ).toBe(1)
    // Even a valid encrypted event from another member cannot replace the author's content.
    await bob.matrix.sendEvent(
      roomId,
      HEARD_POST_EVENT_TYPE as never,
      {
        body: 'forged',
        version: 1,
        'm.new_content': { body: 'forged', version: 1 },
        'm.relates_to': { rel_type: 'm.replace', event_id: original.eventId },
      } as never,
    )
    await loadOlderFeed(alice.matrix, 20)
    expect(
      roomPosts(alice.matrix.getRoom(roomId)!).find((p) => p.eventId === original.eventId)?.body,
    ).toBe(updated.body)
    await editPost(alice.matrix, updated, 'Second edit', [])
    await waitFor(
      async () =>
        feed(bob.matrix).find((p) => p.eventId === original.eventId)?.body === 'Second edit',
    )
    expect(feed(bob.matrix).find((p) => p.eventId === original.eventId)?.preview).toBeUndefined()
    await expect(editPost(alice.matrix, updated, ' ', [])).rejects.toThrow('needs text')
  }, 60_000)
  it('changed bios create encrypted posts once and keep owner-only introductions', async () => {
    const details = { ...EMPTY_PROFILE_DETAILS, bio: 'Private introduction' }
    await expect(saveProfileDetails(bob.matrix, roomId, details)).rejects.toThrow(
      'only the profile owner',
    )
    await saveProfileDetails(alice.matrix, roomId, details)
    await waitFor(async () => (await loadProfileDetails(alice.matrix, roomId)).bio === details.bio)
    const pointer = alice.matrix
      .getRoom(roomId)!
      .currentState.getStateEvents(PROFILE_DETAILS_POINTER, '')!
      .getContent()
    expect(Object.keys(pointer)).toEqual(['event_id'])
    const raw = await alice.matrix.fetchRoomEvent(roomId, pointer.event_id)
    expect(raw.type).toBe('m.room.encrypted')
    expect(JSON.stringify(raw)).not.toContain(details.bio)
    await waitFor(async () => (await loadProfileDetails(bob.matrix, roomId)).bio === details.bio)
    const body = `Updated my bio\n\n${details.bio}`
    await waitFor(async () => feed(bob.matrix).some((p) => p.body === body))
    const posts = () => roomPosts(alice.matrix.getRoom(roomId)!).filter((p) => p.body === body)
    expect(posts()).toHaveLength(1)
    expect(posts()[0]!.wasEncrypted).toBe(true)
    await saveProfileDetails(alice.matrix, roomId, { ...details, bio: '  Private introduction  ' })
    expect(posts()).toHaveLength(1)
    const count = roomPosts(alice.matrix.getRoom(roomId)!).length
    await saveProfileDetails(alice.matrix, roomId, EMPTY_PROFILE_DETAILS)
    await waitFor(async () => (await loadProfileDetails(alice.matrix, roomId)).bio === '')
    expect(roomPosts(alice.matrix.getRoom(roomId)!).length).toBe(count)
    const failingPointer = vi
      .spyOn(alice.matrix, 'sendStateEvent')
      .mockRejectedValueOnce(new Error('temporary failure'))
    const updated = { ...details, bio: 'Retry-safe bio' }
    await expect(saveProfileDetails(alice.matrix, roomId, updated)).rejects.toThrow(
      'temporary failure',
    )
    failingPointer.mockRestore()
    await saveProfileDetails(alice.matrix, roomId, updated)
    await waitFor(async () => (await loadProfileDetails(alice.matrix, roomId)).bio === updated.bio)
    await waitFor(async () =>
      feed(bob.matrix).some((p) => p.body === 'Updated my bio\n\nRetry-safe bio'),
    )
    expect(
      roomPosts(alice.matrix.getRoom(roomId)!).filter(
        (p) => p.body === 'Updated my bio\n\nRetry-safe bio',
      ),
    ).toHaveLength(1)
  }, 30_000)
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

describe('long post validation', () => {
  it('accepts 25,000 characters and rejects oversized text before sending', async () => {
    expect(postTextSchema.parse('  ' + 'a'.repeat(25_000) + '  ')).toHaveLength(25_000)
    const client = {
      sendEvent: async () => {
        throw new Error('must not send')
      },
    }
    await expect(
      createPost(
        client as unknown as Parameters<typeof createPost>[0],
        '!room:local',
        'a'.repeat(25_001),
      ),
    ).rejects.toThrow(/25000/)
  })
})

it('validates link metadata and extracts only explicit web URLs', () => {
  expect(firstPostLink('See https://example.com/page.')).toBe('https://example.com/page')
  expect(firstPostLink('javascript:alert(1)')).toBeUndefined()
  expect(firstPostLink('https://user:secret@example.com')).toBeUndefined()
  expect(
    linkPreviewSchema.safeParse({ url: 'javascript:alert(1)', title: 'bad', description: '' })
      .success,
  ).toBe(false)
  expect(
    linkPreviewSchema.safeParse({
      url: 'https://example.com',
      title: 'ok',
      description: '',
      image: { url: 'https://tracker.example/a', info: { mimetype: 'image/png', size: 10 } },
    }).success,
  ).toBe(false)
})
