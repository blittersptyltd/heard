import { test, expect } from '@playwright/test'
for (const width of [320, 1440]) {
  test(`existing agent Direct Chat and Liven recovery at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-existing-agent-connections--direct-chat&viewMode=story')
    const button = page.getByText('Set up a new Direct Chat', { exact: true })
    await button.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'View prompt' }).click()
    const prompt = page.getByRole('textbox', { name: 'Setup prompt' })
    await expect(prompt).toHaveValue(/@ai.summer:heard.test/)
    await expect(prompt).toHaveValue(/heard-hermes ensure/)
    await expect(page.getByRole('textbox', { name: 'Computer', exact: true })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-existing-direct-${width}.png`, fullPage: true })
    let enabled = false
    await page.route('**/api/liven/profile-link?target=*', (route) =>
      route.fulfill({ json: { enabled } }),
    )
    await page.goto('/iframe.html?id=heard-existing-agent-connections--social-liven&viewMode=story')
    await expect(page.getByRole('heading', { name: 'Connect to Liven' })).toBeVisible()
    await page.getByText('Connection help for Summer Hamilton').click()
    await expect(page.getByRole('textbox')).toHaveValue(/@ai.summer:heard.test/)
    enabled = true
    await page.getByRole('button', { name: 'Check connection again' }).click()
    await expect(
      page.getByRole('button', { name: 'Link Liven profile', exact: true }),
    ).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-existing-liven-${width}.png`, fullPage: true })
  })
}
