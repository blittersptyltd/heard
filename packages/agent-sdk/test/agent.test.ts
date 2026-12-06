/**
 * Golden test, agent half: a person invites an agent into an encrypted group, mentions it,
 * and gets a decrypted reply; the agent restarts with the same storage and still decrypts.
 * Requires `pnpm homeserver:up && pnpm homeserver:seed`.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  HeardClient,
  createGroup,
  downloadAttachment,
  inviteToGroup,
  leaveGroup,
  roomMessages,
  type HeardMessage,
} from '@heard/core'
import { HEARD_AGENT_MEMBER_KEY, HeardAgent } from '../src/index.js'

const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'

async function homeserverUp(): Promise<boolean> {
  try {
    return (await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok
  } catch {
    return false
  }
}

async function tokenFor(user: string): Promise<{ token: string; userId: string }> {
  const res = await fetch(`${HOMESERVER_URL}/_matrix/client/v3/login`, {
    method: 'POST',
    body: JSON.stringify({
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user },
      password: PASSWORD,
      initial_device_display_name: 'heard agent test',
    }),
  })
  const json = (await res.json()) as { access_token: string; user_id: string }
  return { token: json.access_token, userId: json.user_id }
}

describe.skipIf(!(await homeserverUp()))('heard agent', () => {
  const alice = new HeardClient({
    homeserverUrl: HOMESERVER_URL,
    cryptoStore: 'memory',
    logLevel: 'silent',
  })
  const storageDir = mkdtempSync(join(tmpdir(), 'heard-agent-'))
  let agentToken = ''
  let agentUserId = ''
  let roomId = ''
  let agent: HeardAgent | null = null

  beforeAll(async () => {
    await alice.login({ username: 'alice', password: PASSWORD })
    const session = await tokenFor('agent-1')
    agentToken = session.token
    agentUserId = session.userId
  })

  afterAll(async () => {
    agent?.stop()
    if (roomId) await leaveGroup(alice.matrix, roomId).catch(() => undefined)
    await fetch(`${HOMESERVER_URL}/_matrix/client/v3/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentToken}` },
    }).catch(() => undefined)
    await alice.logout()
    rmSync(storageDir, { recursive: true, force: true })
  })

  it('joins when invited, answers a mention with decrypted text, and survives a restart', async () => {
    roomId = await createGroup(alice.matrix, 'Family with agent', { encrypted: true })

    agent = new HeardAgent({
      homeserverUrl: HOMESERVER_URL,
      accessToken: agentToken,
      storageDir,
      ownerUserId: alice.userId,
      runtimeLabel: 'test runner',
      logLevel: 'silent',
    })
    const pongs: AgentMessageLike[] = []
    agent.onMention(async (m) => {
      pongs.push(m)
      await agent!.reply(m.roomId, m.eventId, `pong: ${m.body}`)
    })
    await agent.start()
    expect(agent.userId).toBe(agentUserId)

    await inviteToGroup(alice.matrix, roomId, agentUserId)
    await alice.waitForMember(roomId, agentUserId)

    // The agent marked itself with owner and runtime for the badge.
    await waitFor(async () => {
      const member = alice.matrix.getRoom(roomId)?.getMember(agentUserId)
      const mark = member?.events.member?.getContent()[HEARD_AGENT_MEMBER_KEY] as
        { owner?: string; runtime?: string } | undefined
      return mark?.owner === alice.userId && mark.runtime === 'test runner'
    })

    // Mention → reply, decrypted on alice's side.
    const replies: HeardMessage[] = []
    const stop = alice.onMessage((m) => {
      if (m.roomId === roomId && m.sender === agentUserId) replies.push(m)
    })
    await alice.matrix.sendMessage(roomId, {
      msgtype: 'm.text',
      body: 'hey agent, ping',
      'm.mentions': { user_ids: [agentUserId] },
    } as never)
    await waitFor(async () => replies.length >= 1)
    expect(replies[0]!.body).toBe('pong: hey agent, ping')
    expect(replies[0]!.wasEncrypted).toBe(true)
    expect(pongs[0]!.mentioned).toBe(true)

    // History is readable by the agent.
    const history = await agent.history(roomId, 20)
    expect(history.some((h) => 'sender' in h && h.body === 'hey agent, ping')).toBe(true)

    // Restart with the same storage: same device, keys kept, still decrypts.
    agent.stop()
    agent = new HeardAgent({
      homeserverUrl: HOMESERVER_URL,
      accessToken: agentToken,
      storageDir,
      ownerUserId: alice.userId,
      runtimeLabel: 'test runner',
      logLevel: 'silent',
    })
    agent.onMention(async (m) => {
      await agent!.sendText(m.roomId, `back: ${m.body}`)
    })
    await agent.start()
    await alice.matrix.sendMessage(roomId, {
      msgtype: 'm.text',
      body: 'agent, still there?',
      'm.mentions': { user_ids: [agentUserId] },
    } as never)
    await waitFor(async () => replies.some((r) => r.body === 'back: agent, still there?'))
    stop()
  }, 90_000)
  it('delivers an encrypted reply to a second browser after missing its device-list change', async () => {
    const second = new HeardClient({
      homeserverUrl: HOMESERVER_URL,
      cryptoStore: 'memory',
      logLevel: 'silent',
    })
    const crypto = agent!.client.crypto
    const update = crypto.updateSyncData
    // Drop the homeserver's device-list notification as can happen across a reconnect.
    crypto.updateSyncData = (events, counts, unused, changed, left) =>
      update(
        events,
        counts,
        unused,
        changed.filter((id) => id !== alice.userId),
        left,
      )
    try {
      await second.login({ username: 'alice', password: PASSWORD })
      const reply = 'ping from my new browser'
      const received: HeardMessage[] = []
      const stop = second.onMessage((message) => {
        if (message.roomId === roomId && message.sender === agentUserId) received.push(message)
      })
      try {
        await second.matrix.sendMessage(roomId, {
          msgtype: 'm.text',
          body: reply,
          'm.mentions': { user_ids: [agentUserId] },
        } as never)
        const message = await waitFor(async () => received.find((m) => m.body === `back: ${reply}`))
        expect(message.wasEncrypted).toBe(true)
      } finally {
        stop()
      }
    } finally {
      crypto.updateSyncData = update
      await second.logout()
    }
  }, 90_000)
  it('sends separate encrypted AI replies to one source and preserves idempotency and receipts', async () => {
    const dm = await alice.matrix.createRoom({
      invite: [agentUserId],
      is_direct: true,
      initial_state: [
        {
          type: 'm.room.encryption',
          state_key: '',
          content: { algorithm: 'm.megolm.v1.aes-sha2' },
        },
        {
          type: 'au.heard.group',
          state_key: '',
          content: { kind: 'dm', version: 1, allowAgents: true },
        },
      ],
    })
    try {
      await alice.waitForMember(dm.room_id, agentUserId)
      const source = await alice.sendText(dm.room_id, 'How was the ride?')
      const replies: HeardMessage[] = []
      const stop = alice.onMessage((message) => {
        if (message.roomId === dm.room_id && message.sender === agentUserId) replies.push(message)
      })
      try {
        const first = await agent!.sendAiReply(
          dm.room_id,
          source,
          'A lovely ride.',
          1,
          'first-reply',
        )
        const second = await agent!.sendAiReply(
          dm.room_id,
          source,
          'And sunny weather.',
          1,
          'second-reply',
        )
        expect(second).not.toBe(first)
        expect(
          await agent!.sendAiReply(dm.room_id, source, 'A lovely ride.', 1, 'first-reply'),
        ).toBe(first)
        await expect(
          agent!.sendAiReply(dm.room_id, source, 'Changed text', 1, 'first-reply'),
        ).rejects.toThrow('actionId')
        await waitFor(async () => replies.length === 2)
        expect(replies.map((message) => message.body)).toEqual([
          'A lovely ride.',
          'And sunny weather.',
        ])
        expect(replies.every((message) => message.wasEncrypted)).toBe(true)
        const imageBytes = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
          'base64',
        )
        const image = await agent!.uploadImage(dm.room_id, { data: imageBytes })
        const imageId = await agent!.sendAiReply(
          dm.room_id,
          source,
          'A picture from the ride.',
          5,
          'picture-reply',
          image,
        )
        const receivedImage = await waitFor(async () => {
          const room = alice.matrix.getRoom(dm.room_id)
          return room && roomMessages(room).find((message) => message.eventId === imageId)
        })
        expect(receivedImage.wasEncrypted).toBe(true)
        expect(receivedImage.image?.file?.url).toMatch(/^mxc:\/\//)
        expect(receivedImage.image?.url).toBeUndefined()
        const decoded = await downloadAttachment(alice.matrix, receivedImage.image!)
        expect(Buffer.from(await decoded.arrayBuffer())).toEqual(imageBytes)
        expect(
          await agent!.sendAiReply(
            dm.room_id,
            source,
            'A picture from the ride.',
            5,
            'picture-reply',
            image,
          ),
        ).toBe(imageId)
        await expect(
          agent!.sendAiReply(dm.room_id, source, 'Unsafe attachment', 5, 'plain-image', {
            url: 'mxc://localhost/plain',
            info: image.info,
          }),
        ).rejects.toThrow('encrypted attachment')
        agent!.activity.queueDm({
          id: 'audit',
          kind: 'reply',
          userId: alice.userId,
          roomId: dm.room_id,
          body: 'And sunny weather.',
          queuedAt: Date.now(),
        })
        agent!.activity.updateDmDelivery('audit', { status: 'sent', eventId: second })
        agent!.activity.removePendingDm('audit')
        await alice.matrix.sendEvent(
          dm.room_id,
          'au.heard.dm.received' as never,
          {
            version: 1,
            eventId: second,
          } as never,
        )
        await waitFor(async () => agent!.activity.dmDelivery('audit')?.status === 'received')
        await alice.markDmRead(dm.room_id, second)
        await waitFor(async () => agent!.activity.dmDelivery('audit')?.status === 'read')
      } finally {
        stop()
      }
    } finally {
      await leaveGroup(alice.matrix, dm.room_id)
    }
  })
})

type AgentMessageLike = { mentioned: boolean }

async function waitFor<T>(
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('waitFor: timed out')
    await new Promise((r) => setTimeout(r, 250))
  }
}
