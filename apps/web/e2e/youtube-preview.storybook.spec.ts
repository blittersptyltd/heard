import { expect, test } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`YouTube plays inline only after activation at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 })
    let loads = 0
    await page.route('https://www.youtube-nocookie.com/embed/**', (route) => {
      loads++
      return route.fulfill({
        contentType: 'text/html',
        body: '<html><body style="background:#111;color:white">YouTube player test</body></html>',
      })
    })
    await page.goto(
      `/iframe.html?id=heard-link-previews--you-tube&viewMode=story&globals=theme:${width >= 1180 ? 'dark' : 'light'}`,
    )
    const card = page.getByRole('region', { name: 'Feed video' })
    const play = card.getByRole('button', { name: 'Play video: A creative workflow worth sharing' })
    await expect(play).toBeVisible()
    await expect(page.locator('iframe')).toHaveCount(0)
    expect(loads).toBe(0)
    await play.focus()
    await page.keyboard.press('Enter')
    const frame = card.locator('iframe')
    await expect(frame).toBeVisible()
    await expect(frame).toHaveAttribute(
      'src',
      'https://www.youtube-nocookie.com/embed/6kadyV1GkcE?autoplay=1&playsinline=1&start=90',
    )
    await expect(frame).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
    await expect(frame).toHaveAttribute('allowfullscreen', '')
    await expect.poll(() => loads).toBe(1)
    expect(page.url()).toContain('/iframe.html?id=heard-link-previews')
    const box = await frame.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(200)
    expect(box!.height).toBeGreaterThanOrEqual(200)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`youtube-${width}.png`), fullPage: true })
    await card.getByRole('button', { name: 'Stop video' }).click()
    await expect(frame).toHaveCount(0)
    await expect(play).toBeFocused()
    await expect(card.getByRole('link', { name: 'Open on YouTube' })).toHaveAttribute(
      'target',
      '_blank',
    )
    const old = page.getByRole('region', { name: 'Older shared video' })
    await old.getByRole('button', { name: 'Play video: YouTube video' }).click()
    await expect(old.locator('iframe')).toBeVisible()
  })
}

test('comment player remains usable with reduced motion and enlarged text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('https://www.youtube-nocookie.com/embed/**', (route) =>
    route.fulfill({ body: '<html>Player</html>', contentType: 'text/html' }),
  )
  await page.goto('/iframe.html?id=heard-link-previews--you-tube&viewMode=story&globals=theme:dark')
  await page.addStyleTag({ content: 'html {font-size:200%}' })
  const card = page.getByRole('region', { name: 'Comment video' })
  await card.getByRole('button', { name: 'Play video: A short video' }).click()
  await expect(card.locator('iframe')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
