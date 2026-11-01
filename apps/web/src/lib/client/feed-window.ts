/** Cards rendered at first, and added each time the end of the feed nears the screen. */
export const FEED_PAGE = 8
/** How far ahead of the screen the next page starts rendering (about two phone screens). */
export const FEED_PREFETCH = '1600px 0px'

/**
 * How many of `total` posts to render: the current limit, but always far enough to include a
 * linked post (?post=) and a page after it.
 */
export function feedWindow(total: number, limit: number, selectedIndex = -1): number {
  const wanted = selectedIndex >= 0 ? Math.max(limit, selectedIndex + FEED_PAGE) : limit
  return Math.min(total, Math.max(0, wanted))
}
