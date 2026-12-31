import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { HeardAgent } from '../src/agent.js'
import { PersonaActions } from '../src/persona.js'
import { buildMcpServer } from '../src/mcp/server.js'
import { type McpAccess, toolListedFor } from '../src/social-boundary.js'
import {
  appendPostLog,
  assertPublisherImagePath,
  inQuietHours,
  POSTING_PAUSED_FILE,
  publishingPolicySchema,
  publishRefusal,
  readPostLog,
  readPublishingPolicy,
  writePublishingPolicy,
} from '../src/publishing.js'
import { secureStorage } from '../src/storage-permissions.js'
import { readConnection } from '../src/connector-proxy.js'

const cleanup: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})
function tempDir() {
  const directory = mkdtempSync(join(tmpdir(), 'heard-publisher-'))
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}
async function setup(access: McpAccess) {
  const directory = tempDir()
  // Deterministic: no quiet hours unless a test sets them.
  writePublishingPolicy(directory, { quietHours: null, dailyCap: 2 })
  const agent = new HeardAgent({
    homeserverUrl: 'http://127.0.0.1:9',
    accessToken: 'test-only',
    storageDir: directory,
    ownerUserId: '@owner:example.test',
    logLevel: 'silent',
  })
  const server = buildMcpServer(agent, {
    soulPath: join(directory, 'SOUL.md'),
    access,
    storageDir: directory,
  })
  const client = new Client({ name: 'publisher test', version: '1' })
  const [local, remote] = InMemoryTransport.createLinkedPair()
  cleanup.push(async () => {
    await client.close()
    await server.close()
    await agent.close()
  })
  await Promise.all([client.connect(local), server.connect(remote)])
  return { client, agent, directory }
}
function output(value: unknown) {
  return (value as { content: { text?: string }[] }).content.map((part) => part.text ?? '').join('')
}

it('management exposes delegated herd editing and deletion without changing normal edit responses', async () => {
  const edit = vi.spyOn(PersonaActions.prototype, 'editPost').mockResolvedValue('$change')
  const remove = vi
    .spyOn(PersonaActions.prototype, 'deletePost')
    .mockResolvedValue({ eventId: '$original' })
  const { client } = await setup('management')
  const args = { roomId: '!herd:test', eventId: '$original' }
  const result = await client.callTool({ name: 'edit_post', arguments: { ...args, text: 'new' } })
  expect(JSON.parse(output(result))).toEqual({ eventId: '$change' })
  expect(edit).toHaveBeenLastCalledWith(args.roomId, args.eventId, 'new', false, {})
  await client.callTool({
    name: 'edit_post',
    arguments: { ...args, text: 'new', asOwner: true, sensitive: false },
  })
  expect(edit).toHaveBeenLastCalledWith(args.roomId, args.eventId, 'new', true, {
    sensitive: false,
  })
  await client.callTool({ name: 'delete_post', arguments: { ...args, asOwner: true } })
  expect(remove).toHaveBeenCalledWith(args.roomId, args.eventId, true)
})

it('publisher lists only post_to_profile, publishing_policy and read tools', async () => {
  const { client } = await setup('publisher')
  const names = (await client.listTools()).tools.map((tool) => tool.name)
  expect(names).toContain('post_to_profile')
  expect(names).toContain('publishing_policy')
  expect(names).toContain('read_recent')
  for (const name of [
    'send_message',
    'reply',
    'reply_dm',
    'react',
    'engage_post',
    'send_dm',
    'update_profile',
    'update_soul',
    'edit_post',
    'delete_post',
    'post',
    'post_video',
    'post_as_me',
    'join_group',
    'request_connection',
    'block_account',
    'claim_grokbot_task',
    'acknowledge_activity',
    'tag_post_content',
  ])
    expect(names).not.toContain(name)
  const status = JSON.parse(
    output(await client.callTool({ name: 'runtime_status', arguments: {} })),
  ) as { toolAccess: string; toolCount: number }
  expect(status).toMatchObject({ toolAccess: 'publisher', toolCount: names.length })
})

