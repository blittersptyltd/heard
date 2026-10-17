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
  if (!(await page.getByLabel('Share something').isVisible()))
    await page.getByTestId('create-post').locator('summary').click()
  await page.getByLabel('Share something').fill(body)
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(page.getByTestId('posts')).toContainText(body)

  // Second browser logs in and waits for approval.
  const second = await (await browser.newContext()).newPage()
  await second.goto('/login')
  await second.getByLabel('Username').fill(username)
  await second.getByLabel('Password').fill('a long enough password')
  await second.getByRole('button', { name: 'Log in' }).click()
  await expect(second).toHaveURL(/\/device\/approve$/, { timeout: 60_000 })
  await expect(second.getByTestId('approve-state')).toHaveText(/Waiting/)

  // First browser shows the request and approves it with one tap.
  await expect(page.getByTestId('device-request')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('device-request')).toContainText('heard web')
  await page.getByTestId('approve-device').click()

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
