import { test, expect } from '@playwright/test'
import { PROFILE_CALLBACK, PROFILE_RESOURCE } from '../src/lib/profile-oauth'
const params = new URLSearchParams({
  client_id: 'liven',
  redirect_uri: PROFILE_CALLBACK,
  resource: PROFILE_RESOURCE,
  response_type: 'code',
  scope: 'profile:propose',
  state: 's'.repeat(32),
  code_challenge_method: 'S256',
  code_challenge: 'c'.repeat(43),
})
for (const width of [320, 390, 820, 1180, 1440])
  test('Liven consent at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 860 })
    await page.goto('/oauth/authorize?' + params)
    await expect(page.getByRole('button', { name: 'Sign in to Heard' })).toBeVisible()
    await page.evaluate(() =>
      localStorage.setItem(
        'heard.session',
        JSON.stringify({
          userId: '@member:heardme.app',
          accessToken: 'test-session',
          deviceId: 'device',
        }),
      ),
    )
    await page.route('**/api/security', (r) =>
      r.fulfill({ json: { confirmedUntil: Date.now() + 300000, smsEnabled: true } }),
    )
    await page.reload()
    await expect(page.getByText(/@member:heardme.app/)).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.route(PROFILE_CALLBACK + '**', (r) => r.fulfill({ body: 'Cancelled' }))
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page).toHaveURL(/error=access_denied/)
  })

test('member approves after confirmation and returns to the registered callback', async ({
  page,
}) => {
  const member = '@fixture:heardme.app'
  await page.addInitScript((member) => {
    if (location.hostname === 'localhost')
      localStorage.setItem(
        'heard.session',
        JSON.stringify({ userId: member, accessToken: 'test-session', deviceId: 'device' }),
      )
  }, member)
  let confirmed = false
  await page.route('**/api/security', async (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({
        action: 'settings.confirm',
        factor: { type: 'totp', code: '123456' },
      })
      confirmed = true
    }
    await route.fulfill({
      json: {
        totpEnabled: true,
        usualMethod: 'totp',
        confirmedUntil: confirmed ? Date.now() + 300000 : 0,
      },
    })
  })
  await page.route('**/api/security/oauth', async (route) => {
    expect(confirmed).toBe(true)
    expect(route.request().postDataJSON().member).toBe(member)
    await route.fulfill({ json: { redirect: PROFILE_CALLBACK + '?code=synthetic' } })
  })
  await page.route(PROFILE_CALLBACK + '**', (r) => r.fulfill({ body: 'Returned to Liven' }))
  await page.goto('/oauth/authorize?' + params)
  const allow = page.getByRole('button', { name: 'Allow proposal' })
  await expect(allow).toBeDisabled()
  await page.getByLabel('Verification code', { exact: true }).fill('123456')
  await allow.click()
  await expect(page).toHaveURL(PROFILE_CALLBACK + '?code=synthetic')
})
