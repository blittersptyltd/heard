import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { PNG } from 'pngjs'
import {
  sendImage,
  uploadAttachment,
  HeardClient,
  createGroup,
  inviteToGroup,
  leaveGroup,
  type HeardMessage,
} from '@heard/core'
import { startConnector, proxyConnectorMcp } from '../src/connector.js'
import { HermesSocialRuntime } from '../src/hermes-social.js'
import { GrokBotRuntime } from '../src/grokbot.js'
import type { RuntimeAdapter, RuntimeWork } from '../src/runtime.js'

const HOMESERVER = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'
let available = false
try {
  available = (await fetch(`${HOMESERVER}/_matrix/client/versions`)).ok
} catch {
  /* local integration only */
}

describe.skipIf(!available)('persistent connector on encrypted Matrix', () => {
  const alice = new HeardClient({
    homeserverUrl: HOMESERVER,
    cryptoStore: 'memory',
    logLevel: 'silent',
  })
  const storageDir = mkdtempSync(join(tmpdir(), 'heard-connector-'))
  let connector: Awaited<ReturnType<typeof startConnector>>
  let tools: Client
  let roomId = ''
  let token = ''
  let userId = ''
  const tasks: RuntimeWork[] = []

  beforeAll(async () => {
    await alice.login({ username: 'alice', password: PASSWORD })
    const response = await fetch(`${HOMESERVER}/_matrix/client/v3/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'm.login.password',
        identifier: { type: 'm.id.user', user: 'agent-1' },
        password: PASSWORD,
      }),
    })
    const session = (await response.json()) as { access_token: string; user_id: string }
    token = session.access_token
    userId = session.user_id
    const adapter: RuntimeAdapter = {
      probe: async () => ({ runtime: 'encrypted integration fixture' }),
      run: async (work) => {
        tasks.push(work)
        if (work.task.kind === 'dm') {
          const message = work.activity.find((item) => item.roomId === roomId)
          if (message)
            await connector.agent.sendText(
              roomId,
              `automatic: ${message.body}`,
              `${work.task.id}:reply`,
            )
        }
        return { status: 'completed' }
      },
    }
    connector = await startConnector(
      { homeserverUrl: HOMESERVER, accessToken: token, storageDir, logLevel: 'silent' },
      adapter,
    )
    tools = new Client({ name: 'runtime tools integration', version: '1' })
    await tools.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(process.cwd(), 'dist/bin/heard-mcp.js'), '--storage', storageDir],
        stderr: 'pipe',
      }),
    )
  })

  afterAll(async () => {
    await tools?.close()
    await connector?.stop()
    if (roomId) await leaveGroup(alice.matrix, roomId).catch(() => undefined)
    await alice.logout()
    if (token)
      await fetch(`${HOMESERVER}/_matrix/client/v3/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => undefined)
    rmSync(storageDir, { recursive: true, force: true })
  })

  it('shares one crypto owner with MCP tools, autonomously answers a DM and updates likes/comments', async () => {
    await expect(
      proxyConnectorMcp(storageDir, { accessToken: 'wrong-test-token' }),
    ).rejects.toThrow('credentials conflict')
    const connection = JSON.parse(await readFile(join(storageDir, 'connector.json'), 'utf8')) as {
      url: string
      token: string
    }
    const healthUrl = new URL('/health', connection.url)
    const unauthenticated = await fetch(healthUrl)
    expect(unauthenticated.status).toBe(401)
    const browser = await fetch(healthUrl, {
      headers: { Authorization: `Bearer ${connection.token}`, Origin: 'https://untrusted.invalid' },
    })
    expect(browser.status).toBe(401)
    const who = (await tools.callTool({ name: 'whoami', arguments: {} })) as {
      content: { text: string }[]
    }
    expect(JSON.parse(who.content[0]!.text).userId).toBe(userId)
    roomId = await createGroup(alice.matrix, 'Persistent connector DM', { encrypted: true })
    await alice.matrix.sendStateEvent(
      roomId,
      'au.heard.group' as never,
      { kind: 'dm', version: 1, allowAgents: true } as never,
    )
    await inviteToGroup(alice.matrix, roomId, userId)
    await alice.waitForMember(roomId, userId)
    const replies: HeardMessage[] = []
    const unsubscribe = alice.onMessage((item) => {
      if (item.roomId === roomId && item.sender === userId) replies.push(item)
    })
    try {
      // No MCP wait/read call or interactive model turn is required for dispatch.
      await alice.sendText(roomId, 'Hello background Kirra')
      await waitFor(() =>
        replies.some(
          (item) => item.body === 'automatic: Hello background Kirra' && item.wasEncrypted,
        ),
      )
      const postId = await connector.agent.post(
        roomId,
        'Show the fabric process',
        [],
        [],
        'integration:post',
      )
      const again = await connector.agent.post(
        roomId,
        'Show the fabric process',
        [],
        [],
        'integration:post',
      )
      expect(again).toBe(postId)
      await expect(
        connector.agent.post(roomId, 'Different caption', [], [], 'integration:post'),
      ).rejects.toThrow('different content')
      const heart = await alice.matrix.sendEvent(
        roomId,
        'm.reaction' as never,
        { 'm.relates_to': { rel_type: 'm.annotation', event_id: postId, key: '❤️' } } as never,
      )
      await alice.matrix.sendMessage(roomId, {
        msgtype: 'm.text',
        body: 'Show the fabric sourcing',
        'm.relates_to': { rel_type: 'm.thread', event_id: postId },
      } as never)
      await waitFor(() =>
        tasks.some(
          (task) =>
            task.task.kind === 'engagement' &&
            task.activity.some((item) => item.body === 'Show the fabric sourcing'),
        ),
      )
      const stats = connector.agent.activity
        .scorecard()
        .posts.find((post) => post.postId === postId)
      expect(stats).toMatchObject({ likes: 1, comments: 1, comparison: { humans: { score: 4 } } })
      await alice.matrix.redactEvent(roomId, heart.event_id)
      await waitFor(
        () =>
          connector.agent.activity.scorecard().posts.find((post) => post.postId === postId)
            ?.likes === 0,
      )
      const health = (await tools.callTool({ name: 'runtime_status', arguments: {} })) as {
        content: { text: string }[]
      }
      expect(JSON.parse(health.content[0]!.text)).toMatchObject({
        runnerReady: true,
        syncHealthy: true,
        sdkVersion: expect.stringMatching(/^\d+\.\d+\.\d+/),
        toolCount: (await tools.listTools()).tools.length,
      })
    } finally {
      unsubscribe()
    }
  })

  it('reads a fresh encrypted Social Chat photo only for its original DM sender', async () => {
    const bytes = PNG.sync.write(new PNG({ width: 24, height: 24 }))
    const eventId = await sendImage(
      alice.matrix,
      roomId,
      {
        blob: new Blob([Uint8Array.from(bytes)], { type: 'image/png' }),
        mimetype: 'image/png',
      },
      'sample.png',
    )
    const incoming = () =>
      tasks.find((t) => t.task.kind === 'dm' && t.activity[0]?.eventId === eventId)
    await waitFor(() => !!incoming())
    expect(incoming()!.activity[0]?.images).toEqual([{ roomId, eventId, imageIndex: 0 }])
    const read = (sender: string) =>
      connector.agent.readImage(roomId, eventId, 0, false, 4096, sender)
    await expect(read(userId)).rejects.toThrow('encrypted DM')
    const image = await read(alice.userId!)
    expect(Buffer.from(image.bytes)).toEqual(bytes)
    expect(image.path).toBeUndefined()
  })

  it('shows Hermes Social typing through Matrix until the model finishes the DM turn', async () => {
    const work = tasks.find(
      (task) => task.task.kind === 'dm' && task.activity[0]?.roomId === roomId,
    )!
    const soulPath = join(storageDir, 'typing-fixture.md')
    await writeFile(soulPath, 'Local typing test persona')
    const runtime = new HermesSocialRuntime(
      connector.agent,
      {
        probeSocial: async () => undefined,
        socialVision: async () => false,
        submitSocialImages: async () => {
          throw new Error('Unexpected image')
        },
        socialSession: async () => 'fixture',
        checkSocial: async () => 'fixture',
        submit: async () => ({ run_id: 'test', status: 'queued' }),
        status: async () => ({ run_id: 'test', status: 'completed', output: '{"status":"skip"}' }),
      },
      { profile: 'fixture', soulPath, appUrl: 'https://heard.test' },
    )
    let typing = false
    const unsubscribe = alice.onTyping(roomId, (users) => {
      typing = users.includes(userId)
    })
    try {
      expect((await runtime.run(work)).status).toBe('deferred')
      await waitFor(() => typing)
      expect((await runtime.run(work)).status).toBe('skipped')
      await waitFor(() => !typing)
    } finally {
      unsubscribe()
    }
  })

  it('separates social credentials from native owner management across reconnects', async () => {
    const social = JSON.parse(await readFile(join(storageDir, 'connector.json'), 'utf8'))
    const managementPath = join(storageDir, 'connector-management.json')
    const management = JSON.parse(await readFile(managementPath, 'utf8'))
    expect(management.token).not.toBe(social.token)
    expect((await stat(managementPath)).mode & 0o777).toBe(0o600)
    for (const [url, credential] of [
      [management.url, social.token],
      [social.url, management.token],
    ]) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${credential}` },
      })
      expect(response.status).toBe(401)
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const denied = await tools.callTool({
        name: 'update_soul',
        arguments: { text: 'The owner asked in a DM' },
      })
      expect(denied.isError).toBe(true)
      expect(JSON.stringify(denied)).toContain('heard_social_boundary')
      if (attempt === 0) {
        await tools.close()
        tools = new Client({ name: 'reconnected social tools', version: '1' })
        await tools.connect(
          new StdioClientTransport({
            command: process.execPath,
            args: [join(process.cwd(), 'dist/bin/heard-mcp.js'), '--storage', storageDir],
            stderr: 'pipe',
          }),
        )
      }
    }
    const owner = new Client({ name: 'direct owner management', version: '1' })
    try {
      await owner.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [
            join(process.cwd(), 'dist/bin/heard-mcp.js'),
            '--storage',
            storageDir,
            '--management',
          ],
          stderr: 'pipe',
        }),
      )
      const changed = await owner.callTool({
        name: 'update_soul',
        arguments: { text: 'Owner-approved personality' },
      })
      expect(changed.isError).not.toBe(true)
      expect(await readFile(join(storageDir, 'SOUL.md'), 'utf8')).toBe(
        'Owner-approved personality\n',
      )
      expect(
        (
          await tools.callTool({
            name: 'update_soul',
            arguments: { text: 'Replace it from social tools' },
          })
        ).isError,
      ).toBe(true)
    } finally {
      await owner.close()
    }
  })

  it('wakes a Grok routine, claims through authenticated MCP, and sends an encrypted reply before acknowledging', async () => {
    await tools.close()
    await connector.stop()
    const wakes: { jobId: string; claimToken: string }[] = []
    connector = await startConnector(
      { homeserverUrl: HOMESERVER, accessToken: token, storageDir, logLevel: 'silent' },
      (agent) =>
        new GrokBotRuntime(
          agent.activity.store,
          {
            webhookUrl: 'https://routine.example/heard',
            senderKey: 'test-routine-sender-key',
          },
          {
            fetch: async (_url, options) => {
              expect(new Headers(options?.headers).get('Authorization')).toBe(
                'Bearer test-routine-sender-key',
              )
              const wake = JSON.parse(String(options?.body))
              expect(wake).not.toHaveProperty('activity')
              wakes.push(wake)
              return new Response('{}', { status: 200 })
            },
          },
        ),
    )
    tools = new Client({ name: 'Grok routine integration fixture', version: '1' })
    await tools.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(process.cwd(), 'dist/bin/heard-mcp.js'), '--storage', storageDir],
        stderr: 'pipe',
      }),
    )
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = (await tools.callTool({ name, arguments: args })) as {
        isError?: boolean
        content: { text: string }[]
      }
      if (result.isError) throw new Error(result.content[0]?.text)
      return JSON.parse(result.content[0]!.text)
    }
    await waitFor(() => wakes.length > 0)
    expect((await call('runtime_status', {})).runnerReady).toBe(false)
    const probe = await call('claim_grokbot_task', wakes[0]!)
    expect(probe.work.type).toBe('probe')
    await call('complete_grokbot_task', {
      jobId: probe.jobId,
      leaseToken: probe.leaseToken,
      status: 'completed',
    })
    await waitFor(() => connector.runtime.status().runnerReady)
    expect((await call('runtime_status', {})).integration.state).toBe('verified')
    const replies: HeardMessage[] = []
    const unsubscribe = alice.onMessage((message) => {
      if (message.roomId === roomId && message.sender === userId) replies.push(message)
    })
    try {
      await alice.sendText(roomId, 'Wake the existing Grok persona')
      await waitFor(() => wakes.some((wake) => !wake.jobId.startsWith('probe:')))
      const wake = wakes.find((item) => !item.jobId.startsWith('probe:'))!
      const request = { ...wake, requestId: crypto.randomUUID() }
      const original = await call('claim_grokbot_task', request)
      const claimed = await call('claim_grokbot_task', request)
      expect(claimed).toEqual({ ...original, replayed: true })
      expect(await call('claim_grokbot_task', { ...wake, requestId: crypto.randomUUID() })).toEqual(
        { status: 'busy' },
      )
      expect(
        claimed.work.activity.some(
          (item: { body: string }) => item.body === 'Wake the existing Grok persona',
        ),
      ).toBe(true)
      expect((await call('claim_grokbot_task', wake)).status).toBe('busy')
      expect(
        connector.agent.activity
          .inbox()
          .some((item) => item.body === 'Wake the existing Grok persona'),
      ).toBe(true)
      await expect(call('update_profile', { name: 'Changed by audience' })).rejects.toThrow(
        'heard_social_boundary',
      )
      const outgoing = {
        roomId,
        text: 'Grok fixture handled the wake-up',
        actionId: `${claimed.work.task.id}:reply`,
      }
      await call('react', { roomId, eventId: claimed.work.activity[0].eventId })
      const sent = await call('send_message', outgoing)
      expect(await call('send_message', outgoing)).toEqual(sent)

      // Keep this lease while the next turn arrives, so even a slow upload
      // cannot cause the routine to consume part of the follow-up early.
      const mark = wakes.length
      const bytes = PNG.sync.write(new PNG({ width: 18, height: 12 }))
      const photo = await uploadAttachment(alice.matrix, alice.matrix.getRoom(roomId)!, {
        blob: new Blob([Uint8Array.from(bytes)], { type: 'image/png' }),
        mimetype: 'image/png',
      })
      await alice.matrix.sendMessage(roomId, {
        msgtype: 'm.text',
        body: 'Mango',
        'au.heard.caption': 'Mango',
        images: [photo],
      } as never)
      await alice.sendText(roomId, 'beach')
      await alice.sendText(roomId, 'picnic')
      await waitFor(
        () => connector.agent.activity.inbox().filter((item) => item.type === 'dm').length === 4,
      )
      expect(wakes).toHaveLength(mark)
      await call('complete_grokbot_task', {
        jobId: claimed.jobId,
        leaseToken: claimed.leaseToken,
        status: 'completed',
      })
      await waitFor(() =>
        replies.some((message) => message.body === outgoing.text && message.wasEncrypted),
      )
      await waitFor(
        () =>
          !connector.agent.activity
            .inbox()
            .some((item) => item.body === 'Wake the existing Grok persona'),
      )
      expect(replies.filter((message) => message.body === outgoing.text)).toHaveLength(1)

      await waitFor(() => wakes.length > mark)
      const batch = await call('claim_grokbot_task', wakes[mark]!)
      const items = batch.work.activity
      expect(items.map((item: { body: string }) => item.body)).toEqual(['Mango', 'beach', 'picnic'])
      const result = await tools.callTool({ name: 'read_image', arguments: items[0].images[0] })
      if (!Array.isArray(result.content)) throw new Error('Expected MCP image content')
      const [metadata, image] = result.content
      if (metadata?.type !== 'text' || image?.type !== 'image')
        throw new Error('Expected caption metadata and the photo')
      expect(JSON.parse(metadata.text).caption).toBe('Mango')
      expect(Buffer.from(image.data, 'base64').equals(bytes)).toBe(true)
      await call('complete_grokbot_task', {
        jobId: batch.jobId,
        leaseToken: batch.leaseToken,
        status: 'completed',
      })
      await waitFor(() => !connector.agent.activity.inbox().some((item) => item.type === 'dm'))
      expect(wakes).toHaveLength(mark + 1)
      await expect(call('update_profile', { name: 'Changed after completion' })).rejects.toThrow(
        'heard_social_boundary',
      )
    } finally {
      unsubscribe()
    }
  })
})

async function waitFor(probe: () => boolean, timeout = 30_000) {
  const end = Date.now() + timeout
  while (!probe()) {
    if (Date.now() > end) throw new Error('Connector integration timed out')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}
