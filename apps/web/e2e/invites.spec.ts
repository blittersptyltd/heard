import { expect, test, type Page } from '@playwright/test'

async function join(page: Page, username: string, name: string, code = 'heard-dev-invite') {
  await page.goto('/signup')
  await page.getByLabel('Invite code').fill(code)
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
}

test('a member makes an invite link and a new person joins through it', async ({ browser }) => {
  const stamp = Date.now().toString(36)
  const host = await browser.newContext()
  const page = await host.newPage()
  await join(page, `host_${stamp}`, 'Host')

  await page.goto('/invites')
  await page.getByRole('button', { name: 'Create an invite link' }).click()
  const link = (await page.getByTestId('invite-link').textContent({ timeout: 30_000 }))?.trim()
  expect(link).toMatch(/\/signup\?code=heard-[0-9a-f]{8}$/)
  await expect(page.getByTestId('invites')).toContainText('5 uses left')

  // The link opens signup with the code already in place.
  const guest = await browser.newContext()
  const guestPage = await guest.newPage()
  await guestPage.goto(link!)
  await expect(guestPage.getByLabel('Invite code')).toHaveValue(/heard-[0-9a-f]{8}/)
  await guestPage.getByLabel('Username').fill(`guest_${stamp}`)
  await guestPage.getByLabel('Password').fill('a long enough password')
  await guestPage.getByRole('button', { name: 'Create account' }).click()
  await expect(guestPage).toHaveURL(/\/recovery\/setup$/, { timeout: 60_000 })

  // One use is gone, and the host can revoke the rest.
  await page.reload()
  await expect(page.getByTestId('invites')).toContainText('4 uses left', { timeout: 30_000 })
  await page.getByRole('button', { name: 'Revoke' }).first().click()
  await expect(page.getByText('None yet.')).toBeVisible({ timeout: 30_000 })
})