it('social includes live persona status and capability-scoped private tasks without publishing_policy; management lists it', async () => {
  const social = await setup('social')
  const management = await setup('management')
  const socialNames = (await social.client.listTools()).tools.map((tool) => tool.name)
  expect(socialNames).toContain('persona_status')
  expect(socialNames).toContain('assistant_access')
  expect(socialNames).not.toContain('publishing_policy')
  expect((await management.client.listTools()).tools.map((tool) => tool.name)).toContain(
    'publishing_policy',
  )
  expect(toolListedFor('social', 'post_to_profile')).toBe(false)
})

it('refuses unlisted tools on a publisher connection before any side effect', async () => {
  const { client, agent } = await setup('publisher')
  const send = vi.spyOn(agent.client, 'sendEvent')
  for (const [name, args] of [
    ['send_message', { roomId: '!r:test', text: 'hi' }],
    ['update_profile', { name: 'Changed' }],
    ['delete_post', { roomId: '!r:test', eventId: '$e' }],
  ] as const) {
    const result = await client.callTool({ name, arguments: args })
    expect(output(result)).toContain('heard_publisher_boundary')
  }
  expect(send).not.toHaveBeenCalled()
})

it('publisher may pause but never unpause or raise the cap', async () => {
  const { client, directory } = await setup('publisher')
  const paused = await client.callTool({
    name: 'publishing_policy',
    arguments: { paused: true, pausedReason: 'scheduler drift' },
  })
  expect(JSON.parse(output(paused))).toMatchObject({
    policy: { paused: true, pausedReason: 'scheduler drift' },
  })
  for (const args of [{ paused: false }, { dailyCap: 10 }, { quietHours: null }]) {
    const refused = await client.callTool({ name: 'publishing_policy', arguments: args })
    expect(output(refused)).toContain('heard_publisher_boundary')
  }
  expect(readPublishingPolicy(directory)).toMatchObject({ paused: true, dailyCap: 2 })
})

it('management can change the publishing policy', async () => {
  const { client, directory } = await setup('management')
  await client.callTool({
    name: 'publishing_policy',
    arguments: {
      dailyCap: 5,
      quietHours: { start: '21:30', end: '06:00' },
      timeZone: 'Australia/Sydney',
    },
  })
  expect(readPublishingPolicy(directory)).toMatchObject({
    dailyCap: 5,
    quietHours: { start: '21:30', end: '06:00' },
    timeZone: 'Australia/Sydney',
  })
  expect(statSync(join(directory, 'publishing-policy.json')).mode & 0o777).toBe(0o600)
})

it('enforces pause, kill switch and the rolling cap on publisher posts, and logs every attempt', async () => {
  const { client, agent, directory } = await setup('publisher')
  vi.spyOn(PersonaActions.prototype, 'profileRoom').mockResolvedValue('!profile:test')
  const post = vi.spyOn(agent, 'post').mockResolvedValue('$posted')
  const publish = (text: string) =>
    client.callTool({ name: 'post_to_profile', arguments: { text, audience: 'connections' } })

  writeFileSync(join(directory, POSTING_PAUSED_FILE), '')
  expect(output(await publish('first'))).toContain('heard_publishing_policy')
  expect(post).not.toHaveBeenCalled()
  rmSync(join(directory, POSTING_PAUSED_FILE))

  writePublishingPolicy(directory, { paused: true })
  expect(output(await publish('second'))).toContain('paused by the owner')
  expect(post).not.toHaveBeenCalled()
  writePublishingPolicy(directory, { paused: false })

  expect(JSON.parse(output(await publish('one')))).toMatchObject({ eventId: '$posted' })
  expect(JSON.parse(output(await publish('two')))).toMatchObject({ eventId: '$posted' })
  expect(output(await publish('three'))).toContain('Daily cap reached: 2 of 2')
  expect(post).toHaveBeenCalledTimes(2)

  const log = readPostLog(directory)
  expect(log.map((record) => record.outcome)).toEqual([
    'refused',
    'refused',
    'posted',
    'posted',
    'refused',
  ])
  expect(log[2]).toMatchObject({
    access: 'publisher',
    tool: 'post_to_profile',
    eventId: '$posted',
    chars: 3,
  })
  // The log never stores the post text itself.
  expect(readFileSync(join(directory, 'post-log.jsonl'), 'utf8')).not.toContain('"one"')
  expect(statSync(join(directory, 'post-log.jsonl')).mode & 0o777).toBe(0o600)
})

