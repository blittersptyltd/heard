import { test, expect } from '@playwright/test'
for (const width of [320, 390, 820, 1180, 1440]) {
  test(`management progress fits ${width}px and keeps composer usable`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/iframe.html?id=heard-management-activity--approval&viewMode=story')
    await expect(page.getByRole('status')).toHaveText(
      'Waiting for approval · open Hermes to continue',
    )
    await page.getByRole('textbox', { name: 'Message' }).fill('Next instruction')
    await expect(page.getByRole('textbox')).toHaveValue('Next instruction')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `test-results/management-progress-${width}.png` })
  })
}
test('stale status is explicit and reduced motion stops the spinner', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.goto(
    '/iframe.html?id=heard-management-activity--stale&viewMode=story&globals=theme:dark',
  )
  await expect(page.getByRole('status')).toContainText('No recent update')
  await page.goto(
    '/iframe.html?id=heard-management-activity--working&viewMode=story&globals=theme:dark',
  )
  await expect(page.getByRole('status')).toHaveText('Hermes is working…')
  await expect(page.getByTestId('management-activity').locator('[aria-hidden="true"]')).toHaveCSS(
    'animation-name',
    'none',
  )
  await page.screenshot({ path: 'test-results/management-progress-dark.png' })
})
