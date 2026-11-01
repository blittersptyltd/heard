import { expect, test, type Locator, type Page } from '@playwright/test'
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

/**
 * A one-finger touch drag (touchstart, moves, touchend). Chromium: real touches through the
 * DevTools Protocol, so sideways scrollers (photo carousels) scroll natively too. WebKit (the
 * iPhone engine) has no touch input API in Playwright, so the same touch sequence is dispatched
 * as TouchEvents at the element under the finger; that checks Safari's touch events, dialog and
 * handlers, but not native scrolling or iOS system gestures.
 */
async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  durationMs = 120,
): Promise<void> {
  const steps = 8
  if (page.context().browser()?.browserType().name() !== 'chromium') {
    await page.evaluate(
      async ({ from, to, durationMs, steps }) => {
        const target = document.elementFromPoint(from.x, from.y) ?? document.body
        // WebKit on Linux has no Touch constructor (Safari neither); touch points are plain
        // objects on a touch-typed event, which is what the page's handlers read.
        const touch = (x: number, y: number) => ({
          identifier: 1,
          target,
          clientX: x,
          clientY: y,
          pageX: x,
          pageY: y,
          screenX: x,
          screenY: y,
        })
        type Point = ReturnType<typeof touch>
        const fire = (type: string, point: Point, down: boolean) => {
          const event = new Event(type, { bubbles: true, cancelable: true })
          const list = (points: Point[]) =>
            Object.assign(points, { item: (i: number) => points[i] ?? null })
          Object.defineProperties(event, {
            touches: { value: list(down ? [point] : []) },
            targetTouches: { value: list(down ? [point] : []) },
            changedTouches: { value: list([point]) },
          })
          target.dispatchEvent(event)
        }
        fire('touchstart', touch(from.x, from.y), true)
        let last = touch(from.x, from.y)
        for (let i = 1; i <= steps; i++) {
          await new Promise((done) => setTimeout(done, durationMs / steps))
          last = touch(
            from.x + ((to.x - from.x) * i) / steps,
            from.y + ((to.y - from.y) * i) / steps,
          )
          fire('touchmove', last, true)
        }
        fire('touchend', last, false)
      },
      { from, to, durationMs, steps },
    )
    return
  }
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
  for (let i = 1; i <= steps; i++) {
    await page.waitForTimeout(durationMs / steps)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps },
      ],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

/** Picks a tab the way a keyboard does (on phones the tabs are visually hidden until focused). */
async function pick(page: Page, view: string) {
  await page.getByTestId(`view-tab-${view}`).focus()
  await page.keyboard.press('Enter')
}

const shot = (page: Page, name: string) =>
  page.screenshot({
    path: `/tmp/heard-swipe-${name}-390${page.context().browser()?.browserType().name() === 'webkit' ? '-webkit' : ''}.png`,
  })

/** Swipe across the middle of `area` (or from a given y). */
async function swipe(page: Page, area: Locator, direction: 'left' | 'right', y?: number) {
  const box = (await area.boundingBox())!
  const width = page.viewportSize()!.width
  const atY = y ?? box.y + Math.min(box.height / 2, 260)
  const [start, end] = direction === 'left' ? [width - 60, 80] : [60, width - 80]
  await drag(page, { x: start, y: atY }, { x: end, y: atY + 10 })
}

const selected = (page: Page) => page.getByRole('tab', { selected: true })
const announced = (page: Page) => page.getByTestId('view-announcement')

/** Two photos, so the post gets a sideways carousel like most of Brad's feed. */
async function photos() {
  const make = (background: string) =>
    sharp({ create: { width: 800, height: 1000, channels: 3, background } })
      .png()
      .toBuffer()
  return [
    { name: 'one.png', mimeType: 'image/png', buffer: await make('#b32d45') },
    { name: 'two.png', mimeType: 'image/png', buffer: await make('#438ca3') },
  ]
}

