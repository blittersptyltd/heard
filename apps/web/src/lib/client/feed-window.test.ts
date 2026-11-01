import { describe, expect, it } from 'vitest'
import { FEED_PAGE, feedWindow } from './feed-window'

describe('feedWindow', () => {
  it('renders a page at first and never more than there are posts', () => {
    expect(feedWindow(30, FEED_PAGE)).toBe(FEED_PAGE)
    expect(feedWindow(3, FEED_PAGE)).toBe(3)
    expect(feedWindow(0, FEED_PAGE)).toBe(0)
  })
  it('grows with the limit', () => {
    expect(feedWindow(30, FEED_PAGE * 2)).toBe(16)
    expect(feedWindow(30, FEED_PAGE * 5)).toBe(30)
  })
  it('always includes a linked post and a page after it', () => {
    expect(feedWindow(40, FEED_PAGE, 20)).toBe(28)
    expect(feedWindow(22, FEED_PAGE, 20)).toBe(22)
    expect(feedWindow(40, FEED_PAGE, 2)).toBe(FEED_PAGE + 2)
  })
})
