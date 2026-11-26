import { test, expect } from '@playwright/test'

for (const width of [320, 390, 820]) {
  test(`touch return has no card ring but keyboard return does at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-post-feed-focus--feed&viewMode=story')
    const card = page.getByTestId('posts').getByTestId('post').first()
    const post = card.locator('.feed-post')
    await card.locator('.mobile-post-copy').click()
    // Safari can restore focus-visible after a touch-opened dialog closes.
    await page.keyboard.press('Tab')
    await page.keyboard.press('Escape')
    await expect(card.locator('.feed-open')).toBeFocused()
    expect(await post.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none')
    await page.screenshot({ path: testInfo.outputPath('mobile-return.png') })
    await card.locator('.feed-open').press('Enter')
    await page.keyboard.press('Escape')
    await expect(card.locator('.feed-open')).toBeFocused()
    expect(await post.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid')
  })

  test(`Followed Mix remains centered with the other feed labels at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-app-header--home-discovery-flow&viewMode=story')
    const title = page.getByTestId('view-title')
    await expect(title).toHaveText('Latest')
    const original = (await title.boundingBox())!
    const tab = page.getByRole('tab', { name: 'Followed Mix', exact: true })
    await tab.focus()
    await tab.press('Enter')
    const shuffle = page.getByRole('button', { name: 'Followed Mix', exact: true })
    await shuffle.focus()
    await expect(title).toHaveText('Followed Mix')
    const current = (await title.boundingBox())!
    expect(Math.abs(current.x + current.width / 2 - original.x - original.width / 2)).toBeLessThan(
      1,
    )
    await shuffle.click()
    await expect(page.getByTestId('home-shuffles')).toHaveText('1')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath('followed-mix.png') })
  })
}

test('photo focus uses the same X-only close control as post focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/iframe.html?id=heard-post-reading-view--with-media&viewMode=story')
  await page.getByRole('button', { name: 'Focus post' }).click()
  const postClose = page.getByRole('button', { name: 'Close focused post' })
  const icon = await postClose.locator('svg path').getAttribute('d')
  await page.getByRole('button', { name: 'Enlarge photo 1', exact: true }).click()
  const close = page.getByRole('button', { name: 'Close photo', exact: true })
  await expect(close).toHaveText('')
  await expect(close.locator('svg path')).toHaveAttribute('d', icon!)
  const bounds = (await close.boundingBox())!
  expect(bounds.width).toBeGreaterThanOrEqual(44)
  expect(bounds.height).toBeGreaterThanOrEqual(44)
  await close.click()
  await expect(page.getByRole('dialog', { name: 'Full-size photo', exact: true })).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Focused post', exact: true })).toBeVisible()
})
