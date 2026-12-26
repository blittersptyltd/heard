import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/integrations/liven/member', (route) =>
    route.fulfill({ json: { connected: false } }),
  )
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
    await expect(page.getByRole('button', { name: 'Connect Liven', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Disconnect Liven' })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width === 390 || width === 1440)
      await page.screenshot({ path: '/tmp/heard-integrations-' + width + '.png' })
  })

for (const width of [320, 1440])
  test('expired Liven access renews in place at ' + width + 'px', async ({ page }) => {
    const id = 'f8e58385-6385-4fc9-8e56-99185a20722e'
    await page.route('**/api/security/oauth?view=summary', (route) =>
      route.fulfill({ json: { grant: null } }),
    )
    const actions: unknown[] = []
    await page.route('**/api/integrations/liven/member', (route) => {
      if (route.request().method() === 'POST') {
        actions.push(route.request().postDataJSON())
        return route.fulfill({ json: { redirect: '/settings/integrations?renewed', state: 's' } })
      }
      return route.fulfill({
        json: {
          connected: true,
          expired: true,
          production: true,
          id,
          account: 'owner@example.test',
          agents: [],
          characters: [],
          links: [],
        },
      })
    })
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/settings/integrations')
    await expect(page.getByText('Access expired. Reconnect to keep')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('button', { name: 'Reconnect Liven', exact: true }).click()
    await page.waitForURL('**/settings/integrations?renewed')
    expect(actions).toEqual([{ action: 'upgrade', id }])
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
  await expect(page.getByRole('link', { name: 'Review suggestion' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Connect Liven', exact: true })).toBeVisible()
})

test('connected Integrations directs the member to agent settings', async ({ page }) => {
  await page.route('**/api/security/oauth?view=summary', (r) =>
    r.fulfill({ json: { grant: null } }),
  )
  await page.route('**/api/integrations/liven/member', (r) =>
    r.fulfill({
      json: {
        connected: true,
        id: 'f8e58385-6385-4fc9-8e56-99185a20722e',
        account: 'owner@example.test',
        agents: ['@ai.summer:heardme.app'],
        characters: [{ id: 'summer', name: 'Summer Hamilton' }],
        links: [],
      },
    }),
  )
  await page.goto('/settings/integrations')
  await expect(page.getByText('Connected as owner@example.test')).toBeVisible()
  await expect(page.getByRole('combobox')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Manage agents' })).toHaveAttribute('href', '/agents')
})

test('OAuth return shows progress then returns to Integrations', async ({ page }) => {
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  await page.addInitScript(() => sessionStorage.setItem('heard.liven.account-state', 'fixture'))
  await page.route('**/api/integrations/liven/member', async (r) => {
    if (r.request().method() === 'POST') await pending
    return r.fulfill({ json: { connected: false } })
  })
  await page.goto(
    '/settings/integrations/liven/callback?iss=https%3A%2F%2Flivenme.app&state=fixture&code=fixture',
  )
  await expect(page.getByRole('heading', { name: 'Connecting your Liven account' })).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('Finishing sign-in…')
  finish()
  await expect(page).toHaveURL(/\/settings\/integrations$/)
})
