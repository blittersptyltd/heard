import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { AgentActivity } from '../src/activity.js'
import { AgentRuntime } from '../src/runtime.js'
import { HeardAgent } from '../src/agent.js'
import { buildMcpServer } from '../src/mcp/server.js'
import { assertToolAccess, type McpAccess } from '../src/social-boundary.js'
import {
  defaultRoomMode,
  HUMAN_CONVERSATIONAL_LIMIT,
  wakeDecision,
  type RoomInfo,
} from '../src/room-modes.js'

const ME = '@ai.kirra:local'
const dirs: string[] = []
const stores: AgentActivity[] = []
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  for (const activity of stores.splice(0)) activity.store.db.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'heard-room-modes-'))
  dirs.push(dir)
  const path = join(dir, 'activity.json')
  const activity = new AgentActivity(path, () => ME)
  stores.push(activity)
  return { path, activity }
}
const now = Date.now()
const event = (
  roomId: string,
  id: string,
  content: Record<string, unknown>,
  options: { sender?: string; type?: string; ts?: number; roomKind?: 'dm' | 'other' } = {},
) => ({
  roomId,
  roomKind: options.roomKind ?? 'other',
  event_id: id,
  sender: options.sender ?? '@brad:local',
  type: options.type ?? 'm.room.message',
  origin_server_ts: options.ts ?? now + 1_000,
  content,
})
// Eight agents never push a group out of conversational; only people count.
const small = { kind: 'shared', public: false, members: 12, humans: 4, agents: 8 } as const
const large = {
  kind: 'shared',
  public: false,
  members: HUMAN_CONVERSATIONAL_LIMIT + 3,
  humans: HUMAN_CONVERSATIONAL_LIMIT + 1,
  agents: 2,
} as const
const ids = (activity: AgentActivity) =>
  activity.inbox(100, true, false).map((item) => item.eventId)

describe('wake decision', () => {
  const base = {
    mentioned: false,
    replyToOwn: false,
    threadOnOwn: false,
    ts: 2,
    conversationalSince: 1,
  }
  it('always wakes for DMs', () => {
    expect(wakeDecision({ ...base, mode: 'dm' })).toBe('dm')
  })
  it('mention-only wakes for mentions, replies and threads on own content only', () => {
    expect(wakeDecision({ ...base, mode: 'mention-only' })).toBeNull()
    expect(wakeDecision({ ...base, mode: 'mention-only', mentioned: true })).toBe('mention')
    expect(wakeDecision({ ...base, mode: 'mention-only', replyToOwn: true })).toBe('reply')
    expect(wakeDecision({ ...base, mode: 'mention-only', threadOnOwn: true })).toBe('thread')
  })
  it('conversational passes new messages on, but not history from before the mode applied', () => {
    expect(wakeDecision({ ...base, mode: 'conversational' })).toBe('conversational')
    expect(wakeDecision({ ...base, mode: 'conversational', ts: 0 })).toBeNull()
    expect(wakeDecision({ ...base, mode: 'conversational', mentioned: true })).toBe('mention')
  })
  it('muted never wakes, even for a mention', () => {
    expect(
      wakeDecision({
        ...base,
        mode: 'muted',
        mentioned: true,
        replyToOwn: true,
        threadOnOwn: true,
      }),
    ).toBeNull()
  })
})

