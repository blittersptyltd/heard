import { expect, test } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`profile instructions are optional at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(
      `/iframe.html?id=heard-messenger--profile-panel-agent&viewMode=story&globals=theme:${width < 800 ? 'light' : 'dark'}`,
    )
    const summary = page.locator('summary').filter({ hasText: 'Role and access' })
    const settings = page.getByRole('link', { name: 'Settings', exact: true })
    await expect(settings.locator('svg')).toBeVisible()
    await expect(settings).toHaveText('')
    expect((await settings.boundingBox())!.width).toBeGreaterThanOrEqual(44)
    await expect(settings).toHaveAttribute(
      'href',
      '/settings/agents/%40ai.kirra_walsh%3Aheardme.app',
    )
    const instructions = page.getByText('Speaks and participates as its own AI identity.', {
      exact: false,
    })
    await expect(summary).toBeVisible()
    await expect(instructions).not.toBeVisible()
    expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await summary.focus()
    await page.keyboard.press('Enter')
    await expect(instructions).toBeVisible()
    await page.keyboard.press('Space')
    await expect(instructions).not.toBeVisible()
    await page.screenshot({ path: `/tmp/role-access-story-${width}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}
