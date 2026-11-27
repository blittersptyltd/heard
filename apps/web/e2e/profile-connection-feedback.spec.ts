import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const session = {
      userId: '@viewer:localhost',
      deviceId: 'fixture',
      accessToken: 'fixture',
      homeserverUrl: 'http://localhost:6167',
    }
    localStorage.setItem('heard.session', JSON.stringify(session))
    const requested = () => localStorage.getItem('fixture.requested') === 'true'
    const matrix = {
      getAccessToken: () => session.accessToken,
      getUserId: () => session.userId,
      getRooms: () => [],
      getRoom: () => undefined,
      isUserIgnored: () => false,
      getIgnoredUsers: () => [],
      getAccountData: () => null,
      getAccountDataFromServer: async () => null,
      getRoomIdForAlias: async () => {
        throw new Error('No fixture room')
      },
      getProfileInfo: async () => ({ displayname: 'Summer Hamilton' }),
      on: () => {},
      off: () => {},
    }
    Object.assign(window, {
      __heard: {
        isStarted: true,
        userId: session.userId,
        matrix,
        profileRoomId: null,
        connectionRequests: () => [],
        recoveryStatus: async () => ({ crossSigningReady: false }),
        relationTo: () => (requested() ? 'requested' : 'none'),
        requestConnection: async () => {
          localStorage.setItem('fixture.requested', 'true')
        },
        disconnectConnection: async () => {
          localStorage.removeItem('fixture.requested')
        },
      },
    })
  })
  await page.route('**/api/**', (route) =>
    route.fulfill({ status: 404, json: { error: 'fixture_missing' } }),
  )
  await page.route('**/api/public-profile?**', (route) =>
    route.fulfill({ status: 404, json: { profile: null } }),
  )
  await page.route('**/api/ai-directory**', (route) => route.fulfill({ json: { entries: [] } }))
})

for (const width of [390, 820, 1180, 1440]) {
  test(`profile request survives a reload at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 950 })
    await page.goto('/u/ai.summerhamilton')
    await page.getByRole('button', { name: 'Connect', exact: true }).click()
    await expect(
      page.getByRole('button', { name: 'Connection requested', exact: true }),
    ).toBeDisabled()
    await page.reload()
    await expect(
      page.getByRole('button', { name: 'Connection requested', exact: true }),
    ).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Connect', exact: true })).toHaveCount(0)
    await page.screenshot({ path: `/tmp/heard-profile-request-route-${width}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('button', { name: 'Cancel request', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeEnabled()
  })
}

test('the profile card links its manager to agent settings and hides the link from a visitor', async ({
  page,
}) => {
  const id = '@ai.summerhamilton:localhost'
  let managed = [id]
  await page.route('**/api/agents/social', (route) => route.fulfill({ json: { userIds: managed } }))
  await page.goto('/u/ai.summerhamilton')
  const link = page
    .getByTestId('profile-actions')
    .getByRole('link', { name: 'Settings', exact: true })
  await expect(link).toHaveAttribute('href', '/settings/agents/' + encodeURIComponent(id))
  await link.click()
  await expect(page.getByRole('link', { name: 'View social profile' })).toBeVisible()

  managed = []
  const loaded = page.waitForResponse((response) => response.url().endsWith('/api/agents/social'))
  await page.goto('/u/ai.summerhamilton')
  await loaded
  await expect(page.getByRole('button', { name: 'Connect', exact: true })).toBeVisible()
  await expect(link).toHaveCount(0)
})
