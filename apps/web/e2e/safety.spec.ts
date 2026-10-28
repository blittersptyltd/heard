import { expect, test, type Browser, type Page } from '@playwright/test'

async function join(page: Page, username: string, name: string): Promise<void> {
  await page.goto('/signup')
  await page.getByLabel('Invite code').fill('heard-dev-invite')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill('a long enough password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/recovery\/setup$/, { timeout: 60_000 })
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/welcome$/)
  await page.getByLabel('Your name').fill(name)
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/home$/, { timeout: 30_000 })
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
}

async function person(browser: Browser, username: string, name: string): Promise<Page> {
  const context = await browser.newContext()
  const page = await context.newPage()
  await join(page, username, name)
  return page
}

test('block, ban and report', async ({ browser, request }) => {
  const stamp = Date.now().toString(36)
  const sam = await person(browser, `sam_${stamp}`, 'Sam')
  const tia = await person(browser, `tia_${stamp}`, 'Tia')
  sam.on('dialog', (d) => d.accept('spam and worse'))
  tia.on('dialog', (d) => d.accept())

  // Connect and start a conversation, then Sam blocks Tia.
  await sam.goto('/settings')
  const link = (await sam.getByTestId('share-link').textContent())?.trim() ?? ''
  await tia.goto(link)
  await tia.getByRole('button', { name: 'Connect' }).click()
  await sam.goto('/connections')
  await expect(sam.getByTestId('requests')).toContainText('Tia', { timeout: 30_000 })
  await sam.getByRole('button', { name: 'Accept' }).click()
  await expect(tia.getByTestId('relation')).toHaveText(/You are connected/, { timeout: 30_000 })
  await tia.getByRole('button', { name: 'Message' }).click()
  await expect(tia).toHaveURL(/\/messages\/./, { timeout: 30_000 })
  await tia.getByLabel('Message').fill('hello sam')
  await tia.getByRole('button', { name: 'Send' }).click()

  await sam.goto(`/u/tia_${stamp}`)
  await sam.getByTestId('report-person').click()
  await sam.getByTestId('block').click()
  await expect(sam.getByTestId('relation')).toHaveText(/blocked/, { timeout: 30_000 })
  await sam.goto('/home')
  await expect(sam.getByRole('button', { name: 'Accept' })).toHaveCount(0)
  // The blocked person's conversation leaves Sam's Messages list.
  await sam.goto('/messages')
  await expect(sam.getByText('No conversations yet.')).toBeVisible({ timeout: 30_000 })
  // Tia has lost Sam's profile: her view of the connection is gone.
  await tia.goto(link)
  await expect(tia.getByTestId('relation')).not.toHaveText(/You are connected/, { timeout: 30_000 })

  // Group: Tia joins by open link, gets banned, cannot come back.
  const uma = await person(browser, `uma_${stamp}`, 'Uma')
  uma.on('dialog', (d) => d.accept())
  await uma.goto('/groups/new')
  await uma.getByLabel('Group name').fill('Street')
  await uma.getByRole('button', { name: 'Create group' }).click()
  await expect(uma).toHaveURL(/\/g\//, { timeout: 30_000 })
  await uma.getByTestId('members-link').click()
  await uma.getByTestId('open-join').click()
  await expect(uma.getByTestId('open-join')).toBeChecked({ timeout: 30_000 })
  const groupLink = (await uma.getByTestId('share-link').textContent())?.trim() ?? ''
  await tia.goto(groupLink)
  await expect(tia).toHaveURL(/\/g\/(?!join)/, { timeout: 30_000 })
  await expect(uma.getByTestId('group-members')).toContainText('Tia', { timeout: 30_000 })
  await uma.getByTestId(`ban-@tia_${stamp}:localhost`).click()
  await expect(uma.getByTestId('banned')).toContainText('Tia', { timeout: 30_000 })
  await expect(uma.getByTestId('group-members')).not.toContainText('Tia', { timeout: 30_000 })
  await tia.goto(groupLink)
  await expect(tia.getByTestId('join-status')).toHaveText(/cannot join/, { timeout: 30_000 })

  // The report reached the operator with ids and reason only; a non-operator gets 403.
  const samToken = await sam.evaluate(() =>
    (
      window as unknown as { __heard: { matrix: { getAccessToken(): string } } }
    ).__heard.matrix.getAccessToken(),
  )
  expect(
    (
      await request.get('/api/reports', { headers: { Authorization: `Bearer ${samToken}` } })
    ).status(),
  ).toBe(403)
  const adminLogin = await request.post('http://localhost:6167/_matrix/client/v3/login', {
    data: {
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user: 'admin' },
      password: 'heard-local-pass',
    },
  })
  const adminToken = (await adminLogin.json()).access_token as string
  const reports = await request.get('/api/reports', {
    headers: { Authorization: `Bearer ${adminToken}` },
  })
  expect(reports.ok()).toBe(true)
  const mine = (
    (await reports.json()).reports as {
      reported_user_id: string
      reporter_user_id: string
      reason: string
    }[]
  ).find((r) => r.reported_user_id === `@tia_${stamp}:localhost`)
  expect(mine).toMatchObject({
    reporter_user_id: `@sam_${stamp}:localhost`,
    reason: 'spam and worse',
  })
  expect(JSON.stringify(mine)).not.toContain('hello sam')

  for (const p of [sam, tia, uma]) await p.context().close()
})
