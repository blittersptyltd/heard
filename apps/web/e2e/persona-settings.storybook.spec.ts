import { test, expect } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`Summer settings keep Liven consent scoped to each chat at ${width}px`, async ({ page }) => {
    const methods: string[] = []
    await page.route('**/api/liven/profile-link**', (route) => {
      methods.push(route.request().method())
      const active =
        new URL(route.request().url()).searchParams.get('target') === '@ai.summer:heard.test'
      return route.fulfill({
        json: {
          enabled: true,
          active: active ? { intentId: '05563f27-14b1-43df-8033-ed54bb90706c' } : null,
        },
      })
    })
    await page.setViewportSize({ width, height: 950 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(
      `/iframe.html?id=heard-persona-agent-settings--linked&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
    )
    await expect(page.getByRole('heading', { name: 'Summer Hamilton settings' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Open Direct Chat' })).toHaveAttribute(
      'href',
      '/messages/!summer%3Aheard.test',
    )
    await expect(page.getByRole('link', { name: 'View social profile' })).toHaveAttribute(
      'href',
      '/u/ai.summer',
    )
    await expect(page.getByRole('button', { name: 'Link Liven profile' })).toBeVisible()
    const picker = page.getByRole('radio', { name: 'Direct Chat' })
    await picker.focus()
    await picker.press('ArrowDown')
    await expect(page.getByText('Connected to Liven', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Link Liven profile' })).toHaveCount(0)
    expect(methods.length).toBeGreaterThanOrEqual(2)
    expect(methods.every((method) => method === 'GET')).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({ path: `/tmp/heard-summer-settings-${width}.png`, fullPage: true })
  })
}

test('a Direct Chat owner can inspect the connection and prepare a public persona', async ({
  page,
}) => {
  await page.route('**/api/liven/profile-link**', (route) =>
    route.fulfill({ json: { enabled: true, active: null } }),
  )
  await page.goto('/iframe.html?id=heard-persona-agent-settings--private-only&viewMode=story')
  const account = page.getByText('@ai.hm_0123456789abcdef0123:heard.test', { exact: true })
  await expect(account).toBeHidden()
  await page.getByText('Connection details', { exact: true }).click()
  await expect(account).toBeVisible()
  await expect(page.getByText('Private post access · Off')).toBeVisible()
  await page.getByText('Add a public persona', { exact: true }).click()
  const prompt = page.getByRole('textbox', { name: 'Setup prompt' })
  await expect(prompt).toHaveCount(0)
  await page.getByRole('button', { name: 'View prompt' }).click()
  await expect(prompt).toHaveValue(/@ai.hm_0123456789abcdef0123:heard.test/)
  await expect(page.getByRole('radio')).toHaveCount(0)
})
