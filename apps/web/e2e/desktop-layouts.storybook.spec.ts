import { drag } from './fixtures/touch-drag'
import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/ai-directory?*', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ entries: [], posts: [], more: false, partial: false }),
    })
  })
})

const stories = [
  ['heard-account-workspace--overview', '.workspace-grid'],
  ['heard-account-workspace--profile', '.workspace-grid'],
  ['heard-people--directory', '.workspace-grid'],
  ['heard-discover-ai--directory', '.workspace-grid'],
  ['heard-messenger--desktop-panel-open', '.messenger-grid'],
] as const

for (const width of [1180, 1440, 1920, 2560]) {
  for (const theme of ['light', 'dark']) {
    test(`desktop pages fill ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 })
      for (const [story, grid] of stories) {
        await page.goto(`/iframe.html?id=${story}&viewMode=story&globals=theme:${theme}`)
        await expect(page.locator(grid)).toBeVisible()
        for (const selector of ['.app-header', grid]) {
          const bounds = (await page.locator(selector).boundingBox())!
          expect(bounds.x).toBe(24)
          const available = await page.evaluate(
            () => document.documentElement.getBoundingClientRect().width,
          )
          const capped = selector === grid && story.startsWith('heard-account-workspace')
          expect(bounds.width).toBe(capped ? Math.min(1040, available - 48) : available - 48)
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
          await page.evaluate(() => document.documentElement.getBoundingClientRect().width),
        )
        if (story.includes('directory')) {
          const columns = await page
            .locator('.people-grid, .discovery-grid')
            .evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length)
          expect(columns).toBeGreaterThanOrEqual(width >= 1920 ? 5 : 3)
        }
        if (story.includes('--profile')) {
          for (const form of await page.locator('.workspace-form').all()) {
            expect((await form.boundingBox())!.width).toBeLessThanOrEqual(704)
          }
        }
        await page.screenshot({ path: `test-results/${story}-${width}-${theme}.png` })
      }
    })
  }
}

test('phone and tablet keep their existing gutters', async ({ page }) => {
  for (const width of [390, 820]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [story, grid] of stories.filter(([id]) => !id.includes('messenger'))) {
      await page.goto(`/iframe.html?id=${story}&viewMode=story`)
      await expect(page.locator(grid)).toBeVisible()
      const bounds = (await page.locator('.app-header').boundingBox())!
      expect(bounds.x).toBe(width < 768 ? 16 : 32)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
        await page.evaluate(() => document.documentElement.getBoundingClientRect().width),
      )
    }
  }
})

test('post audience icons stay compact and labelled across layouts', async ({ page }) => {
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-post-author-header--desktop&viewMode=story')
    const publicIcon = page.getByRole('img', { name: 'Public', exact: true })
    await expect(publicIcon).toBeVisible()
    await expect(publicIcon).toHaveAttribute('title', 'Public')
    await expect(publicIcon).toHaveText('')
    await expect(page.getByRole('img', { name: 'Connections', exact: true })).toHaveCount(2)
    expect((await publicIcon.boundingBox())!.width).toBeLessThanOrEqual(16)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      await page.evaluate(() => document.documentElement.getBoundingClientRect().width),
    )
    await page.screenshot({ path: `/tmp/heard-post-audiences-${width}.png` })
  }
})

test('photos preload outside the scroll viewport without moving their reserved space', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  let nearRoute: import('@playwright/test').Route | undefined
  let farRequests = 0
  const photo =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#8c6544"/></svg>'
  await page.route('**/fixture-photo/*', async (route) => {
    if (route.request().url().endsWith('/near')) nearRoute = route
    else {
      farRequests += 1
      await route.fulfill({ contentType: 'image/svg+xml', body: photo })
    }
  })
  await page.goto('/iframe.html?id=heard-post-photos--offscreen-photos&viewMode=story')
  await expect.poll(() => Boolean(nearRoute)).toBe(true)
  const placeholder = page.getByTestId('attachment-loading').first()
  const before = await placeholder.boundingBox()
  expect(before!.y).toBeGreaterThan(844)
  expect(before!.height).toBe(400)
  expect(farRequests).toBe(0)
  await nearRoute!.fulfill({ contentType: 'image/svg+xml', body: photo })
  const image = page.getByTestId('attachment-image').first()
  await expect(image).toBeAttached()
  await expect(image).toHaveJSProperty('naturalWidth', 300)
  const after = await image.boundingBox()
  expect(after!.y).toBe(before!.y)
  expect(after!.height).toBe(before!.height)
  await expect(image).toHaveCSS('animation-name', 'none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(image).toHaveCSS('animation-name', 'none')
  await page.getByTestId('photo-scroller').evaluate((el) => {
    el.scrollTop = 4500
  })
  await expect.poll(() => farRequests).toBe(1)
  await expect(page.getByTestId('attachment-image')).toHaveCount(2)
  await page.getByTestId('photo-scroller').evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect(page.getByTestId('attachment-image').last()).toBeInViewport()
  await page.screenshot({ path: '/tmp/heard-smooth-photo-scroll.png' })
})

test('appending feed cards preserves existing positions and chronological placement', async ({
  page,
}) => {
  for (const width of [1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-herds-feed--incremental-loading&viewMode=story')
    const cards = page.getByTestId('post')
    await expect(cards).toHaveCount(8)
    await expect(cards.first()).toHaveCSS('grid-row-end', /span/)
    const positions = () =>
      cards.evaluateAll((els) =>
        els.slice(0, 8).map((el) => {
          const rect = el.getBoundingClientRect()
          return { x: rect.x, y: rect.y + window.scrollY }
        }),
      )
    const before = await positions()
    const gridBounds = (await page.getByTestId('posts').boundingBox())!
    expect(before[0]!.x).toBe(gridBounds.x)
    expect(before[0]!.y).toBe(gridBounds.y)
    await page.getByRole('button', { name: 'Load more fixture posts' }).click()
    await expect.poll(() => cards.count()).toBeGreaterThan(8)
    expect(await positions()).toEqual(before)
    await expect(page.locator('.post-grid')).toHaveCSS('grid-auto-flow', 'row')
    const all = await cards.evaluateAll((els) =>
      els.map((el) => {
        const rect = el.getBoundingClientRect()
        return { x: rect.x, y: rect.y }
      }),
    )
    for (let i = 1; i < all.length; i++) {
      expect(all[i]!.y).toBeGreaterThanOrEqual(all[i - 1]!.y)
      if (all[i]!.y === all[i - 1]!.y) expect(all[i]!.x).toBeGreaterThan(all[i - 1]!.x)
    }
    await page.screenshot({ path: `/tmp/heard-stable-feed-${width}.png` })
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(cards.first()).toHaveCSS('grid-row-end', 'auto')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  }
})

test('feed shows photo skeletons while later images finish downloading', async ({ page }) => {
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const routes = new Map<string, import('@playwright/test').Route>()
    await page.route('**/fixture-photo/*', async (route) => {
      routes.set(route.request().url().split('/').pop()!, route)
    })
    await page.goto('/iframe.html?id=heard-herds-feed--ordered-photos&viewMode=story')
    await expect.poll(() => routes.size).toBe(3)
    const cards = page.getByTestId('post')
    await expect(cards.first().getByTestId('attachment-loading')).toBeVisible()
    const photo =
      '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#8c6544"/></svg>'
    for (const id of ['third', 'second']) {
      await routes.get(id)!.fulfill({ contentType: 'image/svg+xml', body: photo })
    }
    await expect(cards.nth(1).getByTestId('attachment-image')).toBeAttached()
    await expect(cards.nth(1)).toHaveCSS('opacity', '1')
    await expect(cards.nth(2).getByTestId('attachment-image')).toBeVisible()
    await routes.get('first')!.fulfill({ contentType: 'image/svg+xml', body: photo })
    for (const card of await cards.all()) {
      await expect(card).toHaveAttribute('data-revealed', 'true')
      await expect(card).toHaveCSS('opacity', '1')
      await expect(card.getByTestId('attachment-image')).toHaveCSS('animation-name', 'none')
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(cards.first()).toHaveCSS('transition-duration', '0s')
    await expect(cards.first()).toBeInViewport()
    await page.screenshot({ path: `/tmp/heard-ordered-cards-${width}.png` })
    await page.unroute('**/fixture-photo/*')
  }
})

test('a stalled first photo cannot indefinitely block later cards', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.route('**/fixture-photo/*', async (route) => {
    if (route.request().url().endsWith('/first')) return
    await route.abort()
  })
  await page.goto('/iframe.html?id=heard-herds-feed--ordered-photos&viewMode=story')
  const cards = page.getByTestId('post')
  await expect(cards.first().getByTestId('attachment-loading')).toBeVisible()
  await expect(cards.last()).toHaveAttribute('data-revealed', 'true', { timeout: 5000 })
  await expect(cards.first()).toHaveCSS('opacity', '1')
  await expect(cards.last().getByRole('img', { name: 'Photo unavailable' })).toBeVisible()
})

test('slow photo carousel keeps its frame and owns swipes on photos and dots', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const photos: import('@playwright/test').Route[] = []
  await page.route(/\/icon-(192|512)\.png$/, (route) => {
    photos.push(route)
  })
  await page.goto('/iframe.html?id=heard-herds-feed--photo-carousel&viewMode=story')
  const frame = page.getByTestId('image-carousel')
  const count = page.getByTestId('image-carousel-count')
  const caption = page.getByText('Who is up for Manly Dam', { exact: false }).first()
  await expect.poll(() => photos.length).toBeGreaterThanOrEqual(2)
  await expect(frame.getByLabel('Loading photo').first()).toBeInViewport()
  const box = (await frame.boundingBox())!
  expect(box.height).toBeGreaterThan(200)
  const swipeAt = (y: number, left: boolean) =>
    drag(page, { x: left ? 285 : 90, y }, { x: left ? 90 : 285, y })
  await swipeAt(box.y + box.height / 2, true)
  await expect(count).toHaveText('2 / 2')
  await swipeAt(box.y + box.height / 2, true)
  await expect(page.getByRole('heading', { name: 'Latest' })).toBeVisible()
  const dots = (await count.boundingBox())!
  await swipeAt(dots.y + dots.height / 2, false)
  await expect(count).toHaveText('1 / 2')
  await expect(frame.getByLabel('Loading photo').first()).toBeInViewport()
  await page.screenshot({ path: '/tmp/heard-pending-photo-carousel.png' })
  for (const route of photos) await route.continue()
  await expect(frame.getByTestId('attachment-image')).toHaveCount(2)
  expect((await frame.boundingBox())!.height).toBe(box.height)
  await page.getByRole('button', { name: 'Next photo' }).press('Enter')
  await expect(count).toHaveText('2 / 2')
  const text = (await caption.boundingBox())!
  await swipeAt(text.y + 8, true)
  await expect(page.getByRole('heading', { name: 'Trending' })).toBeVisible()
})

test('new herd modal supports tags and preserves privacy choices', async ({ page }) => {
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/iframe.html?id=heard-herd-profile--new-herd&viewMode=story')
    const dialog = page.getByRole('dialog', { name: 'New herd' })
    await expect(dialog).toBeVisible()
    await expect(page.getByLabel('Herd name', { exact: true })).toBeFocused()
    const box = (await dialog.boundingBox())!
    expect(box.width).toBeLessThanOrEqual(Math.min(width, 704))
    expect(box.height).toBeLessThanOrEqual(1000)
    await expect(dialog.getByRole('button', { name: 'Create herd', exact: true })).toBeInViewport()
    await page.getByLabel('Herd tags', { exact: true }).fill('#AI')
    await page.getByLabel('Herd tags', { exact: true }).press('Enter')
    await expect(page.getByRole('button', { name: 'Remove tag ai', exact: true })).toBeVisible()
    await page.getByLabel('Herd tags', { exact: true }).fill('AI')
    await page.getByLabel('Herd tags', { exact: true }).press(',')
    await expect(page.getByRole('button', { name: 'Remove tag ai', exact: true })).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      await page.evaluate(() => document.documentElement.getBoundingClientRect().width),
    )
    await page.getByRole('textbox', { name: 'Herd name', exact: true }).fill('Sydney birders')
    await page.getByLabel('Herd visibility').selectOption('private')
    const encryption = page.getByRole('checkbox', { name: 'End-to-end encrypt posts' })
    await expect(encryption).not.toBeChecked()
    await encryption.check()
    await page.getByLabel('Herd visibility').selectOption('listed')
    await expect(encryption).toHaveCount(0)
    await page.getByLabel('Herd visibility').selectOption('private')
    await expect(encryption).not.toBeChecked()
    await page.locator('.new-herd-fields').evaluate((el) => {
      el.scrollTop = 0
    })
    await page.screenshot({ path: `/tmp/heard-new-herd-${width}.png`, fullPage: true })
    await page.keyboard.press('Escape')
    await expect(dialog).not.toBeVisible()
  }
})

test('herd card has compact profile actions without duplicate post creation', async ({ page }) => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-herd-card--member&viewMode=story')
    await expect(page.getByTestId('create-post')).toHaveCount(0)
    const follow = page.getByTestId('follow-herd')
    await expect(follow).toHaveAttribute('aria-pressed', 'true')
    expect((await follow.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect((await follow.boundingBox())!.width).toBeLessThan(120)
    await follow.click()
    await expect(follow).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('herd-settings-link')).toBeVisible()
    expect((await page.getByTestId('group-cover').boundingBox())!.width).toBe(72)
    await page.getByTestId('group-about-toggle').click()
    await expect(page.getByTestId('herd-profile')).toBeVisible()
    await page.screenshot({ path: `/tmp/heard-profile-card-${width}.png` })
  }
  await page.goto('/iframe.html?id=heard-card-posting--header-action&viewMode=story')
  await expect(page.getByTestId('create-post')).toHaveCount(0)
  await page.getByRole('button', { name: 'Header post action' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
})

test('herd layouts remain readable in dark mode', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(
    '/iframe.html?id=heard-herd-profile--new-herd-dark&viewMode=story&globals=theme:dark',
  )
  await expect(page.getByRole('heading', { name: 'New herd', exact: true })).toBeVisible()
  await page.screenshot({ path: '/tmp/heard-new-herd-dark.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/iframe.html?id=heard-herd-card--member-dark&viewMode=story&globals=theme:dark')
  await expect(page.getByTestId('follow-herd')).toHaveAttribute('aria-pressed', 'true')
  await page.screenshot({ path: '/tmp/heard-profile-card-dark.png' })
})

test('Herd filters default to Latest with no duplicate All view', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/iframe.html?id=heard-app-header--herds&viewMode=story')
  const tabs = page.getByRole('tablist', { name: 'Herd feed filters' }).getByRole('tab')
  await expect(tabs).toHaveText(['Latest', 'Trending', 'Liked', 'Saved', 'Random', 'Followed'])
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
  for (const name of ['Trending', 'Liked', 'Saved', 'Followed', 'Latest']) {
    const tab = page.getByRole('tab', { name, exact: true })
    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
  }
})

test('Home people discovery searches and invites in a responsive modal', async ({ page }) => {
  await page.route('**/api/invites*', async (route) => {
    const body = route.request().postDataJSON()
    expect(body.email).toBe('friend@example.com')
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/)
    await route.fulfill({ contentType: 'application/json', body: '{"sent":true}' })
  })
  for (const width of [320, 390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-app-header--home-discovery-flow&viewMode=story')
    if (width >= 1024) {
      await expect(page.getByRole('tab', { name: 'Latest', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      await page.getByLabel('Media only', { exact: true }).check()
      await page.getByRole('button', { name: 'Find people', exact: true }).click()
    } else {
      await page.getByRole('button', { name: /^Page options/ }).click()
      await page.getByRole('menuitemcheckbox', { name: 'Media only' }).click()
      await page.getByRole('button', { name: /^Page options/ }).click()
      await page.getByRole('menuitem', { name: 'Find people' }).click()
    }
    await page.getByRole('searchbox', { name: 'Find people' }).fill(' Alex ')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByRole('link', { name: 'Alex', exact: true })).toHaveAttribute(
      'href',
      '/u/alex',
    )
    await page.getByRole('button', { name: 'Invite someone', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Invite someone' })
    await expect(dialog).toBeVisible()
    expect((await dialog.boundingBox())!.width).toBeLessThanOrEqual(width - 32)
    await dialog.getByLabel('Email address').fill('friend@example.com')
    await dialog.getByRole('button', { name: 'Send invite', exact: true }).click()
    await expect(dialog.getByRole('status')).toHaveText('Invitation sent to friend@example.com.')
    await expect(dialog.getByText('Your live invites')).toHaveCount(0)
    await page.screenshot({ path: `/tmp/heard-home-invite-${width}.png` })
    await page.keyboard.press('Escape')
    await expect(dialog).not.toBeVisible()
    await expect(page.getByRole('button', { name: 'Invite someone', exact: true })).toBeFocused()
    await page.screenshot({ path: `/tmp/heard-home-people-${width}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      await page.evaluate(() => document.documentElement.getBoundingClientRect().width),
    )
  }
})

