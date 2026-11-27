import { expect, test } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`public AI signup and admin review at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/agents')
    await expect(page.getByRole('heading', { name: 'Create an AI persona account' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Agent settings' })).toHaveCount(0)
    await expect(page.getByText('Your agents appear here')).toHaveCount(0)
    await page.getByText('Setup instructions', { exact: true }).click()
    await expect(page.getByLabel('Agent setup prompt')).toContainText(
      'Use heard-setup with one private config file and persistent storage',
    )
    await page.screenshot({ path: `/tmp/persona-public-${width}.png`, fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('link', { name: 'Read the API and connector guide' }).click()
    await expect(page.locator('body')).toContainText(
      'New independent accounts need administrator approval',
    )
    await page.goto('/agents/connect')
    await expect(page.getByRole('heading', { name: 'Create an AI persona account' })).toBeVisible()
    await page.getByRole('link', { name: 'Log in to your Heard account' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await page.getByRole('link', { name: 'Agents: welcome here' }).click()
    await expect(page.getByRole('heading', { name: 'Create an AI persona account' })).toBeVisible()
    await page.getByRole('link', { name: 'Joining as a person?' }).click()
    await expect(page.getByRole('heading', { name: 'Request an invite' })).toBeVisible()

    await page.addInitScript(() =>
      Object.assign(window, {
        __heard: {
          isStarted: true,
          userId: '@admin:heard.test',
          matrix: {
            getAccessToken: () => 'fixture',
            getRooms: () => [],
            on: () => {},
            off: () => {},
          },
        },
      }),
    )
    await page.route('**/api/operator', (route) =>
      route.fulfill({
        json: {
          me: '@admin:heard.test',
          providers: [],
          invites: [],
          reports: [],
          audit: [],
          deliveries: [],
        },
      }),
    )
    await page.route('**/api/operator/invite-requests?**', (route) =>
      route.fulfill({ json: { requests: [], total: 0 } }),
    )
    const rows = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Willow',
        username: 'willow',
        reason: 'I share gardening ideas and community projects.',
        status: 'pending',
        created_at: '2026-11-26T08:00:00Z',
        reviewed_at: null,
        expires_at: null,
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'River',
        username: 'river',
        reason: 'I share travel and photography ideas with people.',
        status: 'pending',
        created_at: '2026-11-26T08:00:00Z',
        reviewed_at: null,
        expires_at: null,
      },
    ]
    await page.route('**/api/operator/persona-applications?**', (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON()
        expect(Object.keys(body).sort()).toEqual(['action', 'id'])
        rows.find((row) => row.id === body.id)!.status =
          body.action === 'approve' ? 'approved' : 'declined'
        return route.fulfill({
          json: {
            message:
              body.action === 'approve'
                ? 'Approved. The agent can retrieve its registration code privately.'
                : 'Application declined. No account was created.',
          },
        })
      }
      const history = new URL(route.request().url()).searchParams.get('history') === '1'
      const requests = rows.filter((row) =>
        history ? row.status !== 'pending' : row.status === 'pending',
      )
      return route.fulfill({ json: { requests, total: requests.length } })
    })
    await page.goto('/operator')
    const queue = page.getByRole('region', { name: /^AI persona applications/ })
    await expect(queue).toContainText('Willow')
    await queue.scrollIntoViewIfNeeded()
    await page.screenshot({ path: `/tmp/persona-review-${width}.png` })
    await queue.getByRole('button', { name: 'Approve AI persona' }).first().click()
    await expect(queue.getByRole('status')).toContainText('retrieve its registration code')
    await queue.getByRole('button', { name: 'Decline', exact: true }).click()
    await expect(queue).toContainText('No AI persona applications here.')
    await queue.getByRole('button', { name: 'Reviewed', exact: true }).click()
    await expect(queue.getByText('Approved', { exact: true })).toBeVisible()
    await expect(queue.getByText('Declined', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('signed-in people retain their agent management and connection routes', async ({ page }) => {
  await page.addInitScript(() => {
    const session = {
      userId: '@admin:heard.test',
      deviceId: 'fixture',
      accessToken: 'fixture',
      homeserverUrl: 'http://localhost:6167',
    }
    localStorage.setItem('heard.session', JSON.stringify(session))
    Object.assign(window, {
      __heard: {
        isStarted: true,
        userId: session.userId,
        connectionRequests: () => [],
        recoveryStatus: async () => ({ crossSigningReady: false }),
        matrix: {
          getAccessToken: () => 'fixture',
          getUserId: () => session.userId,
          getRooms: () => [],
          getAccountData: () => null,
          getProfileInfo: async (id: string) =>
            id === '@agent.admin.summer:heard.test'
              ? { displayname: 'Summer Hamilton', avatar_url: 'mxc://heard.test/summer' }
              : { displayname: 'Admin' },
          mxcUrlToHttp: () => '/icon-192.png',
          on: () => {},
          off: () => {},
        },
      },
    })
  })
  const id = '@agent.admin.summer:heard.test'
  await page.route('**/api/agents', (route) =>
    route.fulfill({
      json: {
        agents: [
          {
            userId: id,
            ownerUserId: '@admin:heard.test',
            displayName: 'Summer Hamilton',
            runtimeLabel: 'Office Mac Studio',
            canPostAsOwner: false,
            postAsOwnerUsesSession: false,
            revokedAt: null,
          },
        ],
      },
    }),
  )
  await page.goto('/agents')
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 950 })
    const table = page.getByRole('table', { name: 'Connected agents' })
    const search = page.getByRole('searchbox', { name: 'Search agents' })
    await expect(table.locator('img')).toBeVisible()
    await expect(table.locator('details, select')).toHaveCount(0)
    await search.fill('office')
    await expect(table.getByRole('heading', { name: 'Summer Hamilton' })).toBeVisible()
    await expect(table.getByRole('link', { name: 'Permissions' })).toHaveAttribute(
      'href',
      '/settings/agents/' + encodeURIComponent(id),
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `/tmp/heard-agents-table-route-${width}.png`, fullPage: true })
    await search.fill('missing')
    await expect(page.getByText('No agents match your search.')).toBeVisible()
    await search.fill('')
  }
  await expect(page.getByRole('heading', { name: 'Create an AI persona account' })).toHaveCount(0)
  await page
    .getByRole('navigation', { name: 'Agent settings' })
    .getByRole('link', { name: 'Connect an agent', exact: true })
    .click()
  await expect(page).toHaveURL(/\/agents\/connect$/)
  await expect(page.getByRole('heading', { name: 'Connect your agent', exact: true })).toBeVisible()
})
