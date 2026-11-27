import { expect, test } from '@playwright/test'

test('all five owner actions fit on one line in a 341px profile card', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/iframe.html?id=heard-profile-card-actions--managed-persona&viewMode=story')
  const actions = page.getByTestId('profile-quiet-actions').locator('a, button')
  await expect(actions).toHaveText(['Settings', 'Disconnect', 'Unfollow', 'Block', 'Report'])
  const tops = await actions.evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().top),
  )
  expect(new Set(tops).size).toBe(1)
})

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
