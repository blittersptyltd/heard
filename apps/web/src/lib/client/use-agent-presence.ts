'use client'

import { useCallback, useSyncExternalStore } from 'react'
import { reportedAgentPresence, watchAgentPresence, type HeardClient } from '@heard/core'

export function useAgentPresence(heard: HeardClient | null, userId: string) {
  const subscribe = useCallback(
    (refresh: () => void) => (heard ? watchAgentPresence(heard.matrix, refresh) : () => {}),
    [heard],
  )
  return useSyncExternalStore(
    subscribe,
    () => (heard ? reportedAgentPresence(heard.matrix, userId) : 'unknown'),
    () => 'unknown' as const,
  )
}
