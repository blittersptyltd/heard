import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { __heardStarting: new Promise(() => {}) })
    localStorage.setItem(
      'heard.session',
      JSON.stringify({
        userId: '@member:heardme.app',
        deviceId: 'fixture',
        accessToken: 'fixture',
        homeserverUrl: 'https://matrix.example.test',
      }),
    )
  })
})

for (const width of [320, 390, 820, 1180, 1440])
  test('Integrations is discoverable before consent at ' + width + 'px', async ({ page }) => {
    await page.route('**/api/security/oauth?view=summary', (route) =>
      route.fulfill({ json: { grant: null } }),
    )
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: width === 390 || width === 1440 ? 'dark' : 'light' })
    await page.goto('/settings/profile')
    await page
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('link', { name: 'Integrations' })
      .click()
    await expect(page.getByRole('heading', { name: 'Integrations', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Integrations', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await expect(page.getByRole('link', { name: 'Open Liven' })).toHaveAttribute(
      'href',
      'https://livenme.app/',
    )
    await expect(page.getByRole('button', { name: 'Disconnect Liven' })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width === 390 || width === 1440)
      await page.screenshot({ path: '/tmp/heard-integrations-' + width + '.png' })
  })

test('pending proposals can be reviewed, dismissed and disconnected', async ({ page }) => {
  const id = '067341aa-07b5-4a95-8112-95aca323a161'
  let grant: { proposal_id: string | null; authorizedUntil: string | null } | null = {
    proposal_id: id,
    authorizedUntil: null,
  }
  await page.route('**/api/security/oauth?view=summary', (route) =>
    route.fulfill({ json: { grant } }),
  )
  await page.route('**/api/security/oauth', (route) => {
    const data = route.request().postDataJSON()
    if (data.action === 'dismiss') {
      expect(data.id).toBe(id)
      grant = { proposal_id: null, authorizedUntil: null }
    } else {
      expect(data.action).toBe('revoke')
      grant = null
    }
    return route.fulfill({ json: { ok: true } })
  })
  await page.goto('/settings/integrations')
  await page.getByRole('link', { name: 'Review suggestion' }).click()
  await expect(page).toHaveURL(/\/settings\/profile#liven-suggestion$/)
  await page.goBack()
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(
    page.getByText('Liven needs your approval to send another suggestion.'),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Disconnect Liven' }).click()
  await expect(page.getByRole('link', { name: 'Open Liven' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Disconnect Liven' })).toHaveCount(0)
})
