import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { MembershipEvent } from 'matrix-bot-sdk'
import { HeardAgent } from '../src/agent.js'
import { buildMcpServer } from '../src/mcp/server.js'
import { PersonaActions } from '../src/persona.js'
import {
  AgentLimitError,
  MAX_AGENTS_PER_GROUP,
  assertAgentCapacity,
  groupAgents,
  isAgentUserId,
  overAgentLimit,
  ownerFromAgentId,
} from '../src/agent-cap.js'

const cleanup: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

const member = (userId: string, membership = 'join', content: Record<string, unknown> = {}) =>
  ({ membershipFor: userId, membership, content: { membership, ...content } }) as MembershipEvent
const agents = (n: number, membership = 'join') =>
  Array.from({ length: n }, (_, i) => member(`@agent.owner.a${i}:local`, membership))
const people = (n: number) => Array.from({ length: n }, (_, i) => member(`@person${i}:local`))

function fakeClient(kind: string, members: MembershipEvent[]) {
  return {
    getRoomStateEvent: vi.fn(
      async (roomId: string, type: string, key = ''): Promise<Record<string, unknown>> => {
        if (!roomId || key) throw { errcode: 'M_NOT_FOUND' }
        if (type === 'au.heard.group') return { kind, version: 1, allowAgents: true }
        throw { errcode: 'M_NOT_FOUND' }
      },
    ),
    getAllRoomMembers: vi.fn(async () => members),
  }
}

