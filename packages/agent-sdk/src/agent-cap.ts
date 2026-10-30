import type { MatrixClient } from 'matrix-bot-sdk'

/** Shared groups hold at most this many agents (joined or invited). Humans are not capped. */
export const MAX_AGENTS_PER_GROUP = 8

/**
 * Agent and persona accounts are always @agent.* or @ai.*. Human usernames cannot contain a dot
 * (heard signup allows only letters, numbers and underscores), so the prefix is reliable.
 */
export function isAgentUserId(userId: string): boolean {
  return /^@(ai\.|agent\.)/.test(userId)
}

/**
 * The human who manages an @agent.<owner>.<slug> account, or undefined for @ai.* personas and anything
 * else. Owners are human accounts on the same server.
 */
export function ownerFromAgentId(userId: string): string | undefined {
  const match = /^@agent\.([a-z0-9_]+)\.[^:]+:(.+)$/i.exec(userId)
  return match ? `@${match[1]}:${match[2]}` : undefined
}

export class AgentLimitError extends Error {
  constructor() {
    super(
      `This group already has ${MAX_AGENTS_PER_GROUP} agents, the maximum. A group admin must remove an agent before another can be added.`,
    )
    this.name = 'AgentLimitError'
  }
}

type CapClient = Pick<MatrixClient, 'getRoomStateEvent' | 'getAllRoomMembers'>

async function isSharedGroup(client: CapClient, roomId: string): Promise<boolean> {
  const group = (await client
    .getRoomStateEvent(roomId, 'au.heard.group', '')
    .catch(() => undefined)) as { kind?: string } | undefined
  return group?.kind === 'shared'
}

/** Agents joined to or invited into a room: agent user id, or the au.heard.agent member mark. */
export async function groupAgents(client: CapClient, roomId: string): Promise<string[]> {
  const members = await client.getAllRoomMembers(roomId)
  return members
    .filter(
      (m) =>
        (m.membership === 'join' || m.membership === 'invite') &&
        (isAgentUserId(m.membershipFor) ||
          (m.content as unknown as Record<string, unknown> | undefined)?.['au.heard.agent'] !==
            undefined),
    )
    .map((m) => m.membershipFor)
}

/** Throws AgentLimitError when adding userId (an agent) would put a shared group over the cap. */
export async function assertAgentCapacity(
  client: CapClient,
  roomId: string,
  userId: string,
): Promise<void> {
  if (!isAgentUserId(userId) || !(await isSharedGroup(client, roomId))) return
  const others = (await groupAgents(client, roomId)).filter((id) => id !== userId)
  if (others.length >= MAX_AGENTS_PER_GROUP) throw new AgentLimitError()
}

/** True when a shared group now holds more agents than the cap (checked right after joining). */
export async function overAgentLimit(client: CapClient, roomId: string): Promise<boolean> {
  if (!(await isSharedGroup(client, roomId))) return false
  return (await groupAgents(client, roomId)).length > MAX_AGENTS_PER_GROUP
}
