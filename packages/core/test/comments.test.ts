/**
 * Comments, reactions and notifications on a post. Requires the local homeserver.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { EventType } from 'matrix-js-sdk'
import {
  HeardClient,
  comment,
  commentCount,
  commentImage,
  comments,
  editComment,
  createPost,
  isProfileRoomOf,
  markNotificationsSeen,
  notifications,
  profileAliasFor,
  reactions,
  toggleReaction,
  unseenNotificationCount,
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

describe.skipIf(!(await homeserverUp()))('comments, reactions, notifications', () => {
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

  it('a connection comments and reacts; the owner is notified; tallies update', async () => {
    roomId = await alice.ensureProfileRoom('Alice')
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
    await markNotificationsSeen(alice.matrix)

    const postId = await createPost(alice.matrix, roomId, 'dinner on sunday?')
    await waitFor(async () =>
      bob.matrix
        .getRoom(roomId)
        ?.getLiveTimeline()
        .getEvents()
        .some((e) => e.getId() === postId),
    )

    // bob comments and reacts.
    const commentId = await comment(bob.matrix, roomId, postId, 'count me in')
    await toggleReaction(bob.matrix, roomId, postId, '❤️')
    const aliceRoom = alice.matrix.getRoom(roomId)!
    const seen = await waitFor(async () => {
      const list = comments(aliceRoom, postId)
      return list.length === 1 ? list : null
    })
    expect(seen[0]).toMatchObject({
      eventId: commentId,
      sender: bob.userId,
      body: 'count me in',
      wasEncrypted: true,
      postId,
    })
    expect(commentCount(aliceRoom, postId)).toBe(1)
    await toggleReaction(alice.matrix, roomId, commentId, '😂')
    await waitFor(async () =>
      reactions(aliceRoom, commentId, alice.userId).some(
        (t) => t.key === '😂' && t.count === 1 && t.mine,
      ),
    )
    await waitFor(async () =>
      reactions(aliceRoom, postId, alice.userId).some(
        (t) => t.key === '❤️' && t.count === 1 && !t.mine,
      ),
    )

    // alice is notified about both, and the unseen count reflects it.
    await waitFor(
      async () => notifications(alice.matrix).filter((n) => n.postId === postId).length === 2,
    )
    const notes = notifications(alice.matrix).filter((n) => n.postId === postId)
    expect(notes.map((n) => n.kind).sort()).toEqual(['comment', 'reaction'])
    expect(unseenNotificationCount(alice.matrix)).toBeGreaterThanOrEqual(2)
    await markNotificationsSeen(alice.matrix)
    await waitFor(async () => unseenNotificationCount(alice.matrix) === 0)

    // alice reacts too; bob withdraws his; tallies follow.
    await toggleReaction(alice.matrix, roomId, postId, '❤️')
    await waitFor(async () =>
      reactions(aliceRoom, postId, alice.userId).some(
        (t) => t.key === '❤️' && t.count === 2 && t.mine,
      ),
    )
    expect(
      reactions(aliceRoom, postId, alice.userId)
        .find((t) => t.key === '❤️')
        ?.userIds.sort(),
    ).toEqual([alice.userId, bob.userId].sort())
    await toggleReaction(bob.matrix, roomId, postId, '❤️')
    await waitFor(async () =>
      reactions(aliceRoom, postId, alice.userId).some(
        (t) => t.key === '❤️' && t.count === 1 && t.mine,
      ),
    )

    // alice mentions bob in a reply; bob gets a mention notification.
    await comment(alice.matrix, roomId, postId, 'great, bring dessert', [bob.userId])
    await waitFor(async () =>
      notifications(bob.matrix).some(
        (n) => n.kind === 'mention' && n.postId === postId && n.from === alice.userId,
      ),
    )
    expect(
      comments(bob.matrix.getRoom(roomId)!, postId).find((c) => c.body === 'great, bring dessert')
        ?.mentions,
    ).toEqual([bob.userId])
    expect(comments(bob.matrix.getRoom(roomId)!, postId).map((c) => c.body)).toEqual([
      'count me in',
      'great, bring dessert',
    ])

    // Only the author can edit; replacements retain thread identity and feedback.
    await expect(editComment(alice.matrix, roomId, commentId, 'forged')).rejects.toThrow(
      'You can only edit your own comments.',
    )
    await expect(editComment(bob.matrix, roomId, commentId, '  ')).rejects.toThrow()
    await expect(editComment(alice.matrix, roomId, postId, 'not a comment')).rejects.toThrow()
    const originalTs = comments(aliceRoom, postId)[0]!.ts
    const editId = await editComment(bob.matrix, roomId, commentId, 'count us both in')
    await waitFor(async () => comments(aliceRoom, postId)[0]?.body === 'count us both in')
    expect(comments(aliceRoom, postId)[0]).toMatchObject({
      eventId: commentId,
      postId,
      ts: originalTs,
      wasEncrypted: true,
    })
    expect(comments(aliceRoom, postId)[0]?.editedAt).toBeDefined()
    expect((await alice.matrix.fetchRoomEvent(roomId, editId)).type).toBe(
      EventType.RoomMessageEncrypted,
    )
    expect(commentCount(aliceRoom, postId)).toBe(2)
    expect(reactions(aliceRoom, commentId, alice.userId)).toContainEqual({
      key: '😂',
      userIds: [alice.userId],
      count: 1,
      mine: true,
    })
    expect(notifications(alice.matrix).filter((n) => n.eventId === editId)).toHaveLength(0)

    // A malicious client bypassing the helper still cannot replace someone else's words.
    const forged = await alice.matrix.sendMessage(roomId, {
      msgtype: 'm.text',
      body: '* forged',
      'm.new_content': { msgtype: 'm.text', body: 'forged' },
      'm.relates_to': { rel_type: 'm.replace', event_id: commentId },
    } as never)
    await waitFor(async () => bob.matrix.getRoom(roomId)?.findEventById(forged.event_id))
    expect(comments(bob.matrix.getRoom(roomId)!, postId)[0]?.body).toBe('count us both in')
    await bob.matrix.redactEvent(roomId, editId)
    await waitFor(async () => comments(aliceRoom, postId)[0]?.body === 'count me in')
    expect(comments(aliceRoom, postId)[0]?.editedAt).toBeUndefined()
    expect(commentCount(aliceRoom, postId)).toBe(2)

    // A tag on a post uses the same structured mention and reaches Activity.
    const taggedPostId = await createPost(
      alice.matrix,
      roomId,
      'Bob should see this tag @bob',
      [],
      undefined,
      [],
      [bob.userId],
    )
    await waitFor(async () =>
      notifications(bob.matrix).some(
        (n) => n.kind === 'mention' && n.postId === taggedPostId && n.from === alice.userId,
      ),
    )

    // A photo comment is an encrypted image in the post's thread.
    const PNG = new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0,
      0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3,
      253, 99, 38, 197, 87, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ])
    const photoId = await commentImage(bob.matrix, roomId, postId, {
      blob: new Blob([PNG], { type: 'image/png' }),
      mimetype: 'image/png',
      width: 1,
      height: 1,
    })
    const photo = await waitFor(async () =>
      comments(aliceRoom, postId).find((c) => c.eventId === photoId),
    )
    expect(photo).toMatchObject({ sender: bob.userId, postId, wasEncrypted: true })
    expect(photo.image).toBeDefined()
    expect(commentCount(aliceRoom, postId)).toBe(3)
    expect((await alice.matrix.fetchRoomEvent(roomId, photoId)).type).toBe(
      EventType.RoomMessageEncrypted,
    )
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