it('management posts are logged but not capped', async () => {
  const { client, agent, directory } = await setup('management')
  writePublishingPolicy(directory, { paused: true, dailyCap: 0 })
  vi.spyOn(PersonaActions.prototype, 'profileRoom').mockResolvedValue('!profile:test')
  vi.spyOn(agent, 'post').mockResolvedValue('$owner')
  const result = await client.callTool({
    name: 'post_to_profile',
    arguments: {
      text: 'owner post',
      audience: 'connections',
      contentWarning: 'Spoilers',
      sensitive: true,
    },
  })
  expect(agent.post).toHaveBeenCalledWith('!profile:test', 'owner post', [], [], undefined, {
    contentWarning: 'Spoilers',
    sensitive: true,
  })
  expect(JSON.parse(output(result))).toMatchObject({ eventId: '$owner' })
  expect(readPostLog(directory)).toMatchObject([{ access: 'management', outcome: 'posted' }])
})

it('quiet hours wrap past midnight in the policy time zone', () => {
  const policy = publishingPolicySchema.parse({
    quietHours: { start: '22:00', end: '07:00' },
    timeZone: 'Australia/Sydney',
  })
  // 1 Nov 2026 is AEDT (UTC+11).
  expect(inQuietHours(policy, new Date('2026-11-01T12:30:00Z'))).toBe(true) // 23:30
  expect(inQuietHours(policy, new Date('2026-11-01T19:30:00Z'))).toBe(true) // 06:30
  expect(inQuietHours(policy, new Date('2026-11-01T20:00:00Z'))).toBe(false) // 07:00
  expect(inQuietHours(policy, new Date('2026-11-01T01:00:00Z'))).toBe(false) // 12:00
  expect(inQuietHours({ ...policy, quietHours: null }, new Date('2026-11-01T12:30:00Z'))).toBe(
    false,
  )
})

it('fails closed on a damaged policy and counts only the last 24 hours', () => {
  const directory = tempDir()
  writeFileSync(join(directory, 'publishing-policy.json'), '{not json')
  expect(publishRefusal(directory)).toContain('paused')
  writePublishingPolicy(directory, { paused: false, quietHours: null, dailyCap: 1 })
  const now = new Date('2026-11-02T00:00:00Z')
  appendPostLog(directory, {
    access: 'publisher',
    tool: 'post_to_profile',
    outcome: 'posted',
    text: 'old',
    images: 0,
    at: new Date('2026-10-31T23:00:00Z'),
  })
  expect(publishRefusal(directory, now)).toBeUndefined()
  appendPostLog(directory, {
    access: 'publisher',
    tool: 'post_to_profile',
    outcome: 'posted',
    text: 'recent',
    images: 0,
    at: new Date('2026-11-01T12:00:00Z'),
  })
  expect(publishRefusal(directory, now)).toContain('Daily cap reached')
})

it('keeps publisher image paths inside the media directory', () => {
  const directory = tempDir()
  mkdirSync(join(directory, 'drafts'))
  expect(() => assertPublisherImagePath(directory, 'drafts/a.png')).not.toThrow()
  expect(() =>
    assertPublisherImagePath(directory, join(directory, 'drafts', 'b.jpg')),
  ).not.toThrow()
  for (const path of ['persona.json', '../x.png', '/etc/passwd', 'drafts/../persona.json'])
    expect(() => assertPublisherImagePath(directory, path)).toThrow('heard_publishing_policy')
})

it('secureStorage makes the crypto store and sync state owner-only', () => {
  const directory = tempDir()
  mkdirSync(join(directory, 'crypto'), { mode: 0o755 })
  for (const file of ['crypto/matrix-sdk-crypto.sqlite3', 'crypto/bot-sdk.json', 'bot.json'])
    writeFileSync(join(directory, file), '{}', { mode: 0o644 })
  secureStorage(directory)
  expect(statSync(directory).mode & 0o777).toBe(0o700)
  expect(statSync(join(directory, 'crypto')).mode & 0o777).toBe(0o700)
  for (const file of ['crypto/matrix-sdk-crypto.sqlite3', 'crypto/bot-sdk.json', 'bot.json'])
    expect(statSync(join(directory, file)).mode & 0o777).toBe(0o600)
})

