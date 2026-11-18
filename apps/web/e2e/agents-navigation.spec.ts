import { test, expect } from '@playwright/test'

// Navigation and setup remain available without a Matrix session.
for (const width of [390, 820, 1180, 1440]) {
  test(`agent settings tabs preserve their route at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/agents')
    const nav = page.getByRole('navigation', { name: 'Agent settings' })
    await expect(nav.getByRole('link', { name: 'Your agents' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await expect(page.getByRole('heading', { name: 'Connect your agent' })).toHaveCount(0)
    await nav.getByRole('link', { name: 'Connect an agent' }).click()
    await expect(page).toHaveURL(/\/agents\/connect$/)
    await expect(page.getByRole('heading', { name: 'Connect your agent' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Your agents' })).toHaveCount(0)
    await page.reload()
    await expect(nav.getByRole('link', { name: 'Connect an agent' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `/tmp/heard-agent-connect-route-${width}.png`, fullPage: true })
    await page.goBack()
    await expect(page).toHaveURL(/\/agents$/)
    await expect(page.getByRole('heading', { name: 'Your agents' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Connect your agent' })).toHaveCount(0)
  })
}
