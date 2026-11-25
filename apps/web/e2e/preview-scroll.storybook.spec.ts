import { test, expect } from '@playwright/test'

for (const width of [1180, 1440]) {
  for (const position of ['Left', 'Centre', 'Right']) {
    test(`preview remains reachable and scrolls independently: ${position}, ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/iframe.html?id=heard-post-preview-position--long-post&viewMode=story')
      await page.getByRole('radio', { name: position, exact: true }).check()
      await page.locator('.feed-open').first().press('Enter')
      const preview = page.getByRole('dialog', { name: 'Post details' })
      await expect(preview).toBeVisible()
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      // Begin with the header still visible: the old viewport-height limit
      // placed the end of the preview below the physical screen.
      await expect
        .poll(() => preview.evaluate((el) => el.getBoundingClientRect().bottom))
        .toBeLessThanOrEqual(884)
      const box = (await preview.boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + 80)
      await page.mouse.wheel(0, 300)
      await expect.poll(() => preview.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      // Wheel all the way down; the last line must be inside the viewport.
      await page.mouse.wheel(0, 15000)
      await expect
        .poll(() => preview.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
        .toBeLessThanOrEqual(1)
      const end = await preview.getByText('End of the post.', { exact: true }).boundingBox()
      expect(end!.y + end!.height).toBeLessThan(900)
      await page.mouse.wheel(0, 600)
      await page.waitForTimeout(200)
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      await page.setViewportSize({ width, height: 700 })
      await expect
        .poll(() => preview.evaluate((el) => el.getBoundingClientRect().bottom))
        .toBeLessThanOrEqual(684)
      // The surrounding cards retain their own normal page scrolling.
      const card = (await page.locator('[data-testid="posts"] > li').first().boundingBox())!
      await page.mouse.move(card.x + card.width / 2, card.y + 80)
      await page.mouse.wheel(0, 300)
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
      const pageY = await page.evaluate(() => window.scrollY)
      await preview.evaluate((el) => {
        el.scrollTop = 0
      })
      const moved = (await preview.boundingBox())!
      await page.mouse.move(moved.x + moved.width / 2, moved.y + 80)
      await page.mouse.wheel(0, -600)
      await page.waitForTimeout(200)
      expect(await page.evaluate(() => window.scrollY)).toBe(pageY)
    })
  }
}