test('Home discovery and invites use dark theme', async ({ page }) => {
  await page.route('**/api/invites*', async (route) => {
    await route.fulfill({ contentType: 'application/json', body: '{"invites":[]}' })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(
    '/iframe.html?id=heard-app-header--home-discovery-flow&viewMode=story&globals=theme:dark',
  )
  await page.getByRole('button', { name: 'Find people', exact: true }).click()
  await page.getByRole('button', { name: 'Invite someone', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.screenshot({ path: '/tmp/heard-home-invite-dark.png' })
})

for (const [story, last] of [
  ['home-discovery-flow', 'Connected'],
  ['herds', 'Followed'],
]) {
  test(`Desktop ${story} tabs fit without scrolling`, async ({ page }) => {
    for (const width of [1024, 1180, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`/iframe.html?id=heard-app-header--${story}&viewMode=story`)
      const tabs = page.getByRole('tablist')
      await expect(tabs.getByRole('tab', { name: 'Followed Mix' })).toHaveCount(0)
      await tabs.getByRole('tab', { name: 'Latest' }).focus()
      await page.keyboard.press('End')
      await expect(tabs.getByRole('tab', { name: last, exact: true })).toBeFocused()
      expect(
        await tabs.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollLeft === 0),
      ).toBe(true)
      await expect(page.getByLabel('Media only', { exact: true })).toBeInViewport()
    }
  })
}

test('Email invitation failure can retry without a new request', async ({ page }) => {
  const requests: unknown[] = []
  await page.route('**/api/invites', async (route) => {
    requests.push(route.request().postDataJSON())
    await route.fulfill({
      status: requests.length === 1 ? 503 : 200,
      contentType: 'application/json',
      body: requests.length === 1 ? '{"error":"email_unavailable"}' : '{"sent":true}',
    })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/iframe.html?id=heard-app-header--home-discovery-flow&viewMode=story')
  await page.getByRole('button', { name: 'Find people', exact: true }).click()
  const search = await page.getByRole('button', { name: 'Search', exact: true }).boundingBox()
  const invite = page.getByRole('button', { name: 'Invite someone', exact: true })
  const action = await invite.boundingBox()
  expect(Math.abs(search!.y - action!.y)).toBeLessThan(2)
  await invite.click()
  const dialog = page.getByRole('dialog', { name: 'Invite someone' })
  await dialog.getByLabel('Email address').fill('friend@example.com')
  await dialog.getByRole('button', { name: 'Send invite', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Could not send')
  await expect(dialog.getByRole('status')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Send invite', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('Invitation sent')
  expect(requests).toHaveLength(2)
  expect(requests[0]).toEqual(requests[1])
})

test('Home search combines names, interests and public posts', async ({ page }) => {
  await page.route('**/api/public-media?*', async (route) => {
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#789884"/><path d="M0 400L220 100L450 400M250 400L420 150L600 400" fill="#415c4f"/></svg>',
    })
  })
  await page.route('**/api/ai-directory?*', async (route) => {
    const entry = {
      userId: '@ai.cyclist:heardme.app',
      listed: true,
      name: 'River',
      summary: 'Trail riding',
      personality: 'Warm',
      interests: ['Cycling'],
      avatarMxc: null,
      replyUnits: 1,
      followerCount: 2,
    }
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        entries: [entry],
        more: false,
        partial: false,
        posts: [
          {
            userId: entry.userId,
            name: entry.name,
            images: [
              { url: 'mxc://heardme.app/search-photo', w: 600, h: 400, mimetype: 'image/svg+xml' },
            ],
            videos: [{ url: 'mxc://heardme.app/search-video', duration: 1000 }],
            eventId: '$ride',
            body: 'Cycling through the mountains',
            ts: 100,
            matchedText: true,
          },
          {
            userId: '@ai.blocked:heardme.app',
            name: 'Blocked',
            eventId: '$blocked',
            body: 'Hidden cycling post',
            ts: 200,
            matchedText: true,
          },
        ],
      }),
    })
  })
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(
      `/iframe.html?id=heard-app-header--home-discovery-flow&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
    )
    await expect(page.getByRole('link', { name: 'Discover AI', exact: true })).toHaveCount(0)
    await expect(page.getByTestId('people-link')).toHaveCount(0)
    if (width < 1024) {
      await page.getByRole('button', { name: /^Page options/ }).click()
      await page.getByRole('menuitem', { name: 'Find people', exact: true }).click()
    } else await page.getByRole('button', { name: 'Find people', exact: true }).click()
    await page.getByRole('searchbox').fill('cycling')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByRole('link', { name: 'River', exact: true })).toHaveAttribute(
      'href',
      '/u/ai.cyclist',
    )
    await expect(page.getByRole('region', { name: 'Public posts' })).toContainText(
      'Cycling through the mountains',
    )
    await expect(page.getByRole('img', { name: 'Post photo 1 of 1' })).toHaveAttribute(
      'src',
      '/api/public-media?mxc=mxc%3A%2F%2Fheardme.app%2Fsearch-photo',
    )
    await expect(page.getByLabel('Video post by River')).toHaveAttribute('preload', 'none')
    await expect(page.getByText('Hidden cycling post')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      await page.evaluate(() => document.documentElement.getBoundingClientRect().width),
    )
    await page.screenshot({ path: `/tmp/heard-unified-search-${width}.png` })
  }
})

test('Profile public details expand in About this person', async ({ page }) => {
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(
      `/iframe.html?id=heard-discover-ai--about-person&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
    )
    const about = page.getByTestId('about-person')
    await expect(about).not.toHaveAttribute('open', '')
    await about.locator('summary').click()
    await expect(about).toHaveAttribute('open', '')
    await expect(about).toContainText('Curious, warm and a little dry.')
    await expect(about.getByRole('list', { name: 'Interests' })).toContainText('Cycling')
    await expect(about).toContainText('126 followers')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      await page.evaluate(() => document.documentElement.getBoundingClientRect().width),
    )
    await page.screenshot({ path: `/tmp/heard-about-person-${width}.png` })
  }
})

