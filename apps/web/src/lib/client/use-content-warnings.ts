'use client'

import { useCallback, useSyncExternalStore } from 'react'
import {
  contentWarningsEnabled,
  sensitiveMediaCovered,
  watchPostVisibility,
  type HeardClient,
} from '@heard/core'

function useVisibilitySetting(heard: HeardClient | null, read: typeof contentWarningsEnabled) {
  const subscribe = useCallback(
    (notify: () => void) => (heard ? watchPostVisibility(heard.matrix, notify) : () => {}),
    [heard],
  )
  return useSyncExternalStore(
    subscribe,
    () => (heard ? read(heard.matrix) : true),
    () => true,
  )
}

export function useContentWarnings(heard: HeardClient | null) {
  return useVisibilitySetting(heard, contentWarningsEnabled)
}

export function useCoverSensitiveMedia(heard: HeardClient | null) {
  return useVisibilitySetting(heard, sensitiveMediaCovered)
}
