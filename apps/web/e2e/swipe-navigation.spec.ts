import { expect, test, type Locator, type Page } from '@playwright/test'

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

/** A real one-finger touch drag (touchstart, moves, touchend) through the Chrome DevTools Protocol. */
async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  durationMs = 120,
): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  const steps = 8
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

/** Swipe across the middle of `area` (or from a given y). */
async function swipe(page: Page, area: Locator, direction: 'left' | 'right', y?: number) {
  const box = (await area.boundingBox())!
  const width = page.viewportSize()!.width
  const atY = y ?? box.y + Math.min(box.height / 2, 260)
  const [start, end] = direction === 'left' ? [width - 60, 80] : [60, width - 80]
  await drag(page, { x: start, y: atY }, { x: end, y: atY + 10 })
}

const selected = (page: Page) => page.getByRole('tab', { selected: true })

test('Home: swipe left through views (no wrap), right goes back then opens You', async ({
  page,
}) => {
  const stamp = Date.now().toString(36)
  await join(page, `swipe_${stamp}`, 'Swipe tester')
  const feed = page.getByTestId('home-feed')
  const tabs = page.getByRole('tablist', { name: 'Home views' })
  await expect(tabs).toBeVisible()
  await expect(selected(page)).toHaveText('Main feed')

  // Posting never needs a swipe or scroll: a floating Post button above the bottom bar on phones.
  const post = page.getByTestId('home-post')
  await expect(post).toBeInViewport()
  await expect(post).toHaveAccessibleName('What’s on your mind? Post')
  await post.click()
  await page.getByLabel('Share something').fill(`Swipe post ${stamp}`)
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  await expect(page.getByTestId('posts')).toContainText(`Swipe post ${stamp}`)
  await page.screenshot({ path: '/tmp/heard-swipe-home-main-390.png' })

  await swipe(page, feed, 'left')
  await expect(selected(page)).toHaveText('People I follow')
  await expect(page.getByTestId('view-announcement')).toHaveText('People I follow, 2 of 3')
  await expect(page.getByTestId('posts')).not.toContainText(`Swipe post ${stamp}`)
  await swipe(page, feed, 'left')
  await expect(selected(page)).toHaveText('My connections')
  await expect(page.getByTestId('home-view-note')).toContainText('end-to-end encrypted')
  await page.screenshot({ path: '/tmp/heard-swipe-home-connections-390.png' })
  // No wrap: My connections is the last view.
  await swipe(page, feed, 'left')
  await page.waitForTimeout(300)
  await expect(selected(page)).toHaveText('My connections')

  // Remembered on this device.
  await page.reload()
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
  await expect(selected(page)).toHaveText('My connections')

  // Swipe right goes back one view, then opens You from Main feed.
  await swipe(page, feed, 'right')
  await expect(selected(page)).toHaveText('People I follow')
  await swipe(page, feed, 'right')
  await expect(selected(page)).toHaveText('Main feed')
  await swipe(page, feed, 'right')
  const you = page.getByRole('dialog', { name: 'You' })
  await expect(you).toBeVisible()
  await expect(you.getByTestId('you-name')).toHaveText('Swipe tester')
  await expect(you.getByTestId('you-new-post')).toBeVisible()
  await expect(you.getByTestId('you-posts')).toContainText(`Swipe post ${stamp}`)
  await expect(you.getByTestId('you-settings-link')).toHaveAttribute('href', '/settings')
  await expect(you.getByTestId('you-profile-link')).toHaveAttribute('href', `/u/swipe_${stamp}`)
  await expect(you.getByTestId('you-operations-link')).toHaveCount(0)
  await page.waitForTimeout(400) // the sheet slides in
  await page.screenshot({ path: '/tmp/heard-swipe-you-panel-390.png' })
  // Swipes on the page are off while the panel is open; Esc closes it and focus returns.
  await page.keyboard.press('Escape')
  await expect(you).not.toBeVisible()
  await expect(selected(page)).toHaveText('Main feed')

  // A swipe inside the panel closes it with a left swipe.
  await page.getByTestId('you-button').click()
  await expect(you).toBeVisible()
  await page.waitForTimeout(400) // let the sheet finish sliding in
  await drag(page, { x: 300, y: 500 }, { x: 60, y: 505 })
  await expect(you).not.toBeVisible()

  // The avatar opens You from any view.
  await page.getByTestId('view-tab-connections').click()
  await page.getByTestId('you-button').click()
  await expect(you).toBeVisible()
  await you.getByRole('button', { name: 'Close' }).click()
  await expect(you).not.toBeVisible()
  await expect(selected(page)).toHaveText('My connections')

  // Not swipes: from the 24 px edges, mostly vertical, too short, or starting on the tabs.
  const box = (await feed.boundingBox())!
  const y = box.y + 200
  await drag(page, { x: 10, y }, { x: 300, y })
  await drag(page, { x: 380, y }, { x: 90, y })
  await drag(page, { x: 300, y }, { x: 200, y: y + 120 })
  await drag(page, { x: 300, y }, { x: 260, y }, 60)
  const tabsBox = (await tabs.boundingBox())!
  await drag(
    page,
    { x: 80, y: tabsBox.y + tabsBox.height / 2 },
    { x: 340, y: tabsBox.y + tabsBox.height / 2 },
  )
  await page.waitForTimeout(300)
  await expect(selected(page)).toHaveText('My connections')
  await expect(you).not.toBeVisible()

  // Keyboard: arrow keys move between tabs.
  await page.getByTestId('view-tab-connections').focus()
  await page.keyboard.press('ArrowLeft')
  await expect(selected(page)).toHaveText('People I follow')
  await expect(page.getByTestId('view-tab-following')).toBeFocused()

  // Dark mode screenshot of Main feed.
  await page.getByTestId('view-tab-main').click()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.screenshot({ path: '/tmp/heard-swipe-home-main-390-dark.png' })
  await page.getByTestId('you-button').click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: '/tmp/heard-swipe-you-panel-390-dark.png' })
  await page.keyboard.press('Escape')
  await page.emulateMedia({ colorScheme: 'light' })

  // Desktop: plain tabs, no swipes.
  await page.setViewportSize({ width: 1440, height: 1000 })
  await expect(tabs).toBeVisible()
  await expect(page.getByTestId('home-post')).toContainText('What’s on your mind?')
  await swipe(page, feed, 'left')
  await page.waitForTimeout(300)
  await expect(selected(page)).toHaveText('Main feed')
  await page.getByTestId('view-tab-following').click()
  await expect(selected(page)).toHaveText('People I follow')
})

