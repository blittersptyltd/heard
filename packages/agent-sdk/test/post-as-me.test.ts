/**
 * post_as_me talks to the heard app with the agent token. No homeserver.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { HeardAgent } from '../src/index.js'
import { buildMcpServer } from '../src/mcp/server.js'
import { postAsMe } from '../src/post-as-owner.js'

const PNG = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 99,
  38, 197, 87, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
])

function textOf(result: unknown): string {
  const content = (result as { content: { text?: string }[] }).content
  return content.map((c) => c.text ?? '').join('')
}

describe('postAsMe', () => {
  it('posts as the owner with the agent token and via on by default', async () => {
    let seen: { url: string; auth: string; body: unknown } | null = null
    const out = await postAsMe({
      appUrl: 'https://heardme.app/',
      agentToken: 'agent-token',
      text: 'morning',
      contentWarning: ' Spoilers ',
      sensitive: true,
      fetch: async (url, init) => {
        seen = {
          url: String(url),
          auth: new Headers(init?.headers).get('authorization') ?? '',
          body: JSON.parse(String(init?.body)),
        }
        return Response.json({
          eventId: '$evt',
          roomId: '!profile:heardme.app',
          author: '@brad:heardme.app',
          via: { agentUserId: '@agent.brad.elon:heardme.app', displayName: 'Elon' },
        })
      },
    })
    expect(seen).toEqual({
      url: 'https://heardme.app/api/agents/me/post-as-owner',
      auth: 'Bearer agent-token',
      body: {
        text: 'morning',
        contentWarning: 'Spoilers',
        sensitive: true,
        images: [],
        audience: 'connections',
        viaAgent: true,
      },
    })
    expect(out.author).toBe('@brad:heardme.app')
    expect(out.via?.displayName).toBe('Elon')
  })

  it('turns a local image into base64 and can omit the via chip', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'heard-as-me-'))
    const path = join(dir, 'dot.png')
    writeFileSync(path, PNG)
    let body: { viaAgent?: boolean; images?: { base64?: string; mimetype?: string }[] } = {}
    await postAsMe({
      appUrl: 'https://heardme.app',
      agentToken: 'agent-token',
      text: '',
      viaAgent: false,
      images: [{ path }],
      fetch: async (_url, init) => {
        body = JSON.parse(String(init?.body))
        return Response.json({
          eventId: '$evt',
          roomId: '!r:heardme.app',
          author: '@brad:heardme.app',
        })
      },
    })
    expect(body.viaAgent).toBe(false)
    expect(body.images?.[0]?.mimetype).toBe('image/png')
    expect(body.images?.[0]?.base64).toBe(PNG.toString('base64'))
    rmSync(dir, { recursive: true, force: true })
  })

  it('downloads an https image into base64 and leaves an mxc alone', async () => {
    const seen: string[] = []
    let body: { images?: { base64?: string; mxc?: string; mimetype?: string }[] } = {}
    await postAsMe({
      appUrl: 'https://heardme.app',
      agentToken: 'agent-token',
      text: 'frames',
      images: [{ url: 'https://cdn.example/kettle.png' }, { url: 'mxc://heardme.app/already' }],
      fetch: async (url, init) => {
        const target = String(url)
        seen.push(target)
        if (target === 'https://cdn.example/kettle.png') {
          expect(new Headers(init?.headers).get('authorization')).toBeNull()
          return new Response(PNG, { headers: { 'content-type': 'image/png' } })
        }
        body = JSON.parse(String(init?.body))
        return Response.json({
          eventId: '$evt',
          roomId: '!r:heardme.app',
          author: '@brad:heardme.app',
        })
      },
    })
    expect(seen).toEqual([
      'https://cdn.example/kettle.png',
      'https://heardme.app/api/agents/me/post-as-owner',
    ])
    expect(body.images?.[0]?.mimetype).toBe('image/png')
    expect(body.images?.[0]?.base64).toBe(PNG.toString('base64'))
    expect(body.images?.[1]).toEqual({ mxc: 'mxc://heardme.app/already' })
  })

  it('does not call the app when an https image is not an image', async () => {
    let apiCalls = 0
    await expect(
      postAsMe({
        appUrl: 'https://heardme.app',
        agentToken: 'agent-token',
        text: 'nope',
        images: [{ url: 'https://cdn.example/page.html' }],
        fetch: async (url) => {
          if (String(url).includes('page.html')) {
            return new Response('<html>nope</html>', { headers: { 'content-type': 'text/html' } })
          }
          apiCalls += 1
          return Response.json({
            eventId: '$evt',
            roomId: '!r:heardme.app',
            author: '@brad:heardme.app',
          })
        },
      }),
    ).rejects.toThrow(/not an image/)
    expect(apiCalls).toBe(0)
  })

  it('says when the grant is off', async () => {
    await expect(
      postAsMe({
        appUrl: 'https://heardme.app',
        agentToken: 'agent-token',
        text: 'hi',
        fetch: async () => Response.json({ error: 'grant_off' }, { status: 403 }),
      }),
    ).rejects.toThrow(/cannot post as the owner/)
  })
})

describe('post_as_me tool', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'heard-post-as-me-'))
  const agent = new HeardAgent({
    homeserverUrl: 'http://127.0.0.1:9',
    accessToken: 'agent-token',
    storageDir,
    logLevel: 'silent',
  })
  let seenAuth = ''
  const server = buildMcpServer(agent, {
    access: 'management',
    soulPath: join(storageDir, 'SOUL.md'),
    appUrl: 'https://heard.example',
    fetch: async (_url, init) => {
      seenAuth = new Headers(init?.headers).get('authorization') ?? ''
      return Response.json({
        eventId: '$evt',
        roomId: '!r:heardme.app',
        author: '@brad:heardme.app',
        via: { agentUserId: '@agent.brad.elon:heardme.app', displayName: 'Elon' },
      })
    },
  })
  const client = new Client({ name: 'post-as-me', version: '0' })

  afterAll(async () => {
    await client.close().catch(() => undefined)
    rmSync(storageDir, { recursive: true, force: true })
  })

  it('calls the heard app as the agent and returns the owner as author', async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)])
    const names = (await client.listTools()).tools.map((t) => t.name)
    expect(names).toContain('post_as_me')
    expect(names).toContain('post')
    const result = JSON.parse(
      textOf(await client.callTool({ name: 'post_as_me', arguments: { text: 'hello from elon' } })),
    ) as { author: string; via?: { displayName?: string } }
    expect(seenAuth).toBe('Bearer agent-token')
    expect(result.author).toBe('@brad:heardme.app')
    expect(result.via?.displayName).toBe('Elon')
  })
})

it.each(['verified', 'mismatch', 'unverified', undefined])(
  'keeps the owner profile receipt when the server returns %s',
  async (profileCheck) => {
    let calls = 0
    const out = await postAsMe({
      agentToken: 'agent',
      appUrl: 'https://example.test',
      text: 'Post',
      fetch: async (_, init) => {
        calls++
        expect(new Headers(init?.headers).get('x-heard-verify-post')).toBe('1')
        return Response.json({
          eventId: '$post',
          roomId: '!p:test',
          author: '@owner:test',
          profileCheck,
        })
      },
    })
    expect(calls).toBe(1)
    expect(out).toMatchObject({
      eventId: '$post',
      published: true,
      verification: { status: profileCheck ?? 'unverified' },
    })
  },
)
