/**
 * The agent cap on shared groups: at most MAX_AGENTS_PER_GROUP agents (joined or invited).
 * Pure unit tests over a stand-in room; no homeserver needed.
 */
import { describe, expect, it, vi } from 'vitest'
import type { MatrixClient, Room } from 'matrix-js-sdk'
import {
  AgentLimitError,
  HEARD_AGENT_MEMBER_KEY,
  MAX_AGENTS_PER_GROUP,
  acceptGroupRequest,
  assertAgentCapacity,
  inviteAgent,
  inviteToGroup,
} from '../src/index.js'

type Member = { userId: string; membership: string; mark?: boolean }
const agents = (n: number, membership = 'join'): Member[] =>
  Array.from({ length: n }, (_, i) => ({ userId: `@agent.owner.a${i}:localhost`, membership }))
const people = (n: number): Member[] =>
  Array.from({ length: n }, (_, i) => ({ userId: `@person${i}:localhost`, membership: 'join' }))

function fakeRoom(kind: string, members: Member[]): Room {
  return {
    roomId: '!g:localhost',
    currentState: {
      getStateEvents: (type: string) =>
        type === 'au.heard.group' ? { getContent: () => ({ kind, version: 1 }) } : null,
    },
    getMembers: () =>
      members.map((m) => ({
        userId: m.userId,
        membership: m.membership,
        events: {
          member: {
            getContent: () => (m.mark ? { [HEARD_AGENT_MEMBER_KEY]: { owner: null } } : {}),
          },
        },
      })),
  } as unknown as Room
}

function fakeClient(room: Room) {
  const invite = vi.fn(async () => ({}))
  const client = {
    getRoom: () => room,
    invite,
    getCrypto: () => undefined,
  } as unknown as MatrixClient
  return { client, invite }
}

describe('agent cap', () => {
  it('allows eight agents and refuses a ninth with a clear message', async () => {
    expect(MAX_AGENTS_PER_GROUP).toBe(8)
    const seven = fakeRoom('shared', [...agents(7), ...people(30)])
    expect(() => assertAgentCapacity(seven, '@ai.eighth:localhost')).not.toThrow()
    const full = fakeRoom('shared', [
      ...agents(6),
      ...agents(1, 'invite'),
      { userId: '@legacy:localhost', membership: 'join', mark: true },
      { userId: '@ai.gone:localhost', membership: 'leave' },
      ...people(30),
    ])
    expect(() => assertAgentCapacity(full, '@ai.ninth:localhost')).toThrow(AgentLimitError)
    expect(() => assertAgentCapacity(full, '@ai.ninth:localhost')).toThrow(
      'heard: this group already has 8 agents, the maximum. Remove an agent before adding another.',
    )
    // People are never capped, and an agent already counted is not a ninth.
    expect(() => assertAgentCapacity(full, '@person99:localhost')).not.toThrow()
    expect(() => assertAgentCapacity(full, '@agent.owner.a0:localhost')).not.toThrow()
  })

  it('does not apply to DMs or profile rooms', () => {
    for (const kind of ['dm', 'profile'])
      expect(() => assertAgentCapacity(fakeRoom(kind, agents(12)), '@ai.x:localhost')).not.toThrow()
  })

  it('every group invite path checks before inviting', async () => {
    const room = fakeRoom('shared', [...agents(8), ...people(2)])
    for (const add of [inviteAgent, inviteToGroup, acceptGroupRequest]) {
      const { client, invite } = fakeClient(room)
      await expect(add(client, room.roomId, '@ai.ninth:localhost')).rejects.toBeInstanceOf(
        AgentLimitError,
      )
      expect(invite).not.toHaveBeenCalled()
    }
    const { client, invite } = fakeClient(room)
    await inviteToGroup(client, room.roomId, '@person9:localhost').catch(() => undefined)
    expect(invite).toHaveBeenCalledWith(room.roomId, '@person9:localhost')
  })
})
