import { expect, test } from '@playwright/test'

for (const width of [390, 820, 1180, 1440]) {
  test(`pending connection stays visible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-profile-card-actions--request-sent&viewMode=story')
    const card = page.getByTestId('profile-actions')
    await expect(
      card.getByRole('button', { name: 'Connection requested', exact: true }),
    ).toBeDisabled()
    await expect(card.getByRole('button', { name: 'Connect', exact: true })).toHaveCount(0)
    await expect(card.getByRole('button', { name: 'Cancel request' })).toBeVisible()
    await expect(card.getByRole('button', { name: 'Unfollow', exact: true })).toBeVisible()
    await page.screenshot({ path: `/tmp/heard-connection-request-${width}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}