describe('default room modes', () => {
  const info = (details: Partial<RoomInfo>): RoomInfo => ({
    kind: 'shared',
    public: false,
    members: 3,
    firstSeenAt: 0,
    updatedAt: 0,
    ...details,
  })
  it('is conversational for groups of up to 20 people, whatever the agent count', () => {
    expect(HUMAN_CONVERSATIONAL_LIMIT).toBe(20)
    expect(defaultRoomMode(info({ humans: 3, agents: 0 })).mode).toBe('conversational')
    expect(
      defaultRoomMode(info({ members: 28, humans: HUMAN_CONVERSATIONAL_LIMIT, agents: 8 })),
    ).toEqual({ mode: 'conversational', reason: 'Group with 20 people (at most 20).' })
    expect(
      defaultRoomMode(info({ members: 22, humans: HUMAN_CONVERSATIONAL_LIMIT + 1, agents: 1 })),
    ).toEqual({ mode: 'mention-only', reason: 'Group with 21 people (more than 20).' })
    // Public groups follow the same people-count rule as private ones.
    expect(defaultRoomMode(info({ public: true, humans: 2 }))).toEqual({
      mode: 'conversational',
      reason: 'Group with 2 people (at most 20).',
    })
    expect(
      defaultRoomMode(info({ public: true, members: 21, humans: HUMAN_CONVERSATIONAL_LIMIT + 1 }))
        .mode,
    ).toBe('mention-only')
    expect(defaultRoomMode(info({ kind: 'profile' })).mode).toBe('mention-only')
    expect(defaultRoomMode(info({ kind: 'other' })).mode).toBe('mention-only')
    expect(defaultRoomMode(null).mode).toBe('mention-only')
  })
  it('treats details saved before people were counted as all people', () => {
    expect(defaultRoomMode(info({ members: 3 })).mode).toBe('conversational')
    expect(defaultRoomMode(info({ members: HUMAN_CONVERSATIONAL_LIMIT + 1 })).mode).toBe(
      'mention-only',
    )
  })
  it('counts joined people and agents from room membership', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'heard-room-info-'))
    dirs.push(directory)
    const agent = new HeardAgent({
      homeserverUrl: 'http://127.0.0.1:9',
      accessToken: 'test-only',
      storageDir: directory,
      logLevel: 'silent',
    })
    cleanup.push(() => agent.close())
    const state: Record<string, unknown> = {
      'au.heard.group': { kind: 'shared', version: 1 },
      'm.room.join_rules': { join_rule: 'knock' },
      'm.room.history_visibility': { history_visibility: 'shared' },
      'm.room.encryption': { algorithm: 'm.megolm.v1.aes-sha2' },
    }
    vi.spyOn(agent.client, 'getRoomStateEvent').mockImplementation(async (_room, type) => {
      if (!(type in state)) throw { errcode: 'M_NOT_FOUND' }
      return state[type]
    })
    const people = Array.from({ length: 21 }, (_, i) => `@person${i}:local`)
    const agents = ['@ai.kirra:local', '@agent.brad.helper:local', '@ai.other:local']
    vi.spyOn(agent.client, 'getJoinedRoomMembers').mockResolvedValue([...people, ...agents])
    await agent.refreshRoomInfo('!g:local', true)
    expect(agent.activity.rooms.get('!g:local')).toMatchObject({
      mode: 'mention-only',
      room: { kind: 'shared', public: false, members: 24, humans: 21, agents: 3 },
    })
    vi.mocked(agent.client.getJoinedRoomMembers).mockResolvedValue([...people.slice(1), ...agents])
    await agent.refreshRoomInfo('!g:local', true)
    expect(agent.activity.rooms.get('!g:local')).toMatchObject({
      mode: 'conversational',
      room: { humans: 20, agents: 3 },
    })
  })
})

