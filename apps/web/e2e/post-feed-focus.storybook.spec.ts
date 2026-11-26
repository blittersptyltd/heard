import { test, expect } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`card opens focus directly without moving the feed at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-post-feed-focus--long-post&viewMode=story')
    const card = page.getByTestId('posts').getByTestId('post').first()
    const text = card.locator('.mobile-post-copy')
    await text.scrollIntoViewIfNeeded()
    const before = await card.evaluate((el) => ({
      y: scrollY,
      x: el.getBoundingClientRect().x,
      width: el.getBoundingClientRect().width,
    }))
    await text.click({ position: { x: 20, y: 20 } })
    const focused = page.getByRole('dialog', { name: 'Focused post', exact: true })
    await expect(focused).toBeVisible()
    await expect(focused.getByTestId('comments')).toBeVisible()
    await expect(page.locator('.has-focus')).toHaveCount(0)
    await expect(page.getByRole('radio', { name: /Left|Centre|Right/ })).toHaveCount(0)
    expect(
      await card.evaluate((el) => ({
        y: scrollY,
        x: el.getBoundingClientRect().x,
        width: el.getBoundingClientRect().width,
      })),
    ).toEqual(before)
    const content = focused.getByRole('region', { name: 'Post content' })
    const bounds = (await content.boundingBox())!
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 80)
    await page.mouse.wheel(0, 500)
    await expect.poll(() => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await content.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await expect(focused.getByText('End of the post.', { exact: true })).toBeInViewport()
    await page.mouse.wheel(0, 900)
    expect(await page.evaluate(() => scrollY)).toBe(before.y)
    await page.keyboard.press('Escape')
    await expect(focused).toHaveCount(0)
    expect(
      await card.evaluate((el) => ({
        y: scrollY,
        x: el.getBoundingClientRect().x,
        width: el.getBoundingClientRect().width,
      })),
    ).toEqual(before)
    await expect(card.locator('.feed-open')).toBeFocused()
    await card.locator('.feed-open').press('Enter')
    await expect(focused).toBeVisible()
    await focused.getByRole('button', { name: 'Close focused post' }).click()
    await expect(focused).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('deep links open the complete post directly', async ({ page }) => {
  await page.goto('/iframe.html?id=heard-post-feed-focus--feed&viewMode=story&post=%24preview-0')
  const focused = page.getByRole('dialog', { name: 'Focused post', exact: true })
  await expect(focused).toBeVisible()
  await expect(focused).toContainText('Post 1: A little inspiration')
  await page.keyboard.press('Escape')
  await expect(focused).toHaveCount(0)
})
