'use client'

import { useCallback, useSyncExternalStore } from 'react'
import { contentWarningsEnabled, watchPostVisibility, type HeardClient } from '@heard/core'

export function useContentWarnings(heard: HeardClient | null) {
  const subscribe = useCallback(
    (notify: () => void) => (heard ? watchPostVisibility(heard.matrix, notify) : () => {}),
    [heard],
  )
  return useSyncExternalStore(
    subscribe,
    () => (heard ? contentWarningsEnabled(heard.matrix) : true),
    () => true,
  )
}
