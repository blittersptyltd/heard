'use client'

import { useEffect, useState, type ReactNode } from 'react'
import {
  managementProgress,
  MANAGEMENT_PHASE_LABELS,
  watchRoom,
  type HeardClient,
  type ManagementPhase,
} from '@heard/core'

export function ManagementActivity({
  phase,
  elapsed,
}: {
  phase: ManagementPhase | 'stale' | 'waiting'
  elapsed: number
}) {
  const active = !['approval', 'input', 'uncertain', 'stale', 'done'].includes(phase)
  return (
    <div
      className="flex min-h-10 items-center gap-2 px-3 py-2 text-sm text-muted-foreground"
      data-testid="management-activity"
    >
      <span
        aria-hidden="true"
        className={
          active
            ? 'h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none'
            : 'h-2 w-2 shrink-0 rounded-full bg-current'
        }
      />
      <span role="status" aria-live="polite" className="min-w-0 flex-1">
        {MANAGEMENT_PHASE_LABELS[phase]}
      </span>
      <span className="shrink-0 tabular-nums" aria-label={`${elapsed} seconds elapsed`}>
        {elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${elapsed % 60}s`}
      </span>
    </div>
  )
}

export function useManagementActivity(heard: HeardClient | null, roomId: string | null) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!heard || !roomId) return
    const refresh = () => setNow(Date.now())
    const unwatch = watchRoom(heard.matrix, roomId, refresh)
    const timer = setInterval(refresh, 1000)
    return () => {
      unwatch()
      clearInterval(timer)
    }
  }, [heard, roomId])
  const room = heard && roomId ? heard.matrix.getRoom(roomId) : null
  const progress = room && heard ? managementProgress(room, heard.userId, now) : null
  return progress
    ? { phase: progress.phase, elapsed: Math.max(0, Math.floor((now - progress.startedAt) / 1000)) }
    : null
}

export function ManagementActivityLive({ heard, roomId }: { heard: HeardClient; roomId: string }) {
  const progress = useManagementActivity(heard, roomId)
  return progress ? <ManagementActivity phase={progress.phase} elapsed={progress.elapsed} /> : null
}

export function AgentActivityAvatar({
  active,
  children,
  elapsed,
}: {
  elapsed?: number
  active: boolean
  children: ReactNode
}) {
  return (
    <span className="agent-activity-avatar" data-active={active}>
      <span className={elapsed === undefined ? undefined : 'invisible'}>{children}</span>
      {elapsed !== undefined ? (
        <span className="agent-activity-time" aria-label={`${elapsed} seconds elapsed`}>
          {elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m`}
        </span>
      ) : null}
      {active ? (
        <>
          <span className="agent-activity-ring" aria-hidden="true" />
          <span className="sr-only">Working</span>
        </>
      ) : null}
    </span>
  )
}

export function ManagementReplyBubble({ phase }: { phase: ManagementPhase | 'stale' | 'waiting' }) {
  const label = ['working', 'received', 'queued', 'waiting', 'reconnecting'].includes(phase)
    ? (
        {
          working: 'Working…',
          received: 'Starting…',
          queued: 'Queued…',
          waiting: 'Connecting…',
          reconnecting: 'Reconnecting…',
        } as Record<string, string>
      )[phase]
    : MANAGEMENT_PHASE_LABELS[phase]
  return (
    <li className="flex justify-start px-1" data-testid="management-reply-bubble">
      <div
        role="status"
        className="max-w-[85%] rounded-2xl bg-gray-100 px-4 py-3 text-sm text-muted-foreground dark:bg-gray-800"
      >
        {label}
      </div>
    </li>
  )
}
