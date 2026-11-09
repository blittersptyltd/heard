import { expect, test } from '@playwright/test'

const session = {
  userId: '@alex:heard.test',
  homeserverUrl: 'https://matrix.heard.test',
  deviceId: 'resume-test',
  accessToken: 'fixture-only',
}
const key = `heard.last-location:${JSON.stringify([session.homeserverUrl, session.userId])}`
const chat = '/messages/!steve%3Aheard.test'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    ({ session }) => {
      // Exercise real routes and navigation without connecting a fixture to a live homeserver.
      localStorage.setItem('heard.session', JSON.stringify(session))
      Object.assign(window, { __heardStarting: new Promise(() => {}) })
    },
    { session },
  )
})

for (const width of [390, 820, 1180, 1440]) {
  test(`relaunch restores the last conversation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(chat)
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), key)).toBe(chat)
    await page.goto('/')
    await expect(page).toHaveURL(new RegExp(`${chat}$`))
    await expect(page.locator('.messenger-shell')).toBeVisible()
    await page.screenshot({ path: `/tmp/heard-resume-${width}.png`, fullPage: true })
    await page.reload()
    await expect(page).toHaveURL(new RegExp(`${chat}$`))
    // The usual Messages navigation remains a deliberate move back to the list.
    await page.goto('/messages')
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), key))
      .toBe('/messages')
    await page.goto('/')
    await expect(page).toHaveURL(/\/messages$/)
  })
}

test('existing installed apps restore once and still allow Home navigation', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true })
  })
  await page.goto(chat)
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), key)).toBe(chat)
  await page.goto('/home')
  await expect(page).toHaveURL(new RegExp(`${chat}$`))
  await page.locator('a[href="/home"]').first().click()
  await expect(page).toHaveURL(/\/home$/)
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), key)).toBe('/home')
})

test('explicit links win and sign-out never restores a private route', async ({ page }) => {
  await page.goto(chat)
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), key)).toBe(chat)
  await page.goto('/messages/!other%3Aheard.test?event=test-event')
  await expect(page).toHaveURL(/\/messages\/!other%3Aheard.test\?event=test-event$/)
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), key))
    .toBe('/messages/!other%3Aheard.test')
  // Remove the fixture session after init and before the root's launch effect.
  await page.addInitScript(() => localStorage.removeItem('heard.session'))
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Log in', exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/$/)
})
