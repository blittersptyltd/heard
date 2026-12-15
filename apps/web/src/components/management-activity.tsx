'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import {
  managementProgress,
  managementChannel,
  MANAGEMENT_PHASE_LABELS,
  watchRoom,
  type HeardClient,
  type ManagementPhase,
} from '@heard/core'

export const HistoryLoadingContext = createContext<(roomId: string, loading: boolean) => void>(
  () => {},
)

export function useHistoryLoading(roomId: string, loading: boolean) {
  const report = useContext(HistoryLoadingContext)
  useEffect(() => {
    report(roomId, loading)
    return () => report(roomId, false)
  }, [report, roomId, loading])
}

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

export function useControlChannel(heard: HeardClient | null, roomId: string | null) {
  const source = roomId ? heard?.matrix.getRoom(roomId) : null
  const channel = source && heard ? managementChannel(heard.matrix, source, heard.userId) : null
  useEffect(() => {
    if (!heard || !channel) return
    const seen = new WeakSet<object>()
    const decrypt = () => {
      for (const event of channel.getLiveTimeline().getEvents()) {
        if (event.isEncrypted() && !seen.has(event)) {
          seen.add(event)
          void heard.matrix.decryptEventIfNeeded(event).catch(() => undefined)
        }
      }
    }
    decrypt()
    return watchRoom(heard.matrix, channel.roomId, decrypt)
  }, [heard, channel])
  return channel
}

export function useManagementActivity(heard: HeardClient | null, roomId: string | null) {
  const channel = useControlChannel(heard, roomId)
  const [now, setNow] = useState(() => Date.now())
  const room = heard && roomId ? heard.matrix.getRoom(roomId) : null
  const progress = room && heard ? managementProgress(room, heard.userId, now, channel) : null
  useEffect(() => {
    if (!heard || !roomId) return
    const refresh = () => setNow(Date.now())
    refresh()
    const unwatch = watchRoom(heard.matrix, roomId, refresh)
    const stopChannel = channel ? watchRoom(heard.matrix, channel.roomId, refresh) : undefined
    return () => {
      unwatch()
      stopChannel?.()
    }
  }, [heard, roomId, channel])
  const active = !!progress
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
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
  label = 'Working',
  children,
}: {
  active: boolean
  label?: string
  children: ReactNode
}) {
  return (
    <span className="agent-activity-avatar" data-active={active}>
      {children}
      {active ? (
        <>
          <span className="agent-activity-ring" aria-hidden="true" />
          <span className="sr-only">{label}</span>
        </>
      ) : null}
    </span>
  )
}

/** Ordinary phases share one quiet indicator; only actionable states need detail. */
export function ManagementTyping({
  phase,
  elapsed,
}: {
  phase: ManagementPhase | 'stale' | 'waiting'
  elapsed?: number
}) {
  const attention = ['approval', 'input', 'uncertain', 'stale'].includes(phase)
  const working = ['working', 'searching', 'reading', 'tool', 'replying'].includes(phase)
  if (!working && !attention) return null
  return (
    <li className="flex justify-start px-3 py-2" data-testid="management-typing">
      <div role="status" aria-live="polite" className="text-sm text-muted-foreground">
        {attention ? MANAGEMENT_PHASE_LABELS[phase] : <TypingChip />}
      </div>
      {elapsed !== undefined ? (
        <span
          className="ml-2 self-center text-xs tabular-nums text-muted-foreground"
          aria-label={`${elapsed} seconds elapsed`}
        >
          {elapsed < 60
            ? `${elapsed}s`
            : elapsed < 3600
              ? `${Math.floor(elapsed / 60)}m ${elapsed % 60}s`
              : `${Math.floor(elapsed / 3600)}h ${Math.floor((elapsed % 3600) / 60)}m`}
        </span>
      ) : null}
    </li>
  )
}

/** Shared dots for Matrix and connected-agent typing notifications. */
export function TypingChip() {
  return (
    <span
      aria-label="Typing"
      className="typing-chip profile-post-control inline-flex items-center gap-1.5"
    >
      {[0, 1, 2].map((dot) => (
        <span
          key={dot}
          aria-hidden="true"
          className="typing-dot h-1.5 w-1.5 rounded-full bg-current"
          style={{ animationDelay: `${dot * 150}ms` }}
        />
      ))}
      <span className="sr-only">Typing</span>
    </span>
  )
}
