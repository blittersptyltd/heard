'use client'

import { useEffect, useState } from 'react'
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

export function ManagementActivityLive({ heard, roomId }: { heard: HeardClient; roomId: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const refresh = () => setNow(Date.now())
    const unwatch = watchRoom(heard.matrix, roomId, refresh)
    const timer = setInterval(refresh, 1000)
    return () => {
      unwatch()
      clearInterval(timer)
    }
  }, [heard, roomId])
  const room = heard.matrix.getRoom(roomId)
  const progress = room ? managementProgress(room, heard.userId, now) : null
  return progress ? (
    <ManagementActivity
      phase={progress.phase}
      elapsed={Math.max(0, Math.floor((now - progress.startedAt) / 1000))}
    />
  ) : null
}
