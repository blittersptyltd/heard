import { openOwnProfile, openProfileComposer, publishAndViewHome } from './posting'
import { expect, test, type Browser, type Page } from '@playwright/test'
import sharp from 'sharp'
import { readFile } from 'node:fs/promises'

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

  // Fay posts from her profile before anyone follows.
  const early = `early post ${stamp}`
  if (!(await fay.getByLabel('Share something').isVisible())) await openProfileComposer(fay)
  await fay.getByLabel('Share something').fill(early)
  await publishAndViewHome(fay)
  await expect(fay.getByTestId('posts')).toContainText(early)
  await expect(fay.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()

  // Gus connects; Fay accepts.
  await fay.goto('/settings')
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
  if (!(await fay.getByLabel('Share something').isVisible())) await openProfileComposer(fay)
  await fay.getByLabel('Share something').fill(later)
  await publishAndViewHome(fay)
  await expect(gus.getByTestId('posts')).toContainText(later, { timeout: 30_000 })
  const order = await gus.getByTestId('posts').locator('li').allTextContents()
  expect(order.findIndex((t) => t.includes(later))).toBeLessThan(
    order.findIndex((t) => t.includes(early)),
  )

  // Desktop feed cards show a small avatar beside the author's name, like comments.
  const phone = gus.viewportSize()!
  await gus.setViewportSize({ width: 1280, height: 900 })
  const author = gus.getByTestId('post').filter({ hasText: later }).getByTestId('post-author')
  await expect(author).toContainText('Fay')
  await expect(author.locator('span').first()).toHaveCSS('width', '24px')
  await gus.setViewportSize(phone)

  // Gus has no composer on Fay's profile.
  await gus
    .getByTestId('post')
    .filter({ hasText: later })
    .getByRole('link', { name: 'Fay', exact: true })
    .click()
  await expect(gus).toHaveURL(new RegExp('/u/fay_' + stamp + '$'))
  await expect(gus.getByLabel('Share something')).toHaveCount(0)
  await expect(gus.getByTestId('create-post')).toHaveCount(0)

  await fay.context().close()
  await gus.context().close()
})

