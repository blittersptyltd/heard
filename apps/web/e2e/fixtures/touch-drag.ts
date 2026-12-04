import type { Page } from '@playwright/test'

/**
 * A one-finger touch drag (touchstart, moves, touchend). Chromium: real touches through the
 * DevTools Protocol, so sideways scrollers (photo carousels) scroll natively too. WebKit (the
 * iPhone engine) has no touch input API in Playwright, so the same touch sequence is dispatched
 * as TouchEvents at the element under the finger; that checks Safari's touch events, dialog and
 * handlers, but not native scrolling or iOS system gestures.
 */
export async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  durationMs = 120,
): Promise<void> {
  const steps = 8
  if (page.context().browser()?.browserType().name() !== 'chromium') {
    await page.evaluate(
      async ({ from, to, durationMs, steps }) => {
        const target = document.elementFromPoint(from.x, from.y) ?? document.body
        // WebKit on Linux has no Touch constructor (Safari neither); touch points are plain
        // objects on a touch-typed event, which is what the page's handlers read.
        const touch = (x: number, y: number) => ({
          identifier: 1,
          target,
          clientX: x,
          clientY: y,
          pageX: x,
          pageY: y,
          screenX: x,
          screenY: y,
        })
        type Point = ReturnType<typeof touch>
        const fire = (type: string, point: Point, down: boolean) => {
          const event = new Event(type, { bubbles: true, cancelable: true })
          const list = (points: Point[]) =>
            Object.assign(points, { item: (i: number) => points[i] ?? null })
          Object.defineProperties(event, {
            touches: { value: list(down ? [point] : []) },
            targetTouches: { value: list(down ? [point] : []) },
            changedTouches: { value: list([point]) },
          })
          target.dispatchEvent(event)
        }
        fire('touchstart', touch(from.x, from.y), true)
        let last = touch(from.x, from.y)
        for (let i = 1; i <= steps; i++) {
          await new Promise((done) => setTimeout(done, durationMs / steps))
          last = touch(
            from.x + ((to.x - from.x) * i) / steps,
            from.y + ((to.y - from.y) * i) / steps,
          )
          fire('touchmove', last, true)
        }
        fire('touchend', last, false)
      },
      { from, to, durationMs, steps },
    )
    return
  }
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
  for (let i = 1; i <= steps; i++) {
    await page.waitForTimeout(durationMs / steps)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps },
      ],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}
