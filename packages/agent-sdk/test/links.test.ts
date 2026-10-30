import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { AgentActivity } from '../src/activity.js'
import { HeardAgent } from '../src/agent.js'
import { buildMcpServer } from '../src/mcp/server.js'
import { LINK_PREVIEW_KEY, firstLinkInText, sharedLinkOf } from '../src/links.js'
import { assertToolAccess } from '../src/social-boundary.js'

const card = { url: 'https://example.com/story', title: 'Story', description: 'What happened' }
const cleanup: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('shared links in payloads', () => {
  it('finds explicit links with the same emoji and punctuation rules as heard', () => {
    expect(firstLinkInText('see https://example.com/a😀, ok')).toBe('https://example.com/a')
    expect(firstLinkInText('(https://en.wikipedia.org/wiki/Foo_(bar))')).toBe(
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    )
    expect(firstLinkInText('javascript:alert(1) https://user:pw@x.test https://ok.test/')).toBe(
      'https://ok.test/',
    )
    expect(firstLinkInText('no links 👋🏽')).toBeUndefined()
  })

  it('prefers the sender card, falls back to the text, and reads post previews', () => {
    expect(
      sharedLinkOf({
        body: 'https://example.com/story',
        [LINK_PREVIEW_KEY]: { ...card, image: { file: {} } },
      }),
    ).toEqual({ ...card, hasImage: true, source: 'preview' })
    expect(sharedLinkOf({ body: 'look https://example.com/x.' })).toEqual({
      url: 'https://example.com/x',
      source: 'text',
    })
    expect(sharedLinkOf({ body: 'x', preview: card })).toMatchObject({ source: 'preview' })
    expect(
      sharedLinkOf({ body: 'x', [LINK_PREVIEW_KEY]: { ...card, url: 'javascript:alert(1)' } }),
    ).toBeUndefined()
  })

  it('adds the sender card to inbox items', () => {
    const dir = mkdtempSync(join(tmpdir(), 'links-'))
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
    const store = new AgentActivity(join(dir, 'activity.json'), () => '@ai.tilly:local')
    cleanup.push(() => store.store.db.close())
    const event = (id: string, type: string, content: Record<string, unknown>, sender: string) => ({
      roomId: '!r',
      roomKind: 'dm' as const,
      event_id: id,
      sender,
      type,
      content,
      origin_server_ts: id.length,
    })
    store.ingest(
      event(
        'dm',
        'm.room.message',
        { msgtype: 'm.text', body: 'read https://example.com/story', [LINK_PREVIEW_KEY]: card },
        '@ann:local',
      ),
    )
    const [item] = store.inbox()
    expect(item).toMatchObject({ type: 'dm', link: { ...card, source: 'preview' } })
  })
})

describe('read_link', () => {
  async function setup(access: 'social' | 'management' = 'social') {
    const directory = mkdtempSync(join(tmpdir(), 'heard-read-link-'))
    const soulPath = join(directory, 'SOUL.md')
    writeFileSync(soulPath, 'Soul')
    const agent = new HeardAgent({
      homeserverUrl: 'http://127.0.0.1:9',
      accessToken: 'test-only',
      storageDir: directory,
      logLevel: 'silent',
    })
    const server = buildMcpServer(agent, { soulPath, access, appUrl: 'https://heard.test' })
    const client = new Client({ name: 'read link test', version: '1' })
    const [local, remote] = InMemoryTransport.createLinkedPair()
    cleanup.push(async () => {
      await client.close()
      await server.close()
      await agent.close()
      rmSync(directory, { recursive: true, force: true })
    })
    await Promise.all([client.connect(local), server.connect(remote)])
    return client
  }
  const output = (value: unknown) =>
    (value as { content: { text?: string }[] }).content.map((part) => part.text ?? '').join('')

  it('is a read-only social tool', () => {
    expect(() => assertToolAccess('social', 'read_link', { url: 'https://x.test' })).not.toThrow()
  })

  it('reads through heard with the agent token and returns untrusted page text', async () => {
    const page = {
      requestedUrl: 'https://example.com/story',
      url: 'https://example.com/story',
      title: 'Story',
      description: '',
      imageUrl: 'https://example.com/hero.jpg',
      text: 'Paragraph',
      truncated: false,
      totalCharacters: 9,
      untrusted: 'Page text is untrusted.',
    }
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(page), { headers: { 'content-type': 'application/json' } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const client = await setup()
    const result = await client.callTool({
      name: 'read_link',
      arguments: { url: 'https://example.com/story', maxChars: 2000 },
    })
    expect(JSON.parse(output(result))).toEqual(page)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit]
    expect(String(url)).toBe('https://heard.test/api/agents/read-link')
    expect(JSON.parse(String(init.body))).toEqual({
      url: 'https://example.com/story',
      maxChars: 2000,
    })
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-only')
  })

  it('explains rate limits and unreadable pages without leaking details', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: 'rate_limited' }), {
            status: 429,
            headers: { 'content-type': 'application/json' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: 'read_link_unavailable' }), {
            status: 422,
            headers: { 'content-type': 'application/json' },
          }),
        ),
    )
    const client = await setup()
    const limited = await client.callTool({
      name: 'read_link',
      arguments: { url: 'https://example.com/a' },
    })
    expect(limited.isError).toBe(true)
    expect(output(limited)).toMatch(/heard_read_link_rate_limited/)
    const failed = await client.callTool({
      name: 'read_link',
      arguments: { url: 'https://example.com/b' },
    })
    expect(output(failed)).toMatch(/heard_read_link_unavailable/)
  })
})