it('publisher proxies read their own connection file, never the social or management one', async () => {
  const directory = tempDir()
  const connection = (path: string) => ({
    url: `http://127.0.0.1:1/${path}`,
    token: 't'.repeat(43),
    pid: process.pid,
    homeserverUrl: 'http://127.0.0.1:9',
    matrixTokenHash: 'a'.repeat(64),
    ready: true,
  })
  writeFileSync(join(directory, 'connector.json'), JSON.stringify(connection('mcp')))
  writeFileSync(
    join(directory, 'connector-management.json'),
    JSON.stringify(connection('management/mcp')),
  )
  expect(await readConnection(directory, 'publisher')).toBeUndefined()
  writeFileSync(
    join(directory, 'connector-publisher.json'),
    JSON.stringify(connection('publisher/mcp')),
  )
  expect((await readConnection(directory, 'publisher'))?.url).toContain('/publisher/mcp')
  expect((await readConnection(directory, true))?.url).toContain('/management/mcp')
  expect((await readConnection(directory))?.url).toMatch(/\/mcp$/)
})

it.each(['post', 'post_to_profile', 'post_video'])(
  'automatically checks saved source for %s',
  async (name) => {
    const { agent, client } = await setup(name === 'post_to_profile' ? 'publisher' : 'management')
    const roomId = '!profile:test'
    const eventId = '$sent'
    const sender = '@writer:test'
    const text = '# Heading\n\n**Bold**  \nbreak'
    vi.spyOn(agent, 'userId', 'get').mockReturnValue(sender)
    vi.spyOn(PersonaActions.prototype, 'profileRoom').mockResolvedValue(roomId)
    const video = {
      url: 'mxc://test/vid',
      info: { mimetype: 'video/mp4' as const, size: 42, duration: 1000 },
    }
    vi.spyOn(PersonaActions.prototype, 'uploadVideo').mockResolvedValue(video)
    vi.spyOn(agent, 'post').mockResolvedValue(eventId)
    vi.spyOn(agent.client, 'sendEvent').mockResolvedValue(eventId)
    const read = vi.spyOn(agent.client, 'getEvent').mockResolvedValue({
      room_id: roomId,
      event_id: eventId,
      sender,
      type: 'au.heard.post',
      content: { version: 1, body: text, ...(name === 'post_video' ? { videos: [video] } : {}) },
    })
    const args =
      name === 'post'
        ? { roomId, text }
        : name === 'post_video'
          ? { path: 'test.mp4', mimetype: 'video/mp4', duration: 1000, text }
          : { text }
    const out = await client.callTool({ name, arguments: args })
    expect(JSON.parse(output(out))).toMatchObject({
      eventId,
      roomId,
      published: true,
      verification: { status: 'verified' },
    })
    expect(read).toHaveBeenCalledWith(roomId, eventId)
    expect(output(out)).not.toContain('Heading')
  },
)

it.each(['redacted', 'changed', 'unavailable'])(
  'keeps the post receipt after a %s Matrix read',
  async (mode) => {
    const { agent, client } = await setup('management')
    const roomId = '!profile:test',
      eventId = '$sent',
      sender = '@writer:test'
    vi.spyOn(agent, 'userId', 'get').mockReturnValue(sender)
    const post = vi.spyOn(agent, 'post').mockResolvedValue(eventId)
    const read = vi.spyOn(agent.client, 'getEvent')
    if (mode === 'unavailable') read.mockRejectedValue(new Error('private details'))
    else
      read.mockResolvedValue({
        sender,
        type: 'au.heard.post',
        event_id: eventId,
        room_id: roomId,
        unsigned: mode === 'redacted' ? { redacted_because: {} } : {},
        content: { body: 'Changed', version: 1 },
      })
    const res = await client.callTool({ name: 'post', arguments: { roomId, text: '**Test**' } })
    const raw = JSON.stringify(res.content)
    expect(raw).not.toContain('private details')
    expect(res.isError).not.toBe(true)
    const first = (res.content as { text: string }[])[0]!
    expect(JSON.parse(first.text)).toMatchObject({
      eventId,
      published: true,
      verification:
        mode === 'changed' ? { status: 'mismatch', fields: ['text'] } : { status: 'unverified' },
    })
    expect(post).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledTimes(1)
  },
)
