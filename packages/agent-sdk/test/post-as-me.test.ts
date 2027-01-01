import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { registerDirectHerdTools } from '../src/herd-management.js'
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

describe('private Hermes profile publishing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'heard-private-post-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const images = [2, 1, 3].map((index) => {
    const path = join(dir, index + '.png')
    const bytes = Buffer.concat([PNG, Buffer.alloc(index)])
    writeFileSync(path, bytes)
    return { path, base64: bytes.toString('base64') }
  })
  const allowed = {
    credentialReady: true,
    profilePosts: { granted: true, available: true },
    herds: [],
  }
  async function setup(access: object, profileCheck = 'verified') {
    const server = new McpServer({ name: 'private', version: '1' })
    const client = new Client({ name: 'test', version: '1' })
    const paths: string[] = []
    const writes: Record<string, unknown>[] = []
    registerDirectHerdTools(server, async () => ({
      appUrl: 'https://heard.test',
      agentToken: 'test-only',
      fetch: async (url, init) => {
        const path = new URL(String(url)).pathname
        paths.push(path)
        if (path.endsWith('/access')) return Response.json(access)
        expect(path).toBe('/api/agents/me/post-as-owner')
        expect(new Headers(init?.headers).get('x-heard-verify-post')).toBe('1')
        writes.push(JSON.parse(String(init?.body)))
        return Response.json({
          eventId: '$post',
          roomId: '!profile:test',
          author: '@owner:test',
          profileCheck,
        })
      },
    }))
    const [a, b] = InMemoryTransport.createLinkedPair()
    await Promise.all([client.connect(a), server.connect(b)])
    return {
      paths,
      writes,
      inspect: async (args: Record<string, string>) =>
        JSON.parse(textOf(await client.callTool({ name: 'herd_tools', arguments: args }))),
      send: (args: object) =>
        client.callTool({
          name: 'herd_action',
          arguments: { name: 'post_as_me', arguments: args },
        }),
      close: async () => {
        await client.close()
        await server.close()
      },
    }
  }
  it.each(['everyone', 'connections', undefined])(
    'discovers profile access and checks ordered attachments with %s',
    async (audience) => {
      const api = await setup(allowed)
      try {
        expect((await api.inspect({})).profilePosts).toEqual(allowed.profilePosts)
        const { inputSchema } = await api.inspect({ name: 'post_as_me' })
        expect(inputSchema.required ?? []).not.toContain('herdId')
        expect(inputSchema.properties.audience.enum).toEqual(['connections', 'everyone'])
        const text = audience ? '# Heading\n\nLine 1  \nLine 2' : undefined
        const result = await api.send({
          text,
          audience,
          images: images.map(({ path }) => ({ path })),
          sensitive: true,
        })
        expect(JSON.parse(textOf(result))).toMatchObject({
          published: true,
          eventId: '$post',
          verification: { status: 'verified' },
        })
        expect(api.writes).toHaveLength(1)
        expect(api.writes[0]).not.toHaveProperty('herdId')
        expect(api.writes[0]).toMatchObject({
          audience: audience ?? 'connections',
          text: text ?? '',
          images: images.map(({ base64 }) => ({ base64 })),
          sensitive: true,
        })
      } finally {
        await api.close()
      }
    },
  )
  it('refuses ambiguous or empty drafts before access or upload', async () => {
    const api = await setup(allowed)
    try {
      for (const invalid of [
        {},
        { text: ' ', images: [] },
        { text: 'x', herdId: '' },
        { text: 'x', audience: 'public' },
        { text: 'x', audience: 'everyone', herdId: '!x:test' },
        { images: Array(7).fill({ path: 'file' }) },
        { text: 'x', roomId: '!x:test' },
      ])
        expect((await api.send(invalid)).isError).toBe(true)
      expect(api.paths).toEqual([])
      expect((await api.send({ herdId: '!other:test', text: 'x' })).isError).toBe(true)
      expect(api.writes).toEqual([])
    } finally {
      await api.close()
    }
  })
  it.each([
    { herds: [{ roomId: '!x:test', canPost: true }], credentialReady: true },
    { ...allowed, profilePosts: { granted: false, available: true } },
    { ...allowed, profilePosts: { granted: true, available: false } },
    { ...allowed, credentialReady: false },
  ])('checks profile permission separately before touching any path', async (access) => {
    const api = await setup(access)
    try {
      const result = await api.send({ images: [{ path: '/missing/path.png' }] })
      expect(result.isError).toBe(true)
      expect(textOf(result)).toMatch(/grant_off|publish_unavailable/)
      expect(api.paths).toEqual(['/api/agents/me/access'])
    } finally {
      await api.close()
    }
  })
  it.each(['mismatch', 'unverified'])('retains a %s receipt and never retries', async (status) => {
    const api = await setup(allowed, status)
    try {
      const result = await api.send({ text: 'Private draft' })
      expect(JSON.parse(textOf(result))).toMatchObject({
        published: true,
        eventId: '$post',
        verification: { status },
      })
      expect(textOf(result)).not.toContain('Private draft')
      expect(api.paths).toEqual(['/api/agents/me/access', '/api/agents/me/post-as-owner'])
    } finally {
      await api.close()
    }
  })
})
