import { expect, test, type Locator } from '@playwright/test'

// Run with playwright.video.config.ts; the regular suite exercises real Matrix in media.spec.ts.
test.beforeEach(async ({}, info) => {
  test.skip(!info.project.name.startsWith('video-'), 'Uses the isolated video Storybook config')
})

async function expectBluePoster(image: Locator) {
  await expect(image).toBeVisible()
  await expect(image).toHaveJSProperty('complete', true)
  // Assert decoded pixels, not readyState: a ready video may still paint black on iOS.
  await expect
    .poll(() =>
      image.evaluate((element) => {
        const canvas = document.createElement('canvas')
        canvas.width = 1
        canvas.height = 1
        const context = canvas.getContext('2d')!
        context.drawImage(element as HTMLImageElement, 0, 0, 1, 1)
        const [r, , b] = context.getImageData(0, 0, 1, 1).data
        return b! > 180 && r! < 30
      }),
    )
    .toBe(true)
}

for (const story of ['public-without-poster', 'encrypted-without-poster', 'uploaded-poster']) {
  test(`${story}: real blue still, responsive layout and explicit playback`, async ({
    page,
  }, info) => {
    await page.goto(`/iframe.html?id=heard-attachment-video--${story}&viewMode=story`)
    const card = page.getByTestId('attachment-video')
    const image = card.locator('img')
    await expectBluePoster(image)
    await expect(card.locator('video')).toHaveCount(0)
    for (const width of [320, 390, 820, 1180, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(image).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await page.screenshot({ path: info.outputPath(`poster-${width}.png`) })
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await card.getByRole('button', { name: 'Play video' }).click()
    const player = card.getByLabel('Video player')
    await expect(player).toBeVisible()
    await expect
      .poll(() => player.evaluate((v) => (v as HTMLVideoElement).readyState))
      .toBeGreaterThanOrEqual(2)
    await expect
      .poll(() => player.evaluate((v) => (v as HTMLVideoElement).currentTime))
      .toBeGreaterThan(0)
    await page.evaluate(() => {
      document.body.style.paddingTop = '2000px'
    })
    await expect(player).toHaveJSProperty('paused', true)
  })
}

test('unsupported preview retains an actionable player and reports playback failure', async ({
  page,
}) => {
  await page.goto('/iframe.html?id=heard-attachment-video--unsupported-video&viewMode=story')
  await expect(page.getByText('Preview unavailable')).toBeVisible()
  await page.getByRole('button', { name: 'Play video' }).click()
  await expect(page.getByLabel('Video player')).toBeVisible()
  await expect(page.getByRole('alert')).toContainText('This browser cannot play')
})

test('failed download can be retried', async ({ page }) => {
  let attempts = 0
  await page.route('**/missing-video.mp4', async (route) => {
    attempts++
    await route.fulfill({ status: 503, body: 'unavailable' })
  })
  await page.goto('/iframe.html?id=heard-attachment-video--download-failure&viewMode=story')
  await expect(page.getByRole('alert')).toContainText('Could not load')
  expect(attempts).toBe(1)
  await page.getByRole('button', { name: 'Play video' }).click()
  await expect.poll(() => attempts).toBe(2)
  await expect(page.getByRole('button', { name: 'Play video' })).toBeEnabled()
})

test('older engines without frame callbacks still generate a poster', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', {
      value: undefined,
    })
  })
  await page.goto('/iframe.html?id=heard-attachment-video--public-without-poster&viewMode=story')
  await expectBluePoster(page.getByRole('img', { name: 'Video preview' }))
})

test('a suppressed frame callback cannot stall an otherwise decoded preview', async ({ page }) => {
  await page.addInitScript(() => {
    // Hidden/paused decoders may seek successfully without a compositor callback.
    Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', {
      value: () => 1,
    })
    Object.defineProperty(HTMLVideoElement.prototype, 'cancelVideoFrameCallback', {
      value: () => {},
    })
  })
  await page.goto('/iframe.html?id=heard-attachment-video--public-without-poster&viewMode=story')
  await expectBluePoster(page.getByRole('img', { name: 'Video preview' }))
})

test('poster remains usable with dark theme, reduced motion and keyboard navigation', async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.goto(
    '/iframe.html?id=heard-attachment-video--public-without-poster&viewMode=story&globals=theme:dark',
  )
  await expectBluePoster(page.getByRole('img', { name: 'Video preview' }))
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2'
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('poster-dark-zoom.png') })
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Play video' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('Video player')).toBeVisible()
})

test('no-thumbnail videos are decoded only after their card becomes visible', async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      document.body.style.paddingTop = '2000px'
    })
  })
  await page.goto('/iframe.html?id=heard-attachment-video--public-without-poster&viewMode=story')
  const card = page.getByTestId('attachment-video')
  await expect(card).toBeAttached()
  await expect(card).not.toBeInViewport()
  await expect(card.locator('img')).toHaveCount(0)
  await card.scrollIntoViewIfNeeded()
  await expectBluePoster(card.getByRole('img', { name: 'Video preview' }))
})

for (const story of ['mobile-feed', 'mobile-feed-unavailable']) {
  test(`${story}: video space keeps the caption and actions at the bottom of the phone card`, async ({
    page,
  }, info) => {
    await page.goto(`/iframe.html?id=heard-attachment-video--${story}&viewMode=story`)
    if (story === 'mobile-feed')
      await expectBluePoster(page.getByRole('img', { name: 'Video preview' }))
    else await expect(page.getByText('Preview unavailable')).toBeVisible()
    for (const width of [320, 390, 820, 1180, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      const card = page.getByRole('article', { name: 'Post by Video creator' })
      await expect(card).toBeVisible()
      const bounds = await card.boundingBox()
      const actions = await card.locator('.mobile-post-actions').boundingBox()
      expect(bounds!.y + bounds!.height - actions!.y - actions!.height).toBeLessThan(4)
      const media = await card.getByTestId('attachment-video').boundingBox()
      expect(media!.y + media!.height).toBeLessThanOrEqual(actions!.y)
      if (width < 1024) expect(media!.height).toBeGreaterThan(bounds!.height * 0.5)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await page.screenshot({ path: info.outputPath(`feed-${width}.png`) })
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Play video' }).click()
    await expect(page.getByLabel('Video player')).toBeVisible()
    if (story === 'mobile-feed')
      await expect
        .poll(() =>
          page.getByLabel('Video player').evaluate((v) => (v as HTMLVideoElement).currentTime),
        )
        .toBeGreaterThan(0)
    else {
      const alert = page.getByRole('alert')
      await expect(alert).toContainText('This browser cannot play')
      const alertBounds = await alert.boundingBox()
      const mediaBounds = await page.getByTestId('attachment-video').boundingBox()
      expect(alertBounds!.y + alertBounds!.height).toBeLessThanOrEqual(
        mediaBounds!.y + mediaBounds!.height + 1,
      )
    }
  })
}
