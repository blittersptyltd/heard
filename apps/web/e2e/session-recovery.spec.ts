import { expect, test } from '@playwright/test'

const homeserver = 'https://homeserver.invalid'
for (const expired of [true, false]) {
  test(
    expired ? 'Expired session returns to login' : 'Sign out while sync is unavailable',
    async ({ page }) => {
      await page.goto('/login')
      await page.evaluate((homeserverUrl) => {
        localStorage.setItem(
          'heard.session',
          JSON.stringify({
            userId: '@fixture:localhost',
            deviceId: 'FIXTURE',
            accessToken: 'fixture',
            homeserverUrl,
          }),
        )
        localStorage.setItem('heard.installation.v1', 'saved-device')
      }, homeserver)
      await page.route(homeserver + '/**', (route) =>
        route.fulfill({
          status: expired ? 401 : 503,
          json: { errcode: expired ? 'M_UNKNOWN_TOKEN' : 'M_UNKNOWN', error: 'Fixture response' },
        }),
      )
      await page.goto('/messages')
      if (!expired) {
        await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
        await page.getByRole('link', { name: 'Account settings' }).click()
        await page.getByRole('button', { name: 'Sign out' }).click()
      }
      await expect(page).toHaveURL(/\/login$/)
      expect(await page.evaluate(() => localStorage.getItem('heard.session'))).toBeNull()
      expect(await page.evaluate(() => localStorage.getItem('heard.installation.v1'))).toBe(
        'saved-device',
      )
    },
  )
}
