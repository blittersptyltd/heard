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

test('posts: the owner posts, a connection reads them in the feed and on the profile', async ({
  browser,
}) => {
  const stamp = Date.now().toString(36)
  const fay = await person(browser, `fay_${stamp}`, 'Fay')
  const gus = await person(browser, `gus_${stamp}`, 'Gus')

  // Fay posts from home before anyone follows.
  const early = `early post ${stamp}`
  await fay.getByLabel('Share something').fill(early)
  await fay.getByRole('button', { name: 'Post' }).click()
  await expect(fay.getByTestId('posts')).toContainText(early)

  // Gus connects; Fay accepts.
  const link = (await fay.getByTestId('share-link').textContent())?.trim() ?? ''
  await gus.goto(link)
  await gus.getByRole('button', { name: 'Connect' }).click()
  await fay.goto('/connections')
  await expect(fay.getByTestId('requests')).toContainText('Gus', { timeout: 30_000 })
  await fay.getByRole('button', { name: 'Accept' }).click()
  await expect(gus.getByTestId('relation')).toHaveText(/You are connected/, { timeout: 30_000 })

  // Gus sees the earlier post on Fay's profile, and a new one arrives live in his feed.
  await expect(gus.getByTestId('posts')).toContainText(early, { timeout: 30_000 })
  await gus.goto('/home')
  await expect(gus.getByTestId('posts')).toContainText(early, { timeout: 30_000 })
  await fay.goto('/home')
  const later = `later post ${stamp}`
  await fay.getByLabel('Share something').fill(later)
  await fay.getByRole('button', { name: 'Post' }).click()
  await expect(gus.getByTestId('posts')).toContainText(later, { timeout: 30_000 })
  const order = await gus.getByTestId('posts').locator('li').allTextContents()
  expect(order.findIndex((t) => t.includes(later))).toBeLessThan(
    order.findIndex((t) => t.includes(early)),
  )

  // Gus has no composer on Fay's profile.
  await gus.goto(link)
  await expect(gus.getByLabel('Share something')).toHaveCount(0)

  await fay.context().close()
  await gus.context().close()
})
