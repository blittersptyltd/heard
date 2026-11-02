import { expect, test } from '@playwright/test'

const stories = [
  ['heard-account-workspace--overview', '.workspace-grid'],
  ['heard-account-workspace--profile', '.workspace-grid'],
  ['heard-people--directory', '.workspace-grid'],
  ['heard-discover-ai--directory', '.workspace-grid'],
  ['heard-messenger--desktop-panel-open', '.messenger-grid'],
] as const

for (const width of [1180, 1440, 1920, 2560]) {
  for (const theme of ['light', 'dark']) {
    test(`desktop pages fill ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 })
      for (const [story, grid] of stories) {
        await page.goto(`/iframe.html?id=${story}&viewMode=story&globals=theme:${theme}`)
        await expect(page.locator(grid)).toBeVisible()
        for (const selector of ['.app-header', grid]) {
          const bounds = (await page.locator(selector).boundingBox())!
          expect(bounds.x).toBe(24)
          expect(bounds.width).toBe(width - 48)
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
        if (story.includes('directory')) {
          const columns = await page
            .locator('.people-grid, .discovery-grid')
            .evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length)
          expect(columns).toBeGreaterThanOrEqual(width >= 1920 ? 5 : 3)
        }
        if (story.includes('--profile')) {
          for (const form of await page.locator('.workspace-form').all()) {
            expect((await form.boundingBox())!.width).toBeLessThanOrEqual(704)
          }
        }
        await page.screenshot({ path: `test-results/${story}-${width}-${theme}.png` })
      }
    })
  }
}

test('phone and tablet keep their existing gutters', async ({ page }) => {
  for (const width of [390, 820]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [story, grid] of stories.filter(([id]) => !id.includes('messenger'))) {
      await page.goto(`/iframe.html?id=${story}&viewMode=story`)
      await expect(page.locator(grid)).toBeVisible()
      const bounds = (await page.locator('.app-header').boundingBox())!
      expect(bounds.x).toBe(width < 768 ? 16 : 32)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  }
})
