import { openProfileComposer, publishAndViewHome } from './posting'
import { expect, test, type Page } from '@playwright/test'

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

test('signing out and back in on the same browser does not ask to approve again', async ({
  page,
}) => {
  const stamp = Date.now().toString(36)
  const username = `same_${stamp}`
  await join(page, username, 'Same')
  if (new URL(page.url()).pathname === '/home') await page.goto('/settings')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill('a long enough password')
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page).toHaveURL(/\/home$/, { timeout: 60_000 })
  await expect(page.getByTestId('unverified-device')).toHaveCount(0)
})

test('a second device is approved with one tap on the first, then signed out from it', async ({
  browser,
  page,
}) => {
  const stamp = Date.now().toString(36)
  const username = `wes_${stamp}`
  await join(page, username, 'Wes')
  const body = `history for the new device ${stamp}`
  if (!(await page.getByLabel('Share something').isVisible())) await openProfileComposer(page)
  await page.getByLabel('Share something').fill(body)
  await publishAndViewHome(page)
  await expect(page.getByTestId('posts')).toContainText(body)

  // Requests are global, including while reading Messages rather than Home.
  await page.goto('/messages')

  // Second browser logs in and waits for approval.
  const second = await (await browser.newContext()).newPage()
  await second.goto('/login')
  await second.getByLabel('Username').fill(username)
  await second.getByLabel('Password').fill('a long enough password')
  const notification = second.waitForResponse(
    (response) =>
      response.url().endsWith('/api/devices/approval') && response.request().method() === 'POST',
  )
  await second.getByRole('button', { name: 'Log in' }).click()
  await expect(second).toHaveURL(/\/device\/approve$/, { timeout: 60_000 })
  await expect(second.getByTestId('approve-state')).toHaveText(/Waiting/)
  const alert = await notification
  expect(alert.status()).toBe(200)
  const approval = (await alert.json()).request
  expect(approval.id).toBeTruthy()

  // First browser shows the request and approves it with one tap.
  await expect(page.getByTestId('device-request')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('device-request')).toContainText('heard web')
  // Offline/push navigation recovers the same persisted request after a full reload.
  await page.goto(`/settings/devices?approval=${approval.id}`)
  const modal = page.getByRole('dialog', { name: 'Approve a new sign-in?' })
  await expect(modal).toBeVisible({ timeout: 30_000 })
  await expect(modal.getByRole('button', { name: 'Ignore', exact: true })).toBeFocused()
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    const bounds = await modal.boundingBox()
    expect(bounds).not.toBeNull()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width)
    await expect(page.getByTestId('approve-device')).toBeInViewport()
    await page.screenshot({ path: `/tmp/heard-device-approval-${width}.png` })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.screenshot({ path: '/tmp/heard-device-approval-dark.png' })
  await page.evaluate(() => {
    document.documentElement.classList.remove('dark')
    document.documentElement.style.fontSize = '32px'
  })
  await page.getByTestId('approve-device').scrollIntoViewIfNeeded()
  await expect(page.getByTestId('approve-device')).toBeInViewport()
  expect(await modal.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.screenshot({ path: '/tmp/heard-device-approval-zoom.png' })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = ''
  })
  // Failed freshness verification must never grant keys, and remains retryable.
  await page.route('**/api/devices/approval', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }),
  )
  await page.getByTestId('approve-device').click()
  await expect(modal.getByRole('alert')).toContainText('Could not approve')
  await expect(second).toHaveURL(/\/device\/approve$/)
  await page.unroute('**/api/devices/approval')
  await page.getByTestId('approve-device').click()
  await expect(modal).not.toBeVisible()
  await page.reload()
  await expect(modal).not.toBeVisible()

  // Second device is in, cross-signed, and reads the earlier post from backup.
  await expect(second).toHaveURL(/\/home$/, { timeout: 60_000 })
  await expect(second.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
  const ready = await second.evaluate(async () => {
    const h = (
      window as unknown as {
        __heard: { recoveryStatus(): Promise<{ crossSigningReady: boolean }> }
      }
    ).__heard
    return (await h.recoveryStatus()).crossSigningReady
  })
  expect(ready).toBe(true)
  await expect(second.getByTestId('posts')).toContainText(body, { timeout: 60_000 })

  // Devices page: two devices, both verified; sign the other out with the password.
  await page.goto('/settings')
  await page.getByTestId('devices-link').click()
  await expect(page.getByTestId('device-row')).toHaveCount(2, { timeout: 30_000 })
  await expect(page.locator('[data-testid^="verified-"]', { hasText: /^Verified$/ })).toHaveCount(
    2,
    { timeout: 30_000 },
  )
  page.on('dialog', (d) => d.accept('a long enough password'))
  if (new URL(page.url()).pathname === '/home') await page.goto('/settings')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByTestId('device-row')).toHaveCount(1, { timeout: 30_000 })
  await second.context().close()
})

test('ignoring a sign-in request closes the modal across reload without granting keys', async ({
  browser,
  page,
}) => {
  const username = `ignore_${Date.now().toString(36)}`
  await join(page, username, 'Ignore test')
  await page.goto('/messages')
  const context = await browser.newContext()
  const second = await context.newPage()
  try {
    await second.goto('/login')
    await second.getByLabel('Username').fill(username)
    await second.getByLabel('Password').fill('a long enough password')
    const alert = second.waitForResponse(
      (response) =>
        response.url().endsWith('/api/devices/approval') && response.request().method() === 'POST',
    )
    await second.getByRole('button', { name: 'Log in' }).click()
    expect((await alert).status()).toBe(200)
    const modal = page.getByRole('dialog', { name: 'Approve a new sign-in?' })
    await expect(modal).toBeVisible({ timeout: 30_000 })
    // Allow metadata reconciliation before dismissing, as after a push navigation.
    await page.reload()
    await expect(modal).toBeVisible({ timeout: 30_000 })
    const dismissed = page.waitForResponse(
      (response) =>
        response.url().includes('/api/devices/approval?id=') &&
        response.request().method() === 'DELETE',
    )
    await page.keyboard.press('Escape')
    expect((await dismissed).status()).toBe(200)
    await expect(modal).not.toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Messages', exact: true })).toBeVisible()
    await expect(modal).not.toBeVisible()
    expect(
      await second.evaluate(async () => {
        const h = (
          window as unknown as {
            __heard: { recoveryStatus(): Promise<{ crossSigningReady: boolean }> }
          }
        ).__heard
        return (await h.recoveryStatus()).crossSigningReady
      }),
    ).toBe(false)
    await expect(second).toHaveURL(/\/device\/approve$/)
  } finally {
    await context.close()
  }
})