test('post cards resize and profile history retries a failed request', async ({ page }) => {
  const stamp = Date.now().toString(36)
  const username = `tiles_${stamp}`
  await join(page, username, 'Tile tester')
  for (const body of ['First card', 'Second card', 'Third card']) {
    await openProfileComposer(page)
    await page.getByLabel('Share something').fill(body)
    await publishAndViewHome(page)
    await expect(page.getByTestId('posts')).toContainText(body)
    await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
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
    const first = await cards.first().boundingBox()
    if (path.startsWith('/u/')) {
      const profile = await page.getByTestId('profile-tile').boundingBox()
      expect(Math.abs(profile!.width - first!.width)).toBeLessThan(2)
      expect(profile!.x).toBeLessThan(first!.x)
      expect(Math.abs(profile!.y - first!.y)).toBeLessThan(2)
      await page.screenshot({ path: '/tmp/heard-square-tiles.png', fullPage: true })
    }
    await cards
      .first()
      .getByRole('button', { name: /^Open post:/ })
      .press('Enter')
    const desktopFocus = page.getByRole('dialog', { name: 'Post details' })
    await expect(desktopFocus).toBeVisible()
    const panelBox = await desktopFocus.boundingBox()
    const gridBox = await page.getByTestId('posts').boundingBox()
    expect(panelBox!.x).toBeGreaterThanOrEqual(gridBox!.x + gridBox!.width)
    await expect(desktopFocus.getByLabel('Add a comment')).toBeVisible()
    await desktopFocus.getByLabel('Add a comment').fill('Comment from the focus panel')
    await desktopFocus.getByRole('button', { name: 'Reply', exact: true }).click()
    await expect(desktopFocus.getByTestId('comments')).toContainText('Comment from the focus panel')
    if (path.startsWith('/u/'))
      await page.screenshot({ path: '/tmp/heard-tile-focus.png', fullPage: true })
    await page.keyboard.press('Escape')
    await expect(desktopFocus).toHaveCount(0)
    // Focus returns to the card that opened the column.
    await expect(cards.first().getByRole('button', { name: /^Open post:/ })).toBeFocused()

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
    const inline = cards.first().getByTestId('inline-post')
    await inline.getByTestId('comments-toggle').click()
    await expect(inline.getByLabel('Add a comment')).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Post details' })).toHaveCount(0)
    await inline.getByTestId('comments-toggle').click()
    await expect(inline.getByLabel('Add a comment')).toHaveCount(0)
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

test('home shows only posts, opens composing from the profile card, and scrolls inline mobile posts', async ({
  page,
}) => {
  await join(page, `home_${Date.now().toString(36)}`, 'Home tester')
  const longPost = 'A longer note.\n\n'.repeat(2000).slice(0, 24992) + 'THE END.'
  for (const body of ['A short thought', 'A small text-only update', longPost]) {
    await openProfileComposer(page)
    if (body === 'A short thought') {
      const portrait = await sharp({
        create: { width: 600, height: 1200, channels: 3, background: '#b32d45' },
      })
        .png()
        .toBuffer()
      const landscape = await sharp({
        create: { width: 1200, height: 600, channels: 3, background: '#438ca3' },
      })
        .png()
        .toBuffer()
      await page.getByTestId('post-photo-input').setInputFiles([
        { name: 'one.png', mimeType: 'image/png', buffer: portrait },
        { name: 'two.png', mimeType: 'image/png', buffer: landscape },
      ])
    }
    await page.getByLabel('Share something').fill(body)
    if (body === longPost)
      await expect(
        page.getByRole('status').filter({ hasText: '/ 25,000 characters' }),
      ).toBeVisible()
    await publishAndViewHome(page)
    await expect(page.getByTestId('posts')).toContainText(body.slice(0, 100))
    await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  }
  await page.reload()
  await expect(page.getByTestId('sync-state')).toHaveText('Connected')
  await page.setViewportSize({ width: 1440, height: 1000 })
  const controls = page.getByTestId('home-controls')
  const cards = page.getByTestId('post')
  await expect(cards).toHaveCount(3)
  await expect(page.getByTestId('security-link')).toHaveCount(0)
  await expect(controls).toHaveCount(0)
  await expect(page.getByTestId('create-post')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'My page', exact: true })).toHaveCount(0)
  await expect(page.locator('.home-feed').getByLabel('Share something')).toHaveCount(0)
  const firstBox = await cards.first().boundingBox()
  await expect
    .poll(async () =>
      Math.abs(
        (await cards.first().boundingBox())!.height - (await cards.last().boundingBox())!.height,
      ),
    )
    .toBeGreaterThan(50)
  expect(firstBox!.width).toBeGreaterThanOrEqual(320)
  await expect(cards.first()).not.toContainText('THE END.')
  const media = await cards.last().locator('.mobile-post-media').boundingBox()
  const caption = await cards.last().locator('.mobile-post-copy').boundingBox()
  expect(caption!.y).toBeGreaterThanOrEqual(media!.y + media!.height)
  await expect(cards.last().getByTestId('attachment-image').first()).toHaveCSS(
    'object-fit',
    'contain',
  )
  const backdrop = cards.last().locator('.attachment-backdrop').first()
  await expect(backdrop).toHaveCSS('filter', 'blur(20px)')
  await expect(backdrop).toHaveCSS('background-size', 'cover')
  const source = await cards.last().getByTestId('attachment-image').first().getAttribute('src')
  await expect(backdrop).toHaveCSS('background-image', `url("${source}")`)
  await expect(cards.last().getByTestId('image-carousel-count')).toHaveText('1 / 2')
  await cards.first().locator('.mobile-post-copy').click()
  await expect(page.getByTestId('focused-post')).toContainText('THE END.')
  // The selected card wears a thin Heard mustard ring, deeper in light mode and the logo's in dark.
  const selectedCard = cards.first().locator('.feed-post')
  await expect(selectedCard).toHaveAttribute('data-selected', 'true')
  await expect(selectedCard).toHaveCSS('outline-width', '2px')
  await expect(selectedCard).toHaveCSS('outline-color', 'rgb(183, 121, 31)')
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await expect(selectedCard).toHaveCSS('outline-color', 'rgb(232, 167, 92)')
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await expect(cards.last().locator('.feed-post')).toHaveCSS('outline-style', 'none')
  // The selected card toggles the column closed; there is no frame, label or Close button.
  await expect(page.locator('#post-focus').getByRole('heading', { name: 'Post' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0)
  await page.screenshot({ path: '/tmp/heard-post-focus-frameless.png' })
  await cards.first().locator('.mobile-post-copy').click()
  await expect(page.getByTestId('focused-post')).toHaveCount(0)
  await page.screenshot({ path: '/tmp/heard-home-desktop.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(cards.first().getByTestId('inline-post')).toContainText(longPost)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await cards.last().scrollIntoViewIfNeeded()
  await page.screenshot({ path: '/tmp/heard-home-mobile.png' })
  // Tapping a post at 390px neither rings the post nor the scrollable feed; keyboard focus does.
  const feed = page.getByLabel('Post feed')
  await cards.last().getByText('A short thought', { exact: true }).click()
  await expect(feed).toBeFocused()
  await expect(feed).toHaveCSS('outline-style', 'none')
  await expect(cards.last().getByTestId('inline-post')).toHaveCSS('outline-style', 'none')
  await page.screenshot({ path: '/tmp/heard-home-mobile-tapped.png' })
  await page.keyboard.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(feed).toBeFocused()
  await expect(feed).toHaveCSS('outline-style', 'solid')
  await feed.blur()
  const photoCard = cards.last().getByTestId('inline-post')
  await photoCard.getByRole('button', { name: 'React ❤️' }).click()
  await expect(photoCard.getByRole('button', { name: 'React ❤️' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByTestId('focused-post')).toHaveCount(0)
  // A completed drag must not be interpreted as the following click/tap.
  const enlargePhoto = photoCard.getByRole('button', { name: 'Enlarge photo 1' })
  await enlargePhoto.dispatchEvent('pointerdown', { clientX: 100, clientY: 200 })
  await enlargePhoto.dispatchEvent('pointermove', { clientX: 40, clientY: 200 })
  await enlargePhoto.dispatchEvent('click', { detail: 1 })
  await expect(page.getByRole('dialog', { name: 'Full-size photo' })).toHaveCount(0)
  await expect(page.getByTestId('focused-post')).toHaveCount(0)
  await expect(cards.last().getByTestId('image-carousel-count')).toHaveText('1 / 2')
  await cards.last().getByRole('button', { name: 'Next photo', exact: true }).click()
  await expect(cards.last().getByTestId('image-carousel-count')).toHaveText('2 / 2')
  const frame = cards.last().locator('.attachment-frame').last()
  const frameBox = (await frame.boundingBox())!
  const fillBox = (await frame.locator('.attachment-backdrop').boundingBox())!
  expect(fillBox.width).toBeGreaterThan(frameBox.width)
  expect(fillBox.height).toBeGreaterThan(frameBox.height)
  await expect(frame.getByTestId('attachment-image')).toHaveCSS('object-fit', 'contain')
  await expect
    .poll(async () =>
      Math.abs(
        (await frame.boundingBox())!.x -
          (await cards.last().getByTestId('image-carousel').boundingBox())!.x,
      ),
    )
    .toBeLessThan(2)
  await page.screenshot({ path: '/tmp/heard-blurred-mobile.png' })
  await expect(page.getByTestId('focused-post')).toHaveCount(0)
  await expect(page.getByText('View post', { exact: true })).toHaveCount(0)
  await cards.last().getByTestId('attachment-image').last().click()
  const viewer = page.getByRole('dialog', { name: 'Full-size photo', exact: true })
  await expect(viewer).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Post details' })).toHaveCount(0)
  await viewer.getByRole('button', { name: 'Close photo' }).click()
  const mobileMedia = await cards.last().locator('.focus-images').boundingBox()
  const mobileCaption = await cards
    .last()
    .getByText('A short thought', { exact: true })
    .boundingBox()
  expect(mobileCaption!.y).toBeGreaterThanOrEqual(mobileMedia!.y + mobileMedia!.height)
  const photoId = (await cards.last().getAttribute('data-event-id'))!
  await page.goto(`/home?post=${encodeURIComponent(photoId)}`)
  await expect(
    page
      .getByTestId('inline-post')
      .filter({ hasText: 'A short thought' })
      .getByLabel('Add a comment'),
  ).toBeInViewport()
  await expect(page.getByRole('dialog', { name: 'Post details' })).toHaveCount(0)
  await page.getByTestId('settings-link').click()
  await expect(page).toHaveURL(/\/settings$/)
  // The Settings nav is the only way between Settings pages: no cards repeat it on the overview.
  const settingsNav = page.getByRole('navigation', { name: 'Settings sections' })
  await expect(settingsNav.getByTestId('security-link')).toBeVisible()
  await expect(settingsNav.getByTestId('devices-link')).toBeVisible()
  await expect(page.getByTestId('security-link')).toHaveCount(1)
  await expect(page.locator('.settings-card-grid')).toHaveCount(0)
  // Not an operator: no Heard Operations cog, and heard admin isn't in the Settings nav.
  await expect(page.getByTestId('operations-link')).toHaveCount(0)
  await expect(settingsNav.getByRole('link', { name: 'heard admin' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible()
  // When the server says this account is an operator, the cog sits beside the logo. heard admin
  // still checks access itself, so this account (not really an operator) is refused there.
  await page.route('**/api/operator?access=1', (route) =>
    route.fulfill({ json: { operator: true } }),
  )
  await page.reload()
  const cog = page.getByRole('link', { name: 'Heard Operations' })
  await expect(cog).toBeVisible()
  await expect(cog).toHaveAttribute('title', 'Heard Operations')
  await cog.click()
  await expect(page).toHaveURL(/\/operator$/)
  await expect(page.getByRole('heading', { name: 'heard admin' })).toBeVisible()
  await expect(page.getByText('This area is for heard operators.')).toBeVisible()
})

test('link previews load automatically, stay separated and survive encrypted reload', async ({
  page,
}) => {
  const stamp = Date.now().toString(36)
  await join(page, `links_${stamp}`, 'Link tester')
  await page.setViewportSize({ width: 1440, height: 1000 })
  let previewRequests = 0
  let encryptedUploads = 0
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      request.url().includes('/upload') &&
      request.headers()['content-type'] === 'application/octet-stream'
    )
      encryptedUploads++
  })
  const thumbnail = await sharp({
    create: { width: 1200, height: 630, channels: 3, background: '#8ea8bc' },
  })
    .webp({ quality: 80 })
    .toBuffer()
  await page.route('**/api/link-preview', async (route) => {
    previewRequests++
    expect(route.request().postDataJSON()).toEqual({ url: 'https://example.com/' })
    await route.fulfill({
      json: {
        url: 'https://example.com/',
        title: 'Example preview',
        description: 'A useful description of this website.',
        image: `data:image/webp;base64,${thumbnail.toString('base64')}`,
      },
    })
  })
  await openProfileComposer(page)
  await page.getByLabel('Share something').fill('A website worth sharing https://example.com/')
  expect(previewRequests).toBe(0)
  await expect(page.getByTestId('link-preview')).toContainText('Example preview')
  await expect(page.getByTestId('link-preview').locator('img')).toHaveJSProperty(
    'naturalWidth',
    1200,
  )
  await page.getByRole('button', { name: 'Remove preview' }).click()
  await expect(page.getByTestId('link-preview')).toHaveCount(0)
  await page.waitForTimeout(800)
  expect(previewRequests).toBe(1)
  await page.getByLabel('Share something').fill('No link for now')
  await page.getByLabel('Share something').fill('A website worth sharing https://example.com/')
  await expect(page.getByRole('button', { name: 'Remove preview' })).toBeVisible()
  await publishAndViewHome(page)
  await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  expect(encryptedUploads).toBeGreaterThan(0)
  await page.reload()
  const card = page.getByTestId('posts').getByTestId('link-preview')
  await expect(card).toContainText('Example preview', { timeout: 30000 })
  await expect(card.getByTestId('attachment-image')).toBeVisible()
  expect(previewRequests).toBe(2)
  await page.screenshot({ path: '/tmp/heard-link-preview-desktop.png', fullPage: true })
  await expect(page.getByTestId('posts').locator('.mobile-post-copy')).toHaveText(
    'A website worth sharing',
  )
  await expect(card).toHaveAttribute('href', 'https://example.com/')
  await expect(card).toHaveAttribute('target', '_blank')
  await page.getByTestId('posts').locator('.mobile-post-copy').click()
  await expect(page.locator('#post-focus').getByTestId('link-preview')).toContainText(
    'Example preview',
  )
  await expect(page.locator('#post-focus')).not.toContainText('https://example.com/')
  await page.getByTestId('posts').locator('.mobile-post-copy').click()
  await expect(page.locator('#post-focus')).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 844 })
  const feedCard = page.getByTestId('posts').getByTestId('inline-post')
  await feedCard.scrollIntoViewIfNeeded()
  await expect(card).toBeVisible()
  expect(await feedCard.evaluate((el) => el.scrollHeight <= el.clientHeight + 2)).toBe(true)
  await page.screenshot({ path: '/tmp/heard-link-preview-mobile.png' })
  expect(previewRequests).toBe(2)

  // A link posted without a card stays a plain link: readers never fetch previews themselves.
  await page.setViewportSize({ width: 1440, height: 1000 })
  await openProfileComposer(page)
  await page.getByLabel('Share something').fill('Older link https://example.com/')
  await expect(page.getByRole('button', { name: 'Remove preview' })).toBeVisible()
  await page.getByRole('button', { name: 'Remove preview' }).click()
  await publishAndViewHome(page)
  await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  await expect(
    page.getByTestId('posts').getByRole('link', { name: 'example.com ↗' }).first(),
  ).toBeVisible()
  await page.waitForTimeout(800)
  await expect(page.getByTestId('posts').getByTestId('link-preview')).toHaveCount(1)
  expect(previewRequests).toBe(3)
  await expect(page.getByRole('button', { name: /^(Add link preview|Load preview)$/ })).toHaveCount(
    0,
  )
  for (let i = 0; i < 4; i++) {
    await openProfileComposer(page)
    await page.getByLabel('Share something').fill('A little update from today. '.repeat(i + 1))
    await publishAndViewHome(page)
    await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  }
  await expect(page.getByTestId('post')).toHaveCount(6)
  // Acknowledging a send swaps the pending event for a new DOM card. Its height must still be measured.
  await expect
    .poll(async () =>
      page
        .getByTestId('posts')
        .locator(':scope > li')
        .evaluateAll((items) => {
          const rects = items.map((item) => item.firstElementChild!.getBoundingClientRect())
          return rects.every((a, i) =>
            rects.every(
              (b, j) =>
                i === j ||
                a.right <= b.left ||
                b.right <= a.left ||
                a.bottom <= b.top ||
                b.bottom <= a.top,
            ),
          )
        }),
    )
    .toBe(true)
  await page.screenshot({ path: '/tmp/heard-auto-preview-layout.png', fullPage: true })
  await page.unroute('**/api/link-preview')

  // Exercise the real server route: authenticated requests cannot reach local infrastructure.
  const status = await page.evaluate(async () => {
    const session = JSON.parse(localStorage.getItem('heard.session')!)
    const response = await fetch('/api/link-preview', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url: 'http://127.0.0.1/' }),
    })
    return response.status
  })
  expect(status).toBe(422)
})

test('edit own posts: cancel, save text/photos/preview, keep replies and reload on mobile', async ({
  page,
}) => {
  const stamp = Date.now().toString(36)
  await join(page, `edit_${stamp}`, 'Editor')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await openProfileComposer(page)
  await page.getByLabel('Share something').fill('Original post')
  const buffer = process.env.HEARD_E2E_IMAGE
    ? await readFile(process.env.HEARD_E2E_IMAGE)
    : Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=',
        'base64',
      )
  await page
    .getByTestId('post-photo-input')
    .setInputFiles({ name: 'original.png', mimeType: 'image/png', buffer })
  await publishAndViewHome(page)
  await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  const originalId = await page.getByTestId('post').getAttribute('data-event-id')
  await page.getByTestId('posts').locator('.mobile-post-copy').click()
  const focus = page.getByTestId('focused-post')
  await focus.getByLabel('Add a comment').fill('Keep my comment')
  await focus.getByRole('button', { name: 'Reply', exact: true }).click()
  await expect(focus.getByLabel('Add a comment')).toHaveValue('')
  await focus.getByRole('button', { name: 'React ❤️', exact: true }).click()
  await expect(focus.getByRole('button', { name: 'React ❤️', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await focus.getByLabel('Post options').click()
  await focus.getByRole('button', { name: 'Edit post', exact: true }).click()
  await focus.getByLabel('Edit post text').fill('Discard this draft')
  await focus.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(focus).toContainText('Original post')
  await expect(focus).not.toContainText('Discard this draft')
  await focus.getByLabel('Post options').click()
  await focus.getByRole('button', { name: 'Edit post', exact: true }).click()
  await page.route('**/api/link-preview', async (route) =>
    route.fulfill({
      json: { url: 'https://example.com/', title: 'Added by editing', description: 'New preview' },
    }),
  )
  await focus.getByLabel('Edit post text').fill('Updated post https://example.com/')
  await focus.getByRole('button', { name: 'Remove photo 1', exact: true }).click()
  const chooserOpened = page.waitForEvent('filechooser')
  await focus.getByText('Photo or video', { exact: true }).click()
  const chooser = await chooserOpened
  await chooser.setFiles([
    { name: 'new-one.png', mimeType: 'image/png', buffer },
    { name: 'new-two.png', mimeType: 'image/png', buffer },
  ])
  await expect(focus.getByTestId('composer-previews').locator('img')).toHaveCount(2)
  await expect(page.getByTestId('create-post').getByTestId('composer-previews')).toHaveCount(0)
  await expect(focus.getByRole('button', { name: 'Remove preview', exact: true })).toBeVisible()
  await focus.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(focus.getByLabel('Edit post text')).toHaveCount(0)
  await expect(focus).toContainText('Updated post')
  await expect(focus).toContainText('Edited')
  await expect(focus).toContainText('Keep my comment')
  await expect(focus.getByTestId('link-preview')).toContainText('Added by editing')
  await expect(focus.getByTestId('image-carousel-slide')).toHaveCount(2)
  await expect(page.getByTestId('post')).toHaveCount(1)
  await expect(page.getByTestId('post')).toHaveAttribute('data-event-id', originalId!)
  await page.reload()
  await page.setViewportSize({ width: 390, height: 844 })
  const card = page.getByTestId('post')
  await expect(card).toContainText('Updated post', { timeout: 30000 })
  const mobilePost = card.getByTestId('inline-post')
  await mobilePost.getByTestId('comments-toggle').click()
  await expect(mobilePost).toContainText('Edited')
  await expect(mobilePost).toContainText('Keep my comment')
  await expect(mobilePost.getByRole('button', { name: 'React ❤️', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await mobilePost.getByLabel('Post options').click()
  await mobilePost.getByRole('button', { name: 'Edit post', exact: true }).click()
  await expect(mobilePost.getByLabel('Edit post text')).toHaveValue(
    'Updated post https://example.com/',
  )
  await mobilePost.getByRole('button', { name: 'Remove preview', exact: true }).click()
  await mobilePost.getByLabel('Edit post text').fill('Mobile edit')
  await mobilePost.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(mobilePost.getByLabel('Edit post text')).toHaveCount(0)
  await expect(mobilePost).toContainText('Mobile edit')
  await expect(mobilePost.getByTestId('link-preview')).toHaveCount(0)
  await page.screenshot({ path: '/tmp/heard-edited-post-mobile.png' })
})

test('automatic previews ignore stale results and allow posting when a preview fails', async ({
  page,
}) => {
  await join(page, 'autolinks_' + Date.now().toString(36), 'Auto preview tester')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await openProfileComposer(page)
  let releaseOld: () => void = () => {}
  const oldGate = new Promise<void>((resolve) => {
    releaseOld = resolve
  })
  await page.route('**/api/link-preview', async (route) => {
    const { url } = route.request().postDataJSON()
    if (url === 'https://example.com/old') {
      await oldGate
      await route.fulfill({ json: { url, title: 'Old result', description: '' } })
    } else {
      await route.fulfill({ status: 422, json: { error: 'preview_unavailable' } })
    }
  })
  const started = page.waitForRequest('**/api/link-preview')
  await page.getByLabel('Share something').fill('https://example.com/old')
  await started
  await page.getByLabel('Share something').fill('https://example.com/new')
  const oldFinished = page.waitForResponse(
    (response) =>
      response.url().includes('/api/link-preview') &&
      response.request().postDataJSON().url === 'https://example.com/old',
  )
  releaseOld()
  await oldFinished
  await expect(page.getByText('The link will be included without a preview.')).toBeVisible()
  await expect(page.getByTestId('link-preview')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Post', exact: true })).toBeEnabled()
  await publishAndViewHome(page)
  await expect(page.getByTestId('post')).toContainText('https://example.com/new')
  await expect(page.getByText('Old result')).toHaveCount(0)
})

test('detail photo opens centered full-size viewer and closes without losing the post', async ({
  page,
}) => {
  await join(page, 'zoom_' + Date.now().toString(36), 'Photo viewer tester')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await openProfileComposer(page)
  const buffer = await sharp({
    create: { width: 1800, height: 1200, channels: 3, background: '#5c829b' },
  })
    .jpeg()
    .toBuffer()
  await page.getByLabel('Share something').fill('A photo to enlarge')
  await page
    .getByTestId('post-photo-input')
    .setInputFiles({ name: 'large.jpg', mimeType: 'image/jpeg', buffer })
  await publishAndViewHome(page)
  await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  await page.getByTestId('posts').locator('.mobile-post-copy').click()
  const focus = page.getByTestId('focused-post')
  const enlarge = focus.getByRole('button', { name: 'Enlarge photo 1' })
  const panelImage = await enlarge.boundingBox()
  await enlarge.click()
  const viewer = page.getByRole('dialog', { name: 'Full-size photo', exact: true })
  const image = viewer.getByTestId('attachment-image')
  await expect(image).toHaveJSProperty('naturalWidth', 1600)
  const bounds = await image.boundingBox()
  expect(bounds!.width).toBeGreaterThan(panelImage!.width)
  expect(Math.abs(bounds!.x + bounds!.width / 2 - 720)).toBeLessThan(2)
  expect(Math.abs(bounds!.y + bounds!.height / 2 - 500)).toBeLessThan(2)
  await page.screenshot({ path: '/tmp/heard-full-size-photo.png' })
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(focus).toBeVisible()
  await expect(enlarge).toBeFocused()
  await enlarge.press('Enter')
  await viewer.click({ position: { x: 8, y: 8 } })
  await expect(viewer).toHaveCount(0)
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    const post = page.getByTestId(width < 1024 ? 'inline-post' : 'focused-post')
    // The card toggles the column, so only open it once the wide layout has settled.
    if (
      width >= 1024 &&
      !(await post.waitFor({ timeout: 3_000 }).then(
        () => true,
        () => false,
      ))
    ) {
      await page.getByTestId('posts').locator('.mobile-post-copy').click()
    }
    if (width < 1024) {
      if ((await post.getByTestId('comments-toggle').getAttribute('aria-expanded')) === 'false') {
        await post.getByTestId('comments-toggle').click()
      }
      await post.getByLabel('Add a comment').fill('Keep this draft')
    }
    await post.getByRole('button', { name: 'Enlarge photo 1' }).click()
    await expect(image).toHaveJSProperty('naturalWidth', 1600)
    const photoBounds = (await image.boundingBox())!
    const close = viewer.getByRole('button', { name: 'Close photo' })
    const closeBounds = (await close.boundingBox())!
    expect(photoBounds.width).toBeLessThanOrEqual(width)
    expect(photoBounds.height).toBeLessThanOrEqual(844)
    expect(closeBounds.y).toBeGreaterThanOrEqual(0)
    expect(closeBounds.x + closeBounds.width).toBeLessThanOrEqual(width)
    expect(closeBounds.y + closeBounds.height).toBeLessThanOrEqual(photoBounds.y)
    await page.screenshot({ path: `/tmp/heard-photo-viewer-${width}.png` })
    await close.click()
    await expect(viewer).toHaveCount(0)
    await expect(post).toBeVisible()
    if (width < 1024) {
      await expect(post.getByLabel('Add a comment')).toHaveValue('Keep this draft')
      await expect(page.getByRole('dialog', { name: 'Post details' })).toHaveCount(0)
      await post.getByTestId('comments-toggle').click()
    }
  }
})

test('profile card owns the posting dialog with responsive keyboard access', async ({ page }) => {
  const username = 'view_' + Date.now().toString(36)
  await join(page, username, 'Profile viewer')
  await openProfileComposer(page)
  await page.getByLabel('Share something').fill('A post for my page')
  await publishAndViewHome(page)
  await expect(page.getByTestId('posts')).toContainText('A post for my page')
  await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  await openOwnProfile(page)
  await expect(page).toHaveURL(new RegExp('/u/' + username + '$'))
  await expect(page.getByTestId('profile-name')).toHaveText('Profile viewer')
  await page.evaluate(() => {
    const state = window as Window & { __heardAuthShellSeen?: boolean }
    state.__heardAuthShellSeen = false
    new MutationObserver(() => {
      if (document.querySelector('main.max-w-md')) state.__heardAuthShellSeen = true
    }).observe(document.documentElement, { childList: true, subtree: true })
  })
  await page
    .getByTestId('profile-name')
    .getByRole('link', { name: 'Profile viewer', exact: true })
    .click()
  await expect(page).toHaveURL(/\/settings\/profile$/)
  await expect(page.locator('.workspace-content h1')).toHaveText('Edit profile')
  expect(
    await page.evaluate(
      () => (window as Window & { __heardAuthShellSeen?: boolean }).__heardAuthShellSeen,
    ),
  ).toBe(false)
  await page.goBack()
  await expect(page).toHaveURL(new RegExp('/u/' + username + '$'))
  await expect(page.locator('.app-header').getByTestId('create-post')).toHaveCount(0)
  await expect(page.getByTestId('profile-tile').getByTestId('create-post')).toBeVisible()
  await expect(page.getByLabel('Share something')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Back|Change photo|Edit profile/ })).toHaveCount(0)
  await expect(page.getByTestId('public-toggle')).toHaveCount(0)
  await expect(page.locator('.home-presentation')).toBeVisible()
  for (const size of [
    { width: 1440, height: 1000 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size)
    await expect(page.getByTestId('profile-link')).toHaveAttribute('aria-current', 'page')
    if (size.width >= 1024) {
      await page
        .getByTestId('post')
        .getByRole('button', { name: /^(Read post|Open post:)/ })
        .press('Enter')
      const focus = page.getByTestId('focused-post')
      await expect(focus).toContainText('A post for my page')
      const tile = page.getByTestId('post').locator('.feed-post')
      await expect(tile).toHaveAttribute('data-selected', 'true')
      await expect(tile).toHaveCSS('outline-color', 'rgb(183, 121, 31)')
      await expect(tile).toHaveCSS('outline-width', '2px')
      // Your own posts can be edited from the post panel on your profile (BLI-1706).
      await focus.getByLabel('Post options').click()
      await focus.getByRole('button', { name: 'Edit post', exact: true }).click()
      await focus.getByLabel('Edit post text').fill('A post for my page, edited')
      await focus.getByRole('button', { name: 'Save changes', exact: true }).click()
      await expect(focus.getByLabel('Edit post text')).toHaveCount(0)
      await expect(focus).toContainText('A post for my page, edited')
      await page
        .getByTestId('post')
        .getByRole('button', { name: /^Close post:/ })
        .press('Enter')
      await expect(focus).toHaveCount(0)
      await expect(
        page
          .getByTestId('post')
          .getByRole('button', { name: /^Open post:/ })
          .first(),
      ).toBeFocused()
    } else {
      const inline = page.getByTestId('inline-post')
      await expect(inline).toContainText('A post for my page, edited')
      await inline.getByLabel('Post options').click()
      await expect(inline.getByRole('button', { name: 'Edit post', exact: true })).toBeVisible()
      await inline.getByLabel('Post options').click()
      await expect(page.getByRole('dialog', { name: 'Post details' })).toHaveCount(0)
    }
    await page.screenshot({ path: `/tmp/heard-profile-${size.width}.png` })
  }
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 420 : 900 })
    await openProfileComposer(page)
    const composer = page.getByRole('dialog', { name: 'Create a post' })
    await expect(composer).toBeVisible()
    await expect(composer.getByLabel('Share something')).toBeFocused()
    await expect(composer).toContainText('Your profile')
    const bounds = (await composer.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.y).toBeGreaterThanOrEqual(0)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(page.viewportSize()!.height)
    if (width < 768) {
      expect(bounds.width).toBeGreaterThanOrEqual(width - 20)
      expect(bounds.height).toBeGreaterThanOrEqual(page.viewportSize()!.height - 20)
    }
    await composer.getByLabel('Share something').fill('A longer draft. '.repeat(100))
    for (const name of ['Close', 'Post']) {
      const action = (await composer.getByRole('button', { name, exact: true }).boundingBox())!
      expect(action.y).toBeGreaterThanOrEqual(bounds.y)
      expect(action.y + action.height).toBeLessThanOrEqual(bounds.y + bounds.height)
    }
    await page.keyboard.press('Tab')
    expect(await composer.evaluate((el) => el.contains(document.activeElement))).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-compose-dialog-${width}.png` })
    await page.keyboard.press('Escape')
    await expect(composer).not.toBeVisible()
    await expect(page.getByTestId('create-post')).toBeFocused()
  }
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.setViewportSize({ width: 390, height: 844 })
  await openProfileComposer(page)
  await page.getByLabel('Share something').fill('Posted from my profile card')
  await page.screenshot({ path: '/tmp/heard-card-composer-dark.png' })
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  await expect(page).toHaveURL(new RegExp('/u/' + username + '$'))
  await expect(page.getByTestId('posts')).toContainText('Posted from my profile card')
  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  await expect(page.getByTestId('public-toggle')).toBeVisible()
  await expect(page.getByTestId('profile-link')).toBeVisible()
  await page.getByRole('link', { name: 'Home', exact: true }).press('Enter')
  await page.getByTestId('inline-post').first().getByLabel('Post options').click()
  await expect(page.getByRole('button', { name: 'Edit post', exact: true })).toBeVisible()
})

test('a tall single photo keeps its whole image with filled gutters on desktop and mobile', async ({
  page,
}) => {
  await join(page, `fill_${Date.now().toString(36)}`, 'Image tester')
  await openProfileComposer(page)
  const buffer = await sharp({
    create: { width: 600, height: 1400, channels: 3, background: '#b32d45' },
  })
    .composite([
      {
        input: await sharp({
          create: { width: 600, height: 700, channels: 3, background: '#438ca3' },
        })
          .png()
          .toBuffer(),
        top: 700,
        left: 0,
      },
    ])
    .png()
    .toBuffer()
  await page
    .getByTestId('post-photo-input')
    .setInputFiles({ name: 'portrait.png', mimeType: 'image/png', buffer })
  await page.getByLabel('Share something').fill('Portrait without cropping')
  await publishAndViewHome(page)
  await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  const card = page.getByTestId('post')
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await card.scrollIntoViewIfNeeded()
    const photo = card.getByTestId('attachment-image')
    await expect
      .poll(() => photo.evaluate((el) => (el as HTMLImageElement).naturalHeight))
      .toBeGreaterThan(0)
    await expect(photo).toHaveCSS('object-fit', 'contain')
    const frame = card.locator('.attachment-frame')
    const frameBox = (await frame.boundingBox())!
    const fillBox = (await frame.locator('.attachment-backdrop').boundingBox())!
    expect(fillBox.width).toBeGreaterThan(frameBox.width)
    expect(fillBox.height).toBeGreaterThan(frameBox.height)
    await expect(frame.locator('.attachment-backdrop')).toHaveCSS('filter', 'blur(20px)')
    await page.screenshot({ path: `/tmp/heard-portrait-${width}.png` })
  }
})

test('clipboard images attach to new and edited posts with photo limits', async ({ page }) => {
  await join(page, `paste_${Date.now().toString(36)}`, 'Paste tester')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await openProfileComposer(page)
  const editor = page.getByLabel('Share something')
  await editor.fill('Clipboard photo')
  const png = (
    await sharp({
      create: { width: 30, height: 30, channels: 3, background: '#438ca3' },
    })
      .png()
      .toBuffer()
  ).toString('base64')
  async function paste(label: string, count: number): Promise<void> {
    await page.getByLabel(label).evaluate(
      (el, { png, count }) => {
        const data = new DataTransfer()
        for (let i = 0; i < count; i++) {
          data.items.add(
            new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], `paste-${i}.png`, {
              type: 'image/png',
            }),
          )
        }
        el.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        )
      },
      { png, count },
    )
  }
  // A plain text paste must retain the browser's default insertion behavior.
  expect(
    await editor.evaluate((el) => {
      const data = new DataTransfer()
      data.setData('text/plain', 'ordinary text')
      return el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      )
    }),
  ).toBe(true)
  await paste('Share something', 1)
  await expect(page.getByTestId('composer-previews').locator('img')).toHaveCount(1)
  await expect(editor).toHaveValue('Clipboard photo')
  await paste('Share something', 6)
  await expect(page.getByTestId('composer-error')).toHaveText('Choose up to six photos per post.')
  await expect(page.getByTestId('composer-previews').locator('img')).toHaveCount(1)
  await publishAndViewHome(page)
  await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  await page
    .getByTestId('post')
    .getByRole('button', { name: /^Open post:/ })
    .press('Enter')
  const focus = page.getByTestId('focused-post')
  await expect(focus.getByTestId('attachment-image')).toBeVisible()
  await focus.getByLabel('Post options').click()
  await focus.getByRole('button', { name: 'Edit post', exact: true }).click()
  await paste('Edit post text', 1)
  await expect(focus.getByTestId('composer-previews').locator('img')).toHaveCount(1)
  await focus.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(focus.getByLabel('Edit post text')).toHaveCount(0)
  await expect(focus.getByTestId('image-carousel-slide')).toHaveCount(2)
})

test('landing sends signed-in users home and welcomes signed-out visitors', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Join with an invite' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Log in', exact: true })).toBeVisible()
  await join(page, `landing_${Date.now().toString(36)}`, 'Landing tester')
  await page.goto('/')
  await expect(page).toHaveURL(/\/home$/, { timeout: 30000 })
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30000 })
})

test('emoji: picker inserts at the cursor, posts, edits and long previews keep emoji whole', async ({
  page,
}) => {
  const stamp = Date.now().toString(36)
  await join(page, `emoji_${stamp}`, 'Emoji fan')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await openProfileComposer(page)
  const dialog = page.getByRole('dialog', { name: 'Create a post' })
  const field = dialog.getByLabel('Share something')
  const picker = dialog.getByTestId('emoji-picker')
  await field.fill(`Race day ${stamp}`)
  // Replace the selected word "day" with an emoji.
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 8))
  await dialog.getByRole('button', { name: 'Add emoji' }).click()
  await expect(picker).toBeVisible()
  await dialog.getByRole('tab', { name: 'Travel and objects' }).click()
  await picker.getByRole('button', { name: '🚀', exact: true }).click()
  await expect(picker).toHaveCount(0)
  await expect(field).toBeFocused()
  await expect(field).toHaveValue(`Race 🚀 ${stamp}`)
  // Escape closes only the picker, not the Create a post dialog; the picker remembers recents.
  await dialog.getByRole('button', { name: 'Add emoji' }).click()
  await expect(picker.getByRole('group', { name: 'Recent' })).toContainText('🚀')
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(dialog).toBeVisible()
  // ZWJ sequences, skin tones and flags typed from a keyboard survive too.
  await field.press('End')
  await page.keyboard.insertText(' 👨‍👩‍👧 👍🏽 🇦🇺')
  const body = `Race 🚀 ${stamp} 👨‍👩‍👧 👍🏽 🇦🇺`
  await expect(field).toHaveValue(body)
  await publishAndViewHome(page)
  const card = page.getByTestId('post').filter({ hasText: stamp })
  await expect(card).toContainText(body)

  // The Matrix event body is exactly what was typed.
  const sent = () =>
    page.evaluate((needle) => {
      const heard = (
        window as unknown as {
          __heard: {
            matrix: {
              getRooms(): {
                getLiveTimeline(): {
                  getEvents(): { getContent(): { body?: string }; isRelation(): boolean }[]
                }
              }[]
            }
          }
        }
      ).__heard
      return heard.matrix
        .getRooms()
        .flatMap((room) => room.getLiveTimeline().getEvents())
        .filter((event) => !event.isRelation())
        .map((event) => event.getContent().body)
        .find((value) => value?.includes(needle))
    }, stamp)
  expect(await sent()).toBe(body)

  // Edit: add a heart at the end with the picker; the edit keeps every emoji.
  await card.locator('.mobile-post-copy').click()
  const focus = page.getByTestId('focused-post')
  await focus.getByLabel('Post options').click()
  await focus.getByRole('button', { name: 'Edit post', exact: true }).click()
  const edit = focus.getByLabel('Edit post text')
  await edit.press('End')
  const editForm = focus.locator('form').filter({ has: page.getByLabel('Edit post text') })
  await editForm.getByRole('button', { name: 'Add emoji' }).click()
  await editForm.getByRole('tab', { name: 'Hearts' }).click()
  await editForm
    .getByTestId('emoji-picker')
    .getByRole('button', { name: '❤️', exact: true })
    .click()
  await expect(edit).toHaveValue(`${body}❤️`)
  await focus.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(focus).toContainText(`${body}❤️`)
  await expect(focus).toContainText('Edited')
  await page.reload()
  await expect(page.getByTestId('post').filter({ hasText: stamp })).toContainText(`${body}❤️`, {
    timeout: 30_000,
  })

  // A long post's feed preview is cut by characters, so the emoji at the cut stays whole.
  const family = '👨‍👩‍👧'
  await page.keyboard.press('Escape')
  await openProfileComposer(page)
  await page.getByLabel('Share something').fill(`${'a'.repeat(799)}${family.repeat(3)}`)
  await publishAndViewHome(page)
  const long = page.getByTestId('post').filter({ hasText: 'aaaa' }).locator('.mobile-post-copy')
  await expect(long).toHaveText(`${'a'.repeat(799)}${family}…`, { timeout: 30_000 })
  await page.screenshot({ path: '/tmp/heard-emoji-post-desktop.png' })
})
