'use client'

import { useSyncExternalStore } from 'react'

export type PreviewPosition = 'left' | 'center' | 'right'
export const PREVIEW_POSITION_KEY = 'heard.preview-position'
const CHANGE_EVENT = 'heard:preview-position'
let sessionChoice: PreviewPosition | undefined

function parse(value: string | null): PreviewPosition {
  return value === 'left' || value === 'center' ? value : 'right'
}

function snapshot(): PreviewPosition {
  if (sessionChoice) return sessionChoice
  try {
    return parse(localStorage.getItem(PREVIEW_POSITION_KEY))
  } catch {
    return 'right'
  }
}

function subscribe(listener: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === PREVIEW_POSITION_KEY || event.key === null) {
      sessionChoice = parse(event.newValue)
      listener()
    }
  }
  window.addEventListener(CHANGE_EVENT, listener)
  window.addEventListener('storage', storage)
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener)
    window.removeEventListener('storage', storage)
  }
}

export function setPreviewPosition(value: PreviewPosition) {
  sessionChoice = value
  try {
    localStorage.setItem(PREVIEW_POSITION_KEY, value)
  } catch {
    // Keep the choice usable for this session when browser storage is unavailable.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

export function usePreviewPosition() {
  return useSyncExternalStore(subscribe, snapshot, () => 'right' as const)
}