test('Herds: swipe left cycles the filters, swipe right on a post opens its herd', async ({
  page,
}) => {
  const stamp = Date.now().toString(36)
  await join(page, `swipe_herd_${stamp}`, 'Herd swiper')
  await page.getByTestId('groups-link').click()
  await page.getByTestId('new-group').click()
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

  // Herds always opens on All.
  await page.goto('/herds')
  await expect(page.getByTestId('herd-filter-all')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('view-announcement')).toHaveText('All, 1 of 7')
  // Your own herds' posts are read on this device; Followed shows them straight away.
  await page.getByTestId('herd-filter-followed').click()
  await expect(page).toHaveURL(/filter=followed$/)
  const card = page.getByTestId('post').filter({ hasText: `Sunday ride ${stamp}` })
  await expect(card).toBeVisible({ timeout: 30_000 })
  await card.scrollIntoViewIfNeeded()
  const cardBox = (await card.boundingBox())!
  const onCard = cardBox.y + Math.min(40, cardBox.height / 2)
  await page.screenshot({ path: '/tmp/heard-swipe-herds-followed-390.png' })

  // Swipe right on the post: that herd's details.
  await swipe(page, card, 'right', onCard)
  const details = page.getByRole('dialog', { name: 'Herd details' })
  await expect(details).toBeVisible()
  await expect(details.getByTestId('herd-details-name')).toHaveText(`Riders ${stamp}`)
  await expect(details.getByTestId('herd-details-open')).toHaveAttribute('href', /\/g\//)
  await expect(details).toContainText('Trails and rides')
  await page.waitForTimeout(400) // the sheet slides in
  await page.screenshot({ path: '/tmp/heard-swipe-herd-details-390.png' })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.screenshot({ path: '/tmp/heard-swipe-herd-details-390-dark.png' })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.keyboard.press('Escape')
  await expect(details).not.toBeVisible()

  // Tapping the herd name opens the same details.
  await card.getByTestId('post-group-link').click()
  await expect(details).toBeVisible()
  await details.getByRole('button', { name: 'Close' }).click()

  // Swipe left: the next filter, round all seven (wrapping past Followed Mix to All).
  const feed = page.getByTestId('herds-feed')
  await swipe(page, card, 'left', onCard)
  await expect(page).toHaveURL(/filter=followed-mix$/)
  await expect(page.getByTestId('view-announcement')).toHaveText('Followed Mix, 7 of 7')
  for (const filter of ['', 'trending', 'liked', 'latest', 'random', 'followed']) {
    const box = (await feed.boundingBox())!
    await swipe(page, feed, 'left', box.y + box.height - 60)
    await expect(page).toHaveURL(filter ? new RegExp(`filter=${filter}$`) : /\/herds$/)
    if (filter === 'trending')
      await page.screenshot({ path: '/tmp/heard-swipe-herds-trending-390.png' })
  }

  // Swipes starting on the filter chips scroll the chips instead.
  const chips = page.getByTestId('herd-filters')
  await chips.scrollIntoViewIfNeeded()
  const chipsBox = (await chips.boundingBox())!
  await drag(
    page,
    { x: 340, y: chipsBox.y + chipsBox.height / 2 },
    { x: 80, y: chipsBox.y + chipsBox.height / 2 },
  )
  await page.waitForTimeout(400)
  await expect(page).toHaveURL(/filter=followed$/)

  // The avatar opens You on Herds too.
  await page.getByTestId('you-button').click()
  await expect(page.getByRole('dialog', { name: 'You' })).toBeVisible()
})