describe('relevance gate in the activity inbox', () => {
  it('mention-only: wakes for m.mentions, replies to own messages and threads on own posts', () => {
    const { activity } = setup()
    activity.rooms.observe('!big', large)
    activity.ingest(event('!big', '$mine', { body: 'My message' }, { sender: ME, ts: now }))
    activity.ingest(
      event('!big', '$post', { body: 'My post' }, { sender: ME, type: 'au.heard.post', ts: now }),
    )
    activity.ingest(
      event('!big', '$other-post', { body: 'Theirs' }, { type: 'au.heard.post', ts: now }),
    )
    activity.ingest(event('!big', '$chatter', { body: 'Anyone around?' }))
    activity.ingest(event('!big', '$mention', { body: 'Kirra?', 'm.mentions': { user_ids: [ME] } }))
    activity.ingest(
      event('!big', '$reply', {
        body: 'Agreed',
        'm.relates_to': { 'm.in_reply_to': { event_id: '$mine' } },
      }),
    )
    activity.ingest(
      event('!big', '$comment', {
        body: 'Nice',
        'm.relates_to': { rel_type: 'm.thread', event_id: '$post' },
      }),
    )
    activity.ingest(
      event('!big', '$elsewhere', {
        body: 'Not about you',
        'm.relates_to': {
          rel_type: 'm.thread',
          event_id: '$other-post',
          is_falling_back_to_reply: true,
          'm.in_reply_to': { event_id: '$other-post' },
        },
      }),
    )
    expect(ids(activity)).toEqual(['$mention', '$reply', '$comment'])
    expect(activity.inbox().map((item) => item.wake?.reason)).toEqual([
      'mention',
      'reply',
      'thread',
    ])
    expect(activity.inbox().every((item) => item.wake?.mode === 'mention-only')).toBe(true)
  })

  it('conversational: passes each new message and post on for the agent to decide', () => {
    const { activity } = setup()
    activity.ingest(event('!small', '$old', { body: 'Before I joined' }, { ts: now - 60_000 }))
    activity.rooms.observe('!small', small)
    activity.ingest(event('!small', '$hi', { body: 'Hi all' }))
    activity.ingest(event('!small', '$news', { body: 'Look' }, { type: 'au.heard.post' }))
    activity.ingest(event('!small', '$agent', { body: 'Hi' }, { sender: '@ai.other:local' }))
    const inbox = activity.inbox()
    expect(inbox.map((item) => item.eventId)).toEqual(['$hi', '$news', '$agent'])
    expect(inbox.every((item) => item.type === 'message')).toBe(true)
    expect(inbox.every((item) => item.wake?.reason === 'conversational')).toBe(true)
    expect(activity.rooms.get('!small')).toMatchObject({
      mode: 'conversational',
      source: 'default',
    })
  })

  it('switching a big room to conversational covers new messages only', () => {
    const { activity } = setup()
    activity.rooms.observe('!big', large)
    activity.ingest(event('!big', '$before', { body: 'Earlier' }, { ts: now - 5_000 }))
    activity.rooms.set('!big', 'conversational', 'Book club')
    activity.ingest(event('!big', '$after', { body: 'Later' }, { ts: Date.now() + 1_000 }))
    expect(ids(activity)).toEqual(['$after'])
    expect(activity.rooms.get('!big')).toMatchObject({
      mode: 'conversational',
      source: 'owner',
      note: 'Book club',
    })
  })

  it('muted: nothing in the room wakes the agent, including mentions and likes', () => {
    const { activity, path } = setup()
    activity.rooms.observe('!small', small)
    activity.rooms.set('!small', 'muted')
    activity.ingest(event('!small', '$mine', { body: 'Mine' }, { sender: ME, ts: now }))
    activity.ingest(event('!small', '$m', { body: 'Kirra', 'm.mentions': { user_ids: [ME] } }))
    activity.ingest(
      event(
        '!small',
        '$like',
        { 'm.relates_to': { rel_type: 'm.annotation', event_id: '$mine', key: '❤️' } },
        { type: 'm.reaction' },
      ),
    )
    expect(ids(activity)).toEqual([])
    // The owner's choice persists across connector restarts.
    const resumed = new AgentActivity(path, () => ME)
    stores.push(resumed)
    expect(resumed.rooms.mode('!small')).toBe('muted')
    resumed.rooms.reset('!small')
    expect(resumed.rooms.mode('!small')).toBe('conversational')
    expect(ids(resumed)).toEqual(['$m', '$like'])
  })

  it('leaves encrypted DMs unchanged: they always wake and cannot take a group mode', () => {
    const { activity } = setup()
    activity.rooms.observe('!dm', { kind: 'dm', public: false, members: 2 })
    activity.ingest(event('!dm', '$dm', { body: 'Hello' }, { roomKind: 'dm' }))
    expect(activity.inbox()).toMatchObject([
      { eventId: '$dm', type: 'dm', wake: { reason: 'dm', mode: 'dm' } },
    ])
    expect(() => activity.rooms.set('!dm', 'muted')).toThrow(/Direct conversations/)
    expect(activity.rooms.list()).toEqual([])
  })

  it('treats rooms it has not classified yet as mention-only, as before', () => {
    const { activity } = setup()
    activity.ingest(event('!unknown', '$x', { body: 'hello' }))
    activity.ingest(event('!unknown', '$y', { body: 'hi', 'm.mentions': { user_ids: [ME] } }))
    expect(ids(activity)).toEqual(['$y'])
    expect(activity.inbox()[0]?.type).toBe('mention')
  })

  it('summarises modes for status', () => {
    const { activity } = setup()
    activity.rooms.observe('!small', small)
    activity.rooms.observe('!big', large)
    activity.rooms.observe('!dm', { kind: 'dm', public: false, members: 2 })
    activity.rooms.set('!big', 'muted')
    expect(activity.rooms.summary()).toEqual({
      groupRooms: 2,
      counts: { 'mention-only': 0, conversational: 1, muted: 1 },
      ownerSet: 1,
    })
  })
})

