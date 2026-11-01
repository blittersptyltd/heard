import { describe, expect, it } from 'vitest'
import {
  SWIPE_EDGE,
  SWIPE_IGNORE_SELECTOR,
  swipeDirection,
  swipeStartAllowed,
  type SwipeNode,
} from './feed-swipe'

const WIDTH = 390
const at = (x: number, y = 400, t = 0) => ({ x, y, t })

/** A minimal DOM-like node: `matches` lists the ignore selectors it would match. */
function node(
  options: {
    ignored?: boolean
    root?: boolean
    parent?: SwipeNode | null
    scroll?: { scrollWidth: number; clientWidth: number }
  } = {},
): SwipeNode & { overflow?: string } {
  const self: SwipeNode = {
    closest: (selector: string) =>
      selector === SWIPE_IGNORE_SELECTOR && options.ignored ? self : null,
    hasAttribute: (name: string) => name === 'data-swipe-root' && Boolean(options.root),
    parentElement: options.parent ?? null,
    scrollWidth: options.scroll?.scrollWidth ?? 100,
    clientWidth: options.scroll?.clientWidth ?? 100,
  }
  return self
}

describe('swipeDirection', () => {
  it('counts a quick 56 px sideways flick', () => {
    expect(swipeDirection(at(300), at(240, 405, 100), WIDTH)).toBe('left')
    expect(swipeDirection(at(100), at(160, 395, 100), WIDTH)).toBe('right')
  })
  it('counts a slow drag past 30% of the width', () => {
    expect(swipeDirection(at(320), at(190, 400, 2000), WIDTH)).toBe('left')
  })
  it('ignores a slow short drag', () => {
    expect(swipeDirection(at(300), at(230, 400, 2000), WIDTH)).toBeNull()
  })
  it('ignores travel under 56 px, however fast', () => {
    expect(swipeDirection(at(300), at(250, 400, 10), WIDTH)).toBeNull()
  })
  it('needs horizontal travel at least twice the vertical (scrolls stay scrolls)', () => {
    expect(swipeDirection(at(300), at(200, 349, 100), WIDTH)).toBeNull()
    expect(swipeDirection(at(300), at(200, 350, 100), WIDTH)).toBe('left')
    expect(swipeDirection(at(200, 600), at(200, 200, 100), WIDTH)).toBeNull()
  })
})

describe('swipeStartAllowed', () => {
  const plain = { dialogOpen: false, overflowX: () => 'visible' }
  it('never starts within 24 px of either edge (iOS and Android back)', () => {
    expect(swipeStartAllowed(node(), SWIPE_EDGE - 1, WIDTH, plain)).toBe(false)
    expect(swipeStartAllowed(node(), WIDTH - SWIPE_EDGE + 1, WIDTH, plain)).toBe(false)
    expect(swipeStartAllowed(node(), SWIPE_EDGE, WIDTH, plain)).toBe(true)
    expect(swipeStartAllowed(node(), WIDTH - SWIPE_EDGE, WIDTH, plain)).toBe(true)
  })
  it('ignores carousels, video, fields, chips and data-swipe-ignore', () => {
    for (const selector of [
      '[data-swipe-ignore]',
      '[data-carousel]',
      'input',
      'textarea',
      'video',
      '[contenteditable="true"]',
    ])
      expect(SWIPE_IGNORE_SELECTOR).toContain(selector)
    expect(swipeStartAllowed(node({ ignored: true }), 200, WIDTH, plain)).toBe(false)
  })
  it('ignores a start inside a sideways scroller, up to the swipe area', () => {
    const scroller = node({ scroll: { scrollWidth: 900, clientWidth: 300 } })
    const inside = node({ parent: scroller })
    const scrolls = {
      dialogOpen: false,
      overflowX: (n: SwipeNode) => (n === scroller ? 'auto' : 'visible'),
    }
    expect(swipeStartAllowed(inside, 200, WIDTH, scrolls)).toBe(false)
    // A wide row that does not scroll sideways (overflow visible) is fine.
    expect(swipeStartAllowed(inside, 200, WIDTH, plain)).toBe(true)
    // Scrollers outside the swipe area do not count.
    const root = node({ root: true, parent: scroller })
    expect(swipeStartAllowed(node({ parent: root }), 200, WIDTH, scrolls)).toBe(true)
  })
  it('ignores swipes while a dialog or panel is open, except the panel’s own', () => {
    expect(swipeStartAllowed(node(), 200, WIDTH, { ...plain, dialogOpen: true })).toBe(false)
    expect(
      swipeStartAllowed(node(), 200, WIDTH, { ...plain, dialogOpen: true, insideDialog: true }),
    ).toBe(true)
  })
})
