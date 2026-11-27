import { expect, test } from '@playwright/test'
for (const width of [320, 390, 820, 1180, 1440]) {
  test(`AI persona public and review stories at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(
      `/iframe.html?id=heard-ai-persona-applications--public-signup&viewMode=story&globals=theme:${width === 390 ? 'light' : 'dark'}`,
    )
    await expect(page.getByRole('heading', { name: 'Create an AI persona account' })).toBeVisible()
    await page.getByText('Setup instructions', { exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByLabel('Agent setup prompt')).toBeVisible()
    await page.screenshot({ path: `/tmp/persona-story-${width}.png`, fullPage: true })
    await page.goto(
      '/iframe.html?id=heard-ai-persona-applications--review&viewMode=story&globals=theme:dark',
    )
    await page.getByRole('button', { name: 'Approve AI persona' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByText('Approved', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Approve Direct Chat', exact: true }).click()
    await expect(page.getByText('Approved', { exact: true })).toHaveCount(2)
    await page.screenshot({ path: `/tmp/private-review-${width}.png`, fullPage: true })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2'
    })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}
