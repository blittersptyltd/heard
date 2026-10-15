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

test('post cards resize and profile history retries a failed request', async ({ page }) => {
  const stamp = Date.now().toString(36)
  const username = `tiles_${stamp}`
  await join(page, username, 'Tile tester')
  for (const body of ['First card', 'Second card', 'Third card']) {
    await page.getByLabel('Share something').fill(body)
    await page.getByRole('button', { name: 'Post', exact: true }).click()
    await expect(page.getByTestId('posts')).toContainText(body)
  }

  for (const path of ['/home', `/u/${username}`]) {
    await page.goto(path)
    const cards = page.getByTestId('post')
    await expect(cards).toHaveCount(3)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await expect
      .poll(async () => {
        const a = await cards.nth(0).boundingBox()
        const b = await cards.nth(1).boundingBox()
        return !!a && !!b && Math.abs(a.y - b.y) < 2 && b.x > a.x
      })
      .toBe(true)
    if (path.startsWith('/u/'))
      await page.screenshot({ path: '/tmp/heard-post-cards-desktop.png', fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await expect
      .poll(async () => {
        const a = await cards.nth(0).boundingBox()
        const b = await cards.nth(1).boundingBox()
        return !!a && !!b && Math.abs(a.x - b.x) < 2 && b.y >= a.y + a.height
      })
      .toBe(true)
    if (path.startsWith('/u/'))
      await page.screenshot({ path: '/tmp/heard-post-cards-mobile.png', fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await cards.first().getByTestId('comments-toggle').click()
    await expect(cards.first().getByLabel('Add a comment')).toBeVisible()
  }

  // The first profile-history request fails; automatic loading must pause for a retry.
  let failHistory = true
  let historyRequests = 0
  await page.route('**/_matrix/client/**/rooms/**/messages?*', async (route) => {
    historyRequests++
    if (failHistory)
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ errcode: 'M_UNKNOWN', error: 'Temporary test failure' }),
      })
    else {
      const url = new URL(route.request().url())
      url.searchParams.set('limit', '3')
      await route.continue({ url: url.toString() })
    }
  })
  await page.goto(`/u/${username}`)
  await page.getByTestId('post-history').scrollIntoViewIfNeeded()
  await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible({
    timeout: 60000,
  })
  const failedRequests = historyRequests
  await page.waitForTimeout(1200)
  expect(historyRequests).toBe(failedRequests)
  failHistory = false
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.getByTestId('post-history')).toContainText('You’re up to date.', {
    timeout: 60000,
  })
  expect(historyRequests - failedRequests).toBeGreaterThan(1)
  await expect(page.getByTestId('post')).toHaveCount(3)
})
