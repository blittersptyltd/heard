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
test('owner click queues displayed digest exactly once and displays completion', async ({
  page,
}) => {
  let posts = 0,
    reads = 0
  const digest = 'a'.repeat(64)
  await page.route('**/api/operator/updates', async (route) => {
    if (route.request().method() === 'POST') {
      posts++
      expect(route.request().postDataJSON()).toEqual({ action: 'update', version: '0.1.1', digest })
    } else if (posts) reads++
    const done = reads > 1
    const installed = done ? '0.1.1' : '0.1.0'
    const now = Date.now()
    await route.fulfill({
      json: {
        installed,
        now,
        heartbeat: new Date(now).toISOString(),
        request: posts && !done ? { action: 'update' } : null,
        report: {
          channel: 'preview',
          installed,
          checked: new Date(now).toISOString(),
          phase: done ? 'verified' : posts ? 'building' : 'idle',
          offer: posts
            ? null
            : {
                summary: 'Test',
                version: '0.1.1',
                digest,
                expires: new Date(now + 1e5).toISOString(),
              },
        },
      },
    })
  })
  await page.goto('/iframe.html?id=heard-admin-updates--owner-flow&viewMode=story')
  await page.getByRole('button', { name: 'Update now' }).click()
  await expect(page.getByText('Preparing the web update…')).toBeVisible()
  await expect(page.getByText('Update installed and verified.')).toBeVisible({ timeout: 10000 })
  await expect(page.getByText('Installed 0.1.1 · Preview')).toBeVisible()
  expect(posts).toBe(1)
})