test('Home: labelled filters, bounded swipes and avatar navigation to profile posting', async ({
  page,
}) => {
  const stamp = Date.now().toString(36)
  await join(page, `swipe_${stamp}`, 'Swipe tester')
  const feed = page.getByTestId('home-feed')
  const tabs = page.getByRole('tablist', { name: 'Home views' })
  const dots = page.getByTestId('home-view-tabs').locator('.view-dots')

  // Phones: title and dots identify the filter; tabs remain keyboard accessible.
  await expect(dots).toBeVisible()
  await expect(tabs).toHaveCount(1)
  expect((await tabs.boundingBox())!.width).toBeLessThanOrEqual(1)
  await expect(selected(page)).toHaveText('All')
  await expect(announced(page)).toHaveText('All, 1 of 3')

  // The visible filter indicator is a swipe surface in the same row as Post.
  const indicator = page.locator('.app-view-navigation .view-position')
  const position = (await indicator.boundingBox())!
  const postControl = (await page.getByTestId('profile-post').boundingBox())!
  expect(Math.abs(position.y - postControl.y)).toBeLessThan(8)
  const start = { x: position.x + position.width / 2, y: position.y + position.height / 2 }
  await drag(page, start, { x: start.x - 80, y: start.y }, 100)
  await expect(page.getByTestId('view-title')).toHaveText('Followed')
  await drag(page, start, { x: start.x + 80, y: start.y }, 100)
  await expect(page.getByTestId('view-title')).toHaveText('All')

  await expect(page.getByTestId('view-title')).toHaveText('All')
  await expect(page.getByTestId('home-post')).toBeHidden()
  await page.getByTestId('profile-link').click()
  await expect(page).toHaveURL(new RegExp(`/u/swipe_${stamp}$`))
  await expect(page.getByTestId('create-post')).toHaveText('Post')
  await page.getByTestId('create-post').click()
  await page.getByTestId('post-photo-input').setInputFiles(await photos())
  await page.getByLabel('Share something').fill(`Swipe post ${stamp}`)
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  await expect(page.getByTestId('posts')).toContainText(`Swipe post ${stamp}`)
  await shot(page, 'profile-posts')
  await page.getByRole('link', { name: 'Home', exact: true }).click()
  await expect(page.getByTestId('sync-state')).toHaveText('Connected')
  const card = page.getByTestId('post').filter({ hasText: `Swipe post ${stamp}` })
  await expect(card.getByTestId('image-carousel-count')).toHaveText('1 / 2', { timeout: 30_000 })
  await shot(page, 'home-main')

  // Right swipes on All never open a drawer or leave the feed.
  const carousel = card.getByTestId('image-carousel')
  const photoBox = (await carousel.boundingBox())!
  const mid = { x: 195, y: photoBox.y + Math.min(photoBox.height / 2, 200) }
  await drag(page, mid, { x: 345, y: mid.y + 8 })
  const you = page.getByRole('dialog', { name: 'You' })
  await expect(you).toHaveCount(0)
  await expect(selected(page)).toHaveText('All')
  const box = (await feed.boundingBox())!
  const plainY = Math.max(box.y + 10, (await card.boundingBox())!.y + 24)
  await drag(page, { x: 150, y: plainY }, { x: 330, y: plainY + 6 })
  await expect(selected(page)).toHaveText('All')

  // On the second photo a right swipe belongs to the photos, not the page.
  await card.getByRole('button', { name: 'Next photo', exact: true }).click()
  await expect(card.getByTestId('image-carousel-count')).toHaveText('2 / 2')
  await page.waitForTimeout(400)
  await drag(page, mid, { x: 345, y: mid.y + 8 })
  await page.waitForTimeout(400)
  await expect(you).not.toBeVisible()

  // Swipe left cycles the views and stops at Connected (no wrap).
  await swipe(page, feed, 'left', plainY)
  await expect(selected(page)).toHaveText('Followed')
  await expect(announced(page)).toHaveText('Followed, 2 of 3')
  await expect(page.getByTestId('posts')).not.toContainText(`Swipe post ${stamp}`)
  // No dashed description box on phones.
  await expect(page.getByTestId('home-view-note')).toHaveCount(0)
  await swipe(page, feed, 'left', box.y + 120)
  await expect(selected(page)).toHaveText('Connected')
  await expect(page.getByTestId('home-view-note')).toHaveCount(0)
  await shot(page, 'home-connections')
  await swipe(page, feed, 'left', box.y + 120)
  await page.waitForTimeout(300)
  await expect(selected(page)).toHaveText('Connected')

  // Remembered on this device.
  await page.reload()
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
  await expect(selected(page)).toHaveText('Connected')

  // Swipe right goes back one view at a time.
  await swipe(page, feed, 'right', box.y + 120)
  await expect(selected(page)).toHaveText('Followed')
  await swipe(page, feed, 'right', box.y + 120)
  await expect(selected(page)).toHaveText('All')

  // The profile is a normal route from every filter, not a drawer.
  await pick(page, 'connections')
  await page.getByTestId('profile-link').click()
  await expect(page).toHaveURL(new RegExp(`/u/swipe_${stamp}$`))
  await page.getByRole('link', { name: 'Home', exact: true }).click()
  await expect(selected(page)).toHaveText('Connected')

  // Not swipes: from the 24 px edges, mostly vertical, or too short.
  const y = box.y + 120
  await drag(page, { x: 10, y }, { x: 300, y })
  await drag(page, { x: 380, y }, { x: 90, y })
  await drag(page, { x: 300, y }, { x: 200, y: y + 120 })
  await drag(page, { x: 300, y }, { x: 260, y }, 60)
  await page.waitForTimeout(300)
  await expect(selected(page)).toHaveText('Connected')
  await expect(you).not.toBeVisible()

  // Keyboard: focusing the tabs shows them; arrow keys move between them.
  await page.getByTestId('view-tab-connections').focus()
  expect((await tabs.boundingBox())!.width).toBeGreaterThan(200)
  await page.keyboard.press('ArrowLeft')
  await expect(selected(page)).toHaveText('Followed')
  await expect(page.getByTestId('view-tab-following')).toBeFocused()
  await page.getByTestId('view-tab-following').blur()

  // Dark mode.
  await pick(page, 'main')
  await page.getByTestId('view-tab-main').blur()
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'home-main-dark')
  await page.emulateMedia({ colorScheme: 'light' })

  // Desktop has visible tabs and the shared profile/Post link, without description cards.
  await page.setViewportSize({ width: 1440, height: 1000 })
  await expect(tabs).toBeVisible()
  expect((await tabs.boundingBox())!.width).toBeGreaterThan(200)
  await expect(page.getByTestId('home-post')).toHaveCount(0)
  await expect(page.getByTestId('profile-post')).toHaveText('Post')
  await expect(page.getByText('What’s on your mind?')).toHaveCount(0)
  // Desktop has no You panel: the avatar is a link to your profile page.
  await expect(page.getByTestId('you-button')).toHaveCount(0)
  await expect(page.getByTestId('profile-link')).toBeVisible()
  await swipe(page, feed, 'left')
  await page.waitForTimeout(300)
  await expect(selected(page)).toHaveText('All')
  await page.getByTestId('view-tab-following').click()
  await expect(selected(page)).toHaveText('Followed')
  await expect(page.getByTestId('home-view-note')).toHaveCount(0)
})