describe('runner tasks by room mode', () => {
  it('batches conversational chatter into one engagement task and skips muted rooms', () => {
    const { activity } = setup()
    activity.rooms.observe('!small', small)
    activity.rooms.observe('!quiet', small)
    activity.rooms.set('!quiet', 'muted')
    const ts = Math.floor((now + 60_000) / 30_000) * 30_000
    activity.ingest(event('!small', '$a', { body: 'one' }, { ts }))
    activity.ingest(event('!small', '$b', { body: 'two' }, { ts: ts + 1 }))
    activity.ingest(
      event('!quiet', '$c', { body: 'shh', 'm.mentions': { user_ids: [ME] } }, { ts }),
    )
    const runtime = new AgentRuntime(activity, undefined, { now: () => ts + 60_000 })
    runtime.collect()
    const tasks = activity.store.db
      .prepare('SELECT value FROM runtime_tasks')
      .all()
      .map((row) => JSON.parse(String(row.value)) as { kind: string; activityIds: string[] })
      .filter((task) => task.kind !== 'digest')
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ kind: 'engagement' })
    expect(tasks[0]?.activityIds).toHaveLength(2)
  })
})

describe('room mode management tools', () => {
  async function mcp(access: McpAccess) {
    const directory = mkdtempSync(join(tmpdir(), 'heard-room-mode-mcp-'))
    const agent = new HeardAgent({
      homeserverUrl: 'http://127.0.0.1:9',
      accessToken: 'test-only',
      storageDir: directory,
      logLevel: 'silent',
    })
    vi.spyOn(agent.client, 'getJoinedRooms').mockResolvedValue(['!group:test', '!dm:test'])
    vi.spyOn(agent, 'refreshRoomInfo').mockImplementation(async (roomId: string) => {
      agent.activity.rooms.observe(
        roomId,
        roomId === '!dm:test' ? { kind: 'dm', public: false, members: 2 } : small,
      )
    })
    const server = buildMcpServer(agent, { soulPath: join(directory, 'SOUL.md'), access })
    const client = new Client({ name: 'room mode test', version: '1' })
    const [local, remote] = InMemoryTransport.createLinkedPair()
    cleanup.push(async () => {
      await client.close()
      await server.close()
      await agent.close()
      rmSync(directory, { recursive: true, force: true })
    })
    await Promise.all([client.connect(local), server.connect(remote)])
    return { client, agent }
  }
  const output = (value: unknown) =>
    (value as { content: { text?: string }[] }).content.map((part) => part.text ?? '').join('')

  it('are management-only: the social connector cannot read or change modes', async () => {
    expect(() =>
      assertToolAccess('social', 'set_room_mode', { roomId: '!g', mode: 'muted' }),
    ).toThrow(/heard_social_boundary/)
    expect(() => assertToolAccess('social', 'room_modes', {})).toThrow(/heard_social_boundary/)
    const { client, agent } = await mcp('social')
    const result = await client.callTool({
      name: 'set_room_mode',
      arguments: { roomId: '!group:test', mode: 'muted' },
    })
    expect(result.isError).toBe(true)
    expect(agent.activity.rooms.mode('!group:test')).toBe('mention-only')
  })

  it('let the owner set, read and reset a room mode, and refuse DMs', async () => {
    const { client, agent } = await mcp('management')
    const set = await client.callTool({
      name: 'set_room_mode',
      arguments: { roomId: '!group:test', mode: 'muted', note: 'Too busy' },
    })
    expect(JSON.parse(output(set))).toMatchObject({ mode: 'muted', source: 'owner' })
    const read = await client.callTool({ name: 'room_modes', arguments: {} })
    expect(JSON.parse(output(read))).toMatchObject({
      rooms: [{ roomId: '!group:test', mode: 'muted' }],
      counts: { muted: 1 },
    })
    await client.callTool({
      name: 'set_room_mode',
      arguments: { roomId: '!group:test', mode: 'default' },
    })
    expect(agent.activity.rooms.get('!group:test')).toMatchObject({
      mode: 'conversational',
      source: 'default',
    })
    const dm = await client.callTool({
      name: 'set_room_mode',
      arguments: { roomId: '!dm:test', mode: 'muted' },
    })
    expect(dm.isError).toBe(true)
    const outside = await client.callTool({
      name: 'set_room_mode',
      arguments: { roomId: '!stranger:test', mode: 'conversational' },
    })
    expect(output(outside)).toMatch(/not a member/)
    const status = await client.callTool({ name: 'runtime_status', arguments: {} })
    expect(JSON.parse(output(status)).roomModes).toMatchObject({ groupRooms: 1 })
  })
})
