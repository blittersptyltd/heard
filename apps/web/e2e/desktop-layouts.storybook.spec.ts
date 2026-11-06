import { expect, test } from '@playwright/test'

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
          expect(bounds.width).toBe(width - 48)
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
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
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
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
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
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

test('feed reveals whole cards in order despite out-of-order image downloads', async ({ page }) => {
  for (const width of [390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const routes = new Map<string, import('@playwright/test').Route>()
    await page.route('**/fixture-photo/*', async (route) => {
      routes.set(route.request().url().split('/').pop()!, route)
    })
    await page.goto('/iframe.html?id=heard-herds-feed--ordered-photos&viewMode=story')
    await expect.poll(() => routes.size).toBe(3)
    const cards = page.getByTestId('post')
    await expect(cards.first()).toHaveAttribute('data-revealed', 'false')
    const photo =
      '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#8c6544"/></svg>'
    for (const id of ['third', 'second']) {
      await routes.get(id)!.fulfill({ contentType: 'image/svg+xml', body: photo })
    }
    await expect(cards.nth(1).getByTestId('attachment-image')).toBeAttached()
    await expect(cards.nth(1)).toHaveCSS('opacity', '0')
    await expect(cards.nth(2)).toHaveAttribute('inert', '')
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
  await expect(cards.first()).toHaveAttribute('data-revealed', 'false')
  await expect(cards.last()).toHaveAttribute('data-revealed', 'true', { timeout: 5000 })
  await expect(cards.first()).toHaveCSS('opacity', '1')
  await expect(cards.first().getByTestId('attachment-loading')).toBeVisible()
})