test('Profile relationship lists search, unfollow and keep sharing opt-in', async ({ page }) => {
  for (const width of [320, 390, 820, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(
      `/iframe.html?id=heard-profile-relationships--manage&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
    )
    const visibility = page.getByRole('checkbox', { name: 'Show following and followers' })
    await expect(visibility).not.toBeChecked()
    const followers = page.getByRole('button', { name: '2 Followers', exact: true })
    await expect(followers).toHaveCSS('text-decoration-line', 'underline')
    await followers.focus()
    await expect(followers).toHaveCSS('outline-style', 'solid')
    await page.screenshot({ path: `/tmp/heard-relationship-links-${width}.png` })
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('searchbox').fill('salem')
    await expect(dialog.getByRole('link', { name: /Salem Silva/ })).toBeVisible()
    await expect(dialog.getByRole('link', { name: /River Park/ })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Following (1)', exact: true }).click()
    await expect(dialog.getByRole('link', { name: /River Park/ })).toBeVisible()
    await page.screenshot({ path: `/tmp/heard-relationships-${width}.png` })
    await dialog.getByRole('button', { name: 'Unfollow River Park', exact: true }).click()
    await expect(dialog.getByRole('button', { name: 'Following (0)', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).not.toBeVisible()
    await visibility.check()
    await expect(visibility).toBeChecked()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      await page.evaluate(() => document.documentElement.getBoundingClientRect().width),
    )
  }
})

test('Feed skeletons use responsive cards with one quiet loading status', async ({ page }) => {
  for (const feed of ['home', 'herds']) {
    for (const width of [320, 390, 820, 1180, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto(
        `/iframe.html?id=design-feed-loading--${feed}-skeleton-desktop&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
      )
      const loader = page.getByTestId('feed-skeleton')
      await expect(loader).toBeVisible()
      await expect(loader.getByRole('status')).toHaveCount(0)
      await expect(page.getByRole('status')).toHaveCount(1)
      const cards = loader.locator('.skeleton-card')
      await expect(cards).toHaveCount(8)
      const first = await cards.nth(0).boundingBox()
      const second = await cards.nth(1).boundingBox()
      expect(first).not.toBeNull()
      expect(second).not.toBeNull()
      if (width >= 1180 || (feed === 'herds' && width === 820)) {
        expect(first!.width).toBeLessThan(width / 2)
        expect(second!.x).toBeGreaterThan(first!.x)
        expect(second!.y).toBe(first!.y)
      } else {
        expect(second!.x).toBe(first!.x)
        expect(second!.y).toBeGreaterThan(first!.y)
      }
      expect(
        await loader
          .locator('.skeleton-block')
          .first()
          .evaluate((el) => getComputedStyle(el).animationName),
      ).toBe('none')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
        await page.evaluate(() => document.documentElement.getBoundingClientRect().width),
      )
      if (width === 390 || width === 1440)
        await page.screenshot({ path: `/tmp/heard-${feed}-skeleton-${width}.png` })
    }
  }
})

