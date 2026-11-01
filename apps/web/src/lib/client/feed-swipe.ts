'use client'

import { useRef, type TouchEvent } from 'react'

/**
 * Horizontal swipe rules for the phone feeds (Home and Herds), as designed in the Storybook
 * "Design/Swipe navigation" stories. Vertical scroll and pull-to-refresh stay native.
 */

/** Phones and small tablets swipe; desktop uses the tabs only (matches the feed's mobile layout). */
export const SWIPE_QUERY = '(max-width: 1023px)'

/** No app swipe starts this close to either screen edge: the edges belong to iOS/Android back. */
export const SWIPE_EDGE = 24
/** Minimum sideways travel, in CSS pixels. */
export const SWIPE_MIN_DISTANCE = 56
/** Sideways travel must be at least this many times the vertical travel. */
export const SWIPE_RATIO = 2
/** A swipe this fast (px per ms) counts even when short of SWIPE_FAR. */
export const SWIPE_FAST = 0.4
/** Or it travels past this share of the screen width. */
export const SWIPE_FAR = 0.3

/**
 * Starts that never become swipes: image carousels, video, text fields, anything marked
 * data-swipe-ignore (filter chips and other sideways scrollers).
 */
export const SWIPE_IGNORE_SELECTOR = [
  '[data-swipe-ignore]',
  '[data-carousel]',
  'input',
  'textarea',
  'select',
  'video',
  'audio',
  'iframe',
  '[contenteditable=""]',
  '[contenteditable="true"]',
].join(', ')

export type FeedSwipeDirection = 'left' | 'right'

export interface SwipePoint {
  x: number
  y: number
  /** Milliseconds. */
  t: number
}

/** What the start check reads from a touched node (a DOM Element in the app). */
export interface SwipeNode {
  closest(selector: string): unknown
  hasAttribute(name: string): boolean
  parentElement: SwipeNode | null
  scrollWidth: number
  clientWidth: number
}

function isSwipeNode(target: unknown): target is SwipeNode {
  return (
    typeof target === 'object' &&
    target !== null &&
    typeof (target as SwipeNode).closest === 'function' &&
    typeof (target as SwipeNode).hasAttribute === 'function'
  )
}

const domOverflowX = (node: SwipeNode): string =>
  typeof getComputedStyle === 'function' && node instanceof Element
    ? getComputedStyle(node).overflowX
    : ''

/**
 * Whether a touch starting on `target` at x may become an app swipe. Not from the 24 px edges,
 * not from carousels, video, fields or sideways scrollers, and not while a dialog or panel is
 * open (unless this is that panel's own handler).
 */
export function swipeStartAllowed(
  target: unknown,
  x: number,
  width: number,
  {
    insideDialog = false,
    dialogOpen = typeof document !== 'undefined' && document.querySelector('dialog[open]') !== null,
    overflowX = domOverflowX,
  }: {
    insideDialog?: boolean
    dialogOpen?: boolean
    overflowX?: (node: SwipeNode) => string
  } = {},
): boolean {
  if (x < SWIPE_EDGE || x > width - SWIPE_EDGE) return false
  if (dialogOpen && !insideDialog) return false
  if (!isSwipeNode(target)) return true
  if (target.closest(SWIPE_IGNORE_SELECTOR)) return false
  for (let node: SwipeNode | null = target; node; node = node.parentElement) {
    if (node.hasAttribute('data-swipe-root')) break
    const overflow = overflowX(node)
    if ((overflow === 'auto' || overflow === 'scroll') && node.scrollWidth > node.clientWidth + 1)
      return false
  }
  return true
}

/** The swipe this touch made, or null when it was a scroll, a tap or too small. */
export function swipeDirection(
  start: SwipePoint,
  end: SwipePoint,
  width: number,
): FeedSwipeDirection | null {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const distance = Math.abs(dx)
  if (distance < SWIPE_MIN_DISTANCE) return null
  if (distance < SWIPE_RATIO * Math.abs(dy)) return null
  const fast = distance / Math.max(1, end.t - start.t) >= SWIPE_FAST
  const far = distance > width * SWIPE_FAR
  if (!fast && !far) return null
  return dx < 0 ? 'left' : 'right'
}

export interface SwipeStart extends SwipePoint {
  target: EventTarget | null
}

/**
 * Touch handlers for a swipe area. Mouse and pen never swipe (desktop uses the tabs). Spread
 * the result on the element; `style` keeps vertical panning and pinch zoom native.
 */
export function useFeedSwipe({
  enabled,
  onSwipe,
  insideDialog = false,
}: {
  enabled: boolean
  onSwipe: (direction: FeedSwipeDirection, start: SwipeStart) => void
  insideDialog?: boolean
}) {
  const start = useRef<SwipeStart | null>(null)
  return {
    'data-swipe-root': '',
    style: { touchAction: 'pan-y pinch-zoom' } as const,
    onTouchStart(event: TouchEvent<HTMLElement>) {
      const touch = event.touches[0]
      if (!enabled || event.touches.length !== 1 || !touch) {
        start.current = null
        return
      }
      start.current = swipeStartAllowed(event.target, touch.clientX, window.innerWidth, {
        insideDialog,
      })
        ? { x: touch.clientX, y: touch.clientY, t: event.timeStamp, target: event.target }
        : null
    },
    onTouchMove(event: TouchEvent<HTMLElement>) {
      // A second finger means pinch zoom, never a swipe.
      if (event.touches.length > 1) start.current = null
    },
    onTouchCancel() {
      start.current = null
    },
    onTouchEnd(event: TouchEvent<HTMLElement>) {
      const from = start.current
      start.current = null
      const touch = event.changedTouches[0]
      if (!from || !touch) return
      // Selecting text with a long press and drag is not a swipe.
      if (window.getSelection()?.toString()) return
      const direction = swipeDirection(
        from,
        { x: touch.clientX, y: touch.clientY, t: event.timeStamp },
        window.innerWidth,
      )
      if (direction) onSwipe(direction, from)
    },
  }
}
