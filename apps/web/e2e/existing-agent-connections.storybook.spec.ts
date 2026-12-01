import { test, expect } from '@playwright/test'
for (const width of [320, 1440]) {
  test(`existing agent Direct Chat at ${width}px`, async ({ page }) => {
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
  })
}
