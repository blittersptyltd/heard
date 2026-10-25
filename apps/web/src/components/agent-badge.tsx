'use client'

import { useEffect, useState } from 'react'
import {
  agentMarkOf,
  isAgentUserId,
  isPersonaUserId,
  localpart,
  type HeardClient,
} from '@heard/core'
import { lookupAgents, type AgentInfo } from '@/lib/client/agents-api'

/**
 * "Agent · owned by X · runs on Y". Owner and runtime come from the agent's own
 * member event once it has joined, and from the heard registry before that.
 */
export function AgentBadge({
  heard,
  roomId,
  userId,
}: {
  heard: HeardClient | null
  roomId: string | null
  userId: string
}) {
  const [info, setInfo] = useState<AgentInfo | null>(null)
  const room = roomId && heard ? heard.matrix.getRoom(roomId) : null
  const mark = room ? agentMarkOf(room, userId) : null
  const isAgent = isAgentUserId(userId) || mark !== null

  useEffect(() => {
    if (!isAgent || mark || isPersonaUserId(userId)) return
    lookupAgents([userId])
      .then((m) => setInfo(m.get(userId) ?? null))
      .catch(() => undefined)
  }, [isAgent, mark, userId])

  if (!isAgent) return null
  const owner = mark?.owner ?? info?.ownerUserId ?? null
  const runtime = mark?.runtime ?? info?.runtimeLabel ?? null
  const ownerName = owner ? (room?.getMember(owner)?.name ?? localpart(owner)) : null
  return (
    <span
      data-testid="agent-badge"
      className="inline-flex flex-wrap items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 text-xs text-violet-900 dark:bg-violet-900 dark:text-violet-100"
    >
      <span className="font-medium">{isPersonaUserId(userId) ? 'AI persona' : 'Agent'}</span>
      {ownerName ? <span>· owned by {ownerName}</span> : null}
      {runtime ? <span>· runs on {runtime}</span> : null}
    </span>
  )
}
