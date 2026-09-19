import { expect, test } from '@playwright/test'

/** Needs the local homeserver and Supabase stack running with the dev invite seeded. */
test('a person can join with an invite code and lands signed in', async ({ page }) => {
  const username = `e2e_${Date.now().toString(36)}`
  await page.goto('/signup')
  await page.getByLabel('Invite code').fill('heard-dev-invite')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill('a long enough password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/home$/, { timeout: 60_000 })
  await expect(page.getByTestId('user-id')).toHaveText(`@${username}:localhost`)
})

test('a bad invite code is refused', async ({ page }) => {
  await page.goto('/signup')
  await page.getByLabel('Invite code').fill('nope-nope')
  await page.getByLabel('Username').fill(`e2e_bad_${Date.now().toString(36)}`)
  await page.getByLabel('Password').fill('a long enough password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByTestId('form-error')).toHaveText(/not valid/)
})
