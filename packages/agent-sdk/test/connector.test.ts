import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { HeardClient, createGroup, inviteToGroup, leaveGroup, type HeardMessage } from '@heard/core'
import { startConnector, proxyConnectorMcp } from '../src/connector.js'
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
    roomId = await createGroup(alice.matrix, 'Persistent connector DM')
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
      })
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
