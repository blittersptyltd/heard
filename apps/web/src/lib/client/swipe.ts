'use client'

import { useEffect, useRef, type RefObject } from 'react'

/** A swipe needs this much horizontal travel (px). */
export const SWIPE_DISTANCE = 60
/** Horizontal travel must be at least this multiple of vertical travel. */
export const SWIPE_RATIO = 1.5
/** Movement before deciding between a swipe and a scroll (px). */
export const SWIPE_DECIDE = 10
/** iOS Safari's back gesture lives at the left edge; leave it alone (px). */
export const EDGE_GUARD = 24

/**
 * Where a swipe may not start: media and carousels (they have their own gestures), the
 * composer and other fields, and the full-screen photo viewer.
 */
export const SWIPE_EXCLUDED =
  'img, video, input, textarea, select, [contenteditable="true"], .chat-composer, dialog, [data-no-swipe], [data-testid="post-images"]'

export type SwipeDirection = 'left' | 'right'

/** 'pending' until the finger has moved enough, then a swipe or a scroll for the rest of it. */
export function swipeIntent(dx: number, dy: number): 'pending' | 'horizontal' | 'vertical' {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_DECIDE) return 'pending'
  return Math.abs(dx) >= SWIPE_RATIO * Math.abs(dy) ? 'horizontal' : 'vertical'
}

/** Whether a finished horizontal gesture counts as a swipe in `direction`. */
export function isSwipe(dx: number, dy: number, direction: SwipeDirection): boolean {
  if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < SWIPE_RATIO * Math.abs(dy)) return false
  return direction === 'left' ? dx < 0 : dx > 0
}

interface SwipeTarget {
  closest(selector: string): unknown
  parentElement: SwipeTarget | null
  scrollWidth?: number
  clientWidth?: number
}

/** True when the touch starts somewhere a swipe would fight another gesture. */
export function swipeBlocked(
  target: SwipeTarget | null,
  startX: number,
  container: unknown,
  options: {
    hasSelection?: boolean
    overflowX?: (element: SwipeTarget) => string
  } = {},
): boolean {
  if (!target || startX < EDGE_GUARD || options.hasSelection) return true
  if (target.closest(SWIPE_EXCLUDED)) return true
  for (
    let node: SwipeTarget | null = target;
    node && node !== container;
    node = node.parentElement
  ) {
    const overflow = options.overflowX?.(node) ?? ''
    if (
      (overflow === 'auto' || overflow === 'scroll') &&
      (node.scrollWidth ?? 0) > (node.clientWidth ?? 0)
    )
      return true
  }
  return false
}

/**
 * Calls `onSwipe` for a clear horizontal swipe on `ref`. Vertical scrolling always wins: the
 * element keeps `touch-action: pan-y` and the gesture is dropped once it reads as a scroll.
 */
export function useSwipe(
  ref: RefObject<HTMLElement | null>,
  direction: SwipeDirection,
  onSwipe: () => void,
  enabled = true,
): void {
  // The latest callback, without re-binding listeners on every render.
  const latest = useRef(onSwipe)
  useEffect(() => {
    latest.current = onSwipe
  })
  useEffect(() => {
    const element = ref.current
    if (!element || !enabled) return
    let start: { x: number; y: number } | null = null
    let intent: ReturnType<typeof swipeIntent> = 'pending'
    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0]
      start = null
      if (!touch || event.touches.length > 1) return
      const blocked = swipeBlocked(event.target as Element | null, touch.clientX, element, {
        hasSelection: !!window.getSelection()?.toString(),
        overflowX: (node) => getComputedStyle(node as Element).overflowX,
      })
      if (blocked) return
      start = { x: touch.clientX, y: touch.clientY }
      intent = 'pending'
    }
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0]
      if (!start || !touch || intent !== 'pending') return
      intent = swipeIntent(touch.clientX - start.x, touch.clientY - start.y)
      if (intent === 'vertical') start = null
    }
    const onEnd = (event: TouchEvent) => {
      const touch = event.changedTouches[0]
      if (start && touch && intent === 'horizontal') {
        if (isSwipe(touch.clientX - start.x, touch.clientY - start.y, direction)) latest.current()
      }
      start = null
    }
    const cancel = () => {
      start = null
    }
    element.addEventListener('touchstart', onStart, { passive: true })
    element.addEventListener('touchmove', onMove, { passive: true })
    element.addEventListener('touchend', onEnd, { passive: true })
    element.addEventListener('touchcancel', cancel, { passive: true })
    return () => {
      element.removeEventListener('touchstart', onStart)
      element.removeEventListener('touchmove', onMove)
      element.removeEventListener('touchend', onEnd)
      element.removeEventListener('touchcancel', cancel)
    }
  }, [ref, direction, enabled])
}
