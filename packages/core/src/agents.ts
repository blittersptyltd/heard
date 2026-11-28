import {
  ClientEvent,
  EventType,
  UserEvent,
  type MatrixClient,
  type Room,
  type RoomMember,
} from 'matrix-js-sdk'
import { HEARD_GROUP_EVENT_TYPE } from './constants.js'
import { heardGroupState } from './heard-rooms.js'
import { localpart } from './connections.js'

/** Member-event field an agent sets on itself (see @heard/agent-sdk). */
export const HEARD_AGENT_MEMBER_KEY = 'au.heard.agent'

export interface AgentMark {
  owner: string | null
  runtime: string | null
  harness?: string
  host?: string
  model?: string
}

export function isPersonaUserId(userId: string): boolean {
  return localpart(userId).startsWith('ai.')
}

/** Matrix defaults a new User to offline even before receiving any presence event. */
export function reportedAgentPresence(client: MatrixClient, userId: string) {
  const sync = client.getSyncState?.()
  if (sync !== 'SYNCING' && sync !== 'PREPARED') return 'unknown'
  const presence = client.getUser(userId)?.events.presence?.getContent().presence
  if (presence === 'online') return 'online'
  if (presence === 'offline') return 'offline'
  return 'unknown'
}

const presenceStores = new WeakMap<
  MatrixClient,
  { listeners: Set<() => void>; dispose: () => void }
>()

export function watchAgentPresence(client: MatrixClient, refresh: () => void) {
  let store = presenceStores.get(client)
  if (!store) {
    const listeners = new Set<() => void>()
    const notify = () => listeners.forEach((listener) => listener())
    client.on(UserEvent.LastPresenceTs, notify)
    client.on(ClientEvent.Sync, notify)
    store = {
      listeners,
      dispose: () => {
        client.off(UserEvent.LastPresenceTs, notify)
        client.off(ClientEvent.Sync, notify)
        presenceStores.delete(client)
      },
    }
    presenceStores.set(client, store)
  }
  store.listeners.add(refresh)
  return () => {
    if (store.listeners.delete(refresh) && store.listeners.size === 0) store.dispose()
  }
}

/** Agent accounts are named agent.<owner>.<slug>; the member event may carry owner and runtime. */
export function isAgentUserId(userId: string): boolean {
  return localpart(userId).startsWith('agent.') || isPersonaUserId(userId)
}

export function isAgentMember(member: RoomMember): boolean {
  return (
    isAgentUserId(member.userId) ||
    member.events.member?.getContent()[HEARD_AGENT_MEMBER_KEY] !== undefined
  )
}

/** Owner and runtime as stamped by the agent itself, when it has joined. */
export function agentMarkOf(room: Room, userId: string): AgentMark | null {
  const content = room.getMember(userId)?.events.member?.getContent()[HEARD_AGENT_MEMBER_KEY] as
    Partial<AgentMark> | undefined
  if (!content) return null
  const details: Pick<AgentMark, 'harness' | 'host' | 'model'> = {}
  for (const key of ['harness', 'host', 'model'] as const) {
    const value = content[key]
    if (typeof value === 'string' && value.trim() && value.length <= 120)
      details[key] = value.trim()
  }
  return { owner: content.owner ?? null, runtime: content.runtime ?? null, ...details }
}

export class AgentsNotAllowedError extends Error {
  constructor() {
    super('heard: this group does not allow agents')
    this.name = 'AgentsNotAllowedError'
  }
}

/** Shared groups hold at most this many agents (joined or invited). Humans are not capped. */
export const MAX_AGENTS_PER_GROUP = 8

export class AgentLimitError extends Error {
  constructor() {
    super(
      `heard: this group already has ${MAX_AGENTS_PER_GROUP} agents, the maximum. Remove an agent before adding another.`,
    )
    this.name = 'AgentLimitError'
  }
}

/**
 * Throws AgentLimitError when adding userId would put a shared group over the agent cap.
 * DMs and profile rooms are not capped; neither are humans.
 */
export function assertAgentCapacity(room: Room, userId: string): void {
  if (heardGroupState(room)?.kind !== 'shared' || !isAgentUserId(userId)) return
  const others = agentsIn(room).filter((m) => m.userId !== userId)
  if (others.length >= MAX_AGENTS_PER_GROUP) throw new AgentLimitError()
}

export function groupAllowsAgents(room: Room): boolean {
  return heardGroupState(room)?.allowAgents !== false
}

/** Admin switch. Existing agent members are not removed; do that explicitly. */
export async function setGroupAllowAgents(
  client: MatrixClient,
  roomId: string,
  allow: boolean,
): Promise<void> {
  const room = client.getRoom(roomId)
  const current = room ? heardGroupState(room) : null
  if (!current) throw new Error('heard: not a heard room')
  await client.sendStateEvent(
    roomId,
    HEARD_GROUP_EVENT_TYPE as never,
    { ...current, allowAgents: allow } as never,
    '',
  )
}

/** Invites an agent, refusing when the group says no or already has the maximum agents. */
export async function inviteAgent(
  client: MatrixClient,
  roomId: string,
  agentUserId: string,
): Promise<void> {
  const room = client.getRoom(roomId)
  if (!room) throw new Error('heard: unknown room')
  if (!isAgentUserId(agentUserId)) throw new Error('heard: not an agent account')
  if (!groupAllowsAgents(room)) throw new AgentsNotAllowedError()
  assertAgentCapacity(room, agentUserId)
  await client.invite(roomId, agentUserId)
}

/** Agents currently in a room (joined or invited). */
export function agentsIn(room: Room): RoomMember[] {
  return room
    .getMembers()
    .filter((m) => (m.membership === 'join' || m.membership === 'invite') && isAgentMember(m))
}

/** Membership changes worth showing in a chat, e.g. "Cara removed Jarvis (agent)". */
export function describeMembershipChange(
  room: Room,
  event: {
    getType(): string
    getSender(): string | undefined
    getStateKey(): string | undefined
    getContent(): Record<string, unknown>
    getPrevContent(): Record<string, unknown>
  },
): string | null {
  if (event.getType() !== EventType.RoomMember) return null
  const target = event.getStateKey() ?? ''
  const actor = event.getSender() ?? ''
  const name = (id: string): string => room.getMember(id)?.name ?? id
  const now = event.getContent()['membership']
  const before = event.getPrevContent()['membership']
  if (now === 'leave' && before === 'join' && actor !== target)
    return `${name(actor)} removed ${name(target)}`
  if (now === 'leave' && before === 'join') return `${name(target)} left`
  if (now === 'join' && before !== 'join') return `${name(target)} joined`
  if (now === 'invite') return `${name(actor)} invited ${name(target)}`
  if (now === 'ban') return `${name(actor)} banned ${name(target)}`
  return null
}
