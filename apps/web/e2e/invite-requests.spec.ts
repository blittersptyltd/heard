import { expect, test } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`request, review and email signup at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    let application: Record<string, unknown> | undefined
    let sent = false
    let failed = false
    await page.route('**/api/invite-requests', async (route) => {
      application = route.request().postDataJSON()
      await route.fulfill({ status: 202, json: { received: true } })
    })
    await page.goto('/signup')
    await expect(page.getByLabel(/invite code/i)).toHaveCount(0)
    await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0)
    await page.getByLabel('Your name').fill('Alex Morgan')
    await page.getByLabel('Email address', { exact: true }).fill('alex@example.test')
    await page
      .getByLabel('Why I should be invited')
      .fill('I would like to join the photography community.')
    await page.screenshot({ path: `/tmp/invite-request-${width}.png`, fullPage: true })
    await page.getByRole('button', { name: 'Request invite', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Request received')
    expect(application).toEqual({
      name: 'Alex Morgan',
      email: 'alex@example.test',
      reason: 'I would like to join the photography community.',
    })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    await page.addInitScript(() => {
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
      })
    })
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
    await page.route('**/api/operator/invite-requests?**', async (route) => {
      if (route.request().method() === 'POST') {
        expect(route.request().postDataJSON()).toEqual({
          id: '11111111-1111-4111-8111-111111111111',
          action: 'approve',
        })
        if (!failed) {
          failed = true
          await route.fulfill({
            status: 503,
            json: {
              error:
                'Approved, but email delivery could not be confirmed. Retry sending from the request.',
            },
          })
          return
        }
        sent = true
        await route.fulfill({
          json: { message: 'Invitation sent. They can join using the link in their email.' },
        })
      } else {
        const history = new URL(route.request().url()).searchParams.get('history') === '1'
        const rows =
          sent !== history
            ? []
            : [
                {
                  ...application,
                  id: '11111111-1111-4111-8111-111111111111',
                  status: sent ? 'invited' : failed ? 'failed' : 'pending',
                  created_at: '2026-11-26T07:00:00Z',
                  reviewed_at: null,
                  sent_at: sent ? '2026-11-26T08:00:00Z' : null,
                },
              ]
        await route.fulfill({ json: { requests: rows, total: rows.length } })
      }
    })
    await page.goto('/operator#accounts')
    const queue = page.getByRole('region', { name: /^Invite requests/ })
    await expect(queue).toContainText('Alex Morgan')
    await page.screenshot({ path: `/tmp/invite-review-${width}.png`, fullPage: true })
    await queue.getByRole('button', { name: 'Approve and send invite' }).click()
    await expect(queue.getByRole('alert')).toContainText('could not be confirmed')
    await expect(queue).toContainText('Email needs retry')
    await queue.getByRole('button', { name: 'Retry sending' }).click()
    await expect(queue.getByRole('status')).toContainText('Invitation sent')
    await expect(queue).not.toContainText('Alex Morgan')
    await queue.getByRole('button', { name: 'Reviewed', exact: true }).click()
    await expect(queue).toContainText('Alex Morgan')
    await expect(queue).toContainText('Invitation sent')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.route('**/api/signup', async (route) => {
      expect(route.request().postDataJSON().inviteCode).toBe('emailed-token')
      await route.fulfill({ status: 403, json: { error: 'invalid_invite' } })
    })
    await page.goto('/signup?invite=emailed-token')
    await expect(page.getByLabel(/invite code/i)).toHaveCount(0)
    await page.getByLabel('Username', { exact: true }).fill('alex_photo')
    await page.getByLabel('Password', { exact: true }).fill('a long test password')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByRole('link', { name: 'Request a new invitation' })).toBeVisible()
    await page.getByRole('link', { name: 'Request a new invitation' }).click()
    await expect(page.getByRole('heading', { name: 'Request an invite' })).toBeVisible()
  })
}
