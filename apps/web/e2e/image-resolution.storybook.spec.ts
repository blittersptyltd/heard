import { test, expect } from '@playwright/test'
const story = (name: string) => `/iframe.html?id=heard-attachment-image--${name}&viewMode=story`
for (const name of ['animated-gif', 'encrypted-gif', 'legacy-gif']) {
  test(`${name} plays only on request and pauses in cards and expanded images`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(story(name))
    const image = page.getByTestId('attachment-image')
    await expect(image).toBeVisible()
    await expect
      .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
      .toBe(120)
    for (const size of ['Card size', 'Detail size']) {
      await page.getByRole('button', { name: size }).click()
      await expect(page.getByTestId('attachment-gif')).toHaveAttribute('data-playing', 'false')
      const still = await image.screenshot()
      await page.waitForTimeout(650) // More than a full cycle of the two-frame fixture.
      expect(still.equals(await image.screenshot())).toBe(true)
      await page.getByRole('button', { name: 'Play GIF' }).click()
      const firstFrame = await image.screenshot({ animations: 'allow' })
      await expect
        .poll(async () => firstFrame.equals(await image.screenshot({ animations: 'allow' })), {
          intervals: [100, 150, 200],
          timeout: 5000,
        })
        .toBe(false)
      await page.getByRole('button', { name: 'Pause GIF' }).click()
      await expect(page.getByTestId('attachment-gif')).toHaveAttribute('data-playing', 'false')
    }
    await page.getByRole('button', { name: 'Play GIF' }).focus()
    await page.keyboard.press('Enter')
    const result = await image.evaluate(async (node) => {
      const blob = await (await fetch((node as HTMLImageElement).src)).blob()
      return {
        type: blob.type,
        signature: new TextDecoder().decode(await blob.slice(0, 6).arrayBuffer()),
      }
    })
    expect(result).toEqual({ type: 'image/gif', signature: 'GIF89a' })
    await page.evaluate(() => {
      document.body.style.paddingTop = '2000px'
    })
    await expect(page.getByTestId('attachment-gif')).toHaveAttribute('data-playing', 'false')
    await expect(page.getByRole('status')).toHaveText('Preview ready')
  })
}
test('GIF controls remain separate from image zoom', async ({ page }) => {
  await page.goto(story('gif-post'))
  await page.getByRole('button', { name: 'Play GIF' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Enlarge photo 1' }).click()
  const dialog = page.getByRole('dialog', { name: 'Full-size photo' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('attachment-gif')).toHaveAttribute('data-playing', 'false')
  await dialog.getByRole('button', { name: 'Play GIF' }).click()
  await expect(dialog.getByRole('button', { name: 'Pause GIF' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Close photo' }).click()
  await expect(dialog).toHaveCount(0)
})
test('feed GIF can play without opening the focused post', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(story('gif-feed'))
  await page.getByRole('button', { name: 'Play GIF' }).click()
  await expect(page.getByTestId('attachment-gif')).toHaveAttribute('data-playing', 'true')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Pause GIF' }).click()
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(page.getByRole('button', { name: 'Play GIF' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-gif-play-${width}.png`, fullPage: true })
  }
})
for (const width of [390, 820, 1180, 1440]) {
  test(`old previews upgrade in cards and details at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(story('legacy'))
    const image = page.getByTestId('attachment-image')
    await expect(image).toBeVisible()
    await expect
      .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
      .toBe(200)
    await page.getByRole('button', { name: 'Card size' }).click()
    await expect
      .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
      .toBe(1200)
    await expect(page.getByRole('status')).toHaveText('Preview ready')
    await page.getByRole('button', { name: 'Detail size' }).click()
    await expect
      .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
      .toBe(1200)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `/tmp/heard-sharp-photo-${width}.png`, fullPage: true })
  })
}
test('encrypted images upgrade through the existing client decryption path', async ({ page }) => {
  await page.goto(story('encrypted'))
  const image = page.getByTestId('attachment-image')
  await expect(image).toBeVisible()
  await page.getByRole('button', { name: 'Card size' }).click()
  await expect
    .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
    .toBe(1200)
  await expect(page.getByRole('status')).toHaveText('Preview ready')
})
test('new upload preview is sufficient for cards and original is used for details', async ({
  page,
}) => {
  await page.goto(story('new-upload'))
  const image = page.getByTestId('attachment-image')
  await expect(image).toBeVisible()
  await expect
    .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
    .toBe(600)
  await page.getByRole('button', { name: 'Card size' }).click()
  await expect
    .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
    .toBe(600)
  // Simulate a higher density display; resize updates the measured physical pixel requirement.
  await page.evaluate(() => {
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true })
    window.dispatchEvent(new Event('resize'))
  })
  await expect
    .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
    .toBe(800)
})
test('failed originals leave the decoded preview visible and ready', async ({ page }) => {
  let attempts = 0
  await page.route('**/missing-original-photo.png', async (route) => {
    attempts++
    await route.fulfill({ status: 404, body: '' })
  })
  await page.goto(story('failed-original'))
  const image = page.getByTestId('attachment-image')
  await expect(image).toBeVisible()
  await page.getByRole('button', { name: 'Card size' }).click()
  await expect.poll(() => attempts).toBe(1)
  await expect(image).toBeVisible()
  await expect
    .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
    .toBe(200)
  await page.getByRole('button', { name: 'Detail size' }).click()
  await expect(page.getByRole('status')).toHaveText('Preview ready')
  expect(attempts).toBe(1)
})