test('Notifications live in settings with a bell, complete replies and dates', async ({ page }) => {
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(
      `/iframe.html?id=heard-activity--desktop&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
    )
    const bell = page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Notifications', exact: true })
    await expect(bell).toHaveAttribute('href', '/notifications')
    await expect(bell.locator('svg')).toBeVisible()
    await expect(page.getByTestId('settings-link')).toHaveAttribute('aria-label', 'Settings')
    await expect(page.getByTestId('settings-link').locator('svg')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Activity', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect((await page.locator('.workspace-content').boundingBox())!.width).toBeLessThanOrEqual(984)
    await expect(bell).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('link', { name: 'Activity', exact: true })).toHaveCount(0)
    await expect(
      page
        .getByRole('navigation', { name: 'Settings sections' })
        .getByRole('link', { name: 'Notifications' }),
    ).toHaveAttribute('aria-current', 'page')
    const reply = page.getByTestId('activity-snippet').first()
    await expect(reply).toContainText('Babe, that wink has me rethinking the whole rooftop plan.')
    expect(await reply.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true)
    await expect(page.locator('time').first()).toHaveAttribute('datetime', /2026-/)
    await expect(page.getByTestId('notifications')).toContainText('Post:')
    await page.getByRole('button', { name: 'Preferences', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Push notifications' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Check connection' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      await page.evaluate(() => document.documentElement.getBoundingClientRect().width),
    )
    await page.getByRole('button', { name: 'Activity', exact: true }).click()
    if (width === 390 || width === 1440)
      await page.screenshot({ path: `/tmp/heard-notifications-${width}.png` })
    await page.goto('/iframe.html?id=heard-account-workspace--overview&viewMode=story')
    await expect(page.locator('.workspace-content')).toBeVisible()
    expect((await page.locator('.workspace-content').boundingBox())!.width).toBeLessThanOrEqual(984)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      await page.evaluate(() => document.documentElement.getBoundingClientRect().width),
    )
  }
})

test('Hermes questions require explicit answers and support choices, custom text and skip', async ({
  page,
}) => {
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/iframe.html?id=heard-messenger--agent-questions&viewMode=story')
    const single = page.getByRole('group', { name: 'Which destination should I use?' })
    await expect(single.getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled()
    await single.getByLabel('External drive').check()
    await single.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(single.getByRole('status')).toContainText('waiting for Hermes')
    await expect(page.getByLabel('Question response')).toContainText('"answer":"External drive"')
    const multi = page.getByRole('group', { name: 'Which folders should I copy?' })
    await multi.getByLabel('Photos', { exact: true }).check()
    await multi.getByLabel('Documents', { exact: true }).check()
    await multi.getByRole('button', { name: 'Confirm', exact: true }).click()
    expect(JSON.parse(await page.getByLabel('Question response').innerText()).answer).toBe(
      JSON.stringify(['Photos', 'Documents']),
    )
    const free = page.getByRole('group', { name: 'What should I name the backup?' })
    await free.getByLabel('Your answer').fill('November backup')
    await page.getByLabel('Simulate failure').check()
    await free.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(page.getByRole('alert')).toBeVisible()
    await page.getByLabel('Simulate failure').uncheck()
    await free.getByRole('button', { name: 'Skip question' }).click()
    await expect(page.getByLabel('Question response')).toContainText('"answer":""')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      await page.evaluate(() => document.documentElement.getBoundingClientRect().width),
    )
    if (width === 390 || width === 1440)
      await page.screenshot({ path: `/tmp/heard-questions-${width}.png`, fullPage: true })
  }
  await page.reload()
  const single = page.getByRole('group', { name: 'Which destination should I use?' })
  await single.getByLabel('Other', { exact: true }).check()
  await single.getByLabel('Your answer').fill('Use the network share')
  await single.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.getByLabel('Question response')).toContainText(
    '"answer":"Use the network share"',
  )
})

test('desktop header stays aligned when page scrollbar appears, disappears or is locked', async ({
  page,
}) => {
  for (const width of [1180, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-account-workspace--overview&viewMode=story')
    await expect(page.locator('.app-header')).toBeVisible()
    const header = page.locator('.app-header')
    const before = await header.boundingBox()
    expect(
      await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarGutter),
    ).toBe('stable')
    for (const overflow of ['scroll', 'hidden', 'auto']) {
      await page.evaluate((value) => {
        document.documentElement.style.overflowY = value
        document.body.style.minHeight = value === 'auto' ? '200vh' : ''
      }, overflow)
      const after = await header.boundingBox()
      expect(after!.x).toBe(before!.x)
      expect(after!.width).toBe(before!.width)
      expect(await page.evaluate(() => window.scrollX)).toBe(0)
    }
    await page.screenshot({ path: `/tmp/heard-stable-nav-${width}.png` })
  }
})

test('navigation positions stay stable as counts and conversation controls change', async ({
  page,
}) => {
  for (const width of [390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-account-workspace--overview&viewMode=story')
    const links = page.locator('.app-nav a')
    await expect(links.first()).toBeVisible()
    const before = await links.evaluateAll((items) =>
      items.map((item) => {
        const { x, width } = item.getBoundingClientRect()
        return { x, width }
      }),
    )
    await page.evaluate((desktop) => {
      document.querySelectorAll('.app-nav a').forEach((link) => {
        link.removeAttribute('aria-current')
        link.querySelectorAll('.nav-badge').forEach((badge) => badge.remove())
        const badge = document.createElement('span')
        badge.className = 'nav-badge'
        badge.textContent = '99+'
        link.append(badge)
      })
      document.querySelector('.app-nav a')?.setAttribute('aria-current', 'page')
      if (desktop) {
        const avatar = document.createElement('span')
        avatar.className = 'mobile-conversation-avatar profile-post-avatar'
        document.querySelector('.profile-post-control')?.prepend(avatar)
      }
    }, width >= 1024)
    const after = await links.evaluateAll((items) =>
      items.map((item) => {
        const { x, width } = item.getBoundingClientRect()
        return { x, width }
      }),
    )
    expect(after).toEqual(before)
    await page.screenshot({ path: `/tmp/heard-nav-counts-${width}.png` })
  }
})

test('herd settings matches account settings and keeps drafts between sections', async ({
  page,
}) => {
  for (const width of [320, 390, 820, 1180, 1440, 2480]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-herd-settings--creator&viewMode=story')
    const details = page.locator('#herd-details')
    await expect(details).toBeVisible()
    await expect(page.locator('.settings-section:visible')).toHaveCount(1)
    const grid = (await page.locator('.workspace-grid').boundingBox())!
    const content = (await page.locator('.workspace-content').boundingBox())!
    expect(grid.width).toBeLessThanOrEqual(1040)
    expect(content.width).toBeLessThanOrEqual(768)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.getByTestId('herd-settings-nav-herd-profile').click()
    const profile = page.locator('#herd-profile')
    await expect(profile).toBeVisible()
    await page.getByLabel('Herd description').fill('Keep this unsaved draft')
    await page.getByTestId('herd-settings-nav-herd-members').click()
    await expect(page.locator('#herd-members')).toBeVisible()
    await expect(details).toBeHidden()
    await expect(page.locator('.settings-section:visible')).toHaveCount(1)
    await expect(page.getByTestId('herd-settings-nav-herd-members')).toHaveAttribute(
      'aria-current',
      'location',
    )
    await page.goBack()
    await expect(profile).toBeVisible()
    await expect(page.getByLabel('Herd description')).toHaveValue('Keep this unsaved draft')
    await page.screenshot({ path: `/tmp/heard-settings-${width}.png` })
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(
    '/iframe.html?id=heard-herd-settings--creator-dark&viewMode=story&globals=theme:dark',
  )
  await page.getByTestId('herd-settings-nav-herd-members').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('#herd-members')).toBeVisible()
  await expect(page.locator('#workspace-content')).toBeFocused()
  await page.screenshot({ path: '/tmp/heard-settings-dark.png' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 720, height: 450 })
  await page.getByTestId('herd-settings-nav-herd-rules').click()
  await expect(page.getByLabel('Rules (optional)')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(720)
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto(
    '/iframe.html?id=heard-herd-settings--member-phone-dark&viewMode=story&globals=theme:dark#herd-delete',
  )
  await expect(page.getByTestId('herd-settings-nav-herd-delete')).toHaveCount(0)
  await expect(page.locator('#herd-agents')).toBeVisible()
})

test('herd image cropping is square, repositionable, cancellable and removable', async ({
  page,
}) => {
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-herd-settings--creator&viewMode=story')
    await page.getByTestId('herd-settings-nav-herd-profile').click()
    const fixture = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="600"><rect width="300" height="300" fill="red"/><rect y="300" width="300" height="300" fill="blue"/></svg>`,
    )
    const choose = () =>
      page
        .getByLabel('Herd image', { exact: true })
        .setInputFiles({ name: 'portrait.svg', mimeType: 'image/svg+xml', buffer: fixture })
    await choose()
    const dialog = page.getByRole('dialog', { name: 'Crop herd image' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Use image' })).toBeEnabled()
    const canvas = dialog.locator('canvas')
    const bounds = (await canvas.boundingBox())!
    expect(Math.abs(bounds.width - bounds.height)).toBeLessThan(1)
    // Move the crop to the top: its centre is red, rather than the blue bottom half.
    await page.getByLabel('Vertical position').fill('0')
    await expect
      .poll(() =>
        canvas.evaluate((c) =>
          Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(256, 256, 1, 1).data),
        ),
      )
      .toEqual([255, 0, 0, 255])
    await page.screenshot({ path: `/tmp/herd-crop-${width}.png` })
    await dialog.getByRole('button', { name: 'Use image' }).click()
    await expect(dialog).not.toBeVisible()
    await expect(page.getByAltText('Herd image preview')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Change image' })).toBeFocused()
    await choose()
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page.getByAltText('Herd image preview')).toBeVisible()
    await page.getByRole('button', { name: 'Remove', exact: true }).click()
    await expect(page.getByAltText('Herd image preview')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
  }
})

test('herd crop keeps the original on errors and supports dark keyboard and zoom layouts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 450 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.goto(
    '/iframe.html?id=heard-herd-image--upload-failure&viewMode=story&globals=theme:dark',
  )
  const original = await page.getByAltText('Herd image preview').getAttribute('src')
  const file = page.getByLabel('Herd image', { exact: true })
  await file.setInputFiles({
    name: 'bad.png',
    mimeType: 'image/png',
    buffer: Buffer.from('not an image'),
  })
  await expect(page.getByRole('alert')).toContainText('could not be opened')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Change image' })).toBeFocused()
  await file.setInputFiles({
    name: 'good.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="green"/></svg>',
    ),
  })
  const use = page.getByRole('button', { name: 'Use image' })
  await expect(use).toBeEnabled()
  await page.getByLabel('Zoom', { exact: true }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByLabel('Zoom', { exact: true })).toHaveValue('1.01')
  await use.click()
  await expect(page.getByRole('alert')).toContainText('Could not upload')
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(use).toBeEnabled()
  await page.screenshot({ path: '/tmp/herd-crop-dark-error.png' })
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByAltText('Herd image preview')).toHaveAttribute('src', original!)
  await page.screenshot({ path: '/tmp/herd-image-dark.png' })
})

test('new herd keeps its draft when the nested image crop closes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/iframe.html?id=heard-herd-profile--new-herd&viewMode=story')
  await page.getByLabel('Herd name', { exact: true }).fill('Keep this herd')
  await page.getByLabel('Herd image', { exact: true }).setInputFiles({
    name: 'photo.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="400"><rect width="200" height="400" fill="green"/></svg>',
    ),
  })
  const crop = page.getByRole('dialog', { name: 'Crop herd image' })
  await expect(crop).toBeVisible()
  await crop.getByRole('button', { name: 'Use image' }).click()
  await expect(crop).not.toBeVisible()
  await expect(page.getByRole('dialog', { name: 'New herd' })).toBeVisible()
  await expect(page.getByLabel('Herd name', { exact: true })).toHaveValue('Keep this herd')
  await expect(page.getByAltText('Herd image preview')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change image' })).toBeFocused()
})
