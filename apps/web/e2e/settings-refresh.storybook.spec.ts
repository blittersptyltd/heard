import { expect, test } from '@playwright/test'

for (const width of [390, 820, 1180, 1440]) {
  test(`settings sections and controls adapt at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 })
    for (const story of [
      'overview',
      'profile',
      'devices',
      'security',
      'your-data',
      'notification-preferences',
    ]) {
      await page.goto(`/iframe.html?id=heard-account-workspace--${story}&viewMode=story`)
      await expect(page.locator('.workspace-title h1')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      const section = page.locator('.settings-section-split').first()
      if (await section.count()) {
        const heading = await section.locator('.settings-section-heading').boundingBox()
        const body = await section.locator('.settings-section-body').boundingBox()
        if (width >= 1180) expect(body!.x).toBeGreaterThan(heading!.x + heading!.width)
        else expect(body!.y).toBeGreaterThan(heading!.y + heading!.height)
      }
      if (story === 'overview') {
        await page.getByRole('radio', { name: 'Dark', exact: true }).check()
        await expect(page.locator('html')).toHaveClass(/dark/)
      }
      await page.screenshot({ path: testInfo.outputPath(`${story}.png`), fullPage: true })
    }
    await page.goto('/iframe.html?id=heard-your-agents--connected&viewMode=story')
    await page.getByRole('searchbox', { name: 'Search agents' }).fill('office')
    await expect(page.getByRole('heading', { name: 'Steve', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Elon', exact: true })).toHaveCount(0)
    await page.getByRole('searchbox', { name: 'Search agents' }).fill('missing')
    await expect(page.getByText('No agents match your search.', { exact: true })).toBeVisible()
    await page.getByRole('searchbox', { name: 'Search agents' }).fill('')
    await page.screenshot({ path: testInfo.outputPath('agents.png'), fullPage: true })
  })
}
