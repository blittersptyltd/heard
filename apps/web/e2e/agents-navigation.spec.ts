import { test, expect } from '@playwright/test'
import { mockSignedInAgent } from './fixtures/signed-in-agent'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`agent connection opens over the directory at ${width}px`, async ({ page }) => {
    await mockSignedInAgent(page)
    await page.setViewportSize({ width, height: 850 })
    await page.goto('/agents')
    const trigger = page.getByRole('button', { name: 'Connect an agent' })
    const dialog = page.getByRole('dialog', { name: 'Connect an agent' })
    const search = page.getByRole('searchbox')
    await search.fill('summer')
    await trigger.focus()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('link', { name: 'Manage assistant permissions' })).toHaveCount(0)
    await expect(page).toHaveURL(/\/agents$/)
    const close = dialog.getByRole('button', { name: 'Close', exact: true })
    await expect(close).toBeFocused()
    await expect(close).toHaveText('')
    await expect(close.locator('svg')).toBeVisible()
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-connect-modal-${width}.png` })
    await dialog.getByRole('button', { name: /Create an AI persona/ }).click()
    await expect(dialog.getByLabel('Agent setup prompt')).toHaveValue(/heard-setup/)
    await dialog.getByRole('button', { name: /Help with my profile/ }).click()
    await expect(dialog.getByRole('link', { name: 'Open your assistants' })).toHaveAttribute(
      'href',
      '/settings/agents',
    )
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(search).toHaveValue('summer')
    await expect(trigger).toBeFocused()

    await page.goto('/agents/connect')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(page).toHaveURL(/\/agents$/)
    await expect(trigger).toBeVisible()
  })
}

for (const width of [390, 820, 1180, 1440]) {
  test(`opens settings for a managed social connector at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await mockSignedInAgent(page)
    await page.route('**/api/liven/profile-link**', (route) =>
      route.fulfill({
        json: { enabled: true, active: { intentId: '05563f27-14b1-43df-8033-ed54bb90706c' } },
      }),
    )
    await page.route('**/api/ai-directory?userId=*', (route) =>
      route.fulfill({
        json: {
          entry: {
            listed: true,
            userId: '@ai.summer:heard.test',
            name: 'Summer Hamilton',
            summary: 'A photographer by the ocean.',
            interests: [],
            personality: '',
          },
        },
      }),
    )
    await page.goto('/agents')
    const row = page.getByRole('row').filter({ hasText: '@ai.summer' })
    await expect(row.locator('.agent-avatar-light')).toHaveCount(0)
    await expect(row.getByRole('link', { name: 'View profile' })).toHaveAttribute(
      'href',
      '/u/ai.summer',
    )
    await row.getByRole('link', { name: 'Settings' }).click()
    await expect(page.getByRole('link', { name: 'View social profile' })).toBeVisible()
    const profile = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Liven profile' }) })
      .last()
    await expect(profile.getByText('A photographer by the ocean.')).toBeVisible()
    await expect(profile.locator('img[src^="blob:"]')).toBeVisible()
    await expect(page.getByText('No private chat linked to this agent.')).toBeVisible()
    await page.getByText('Set up a new Direct Chat', { exact: true }).click()
    await expect(page.getByRole('textbox', { name: 'Setup prompt' })).toHaveCount(0)
    await page.getByRole('button', { name: 'View prompt' }).click()
    await expect(page.getByRole('textbox', { name: 'Setup prompt' })).toHaveValue(
      /@ai.summer:heard.test/,
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}
