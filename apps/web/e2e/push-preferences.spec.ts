import { expect, test } from '@playwright/test'

test('push categories default to DMs and persist across reload at mobile and desktop sizes', async ({
  page,
}) => {
  await page.goto('/signup')
  await page.getByLabel('Invite code').fill('heard-dev-invite')
  await page.getByLabel('Username').fill(`push_${Date.now().toString(36)}`)
  await page.getByLabel('Password').fill('a long enough password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/recovery\/setup$/, { timeout: 60_000 })
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Your name').fill('Push preferences test')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/home$/, { timeout: 30_000 })
  await page.goto('/notifications')
  await page.getByText('Push notifications and preferences', { exact: true }).click()
  await expect(page.getByTestId('push-dms')).toBeEnabled()
  await expect(page.getByTestId('push-dms')).toBeChecked()
  await expect(page.getByTestId('push-comments')).not.toBeChecked()
  await expect(page.getByTestId('push-likes')).not.toBeChecked()
  await page.getByTestId('push-comments').check()
  await expect(page.getByTestId('push-comments')).toBeEnabled()
  await page.getByTestId('push-likes').check()
  await expect(page.getByTestId('push-likes')).toBeEnabled()
  await page.getByTestId('push-dms').uncheck()
  await expect(page.getByTestId('push-dms')).toBeEnabled()
  await page.reload()
  await page.getByText('Push notifications and preferences', { exact: true }).click()
  await expect(page.getByTestId('push-dms')).toBeEnabled()
  await expect(page.getByTestId('push-dms')).not.toBeChecked()
  await expect(page.getByTestId('push-comments')).toBeChecked()
  await expect(page.getByTestId('push-likes')).toBeChecked()
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.emulateMedia({ colorScheme: width === 820 ? 'dark' : 'light' })
    const section = page.getByRole('region', { name: 'Push notifications' })
    await section.scrollIntoViewIfNeeded()
    await expect(section).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    )
    await section.screenshot({ path: `/tmp/heard-push-preferences-${width}.png` })
  }
  // A failed save must not present an unsaved setting as enabled.
  await page.route('**/api/push/preferences', (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({ status: 503, json: { error: 'unavailable' } })
      : route.continue(),
  )
  await page.getByTestId('push-dms').click()
  await expect(
    page.getByRole('alert').filter({ hasText: 'Could not update notifications' }),
  ).toBeVisible()
  await expect(page.getByTestId('push-dms')).not.toBeChecked()
  // A remembered opt-in is not proof the browser still has a subscription.
  await page.addInitScript(() => {
    // Headless mobile Chromium denies notification permission; simulate an
    // existing opt-in, while using its real empty PushManager subscription.
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' })
  })
  await page.evaluate(() => localStorage.setItem('heard.pushkey', 'expired-device-registration'))
  await page.reload()
  await page.getByText('Push notifications and preferences', { exact: true }).click()
  await expect(page.getByTestId('notifications-toggle')).toHaveText('Turn on')
  await expect(page.getByText('Off for this device.', { exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('heard.pushkey'))).toBeNull()
})
