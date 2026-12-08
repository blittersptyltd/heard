import { expect, test } from '@playwright/test'
import { mockSignedInAgent } from './fixtures/signed-in-agent'

// UI contract tests. Server authorization and mutations are covered separately.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/operator/invite-requests?**', (route) =>
    route.fulfill({ json: { requests: [], total: 0 } }),
  )
  await page.route('**/api/operator/alerts', (route) =>
    route.fulfill({ json: { items: [], unread: 0, through: 0 } }),
  )
  await mockSignedInAgent(page)
})
for (const width of [390, 1440]) {
  test(`operator settings and management at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    if (width === 1440) {
      await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    }
    const data = {
      authentication: { status: 'unconfigured' },
      me: '@admin:localhost',
      server: {
        domain: 'community.example',
        homeserverUrl: 'https://matrix.community.example',
        publicFederation: true,
        build: 'dpl_example',
      },
      providers: [] as {
        provider: string
        sender: string
        account_label?: string
        enabled: boolean
        updated_at: string
      }[],
      invites: [
        {
          code: 'test-invite',
          created_by: '@member:localhost',
          uses_left: 5,
          expires_at: null,
          created_at: '2026-10-16T00:00:00Z',
        },
      ],
      reports: [
        {
          id: 1,
          reporter_user_id: '@member:localhost',
          reported_user_id: '@other:localhost',
          reason: 'Test report',
          resolved_at: null as string | null,
          resolution: null as string | null,
          created_at: '2026-10-16T00:00:00Z',
        },
      ],
      audit: [
        {
          id: 3,
          actor: '@admin:localhost',
          target: 'resend',
          action: 'provider.save',
          created_at: '2026-10-16T00:00:00Z',
        },
      ],
      deliveries: [],
    }
    await page.route('**/api/operator', async (route) => {
      if (route.request().method() === 'POST') {
        const action = route.request().postDataJSON()
        if (action.action === 'provider.save')
          data.providers = [
            {
              provider: action.provider,
              sender: action.sender,
              account_label: action.accountLabel,
              enabled: action.enabled,
              updated_at: new Date().toISOString(),
            },
          ]
        if (action.action === 'invite.revoke') data.invites[0]!.uses_left = 0
        await route.fulfill({
          json: {
            message:
              action.action === 'delivery.test'
                ? 'Provider accepted the message. Delivery is not yet confirmed.'
                : 'Saved.',
          },
        })
      } else await route.fulfill({ json: data })
    })
    await page.route('**/api/operator/moderation?**', async (route) => {
      if (route.request().method() === 'POST') {
        data.reports[0]!.resolved_at = new Date().toISOString()
        data.reports[0]!.resolution = route.request().postDataJSON().resolution
        return route.fulfill({ json: { ok: true } })
      }
      const resolved = new URL(route.request().url()).searchParams.get('status') === 'resolved'
      return route.fulfill({
        json: {
          items: data.reports.filter((r) => Boolean(r.resolved_at) === resolved),
          next: null,
        },
      })
    })
    await page.goto('/operator')
    await expect(page.getByRole('heading', { name: 'heard admin' })).toBeVisible()
    const header = page.getByRole('banner')
    await expect(header.getByRole('link', { name: 'heard', exact: true })).toHaveAttribute(
      'href',
      '/home',
    )
    const exit = header.getByRole('link', { name: 'Exit admin and return to Heard' })
    await expect(exit).toHaveAttribute('href', '/home')
    const server = page.getByRole('region', { name: 'This server' })
    for (const viewport of width === 390 ? [320, 390] : [820, 1180, 1440]) {
      await page.setViewportSize({ width: viewport, height: 1000 })
      await expect(server.getByText('community.example', { exact: true })).toBeVisible()
      await expect(server.getByText('Enabled', { exact: true })).toBeVisible()
      await expect(server.getByText('dpl_example')).toBeVisible()
      await expect(server.getByText('https://matrix.community.example')).toBeVisible()
      expect(await server.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    const nav = page.getByRole('navigation', { name: 'Heard admin sections' })
    await expect(page.getByRole('heading', { name: 'Sign-in methods' })).toHaveCount(0)
    await nav.getByRole('link', { name: 'Authentication' }).click()
    await expect(nav.getByRole('link', { name: 'Authentication' })).toHaveAttribute(
      'aria-current',
      'location',
    )
    await expect(
      page.getByRole('heading', { name: 'Member sign-in with OpenID Connect' }),
    ).toBeVisible()
    await expect(page.getByRole('link', { name: 'Open Account security' })).toHaveAttribute(
      'href',
      '/security',
    )
    await expect(page.getByRole('link', { name: 'Open the server setup guide' })).toBeVisible()
    for (const viewport of width === 390 ? [320, 390] : [820, 1180, 1440]) {
      await page.setViewportSize({ width: viewport, height: 900 })
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true)
      await page.screenshot({ path: `/tmp/heard-authentication-admin-${viewport}.png` })
    }
    await page.goBack()
    await expect(server).toBeVisible()
    await server.screenshot({ path: `/tmp/heard-server-panel-${width}.png` })
    const auditLink = nav.getByRole('link', { name: 'Audit history' })
    await auditLink.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByText('Delivery settings saved · resend')).toBeVisible()
    await nav.getByRole('link', { name: 'Email and SMS' }).click()
    const resend = page.getByRole('region', { name: 'Resend email' })
    await resend.getByLabel('Account label (optional)').fill('Heard workspace')
    await page.getByLabel('Sender email', { exact: true }).fill('hello@example.com')
    await page.getByLabel('Resend API key', { exact: true }).fill('private-test-key-12345')
    await page.getByLabel('Enable email', { exact: true }).check()
    await page.getByRole('button', { name: 'Save email settings' }).click()
    await expect(page.getByLabel('Resend API key', { exact: true })).toHaveCount(0)
    await expect(resend.getByText('Connected', { exact: true })).toBeVisible()
    await expect(resend.getByText('Heard workspace')).toBeVisible()
    await expect(resend.getByText('hello@example.com')).toBeVisible()
    await resend.getByRole('button', { name: 'Manage connection' }).click()
    await expect(resend.getByLabel('Resend API key')).toHaveValue('')
    await resend.getByLabel('Account label (optional)').fill('Unsaved draft')
    await resend.getByRole('button', { name: 'Cancel' }).click()
    await expect(resend.getByText('Heard workspace')).toBeVisible()
    for (const viewport of width === 390 ? [320, 390] : [820, 1180, 1440]) {
      await page.setViewportSize({ width: viewport, height: 900 })
      expect(await resend.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await resend.screenshot({ path: `/tmp/heard-provider-card-${viewport}.png` })
    }
    await resend.getByRole('button', { name: 'Test email', exact: true }).click()
    await page.getByLabel('Test email recipient').fill('me@example.com')
    await page.getByRole('button', { name: 'Send test email' }).click()
    await expect(page.getByRole('status')).toContainText('not yet confirmed')
    await nav.getByRole('link', { name: 'Moderation' }).click()
    await page.getByLabel('Resolution note').fill('Reviewed and handled')
    await page.getByRole('button', { name: 'Resolve report' }).click()
    await expect(page.getByText('No open reports.')).toBeVisible()
    await page.getByRole('button', { name: 'Resolved', exact: true }).click()
    await expect(page.getByText('Resolution · Reviewed and handled')).toBeVisible()
    page.on('dialog', async (dialog) => {
      await dialog.accept()
    })
    await nav.getByRole('link', { name: 'Accounts and invitations' }).click()
    await page.getByText('Existing invitations and legacy links', { exact: true }).click()
    await page.getByRole('button', { name: 'Revoke', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Revoke', exact: true })).toBeDisabled()
    await page.screenshot({ path: `/tmp/heard-admin-${width}.png`, fullPage: true })
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await exit.click()
    await expect(page).toHaveURL(/\/home(?:[?#]|$)/)
  })
}
test('forbidden operator page has no settings controls', async ({ page }) => {
  await page.route('**/api/operator', async (route) => {
    await route.fulfill({ status: 403, json: { error: 'This area is for heard operators.' } })
  })
  await page.goto('/operator')
  await expect(page.getByRole('alert').filter({ hasText: 'for heard operators' })).toContainText(
    'for heard operators',
  )
  await expect(page.getByRole('region', { name: 'This server' })).toHaveCount(0)
  await expect(page.getByLabel('Resend API key')).toHaveCount(0)
})

test('Kudosity connects with key and secret before sender selection', async ({ page }) => {
  let connected = false
  let enabled = false
  let sender = ''
  await page.route('**/api/operator*', async (route) => {
    if (route.request().url().includes('smsSenders=1')) {
      await route.fulfill({ json: { senders: ['61412345678'] } })
      return
    }
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON()
      if (body.action === 'kudosity.connect') {
        expect(body.apiSecret).toBe('test-secret')
        connected = true
      } else {
        expect(body.action).toBe('provider.save')
        expect(body.apiSecret).toBeUndefined()
        sender = body.sender
        enabled = body.enabled
      }
      await route.fulfill({ json: { message: 'Saved.' } })
      return
    }
    await route.fulfill({
      json: {
        me: '@admin:localhost',
        providers: connected
          ? [{ provider: 'kudosity', sender, enabled, updated_at: new Date().toISOString() }]
          : [],
        invites: [],
        reports: [],
        deliveries: [],
        audit: [],
      },
    })
  })
  await page.goto('/operator#delivery')
  await expect(page.getByLabel('Kudosity API secret', { exact: true })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'SMS sender', exact: true })).toHaveCount(0)
  await page.getByLabel('Kudosity API key', { exact: true }).fill('test-key')
  await page.getByLabel('Kudosity API secret', { exact: true }).fill('test-secret')
  await page.getByRole('button', { name: 'Connect Kudosity' }).click()
  await expect(page.getByLabel('Kudosity API secret', { exact: true })).toHaveCount(0)
  await page.getByRole('combobox', { name: 'SMS sender', exact: true }).selectOption('61412345678')
  await page.getByLabel('Enable SMS', { exact: true }).check()
  await page.getByRole('button', { name: 'Save SMS settings' }).click()
  const sms = page.getByRole('region', { name: 'Kudosity SMS' })
  await expect(sms.getByText('Connected', { exact: true })).toBeVisible()
  await expect(sms.getByText('61412345678', { exact: true })).toBeVisible()
  await sms.getByRole('button', { name: 'Test SMS', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Send test SMS', exact: true })).toBeEnabled()
  await expect(page.getByLabel('Username', { exact: true })).toHaveAttribute(
    'placeholder',
    'braddown',
  )
})

for (const width of [390, 820, 1180, 1440]) {
  test(`account deactivation confirms the exact identity at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    const account = {
      userId: '@salem:localhost',
      displayName: 'Salem',
      admin: false,
      locked: false,
      deactivated: false,
    }
    const actions: unknown[] = []
    await page.route('**/api/operator**', async (route) => {
      if (route.request().method() === 'POST') {
        actions.push(route.request().postDataJSON())
        account.deactivated = true
        await route.fulfill({
          json: { account, message: 'Account deactivated and removed from AI discovery.' },
        })
      } else if (route.request().url().includes('userId=')) await route.fulfill({ json: account })
      else
        await route.fulfill({
          json: {
            me: '@braddown:localhost',
            providers: [],
            invites: [],
            reports: [],
            audit: [],
            deliveries: [],
          },
        })
    })
    await page.goto('/operator#accounts')
    await page.getByLabel('Username', { exact: true }).fill('salem')
    await page.getByRole('button', { name: 'Look up account' }).click()
    const button = page.getByRole('button', { name: 'Deactivate account', exact: true })
    await expect(button).toBeDisabled()
    await page.getByLabel('Confirm account ID').fill('@ai.salem_silva:localhost')
    await expect(button).toBeDisabled()
    await page.getByLabel('Confirm account ID').fill('@salem:localhost')
    await expect(button).toBeEnabled()
    await page.screenshot({ path: `/tmp/heard-deactivate-${width}.png`, fullPage: true })
    await button.click()
    expect(actions).toEqual([
      {
        action: 'account.deactivate',
        userId: '@salem:localhost',
        confirmation: '@salem:localhost',
      },
    ])
    await expect(page.getByRole('status')).toContainText('Account deactivated')
    await expect(button).toBeDisabled()
    await page.getByLabel('Username', { exact: true }).fill('other')
    await expect(page.getByLabel('Confirm account ID')).toHaveCount(0)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
}

test('a rejected delivery check shows an alert, retains the recipient and refreshes history', async ({
  page,
}) => {
  const message = 'Kudosity rejected the SMS (BAD_CALLER_ID). Check the selected sender.'
  let attempts = 0
  await page.route('**/api/operator', (route) => {
    if (route.request().method() === 'POST') {
      attempts++
      return route.fulfill({ json: { message, deliveryStatus: 'failed' } })
    }
    return route.fulfill({
      json: {
        me: '@admin:localhost',
        providers: [{ provider: 'kudosity', sender: 'Heard Me', enabled: true }],
        deliveries: attempts
          ? [
              {
                id: 'test',
                provider: 'kudosity',
                status: 'failed',
                result: message,
                created_at: new Date().toISOString(),
              },
            ]
          : [],
        invites: [],
        reports: [],
        audit: [],
      },
    })
  })
  await page.goto('/operator#delivery')
  await page.getByRole('button', { name: 'Test SMS', exact: true }).click()
  const recipient = page.getByLabel('Test SMS recipient')
  await recipient.fill('+61412345678')
  await page.getByRole('button', { name: 'Send test SMS' }).click()
  await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: message })).toHaveCount(0)
  await expect(recipient).toHaveValue('+61412345678')
  await expect(page.getByText('kudosity · failed')).toBeVisible()
  expect(attempts).toBe(1)
})
