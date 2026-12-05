import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  HeardClient,
  joinManagementChannels,
  managementChannel,
  managementControls,
  dms,
  roomMessages,
} from '@heard/core'
import { HeardAgent } from '../src/index.js'
import { ensureHermesChannel, publishHermesChannel } from '../src/hermes-channel.js'
const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = 'heard-channel-local-test'
async function available() {
  try {
    return (await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok
  } catch {
    return false
  }
}
async function register(username: string) {
  const url = `${HOMESERVER_URL}/_matrix/client/v3/register`
  const body = { username, password: PASSWORD, inhibit_login: true }
  const first = await fetch(url, { method: 'POST', body: JSON.stringify(body) })
  const challenge = (await first.json()) as { session: string }
  const result = await fetch(url, {
    method: 'POST',
    body: JSON.stringify({
      ...body,
      auth: {
        type: 'm.login.registration_token',
        token: process.env.HEARD_REGISTRATION_TOKEN ?? 'heard-local-dev',
        session: challenge.session,
      },
    }),
  })
  if (!result.ok) throw new Error('Local test registration failed')
}
describe.skipIf(!(await available()))('encrypted management channel integration', () => {
  const alice = new HeardClient({
    homeserverUrl: HOMESERVER_URL,
    cryptoStore: 'memory',
    logLevel: 'silent',
  })
  const storageDir = mkdtempSync(join(tmpdir(), 'heard-channel-'))
  let agent: HeardAgent | null = null
  let agentToken = '',
    agentUserId = ''
  beforeAll(async () => {
    const unique = randomUUID().slice(0, 8)
    const owner = `channel-owner-${unique}`,
      bot = `channel-bot-${unique}`
    await register(owner)
    await register(bot)
    await alice.login({ username: owner, password: PASSWORD })
    const response = await fetch(`${HOMESERVER_URL}/_matrix/client/v3/login`, {
      method: 'POST',
      body: JSON.stringify({
        type: 'm.login.password',
        identifier: { type: 'm.id.user', user: bot },
        password: PASSWORD,
      }),
    })
    if (!response.ok) throw new Error('Local bot login failed')
    const session = (await response.json()) as { access_token: string; user_id: string }
    agentToken = session.access_token
    agentUserId = session.user_id
  })
  afterAll(async () => {
    agent?.stop()
    await alice.logout()
    await fetch(`${HOMESERVER_URL}/_matrix/client/v3/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agentToken}` },
    }).catch(() => undefined)
    rmSync(storageDir, { recursive: true, force: true })
  })
  it('keeps encrypted control updates out of chat history and decrypts them through the bound channel', async () => {
    const management = { roomId: '', onMessage: async () => {} }
    if (!agent) {
      agent = new HeardAgent({
        homeserverUrl: HOMESERVER_URL,
        accessToken: agentToken,
        storageDir,
        ownerUserId: alice.userId,
        logLevel: 'silent',
        management,
      })
    }
    const conversation = await agent.client.createRoom({
      visibility: 'private',
      preset: 'private_chat',
      invite: [alice.userId],
      initial_state: [
        {
          type: 'm.room.encryption',
          state_key: '',
          content: { algorithm: 'm.megolm.v1.aes-sha2' },
        },
        {
          type: 'm.room.history_visibility',
          state_key: '',
          content: { history_visibility: 'invited' },
        },
        {
          type: 'au.heard.management',
          state_key: '',
          content: { version: 1, owner: alice.userId },
        },
        {
          type: 'au.heard.group',
          state_key: '',
          content: { kind: 'dm', version: 1, allowAgents: true },
        },
      ],
    })
    management.roomId = conversation
    await agent.start()
    let channelId: string | undefined
    const second = new HeardClient({
      homeserverUrl: HOMESERVER_URL,
      cryptoStore: 'memory',
      logLevel: 'silent',
    })
    try {
      await alice.join(conversation)
      await waitFor(async () =>
        (await agent!.client.getRoomState(conversation)).some(
          (e) =>
            e.type === 'm.room.member' &&
            e.state_key === alice.userId &&
            e.content.membership === 'join',
        ),
      )
      channelId = await ensureHermesChannel(agent.client, conversation, alice.userId, agentUserId)
      await waitFor(async () => {
        await joinManagementChannels(alice.matrix, alice.userId)
        return alice.matrix.getRoom(channelId!)?.getMyMembership() === 'join'
      })
      await waitFor(async () =>
        Boolean(managementChannel(alice.matrix, alice.matrix.getRoom(conversation)!, alice.userId)),
      )
      await second.login({ username: alice.userId, password: PASSWORD })
      await waitFor(async () =>
        Boolean(
          second.matrix.getRoom(conversation) &&
          managementChannel(second.matrix, second.matrix.getRoom(conversation)!, second.userId),
        ),
      )
      expect(dms(alice.matrix).map((room) => room.roomId)).not.toContain(channelId)
      const now = Date.now()
      await publishHermesChannel(
        agent.client,
        conversation,
        channelId,
        alice.userId,
        agentUserId,
        'au.heard.management.controls',
        {
          version: 1,
          expiresAt: now + 60_000,
          commands: [{ name: 'status', description: 'Private session controls' }],
          approvals: [],
        },
      )
      await waitFor(async () => {
        const channel = managementChannel(
          alice.matrix,
          alice.matrix.getRoom(conversation)!,
          alice.userId,
        )
        if (!channel) return false
        await Promise.all(
          channel
            .getLiveTimeline()
            .getEvents()
            .map((event) => alice.matrix.decryptEventIfNeeded(event).catch(() => undefined)),
        )
        return Boolean(
          managementControls(
            alice.matrix.getRoom(conversation)!,
            alice.userId,
            Date.now(),
            channel,
          ),
        )
      })
      await waitFor(async () => {
        const channel = managementChannel(
          second.matrix,
          second.matrix.getRoom(conversation)!,
          second.userId,
        )
        if (!channel) return false
        await Promise.all(
          channel
            .getLiveTimeline()
            .getEvents()
            .map((event) => second.matrix.decryptEventIfNeeded(event).catch(() => undefined)),
        )
        return Boolean(
          managementControls(
            second.matrix.getRoom(conversation)!,
            second.userId,
            Date.now(),
            channel,
          ),
        )
      })
      await agent.sendText(conversation, 'The conversation still works')
      await waitFor(async () =>
        roomMessages(alice.matrix.getRoom(conversation)!).some(
          (message) => message.body === 'The conversation still works',
        ),
      )
      const raw = await fetch(
        `${HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(channelId)}/messages?dir=b&limit=20`,
        { headers: { Authorization: `Bearer ${agentToken}` } },
      ).then((r) => r.text())
      expect(raw).toContain('m.room.encrypted')
      expect(raw).not.toContain('Private session controls')
      expect(
        alice.matrix
          .getRoom(conversation)!
          .getLiveTimeline()
          .getEvents()
          .some((e) => e.getType() === 'au.heard.management.controls'),
      ).toBe(false)
      expect(await ensureHermesChannel(agent.client, conversation, alice.userId, agentUserId)).toBe(
        channelId,
      )
    } finally {
      await second.logout()
      for (const id of [channelId, conversation])
        if (id) {
          await alice.matrix.leave(id).catch(() => undefined)
          await agent.client.leaveRoom(id).catch(() => undefined)
        }
      agent.stop()
      agent = null
    }
  }, 90_000)
})
async function waitFor(probe: () => Promise<boolean>, timeoutMs = 15_000) {
  const end = Date.now() + timeoutMs
  while (!(await probe())) {
    if (Date.now() > end) throw new Error('Channel integration timed out')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}
