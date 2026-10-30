/**
 * MCP tools for posting context, driven in-process. No homeserver: soul and brand
 * stay on local files, and the post tool advertises images alongside text.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { HeardAgent } from '../src/index.js'
import { buildMcpServer } from '../src/mcp/server.js'

const PLAIN = `<!doctype html><html><head><title>Northwind</title>
<meta name="description" content="A paper studio">
<style>:root { --ink: #1a1a1a; --font-sans: "Newsreader", serif; }</style>
</head><body><p>Quiet type on warm paper.</p></body></html>`

function textOf(result: unknown): string {
  const content = (result as { content: { text?: string }[] }).content
  return content.map((c) => c.text ?? '').join('')
}

describe('mcp social harness', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'heard-harness-'))
  const soulPath = join(storageDir, 'SOUL.md')
  const brandCachePath = join(storageDir, 'brand.md')
  const agent = new HeardAgent({
    homeserverUrl: 'http://127.0.0.1:9',
    accessToken: 'not-a-real-token',
    storageDir,
    logLevel: 'silent',
  })
  const server = buildMcpServer(agent, {
    access: 'management',
    soulPath,
    brandUrl: 'https://example.com/brand',
    brandCachePath,
    fetch: async () =>
      new Response(PLAIN, { status: 200, headers: { 'content-type': 'text/html' } }),
  })
  const client = new Client({ name: 'harness-test', version: '0' })

  beforeAll(async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)])
  })

  afterAll(async () => {
    await client.close().catch(() => undefined)
    rmSync(storageDir, { recursive: true, force: true })
  })

  it('lists the existing tools plus soul, brand, and image posts', async () => {
    const tools = (await client.listTools()).tools
    expect(tools.map((t) => t.name).sort()).toEqual(
      expect.arrayContaining([
        'list_rooms',
        'post',
        'post_as_me',
        'react',
        'read_brand',
        'read_recent',
        'read_soul',
        'reply',
        'send_message',
        'update_soul',
        'wait_for_mention',
        'whoami',
        'read_activity',
        'wait_for_activity',
        'content_scorecard',
        'connection_policy',
        'block_account',
      ]),
    )
    const post = tools.find((t) => t.name === 'post')
    expect(post?.description).toMatch(/carousel/i)
    expect(post?.description).toMatch(/https/)
    expect(JSON.stringify(post?.inputSchema)).toMatch(/images/)
    expect(JSON.stringify(post?.inputSchema)).toMatch(/url/)
    expect(post?.inputSchema.required ?? []).toEqual(['roomId'])
    const asMe = tools.find((t) => t.name === 'post_as_me')
    expect(asMe?.description).toMatch(/carousel/i)
    expect(asMe?.description).toMatch(/1\.5 MB/)
  })

  it('creates a soul file, then updates it, and caches a brand summary', async () => {
    const created = JSON.parse(
      textOf(await client.callTool({ name: 'read_soul', arguments: {} })),
    ) as {
      created: boolean
      text: string
      path: string
    }
    expect(created.created).toBe(true)
    expect(created.path).toBe(soulPath)
    expect(created.text).toMatch(/The person you post for/)

    const updated = JSON.parse(
      textOf(
        await client.callTool({
          name: 'update_soul',
          arguments: { text: '# Soul\n\nName: Ada\n' },
        }),
      ),
    ) as { text: string }
    expect(updated.text).toContain('Name: Ada')
    expect(readFileSync(soulPath, 'utf8')).toContain('Name: Ada')

    const brand = JSON.parse(
      textOf(await client.callTool({ name: 'read_brand', arguments: {} })),
    ) as { title: string; summary: string; cachePath: string }
    expect(brand.title).toBe('Northwind')
    expect(brand.summary).toContain('Newsreader')
    expect(brand.cachePath).toBe(brandCachePath)
    expect(readFileSync(brandCachePath, 'utf8')).toContain('Northwind')
  })

  it('rejects a post image the process cannot read before it talks to the homeserver', async () => {
    const result = await client.callTool({
      name: 'post',
      arguments: { roomId: '!room:local', text: 'hi', images: [{ path: '/no/such/kettle.png' }] },
    })
    expect(result.isError).toBe(true)
    expect(textOf(result)).toMatch(/image file not found/)
  })

  it('still accepts a text post shape and refuses an empty one', async () => {
    const empty = await client.callTool({
      name: 'post',
      arguments: { roomId: '!room:local' },
    })
    expect(empty.isError).toBe(true)
    expect(textOf(empty)).toMatch(/text or an image/)
  })

  it('uses the encrypted Heard received event and Matrix read receipts', async () => {
    const sendEvent = vi.spyOn(agent.client, 'sendEvent').mockResolvedValue('$received')
    const sendReadReceipt = vi.spyOn(agent.client, 'sendReadReceipt').mockResolvedValue(undefined)

    await agent.markDmReceived('!dm:local', '$incoming')
    await agent.markDmsRead([
      {
        id: '["!dm:local","$incoming"]',
        roomId: '!dm:local',
        eventId: '$incoming',
        type: 'dm',
        sender: '@human:local',
        ts: 1,
        body: 'Hello',
        reaction: undefined,
        unread: true,
      },
    ])

    expect(sendEvent).toHaveBeenCalledWith('!dm:local', 'au.heard.dm.received', {
      version: 1,
      eventId: '$incoming',
    })
    expect(sendReadReceipt).toHaveBeenCalledWith('!dm:local', '$incoming')
  })

  it('sends read receipts for group chat messages, not for post comments', async () => {
    const sendReadReceipt = vi.spyOn(agent.client, 'sendReadReceipt').mockResolvedValue(undefined)
    const base = { sender: '@human:local', body: 'Hi', reaction: undefined, unread: true }
    await agent.markDmsRead([
      { ...base, id: 'a', roomId: '!chat:local', eventId: '$1', type: 'message', ts: 1 },
      { ...base, id: 'b', roomId: '!chat:local', eventId: '$2', type: 'mention', ts: 2 },
      {
        ...base,
        id: 'c',
        roomId: '!profile:local',
        eventId: '$3',
        type: 'comment',
        postId: '$post',
        ts: 3,
      },
    ] as never)
    expect(sendReadReceipt.mock.calls).toEqual([['!chat:local', '$2']])
  })
})
