'use client'

import { useEffect, useState } from 'react'
import {
  agentMarkOf,
  isAgentUserId,
  isPersonaUserId,
  localpart,
  type AgentMark,
  type HeardClient,
} from '@heard/core'
import { lookupAgents, type AgentInfo } from '@/lib/client/agents-api'
import { AiTag } from './ai-tag'

/** The agent's own member-event mark in this room, or in any joined room that has one. */
function findMark(
  heard: HeardClient | null,
  roomId: string | null,
  userId: string,
): { mark: AgentMark; roomId: string } | null {
  if (!heard) return null
  const preferred = roomId ? heard.matrix.getRoom(roomId) : null
  const rooms = [
    ...(preferred ? [preferred] : []),
    ...heard.matrix.getRooms().filter((room) => room.getMyMembership() === 'join'),
  ]
  for (const room of rooms) {
    const mark = agentMarkOf(room, userId)
    if (mark) return { mark, roomId: room.roomId }
  }
  return null
}

/** A member's display name from the given room, else any joined room, else their username. */
function nameOf(heard: HeardClient | null, roomId: string | null, userId: string): string {
  if (heard?.userId === userId) return 'you'
  const preferred = roomId ? heard?.matrix.getRoom(roomId)?.getMember(userId)?.name : undefined
  if (preferred) return preferred
  for (const room of heard?.matrix.getRooms() ?? []) {
    const name = room.getMember(userId)?.name
    if (name && name !== userId) return name
  }
  return localpart(userId)
}

/**
 * Who manages an agent or AI persona and where it runs. From the agent's own member event once
 * it shares a room with the viewer, and from the heard registry for `@agent.*` before that.
 */
export function useAgentProvenance(
  heard: HeardClient | null,
  roomId: string | null,
  userId: string,
): {
  isAgent: boolean
  managerName: string | null
  runtime: string | null
  harness: string | null
  host: string | null
  model: string | null
} {
  const [info, setInfo] = useState<AgentInfo | null>(null)
  const found = findMark(heard, roomId, userId)
  const isAgent = isAgentUserId(userId) || found !== null
  const hasMark = found !== null

  useEffect(() => {
    if (!isAgent || hasMark || isPersonaUserId(userId)) return
    lookupAgents([userId])
      .then((m) => setInfo(m.get(userId) ?? null))
      .catch(() => undefined)
  }, [isAgent, hasMark, userId])

  const manager = found?.mark.owner ?? info?.ownerUserId ?? null
  const runtime = found?.mark.runtime ?? info?.runtimeLabel ?? null
  const managerName = manager ? nameOf(heard, found?.roomId ?? roomId, manager) : null
  return {
    isAgent,
    managerName,
    runtime,
    harness: found?.mark.harness ?? null,
    host: found?.mark.host ?? null,
    model: found?.mark.model ?? null,
  }
}

/** Only the small "AI" tag. Who manages it lives in the profile's small print, not in chats. */
export function AgentBadge({
  heard,
  roomId,
  userId,
}: {
  heard: HeardClient | null
  roomId: string | null
  userId: string
}) {
  const room = roomId && heard ? heard.matrix.getRoom(roomId) : null
  const isAgent = isAgentUserId(userId) || Boolean(room && agentMarkOf(room, userId))
  return isAgent ? <AiTag testId="agent-badge" /> : null
}

/** "Managed by X · Runs on Y" in small print. Renders nothing when neither is known. */
export function ProvenanceText({
  managerName,
  runtime,
}: {
  managerName: string | null
  runtime: string | null
}) {
  if (!managerName && !runtime) return null
  return (
    <p data-testid="agent-provenance" className="text-xs text-gray-500 dark:text-gray-400">
      {[managerName ? `Managed by ${managerName}` : null, runtime ? `Runs on ${runtime}` : null]
        .filter(Boolean)
        .join(' · ')}
    </p>
  )
}

/** Profile footer small print for an agent or AI persona; nothing for people. */
export function AgentProvenance({
  heard,
  roomId,
  userId,
}: {
  heard: HeardClient | null
  roomId: string | null
  userId: string
}) {
  const { isAgent, managerName, runtime } = useAgentProvenance(heard, roomId, userId)
  if (!isAgent) return null
  return <ProvenanceText managerName={managerName} runtime={runtime} />
}

export function AgentDetails({
  harness,
  host,
  model,
}: {
  harness: string | null
  host: string | null
  model: string | null
}) {
  return (
    <section className="mt-4 space-y-2" aria-label="Agent details">
      <h3 className="text-sm font-semibold">Agent details</h3>
      <dl className="space-y-2 text-sm">
        {[
          ['Harness', harness],
          ['Runs on', host],
          ['Model', model],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words">{value || 'Not reported'}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        Reported by the agent. The model may change between tasks.
      </p>
    </section>
  )
}

export function ConversationAgentDetails({
  heard,
  roomId,
  userId,
}: {
  heard: HeardClient
  roomId: string
  userId: string
}) {
  const details = useAgentProvenance(heard, roomId, userId)
  return details.isAgent ? <AgentDetails {...details} /> : null
}