test('Herds on phones: dots and a Herds panel; swipes cycle filters and open details', async ({
  page,
}) => {
  const stamp = Date.now().toString(36)
  await join(page, `swipe_herd_${stamp}`, 'Herd swiper')
  await page.getByTestId('groups-link').click()
  await expect(page).toHaveURL(/\/herds$/)

  // The big Herds card is gone on phones: dots and a compact Herds button instead.
  await expect(page.getByTestId('herds-compact')).toBeVisible()
  await expect(page.getByTestId('herds-header')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Herds', level: 1 })).toHaveCount(0)
  await expect(announced(page)).toHaveText('All, 1 of 7')
  await shot(page, 'herds-all')

  // New herd lives in the Herds panel.
  const menu = page.getByTestId('herds-menu')
  const panel = page.getByRole('dialog', { name: 'Herds' })
  await menu.click()
  await expect(panel).toBeVisible()
  await panel.getByTestId('new-group').click()
  await page.getByLabel('Herd name', { exact: true }).fill(`Riders ${stamp}`)
  await page.getByLabel('Herd topic').fill('Trails and rides')
  await page.getByRole('button', { name: 'Create herd', exact: true }).click()
  await expect(page.getByTestId('group-title')).toHaveText(`Riders ${stamp}`, { timeout: 30_000 })
  await page.getByTestId('create-post').click()
  await page.getByLabel('Share something').fill(`Sunday ride ${stamp}`)
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  // The dialog closes once the post is sent; leaving earlier would cancel the send.
  await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  await expect(page.getByTestId('posts')).toContainText(`Sunday ride ${stamp}`)

  // Herds always opens on All. The panel has the filters, Your herds and Find herds.
  await page.goto('/herds')
  await expect(announced(page)).toHaveText('All, 1 of 7')
  await menu.click()
  await expect(panel).toBeVisible()
  await expect(panel.getByTestId('herd-filter-all')).toHaveAttribute('aria-current', 'page')
  await expect(panel.getByTestId('your-herds')).toContainText(`Riders ${stamp}`)
  await expect(panel.getByLabel('Find herds')).toBeVisible()
  await expect(panel.getByTestId('new-group')).toBeVisible()
  await page.waitForTimeout(400) // the sheet slides in
  await shot(page, 'herds-panel')
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'herds-panel-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  // Swipes starting on the filter chips scroll the chips; they do not close the panel.
  const chips = panel.getByTestId('herd-filters')
  const chipsBox = (await chips.boundingBox())!
  const chipsY = chipsBox.y + chipsBox.height / 2
  await drag(
    page,
    { x: chipsBox.x + chipsBox.width - 20, y: chipsY },
    { x: chipsBox.x + 20, y: chipsY },
  )
  await page.waitForTimeout(300)
  await expect(panel).toBeVisible()
  // Picking a filter closes the panel on that feed.
  await panel.getByTestId('herd-filter-followed').click()
  await expect(page).toHaveURL(/filter=followed$/)
  await expect(panel).not.toBeVisible()
  await expect(announced(page)).toHaveText('Followed, 6 of 7')

  // Your own herds' posts are read on this device; Followed shows them straight away.
  const card = page.getByTestId('post').filter({ hasText: `Sunday ride ${stamp}` })
  await expect(card).toBeVisible({ timeout: 30_000 })
  await card.scrollIntoViewIfNeeded()
  const cardBox = (await card.boundingBox())!
  const onCard = cardBox.y + Math.min(40, cardBox.height / 2)
  await shot(page, 'herds-followed')

  // Swipe right on the post: that herd's details.
  await swipe(page, card, 'right', onCard)
  const details = page.getByRole('dialog', { name: 'Herd details' })
  await expect(details).toBeVisible()
  await expect(details.getByTestId('herd-details-name')).toHaveText(`Riders ${stamp}`)
  await expect(details.getByTestId('herd-details-open')).toHaveAttribute('href', /\/g\//)
  await expect(details).toContainText('Trails and rides')
  await page.waitForTimeout(400)
  await shot(page, 'herd-details')
  await page.keyboard.press('Escape')
  await expect(details).not.toBeVisible()

  // Tapping the herd name opens the same details.
  await card.getByTestId('post-group-link').click()
  await expect(details).toBeVisible()
  await details.getByRole('button', { name: 'Close' }).click()

  // Swipe right off a post (on the dots row): the Herds panel.
  const dotsBox = (await page.getByTestId('herds-compact').boundingBox())!
  await drag(
    page,
    { x: 60, y: dotsBox.y + dotsBox.height / 2 },
    { x: 300, y: dotsBox.y + dotsBox.height / 2 },
  )
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).not.toBeVisible()

  // Swipe left: the next filter, round all seven (wrapping past Followed Mix to All).
  const feed = page.getByTestId('herds-feed')
  await swipe(page, card, 'left', onCard)
  await expect(page).toHaveURL(/filter=followed-mix$/)
  await expect(announced(page)).toHaveText('Followed Mix, 7 of 7')
  for (const filter of ['', 'trending', 'liked', 'latest', 'random', 'followed']) {
    const box = (await feed.boundingBox())!
    await swipe(page, feed, 'left', box.y + box.height - 60)
    await expect(page).toHaveURL(filter ? new RegExp(`filter=${filter}$`) : /\/herds$/)
    if (filter === 'trending') await shot(page, 'herds-trending')
  }

  // Herds uses the same direct profile link.
  await expect(page.getByTestId('profile-link')).toHaveAttribute('href', `/u/swipe_herd_${stamp}`)

  // Desktop is unchanged: the Herds card with its chips, no compact row.
  await page.setViewportSize({ width: 1440, height: 1000 })
  await expect(page.getByTestId('herds-header')).toBeVisible()
  await expect(page.getByTestId('herds-compact')).toHaveCount(0)
  await expect(page.getByTestId('herd-filter-followed')).toHaveAttribute('aria-current', 'page')
})

test('Post opens the own-profile composer; avatar opens only the profile', async ({ page }) => {
  await join(page, `splitpost_${Date.now().toString(36)}`, 'Split Post Tester')
  await page.getByTestId('profile-link').click()
  const dialog = page.getByRole('dialog', { name: 'Create a post' })
  await expect(page.getByTestId('profile-tile')).toBeVisible()
  await expect(dialog).not.toBeVisible()
  await page.getByTestId('profile-post').click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page).not.toHaveURL(/compose=1/)
  await page.getByTestId('profile-post').click()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await expect(page).not.toHaveURL(/compose=1/)
  await page.getByTestId('profile-tile').getByTestId('create-post').click()
  await expect(dialog).toBeVisible()
})
