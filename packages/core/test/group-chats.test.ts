/**
 * Messages group chats: input rules, then (with the local homeserver) create, invite routing,
 * join, chat and separation from Groups and the feed.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  GroupChatAgentLimitError,
  HeardClient,
  MAX_AGENTS_PER_GROUP,
  acceptGroupChat,
  agentCount,
  comment,
  createGroupChat,
  feed,
  groupChatInput,
  groupChats,
  groupMembers,
  groups,
  heardGroupState,
  isGroupChat,
  leaveGroup,
  markGroupChatRead,
  notifications,
  renameGroup,
  roomPosts,
  toggleReaction,
  unreadGroupChatCount,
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

async function waitFor<T>(check: () => T | Promise<T>, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 100))
  }
}

describe('group chat input', () => {
  it('needs a name and at least one person, and dedupes', () => {
    expect(() => groupChatInput.parse({ name: '  ', members: ['@a:x'] })).toThrow(/name/)
    expect(() => groupChatInput.parse({ name: 'x'.repeat(65), members: ['@a:x'] })).toThrow(/64/)
    expect(() => groupChatInput.parse({ name: 'Trip', members: [] })).toThrow(/at least one/)
    expect(() => groupChatInput.parse({ name: 'Trip', members: ['nobody'] })).toThrow()
    expect(groupChatInput.parse({ name: ' Trip ', members: ['@a:x', '@a:x'] })).toEqual({
      name: 'Trip',
      members: ['@a:x'],
      avatarMxc: null,
    })
    expect(() =>
      groupChatInput.parse({ name: 'Trip', members: ['@a:x'], avatarMxc: 'https://x/y' }),
    ).toThrow()
  })

  it('leaves the room version and creator power to the homeserver', async () => {
    const createRoom = vi.fn().mockResolvedValue({ room_id: '!chat' })
    const client = {
      getUserId: () => '@me:x',
      createRoom,
      getRoom: () => ({
        currentState: { getStateEvents: () => ({ getContent: () => ({ kind: 'shared' }) }) },
      }),
    }
    await createGroupChat(client as never, { name: 'Trip', members: ['@me:x', '@a:x'] })
    const request = createRoom.mock.calls[0]![0]
    expect(request.invite).toEqual(['@a:x'])
    expect(request).not.toHaveProperty('room_version')
    expect(request.power_level_content_override).not.toHaveProperty('users')
  })

  it('counts agents and personas toward the cap, not people', () => {
    expect(agentCount(['@ai.tilly:x', '@agent.brad.jarvis:x', '@ann:x'])).toBe(2)
  })

  it('refuses more than the agent cap before calling the server', async () => {
    const agents = Array.from({ length: MAX_AGENTS_PER_GROUP + 1 }, (_, i) => `@ai.a${i}:x`)
    const client = { getUserId: () => '@me:x', createRoom: () => Promise.reject(new Error('no')) }
    await expect(
      createGroupChat(client as never, { name: 'Bots', members: agents }),
    ).rejects.toBeInstanceOf(GroupChatAgentLimitError)
  })
})

const opts = {
  homeserverUrl: HOMESERVER_URL,
  cryptoStore: 'memory' as const,
  logLevel: 'silent' as const,
}

describe.skipIf(!(await homeserverUp()))('group chats', () => {
  const alice = new HeardClient(opts)
  const bob = new HeardClient(opts)
  let roomId = ''

  beforeAll(async () => {
    await Promise.all([
      alice.login({ username: 'alice', password: PASSWORD }),
      bob.login({ username: 'bob', password: PASSWORD }),
    ])
  })

  afterAll(async () => {
    for (const c of [bob, alice]) await leaveGroup(c.matrix, roomId).catch(() => undefined)
    await Promise.all([alice.logout(), bob.logout()])
  })

  it('creates an encrypted invite-only chat that lives in Messages, not Groups', async () => {
    const invited = bob.waitForInvite()
    roomId = await createGroupChat(alice.matrix, { name: 'Weekend', members: [bob.userId] })
    const room = alice.matrix.getRoom(roomId)!
    expect(room.hasEncryptionStateEvent()).toBe(true)
    expect(heardGroupState(room)?.kind).toBe('shared')
    expect(isGroupChat(room)).toBe(true)
    expect(room.currentState.getStateEvents('m.room.join_rules', '')?.getContent().join_rule).toBe(
      'invite',
    )
    expect(room.currentState.getStateEvents('m.room.canonical_alias', '')).toBeNull()
    expect(groupChats(alice.matrix).map((r) => r.roomId)).toContain(roomId)
    expect(groups(alice.matrix).map((r) => r.roomId)).not.toContain(roomId)

    // The invitation alone (stripped state) is recognised as a group chat.
    expect(await invited).toBe(roomId)
    const invite = (await waitFor(() => bob.matrix.getRoom(roomId)))!
    expect(isGroupChat(invite)).toBe(true)
    await acceptGroupChat(bob.matrix, roomId)
    await alice.waitForMember(roomId, bob.userId)
    expect(groupMembers(room)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ userId: alice.userId, role: 'admin' }),
        expect.objectContaining({ userId: bob.userId, role: 'member' }),
      ]),
    )
    await expect(renameGroup(bob.matrix, roomId, 'Wrong name')).rejects.toMatchObject({
      httpStatus: 403,
    })
    await renameGroup(alice.matrix, roomId, 'Weekend plans')

    const got = new Promise<HeardMessage>((resolve) => {
      const stop = alice.onMessage((m) => {
        if (m.roomId === roomId && m.sender === bob.userId) {
          stop()
          resolve(m)
        }
      })
    })
    await bob.sendText(roomId, 'hi weekend')
    expect((await got).wasEncrypted).toBe(true)
    await waitFor(() => unreadGroupChatCount(alice.matrix, room) === 1)
    // Chat messages are not feed posts.
    await alice.sendText(roomId, 'my reply')
    expect(feed(alice.matrix).some((p) => p.roomId === roomId)).toBe(false)
  })

  it('shows typing and read receipts from other members', async () => {
    let typing: string[] = []
    const stopTyping = alice.onTyping(roomId, (userIds) => {
      typing = userIds
    })
    await bob.setTyping(roomId, true, 5_000)
    await waitFor(() => typing.includes(bob.userId))
    await bob.setTyping(roomId, false)
    await waitFor(() => !alice.typingUsers(roomId).includes(bob.userId))
    stopTyping()

    const got = new Promise<HeardMessage>((resolve) => {
      const stop = bob.onMessage((m) => {
        if (m.roomId === roomId && m.body === 'read me') {
          stop()
          resolve(m)
        }
      })
    })
    const eventId = await alice.sendText(roomId, 'read me')
    expect(alice.readBy(roomId, eventId)).toEqual([])
    let readBy: string[] = []
    const stopRead = alice.onReadBy(roomId, eventId, (userIds) => {
      readBy = userIds
    })
    await markGroupChatRead(bob.matrix, roomId, (await got).eventId)
    await waitFor(() => readBy.includes(bob.userId))
    expect(alice.readBy(roomId, eventId)).toEqual([bob.userId])
    stopRead()
  })

  it('replies and reactions to our chat messages are Activity for Messages, never posts', async () => {
    const eventId = await alice.sendText(roomId, 'ski trip on saturday?')
    await waitFor(() => bob.matrix.getRoom(roomId)?.findEventById(eventId))
    // Agents answer in a thread; other clients may use a plain reply. Both count.
    const replyId = await comment(bob.matrix, roomId, eventId, 'count me in')
    await toggleReaction(bob.matrix, roomId, eventId, '❤️')
    const items = (await waitFor(() => {
      const list = notifications(alice.matrix).filter((n) => n.roomId === roomId)
      return list.length >= 2 ? list : null
    }))!
    expect(items).toContainEqual(
      expect.objectContaining({
        kind: 'reply',
        chat: true,
        postId: null,
        targetId: eventId,
        eventId: replyId,
        body: 'count me in',
      }),
    )
    expect(items).toContainEqual(
      expect.objectContaining({ kind: 'reaction', chat: true, postId: null, targetId: eventId }),
    )
    expect(items.some((n) => n.kind === 'comment')).toBe(false)
    // No message in a group chat reads as a Groups post.
    expect(roomPosts(alice.matrix.getRoom(roomId)!)).toEqual([])
  })
})
