import { describe, expect, it } from 'vitest'
import {
  SWIPE_EDGE,
  SWIPE_IGNORE_SELECTOR,
  swipeDirection,
  swipePassesScroller,
  swipeStart,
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
    scroll?: { scrollWidth: number; clientWidth: number; scrollLeft?: number }
  } = {},
): SwipeNode & { overflow?: string } {
  const self: SwipeNode = {
    closest: (selector: string) =>
      selector === SWIPE_IGNORE_SELECTOR && options.ignored ? self : null,
    hasAttribute: (name: string) => name === 'data-swipe-root' && Boolean(options.root),
    parentElement: options.parent ?? null,
    scrollWidth: options.scroll?.scrollWidth ?? 100,
    clientWidth: options.scroll?.clientWidth ?? 100,
    scrollLeft: options.scroll?.scrollLeft ?? 0,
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
  it('ignores video, fields, chips and data-swipe-ignore', () => {
    for (const selector of [
      '[data-swipe-ignore]',
      'input',
      'textarea',
      'video',
      '[contenteditable="true"]',
    ])
      expect(SWIPE_IGNORE_SELECTOR).toContain(selector)
    expect(swipeStartAllowed(node({ ignored: true }), 200, WIDTH, plain)).toBe(false)
    // Carousels are sideways scrollers, handled by their edges below, not ignored outright.
    expect(SWIPE_IGNORE_SELECTOR).not.toContain('carousel')
  })
  it('records where a sideways scroller (photo carousel) was, up to the swipe area', () => {
    const carousel = (scrollLeft: number) => {
      const scroller = node({ scroll: { scrollWidth: 900, clientWidth: 300, scrollLeft } })
      return {
        inside: node({ parent: scroller }),
        scrolls: {
          dialogOpen: false,
          overflowX: (n: SwipeNode) => (n === scroller ? 'auto' : 'visible'),
        },
        scroller,
      }
    }
    const first = carousel(0)
    expect(swipeStart(first.inside, 200, WIDTH, first.scrolls)).toEqual({
      scroller: { atStart: true, atEnd: false },
    })
    const middle = carousel(300)
    expect(swipeStart(middle.inside, 200, WIDTH, middle.scrolls)).toEqual({
      scroller: { atStart: false, atEnd: false },
    })
    const last = carousel(600)
    expect(swipeStart(last.inside, 200, WIDTH, last.scrolls)).toEqual({
      scroller: { atStart: false, atEnd: true },
    })
    // A wide row that does not scroll sideways (overflow visible) is not a scroller.
    expect(swipeStart(first.inside, 200, WIDTH, plain)).toEqual({ scroller: null })
    // Scrollers outside the swipe area do not count.
    const root = node({ root: true, parent: first.scroller })
    expect(swipeStart(node({ parent: root }), 200, WIDTH, first.scrolls)).toEqual({
      scroller: null,
    })
  })
  it('mid-screen starts on a plain post are allowed (iPhone width)', () => {
    for (const x of [60, 120, 195, 270, 330])
      expect(swipeStartAllowed(node(), x, WIDTH, plain)).toBe(true)
  })
  it('ignores swipes while a dialog or panel is open, except the panel’s own', () => {
    expect(swipeStartAllowed(node(), 200, WIDTH, { ...plain, dialogOpen: true })).toBe(false)
    expect(
      swipeStartAllowed(node(), 200, WIDTH, { ...plain, dialogOpen: true, insideDialog: true }),
    ).toBe(true)
  })
})

describe('swipePassesScroller', () => {
  it('passes every swipe when the touch was not on a scroller', () => {
    expect(swipePassesScroller('right', null)).toBe(true)
    expect(swipePassesScroller('left', null)).toBe(true)
  })
  it('passes a right swipe on the first photo, and a left swipe on the last', () => {
    expect(swipePassesScroller('right', { atStart: true, atEnd: false })).toBe(true)
    expect(swipePassesScroller('left', { atStart: true, atEnd: false })).toBe(false)
    expect(swipePassesScroller('left', { atStart: false, atEnd: true })).toBe(true)
    expect(swipePassesScroller('right', { atStart: false, atEnd: true })).toBe(false)
  })
  it('keeps swipes in the middle of a carousel for the photos', () => {
    expect(swipePassesScroller('right', { atStart: false, atEnd: false })).toBe(false)
    expect(swipePassesScroller('left', { atStart: false, atEnd: false })).toBe(false)
  })
})
