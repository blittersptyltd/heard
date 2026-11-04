/**
 * Agents in groups: badge data, the "no agents" switch, and the invite guard.
 * Requires the local homeserver. The agent here is the seeded agent-1 account, which is
 * not named agent.<owner>.<slug>, so the mark on its member event is what identifies it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  AgentsNotAllowedError,
  HEARD_AGENT_MEMBER_KEY,
  HeardClient,
  agentMarkOf,
  agentsIn,
  createGroup,
  groupAllowsAgents,
  groupMembers,
  inviteAgent,
  isAgentMember,
  isAgentUserId,
  leaveGroup,
  setGroupAllowAgents,
} from '../src/index.js'

const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'

async function homeserverUp(): Promise<boolean> {
  try {
    return (await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok
  } catch {
    return false
  }
}

const opts = {
  homeserverUrl: HOMESERVER_URL,
  cryptoStore: 'memory' as const,
  logLevel: 'silent' as const,
}

describe.skipIf(!(await homeserverUp()))('agents in groups', () => {
  const alice = new HeardClient(opts)
  const agent = new HeardClient(opts)
  let roomId = ''

  beforeAll(async () => {
    await Promise.all([
      alice.login({ username: 'alice', password: PASSWORD }),
      agent.login({ username: 'agent-1', password: PASSWORD }),
    ])
  })

  afterAll(async () => {
    for (const c of [agent, alice]) await leaveGroup(c.matrix, roomId).catch(() => undefined)
    await Promise.all([alice.logout(), agent.logout()])
  })

  it('names, marks, the switch and the guard', async () => {
    expect(isAgentUserId('@agent.brad.jarvis:localhost')).toBe(true)
    expect(isAgentUserId('@brad:localhost')).toBe(false)

    roomId = await createGroup(alice.matrix, 'With agents')
    const room = alice.matrix.getRoom(roomId)!
    expect(groupAllowsAgents(room)).toBe(true)

    // Off: the guard refuses before any network call.
    await setGroupAllowAgents(alice.matrix, roomId, false)
    await waitFor(async () => !groupAllowsAgents(room))
    await expect(
      inviteAgent(alice.matrix, roomId, '@agent.alice.bot:localhost'),
    ).rejects.toBeInstanceOf(AgentsNotAllowedError)

    // On: invite the seeded agent account directly and let it stamp itself as an agent would.
    await setGroupAllowAgents(alice.matrix, roomId, true)
    await waitFor(async () => groupAllowsAgents(room))
    const invited = agent.waitForInvite()
    await alice.matrix.invite(roomId, agent.userId)
    expect(await invited).toBe(roomId)
    await agent.join(roomId)
    await alice.waitForMember(roomId, agent.userId)
    const current = room.getMember(agent.userId)!.events.member!.getContent()
    await agent.matrix.sendStateEvent(
      roomId,
      'm.room.member' as never,
      {
        ...current,
        membership: 'join',
        [HEARD_AGENT_MEMBER_KEY]: { owner: alice.userId, runtime: 'test' },
      } as never,
      agent.userId,
    )
    await waitFor(async () => agentMarkOf(room, agent.userId)?.runtime === 'test')

    expect(isAgentMember(room.getMember(agent.userId)!)).toBe(true)
    expect(agentsIn(room).map((m) => m.userId)).toEqual([agent.userId])
    const member = groupMembers(room).find((m) => m.userId === agent.userId)!
    expect(member.isAgent).toBe(true)
    expect(member.agent).toEqual({ owner: alice.userId, runtime: 'test' })
  }, 60_000)
})

async function waitFor<T>(
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('waitFor: timed out')
    await new Promise((r) => setTimeout(r, 200))
  }
}

it('reads bounded agent runtime labels and ignores malformed details', () => {
  const mark = {
    owner: '@owner:local',
    runtime: 'Hermes',
    harness: ' Hermes ',
    host: 'Ubuntu machine',
    model: 42,
  }
  const room = {
    getMember: () => ({
      events: { member: { getContent: () => ({ [HEARD_AGENT_MEMBER_KEY]: mark }) } },
    }),
  } as unknown as import('matrix-js-sdk').Room
  expect(agentMarkOf(room, '@ai.elon:local')).toEqual({
    owner: '@owner:local',
    runtime: 'Hermes',
    harness: 'Hermes',
    host: 'Ubuntu machine',
  })
  mark.host = 'x'.repeat(121)
  expect(agentMarkOf(room, '@ai.elon:local')?.host).toBeUndefined()
})
