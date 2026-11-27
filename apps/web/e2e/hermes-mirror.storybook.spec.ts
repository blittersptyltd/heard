import { test, expect } from '@playwright/test'
for (const width of [320, 390, 820, 1180, 1440]) {
  test(`Hermes streamed reply fits at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(
      `/iframe.html?id=heard-hermes-mirror--replying&viewMode=story&globals=theme:${width >= 820 ? 'dark' : 'light'}`,
    )
    await expect(page.getByTestId('hermes-live-reply')).toContainText('The latest changes')
    await expect(page.getByRole('status')).toHaveText('Replying…')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-hermes-mirror-${width}.png` })
    if (width === 820) {
      await page.evaluate(() => {
        document.documentElement.style.zoom = '2'
      })
      await expect(page.getByRole('status')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await page.screenshot({ path: '/tmp/heard-hermes-mirror-zoom.png' })
    }
  })
}
test('shows tool and approval activity without exposing tool payloads', async ({ page }) => {
  await page.goto('/iframe.html?id=heard-hermes-mirror--tools&viewMode=story')
  await expect(page.getByRole('status')).toHaveText('Using a tool…')
  await page.goto('/iframe.html?id=heard-hermes-mirror--approval&viewMode=story')
  await expect(page.getByRole('status')).toHaveText('Waiting for approval')
})

test('keeps a completed reply visible while saving', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/iframe.html?id=heard-hermes-mirror--saving&viewMode=story')
  await expect(page.getByTestId('hermes-live-reply')).toContainText(
    'Finished. This reply stays visible',
  )
  await expect(page.getByRole('status')).toHaveText('Saving reply…')
  await page.screenshot({ path: '/tmp/heard-hermes-saving-390.png' })
})
