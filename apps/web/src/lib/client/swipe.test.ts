import { describe, expect, it } from 'vitest'
import { SWIPE_EXCLUDED, isSwipe, swipeBlocked, swipeIntent } from './swipe'

interface FakeNode {
  parentElement: FakeNode | null
  scrollWidth?: number
  clientWidth?: number
  overflowX: string
  closest(selector: string): unknown
}

/** A minimal element: matches selectors from a fixed list, with optional horizontal scrolling. */
function node(
  matches: string[] = [],
  parent: FakeNode | null = null,
  scroll?: { overflowX: string; scrollWidth: number; clientWidth: number },
): FakeNode {
  const self: FakeNode = {
    parentElement: parent,
    scrollWidth: scroll?.scrollWidth,
    clientWidth: scroll?.clientWidth,
    overflowX: scroll?.overflowX ?? 'visible',
    closest(selector: string): unknown {
      const hit = selector.split(',').some((part) => matches.includes(part.trim()))
      return hit ? self : (parent?.closest(selector) ?? null)
    },
  }
  return self
}
const overflowX = (element: unknown) => (element as { overflowX: string }).overflowX

describe('swipeIntent', () => {
  it('waits for movement, then reads mostly-horizontal as a swipe', () => {
    expect(swipeIntent(5, 2)).toBe('pending')
    expect(swipeIntent(-30, 10)).toBe('horizontal')
    expect(swipeIntent(-14, 10)).toBe('vertical')
    expect(swipeIntent(2, 40)).toBe('vertical')
  })
})

describe('isSwipe', () => {
  it('needs 60px, 1.5x the vertical travel and the right direction', () => {
    expect(isSwipe(-60, 0, 'left')).toBe(true)
    expect(isSwipe(-59, 0, 'left')).toBe(false)
    expect(isSwipe(-90, 61, 'left')).toBe(false)
    expect(isSwipe(-90, 60, 'left')).toBe(true)
    expect(isSwipe(80, 0, 'left')).toBe(false)
    expect(isSwipe(80, 0, 'right')).toBe(true)
  })
})

describe('swipeBlocked', () => {
  const container = node()

  it('allows a plain spot in the chat', () => {
    expect(swipeBlocked(node(['li'], container), 200, container, { overflowX })).toBe(false)
  })

  it('ignores the left edge, selected text and missing targets', () => {
    const target = node([], container)
    expect(swipeBlocked(target, 10, container, { overflowX })).toBe(true)
    expect(swipeBlocked(target, 200, container, { hasSelection: true, overflowX })).toBe(true)
    expect(swipeBlocked(null, 200, container)).toBe(true)
  })

  it('leaves images, videos, carousels, fields, the composer and the photo viewer alone', () => {
    for (const selector of [
      'img',
      'video',
      'input',
      'textarea',
      '.chat-composer',
      'dialog',
      '[data-testid="post-images"]',
    ]) {
      expect(SWIPE_EXCLUDED).toContain(selector)
      expect(swipeBlocked(node([], node([selector], container)), 200, container)).toBe(true)
    }
  })

  it('leaves horizontally scrollable content alone', () => {
    const strip = node([], container, { overflowX: 'auto', scrollWidth: 800, clientWidth: 300 })
    expect(swipeBlocked(node([], strip), 200, container, { overflowX })).toBe(true)
    const fits = node([], container, { overflowX: 'auto', scrollWidth: 300, clientWidth: 300 })
    expect(swipeBlocked(node([], fits), 200, container, { overflowX })).toBe(false)
  })
})
