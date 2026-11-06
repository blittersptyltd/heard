import { expect, test, type Page } from '@playwright/test'

/** Needs the local homeserver and Supabase stack running with the dev invite seeded. */

async function joinWithInvite(page: Page, username: string, password: string): Promise<string> {
  await page.goto('/signup')
  await page.getByLabel('Invite code').fill('heard-dev-invite')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/recovery\/setup$/, { timeout: 60_000 })
  const recoveryKey = (await page.getByTestId('recovery-key').textContent()) ?? ''
  expect(recoveryKey.replace(/\s/g, '').length).toBeGreaterThan(30)
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/welcome$/)
  await page.getByLabel('Your name').fill(`Test ${username}`)
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/home$/, { timeout: 30_000 })
  await expect(page.getByTestId('display-name')).toHaveText(`Test ${username}`)
  await expect(page.getByTestId('user-id')).toHaveText(`@${username}`)
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
  return recoveryKey
}

test('a person can join with an invite code, sees the recovery key once, and lands signed in', async ({
  page,
}) => {
  const username = `e2e_${Date.now().toString(36)}`
  await joinWithInvite(page, username, 'a long enough password')
  await page.reload()
  await expect(page.getByTestId('user-id')).toHaveText(`@${username}`)
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
})

test('a bad invite code is refused', async ({ page }) => {
  await page.goto('/signup')
  await page.getByLabel('Invite code').fill('nope-nope')
  await page.getByLabel('Username').fill(`e2e_bad_${Date.now().toString(36)}`)
  await page.getByLabel('Password').fill('a long enough password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByTestId('form-error')).toHaveText(/expired or has already been used/)
})

test('a new browser needs the recovery key, and it unlocks the account', async ({
  browser,
  page,
}) => {
  const username = `e2e_rk_${Date.now().toString(36)}`
  const password = 'a long enough password'
  const recoveryKey = await joinWithInvite(page, username, password)

  const fresh = await browser.newContext()
  const page2 = await fresh.newPage()
  await page2.goto('/login')
  await page2.getByLabel('Username').fill(username)
  await page2.getByLabel('Password').fill(password)
  await page2.getByRole('button', { name: 'Log in' }).click()
  await expect(page2).toHaveURL(/\/device\/approve$/, { timeout: 60_000 })
  await page2.getByRole('link', { name: 'Use your recovery key instead' }).click()
  await expect(page2).toHaveURL(/\/recovery\/restore$/, { timeout: 60_000 })

  await page2.getByLabel('Recovery key').fill('this is not the key at all')
  await page2.getByRole('button', { name: 'Unlock' }).click()
  await expect(page2.getByTestId('form-error')).toHaveText(/did not unlock/, { timeout: 30_000 })

  await page2.getByLabel('Recovery key').fill(recoveryKey)
  await page2.getByRole('button', { name: 'Unlock' }).click()
  await expect(page2).toHaveURL(/\/home$/, { timeout: 60_000 })
  await expect(page2.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
  const ready = await page2.evaluate(async () => {
    const heard = (
      window as unknown as {
        __heard: { recoveryStatus(): Promise<{ crossSigningReady: boolean }> }
      }
    ).__heard
    return (await heard.recoveryStatus()).crossSigningReady
  })
  expect(ready).toBe(true)

  // The recovery unlock belongs to this browser's device. Signing in again must not
  // treat it as a new device that needs approval.
  await page2.goto('/settings')
  await page2.getByRole('button', { name: 'Sign out' }).click()
  await expect(page2).toHaveURL(/\/login$/)
  await page2.getByLabel('Username').fill(username)
  await page2.getByLabel('Password').fill(password)
  await page2.getByRole('button', { name: 'Log in' }).click()
  await expect(page2).toHaveURL(/\/home$/, { timeout: 60_000 })
  await expect(page2.getByTestId('unverified-device')).toHaveCount(0)
  await fresh.close()
})

test('an unverified device can find its way back and start fresh without the key', async ({
  browser,
  page,
}) => {
  const username = `e2e_lost_${Date.now().toString(36)}`
  const password = 'a long enough password'
  await joinWithInvite(page, username, password)

  const fresh = await browser.newContext()
  const page2 = await fresh.newPage()
  await page2.goto('/login')
  await page2.getByLabel('Username').fill(username)
  await page2.getByLabel('Password').fill(password)
  await page2.getByRole('button', { name: 'Log in' }).click()
  await expect(page2).toHaveURL(/\/device\/approve$/, { timeout: 60_000 })

  // Walks away without approving: Home shows the way back.
  await page2.getByRole('button', { name: 'Skip for now' }).click()
  await expect(page2).toHaveURL(/\/home$/, { timeout: 60_000 })
  await expect(page2.getByTestId('unverified-device')).toBeVisible({ timeout: 30_000 })

  // The skip is for this installation. The next login here stays on Home, and a
  // different browser is still asked to approve.
  await page2.goto('/settings')
  await page2.getByRole('button', { name: 'Sign out' }).click()
  await expect(page2).toHaveURL(/\/login$/)
  await page2.getByLabel('Username').fill(username)
  await page2.getByLabel('Password').fill(password)
  await page2.getByRole('button', { name: 'Log in' }).click()
  await expect(page2).toHaveURL(/\/home$/, { timeout: 60_000 })
  await expect(page2.getByTestId('unverified-device')).toBeVisible({ timeout: 30_000 })

  const third = await browser.newContext()
  const page3 = await third.newPage()
  await page3.goto('/login')
  await page3.getByLabel('Username').fill(username)
  await page3.getByLabel('Password').fill(password)
  await page3.getByRole('button', { name: 'Log in' }).click()
  await expect(page3).toHaveURL(/\/device\/approve$/, { timeout: 60_000 })
  await third.close()

  await page2.getByTestId('use-recovery-key').click()
  await expect(page2).toHaveURL(/\/recovery\/restore$/, { timeout: 30_000 })

  // The key is lost: start fresh with the password, get a new key, land verified.
  await page2.getByRole('button', { name: 'I lost my recovery key' }).click()
  await page2.getByLabel('Password').fill(password)
  await page2.getByRole('button', { name: 'Create a new recovery key' }).click()
  await expect(page2).toHaveURL(/\/recovery\/setup$/, { timeout: 60_000 })
  await expect(page2.getByTestId('recovery-key')).toHaveText(/(\w{4}\s){11}\w{4}/)
  await page2.getByRole('checkbox').check()
  await page2.getByRole('button', { name: 'Continue' }).click()
  await expect(page2).toHaveURL(/\/(home|welcome)$/, { timeout: 60_000 })
  await page2.goto('/home')
  await expect(page2.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
  await expect(page2.getByTestId('unverified-device')).toHaveCount(0)
  await fresh.close()
})

test('email invitation links hide tokens and submit them automatically', async ({ page }) => {
  const token = 'a'.repeat(64)
  for (const parameter of ['invite', 'code']) {
    await page.route('**/api/signup', async (route) => {
      expect(route.request().postDataJSON().inviteCode).toBe(token)
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: '{"error":"invalid_invite"}',
      })
    })
    await page.goto(`/signup?${parameter}=${token}`)
    await expect(page.getByLabel(/invite code/i)).toHaveCount(0)
    await page.getByLabel('Username').fill('invited_friend')
    await page.getByLabel('Password').fill('a long enough password')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page.getByTestId('form-error')).toContainText('Ask for a new invitation')
    await page.unroute('**/api/signup')
  }
})
