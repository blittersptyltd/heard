import { expect, test, type Page } from '@playwright/test'
import sharp from 'sharp'

async function join(page: Page, username: string, name: string): Promise<void> {
  await page.goto('/signup')
  // WebKit can take the typing before the form hydrates; refill until it sticks.
  await expect(async () => {
    await page.getByLabel('Invite code').fill('heard-dev-invite')
    await page.getByLabel('Username').fill(username)
    await page.getByLabel('Password').fill('a long enough password')
    await page.waitForTimeout(200)
    await expect(page.getByLabel('Invite code')).toHaveValue('heard-dev-invite', { timeout: 500 })
    await expect(page.getByLabel('Username')).toHaveValue(username, { timeout: 500 })
  }).toPass({ timeout: 30_000 })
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

const engine = (page: Page) =>
  page.context().browser()?.browserType().name() === 'webkit' ? '-webkit' : ''
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `/tmp/heard-loading-${name}-390${engine(page)}.png` })

/** Holds matching requests until `release` is called. */
async function hold(page: Page, pattern: string | RegExp) {
  let open!: () => void
  const gate = new Promise<void>((done) => (open = done))
  await page.route(pattern, async (route) => {
    await gate
    await route.continue().catch(() => undefined)
  })
  return async () => {
    open()
    await page.unroute(pattern)
  }
}

test('Home and Herds show skeleton cards mid-screen while loading; swiping meanwhile is safe', async ({
  page,
}) => {
  const stamp = Date.now().toString(36)
  await join(page, `load_${stamp}`, 'Loading tester')

  // Home: hold the first sync after a reload, so the feed is still loading.
  let release = await hold(page, /\/_matrix\/client\/v3\/sync/)
  await page.reload()
  const skeleton = page.getByTestId('feed-skeleton')
  await expect(skeleton).toBeVisible()
  await expect(skeleton).toBeInViewport()
  await expect(skeleton).toHaveAttribute('aria-busy', 'true')
  await expect(page.getByRole('status').filter({ hasText: 'Loading your feed…' })).toHaveCount(1)
  // The cards fill the middle of the screen: there is nothing there to swipe yet.
  const box = (await skeleton.boundingBox())!
  const height = page.viewportSize()!.height
  expect(box.y).toBeLessThan(height * 0.35)
  expect(box.y + box.height).toBeGreaterThan(height * 0.7)
  await shot(page, 'home-skeleton')
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'home-skeleton-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  // Reduced motion: the shimmer stops.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(skeleton.locator('.skeleton-block').first()).toHaveCSS('animation-name', 'none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await release()
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
  await expect(skeleton).toHaveCount(0, { timeout: 30_000 })
  await expect(page.getByText('Could not connect')).toHaveCount(0)

  // Herds: hold the public herd feed.
  release = await hold(page, /\/api\/herd-feed/)
  await page.getByTestId('groups-link').click()
  await expect(page).toHaveURL(/\/herds$/)
  await expect(skeleton).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('herd-feed-empty')).toHaveCount(0)
  await shot(page, 'herds-skeleton')
  await release()
  await expect(skeleton).toHaveCount(0, { timeout: 30_000 })
  await expect(
    page.getByTestId('post').first().or(page.getByTestId('herd-feed-empty')),
  ).toBeVisible()
})

test('the feed renders a page of cards at a time and downloads photos only near the screen', async ({
  page,
}) => {
  test.setTimeout(300_000)
  const stamp = Date.now().toString(36)
  await join(page, `pages_${stamp}`, 'Pages tester')
  const colours = ['#b32d45', '#438ca3', '#5c829b', '#d9a441', '#6b8e23', '#8e44ad']
  const total = 11
  for (let i = 0; i < total; i++) {
    const buffer = await sharp({
      create: { width: 800, height: 1000, channels: 3, background: colours[i % colours.length]! },
    })
      .png()
      .toBuffer()
    await page.getByTestId('home-post').click()
    await page
      .getByTestId('post-photo-input')
      .setInputFiles({ name: `p${i}.png`, mimeType: 'image/png', buffer })
    await page.getByLabel('Share something').fill(`Page post ${i} ${stamp}`)
    await page.getByRole('button', { name: 'Post', exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible({
      timeout: 30_000,
    })
  }

  // Photos are fetched, decrypted and cached on this device, so count what each card has
  // downloaded (an image) versus what still waits offscreen (a placeholder).
  const photos = page.getByTestId('attachment-image')
  await page.reload()
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
  const cards = page.getByTestId('post')
  await expect(cards.first()).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(3000)
  const firstCards = await cards.count()
  const firstPhotos = await photos.count()
  const waiting = await page.getByTestId('attachment-loading').count()
  console.log(
    `first screen: ${firstCards}/${total} cards rendered, ${firstPhotos} photos loaded, ${waiting} waiting`,
  )
  expect(firstCards).toBeLessThan(total)
  expect(firstPhotos).toBeGreaterThan(0)
  expect(firstPhotos).toBeLessThan(firstCards)

  // Scrolling renders the rest ahead of the finger and fetches their photos as they near.
  await expect(async () => {
    await page
      .getByTestId('home-feed')
      .locator('.feed-scroll')
      .evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
    await page.mouse.wheel(0, 4000).catch(() => undefined) // not supported in mobile WebKit
    expect(await cards.count()).toBe(total)
  }).toPass({ timeout: 30_000 })
  await expect.poll(() => photos.count(), { timeout: 30_000 }).toBeGreaterThan(firstPhotos)
  console.log(
    `after scrolling: ${await cards.count()}/${total} cards, ${await photos.count()} photos loaded`,
  )
})