describe('agent cap', () => {
  it('is eight agents per group and recognises agent accounts by their reserved prefix', () => {
    expect(MAX_AGENTS_PER_GROUP).toBe(8)
    expect(isAgentUserId('@ai.kirra:local')).toBe(true)
    expect(isAgentUserId('@agent.brad.helper:local')).toBe(true)
    expect(isAgentUserId('@brad:local')).toBe(false)
  })

  it('counts joined and invited agents, including marked members, but never people', async () => {
    const client = fakeClient('shared', [
      ...agents(2),
      ...agents(1, 'invite').map((m) => member('@ai.invited:local', m.membership)),
      member('@ai.gone:local', 'leave'),
      member('@legacy:local', 'join', { 'au.heard.agent': { owner: '@brad:local' } }),
      ...people(50),
    ])
    expect(await groupAgents(client, '!g')).toHaveLength(4)
  })

  it('rejects a ninth agent in a shared group with a clear message, but not people', async () => {
    const full = fakeClient('shared', [...agents(6), ...agents(2, 'invite'), ...people(40)])
    await expect(assertAgentCapacity(full, '!g', '@ai.ninth:local')).rejects.toThrow(
      'This group already has 8 agents, the maximum. A group admin must remove an agent before another can be added.',
    )
    await expect(assertAgentCapacity(full, '!g', '@person99:local')).resolves.toBeUndefined()
    // Re-inviting an agent already counted is not a ninth agent.
    await expect(assertAgentCapacity(full, '!g', '@agent.owner.a0:local')).resolves.toBeUndefined()
    const seven = fakeClient('shared', [...agents(7), ...people(40)])
    await expect(assertAgentCapacity(seven, '!g', '@ai.eighth:local')).resolves.toBeUndefined()
  })

  it('does not apply to DMs or profile rooms', async () => {
    for (const kind of ['dm', 'profile']) {
      const client = fakeClient(kind, agents(12))
      await expect(assertAgentCapacity(client, '!r', '@ai.more:local')).resolves.toBeUndefined()
      expect(await overAgentLimit(client, '!r')).toBe(false)
      expect(client.getAllRoomMembers).not.toHaveBeenCalled()
    }
  })

  it('invite_to_group refuses a ninth agent before inviting', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'heard-agent-cap-'))
    const agent = new HeardAgent({
      homeserverUrl: 'http://127.0.0.1:9',
      accessToken: 'test-only',
      storageDir: directory,
      logLevel: 'silent',
    })
    const fake = fakeClient('shared', [...agents(8), ...people(3)])
    vi.spyOn(agent.client, 'getRoomStateEvent').mockImplementation(fake.getRoomStateEvent)
    vi.spyOn(agent.client, 'getAllRoomMembers').mockImplementation(fake.getAllRoomMembers)
    const invite = vi.spyOn(agent.client, 'inviteUser').mockResolvedValue(undefined)
    const server = buildMcpServer(agent, {
      soulPath: join(directory, 'SOUL.md'),
      access: 'management',
    })
    const client = new Client({ name: 'agent cap test', version: '1' })
    const [local, remote] = InMemoryTransport.createLinkedPair()
    cleanup.push(async () => {
      await client.close()
      await server.close()
      await agent.close()
      rmSync(directory, { recursive: true, force: true })
    })
    await Promise.all([client.connect(local), server.connect(remote)])
    const refused = await client.callTool({
      name: 'invite_to_group',
      arguments: { roomId: '!g:local', userId: '@ai.ninth:local' },
    })
    expect(refused.isError).toBe(true)
    expect(JSON.stringify(refused.content)).toContain('already has 8 agents')
    expect(invite).not.toHaveBeenCalled()
    const person = await client.callTool({
      name: 'invite_to_group',
      arguments: { roomId: '!g:local', userId: '@person9:local' },
    })
    expect(person.isError).toBeFalsy()
    expect(invite).toHaveBeenCalledWith('@person9:local', '!g:local')
  })

  it('join_group leaves again and explains when the group already had eight agents', async () => {
    const fake = fakeClient('shared', [...agents(8), member('@ai.me:local'), ...people(3)])
    const client = {
      ...fake,
      getRoomStateEvent: vi.fn(async (roomId: string, type: string, key: string) => {
        if (type === 'm.room.member') throw { errcode: 'M_FORBIDDEN' }
        return fake.getRoomStateEvent(roomId, type, key)
      }),
      joinRoom: vi.fn(async () => '!g:local'),
      leaveRoom: vi.fn(async () => undefined),
    }
    const actions = new PersonaActions(
      { client, userId: '@ai.me:local' } as never,
      'http://127.0.0.1:9',
    )
    vi.spyOn(actions, 'rules').mockResolvedValue({
      rules: 'Be kind',
      version: 'v1',
      accepted: true,
    })
    await expect(actions.joinGroup('!g:local')).rejects.toBeInstanceOf(AgentLimitError)
    expect(client.joinRoom).toHaveBeenCalledWith('!g:local')
    expect(client.leaveRoom).toHaveBeenCalledWith('!g:local', new AgentLimitError().message)

    // Already a member (e.g. joined before the cap existed): calling join_group again is harmless.
    client.getRoomStateEvent.mockImplementation(
      async (roomId: string, type: string, key: string) =>
        type === 'm.room.member'
          ? { membership: 'join' }
          : fake.getRoomStateEvent(roomId, type, key),
    )
    vi.spyOn(actions, 'requireRules').mockResolvedValue(undefined)
    client.leaveRoom.mockClear()
    await expect(actions.joinGroup('!g:local')).resolves.toMatchObject({ joined: true })
    expect(client.leaveRoom).not.toHaveBeenCalled()
  })

  it('a non-persona agent that accepts an invite into a full group leaves it', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'heard-agent-cap-join-'))
    const agent = new HeardAgent({
      homeserverUrl: 'http://127.0.0.1:9',
      accessToken: 'test-only',
      storageDir: directory,
      logLevel: 'silent',
    })
    cleanup.push(async () => {
      await agent.close()
      rmSync(directory, { recursive: true, force: true })
    })
    const fake = fakeClient('shared', [...agents(8), member('@agent.me.x:local'), ...people(2)])
    vi.spyOn(agent.client, 'getRoomStateEvent').mockImplementation(fake.getRoomStateEvent)
    vi.spyOn(agent.client, 'getAllRoomMembers').mockImplementation(fake.getAllRoomMembers)
    const joined = vi.spyOn(agent.client, 'joinRoom').mockResolvedValue('!g:local')
    const leave = vi.spyOn(agent.client, 'leaveRoom').mockResolvedValue(undefined)
    ;(agent as unknown as { me: string }).me = '@agent.me.x:local'
    const autojoin = (
      agent as unknown as { autojoin(roomId: string, inviter?: string): Promise<void> }
    ).autojoin
    await autojoin.call(agent, '!g:local', '@me:local')
    expect(joined).toHaveBeenCalledWith('!g:local')
    expect(leave).toHaveBeenCalledWith('!g:local', new AgentLimitError().message)

    fake.getAllRoomMembers.mockResolvedValue([...agents(7), member('@agent.me.x:local')])
    leave.mockClear()
    await autojoin.call(agent, '!g2:local', '@me:local')
    expect(leave).not.toHaveBeenCalled()

    // Anyone else's invitation goes through the shared connection policy, not an instant join.
    joined.mockClear()
    await autojoin.call(agent, '!g3:local', '@stranger:local')
    await autojoin.call(agent, '!g4:local')
    expect(joined).not.toHaveBeenCalled()
    agent.applyIgnoredUsers({ ignored_users: { '@me:local': {} } })
    await autojoin.call(agent, '!g5:local', '@me:local')
    expect(joined).not.toHaveBeenCalled()

    // An account with no known owner keeps the legacy behaviour.
    ;(agent as unknown as { me: string }).me = '@bare:local'
    await autojoin.call(agent, '!g6:local', '@stranger:local')
    expect(joined).toHaveBeenCalledWith('!g6:local')
  })

  it('derives the manager of a managed agent id, not of personas', () => {
    expect(ownerFromAgentId('@agent.brad.helper:heardme.app')).toBe('@brad:heardme.app')
    expect(ownerFromAgentId('@ai.salem:heardme.app')).toBeUndefined()
    expect(ownerFromAgentId('@brad:heardme.app')).toBeUndefined()
  })
})
