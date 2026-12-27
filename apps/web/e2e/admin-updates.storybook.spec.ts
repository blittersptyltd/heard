import { expect, test } from '@playwright/test'
for (const width of [320, 390, 820, 1180, 1440])
  test('owner updates at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 })
    await page.goto('/iframe.html?id=heard-admin-updates--available&viewMode=story')
    const card = page.locator('section[aria-labelledby="update-heading"]')
    await expect(card.getByRole('button', { name: 'Update now' })).toBeEnabled()
    await expect(card.getByRole('link', { name: 'Release notes' })).toHaveAttribute(
      'href',
      /server-v0\.1\.1$/,
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    if (process.env.HEARD_UPDATE_SCREENSHOTS)
      await card.screenshot({ path: '/tmp/update-card-' + width + '.png' })
    await card.getByText('Remind me later').click()
    await expect(card.getByText('Update now')).toHaveCount(0)
    await expect(card.getByText('Check for updates')).toBeVisible()
  })
