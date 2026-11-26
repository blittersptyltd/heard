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
    const content = focused.getByRole('region', {
      name: width >= 1100 ? 'Post body' : 'Post content',
    })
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

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`comments intent and independent discussion at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-post-feed-focus--discussion&viewMode=story')
    const card = page.getByTestId('posts').getByTestId('post').first()
    const trigger = card.getByRole('button', { name: 'Open comments' })
    await trigger.click()
    const focused = page.getByRole('dialog', { name: 'Focused post', exact: true })
    const field = focused.getByPlaceholder('Add a comment')
    await expect(field).toBeFocused()
    await expect(field).toBeInViewport()
    await field.fill('A reply I am still writing')
    if (width >= 1100) {
      const body = focused.getByRole('region', { name: 'Post body' })
      const thread = focused.getByRole('region', { name: 'Comment thread' })
      const before = await field.boundingBox()
      await thread.evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
      await expect(thread.getByText(/^Comment 18:/)).toBeInViewport()
      expect(await body.evaluate((el) => el.scrollTop)).toBe(0)
      await body.evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
      await expect(body.getByText('End of the post.', { exact: true })).toBeInViewport()
      expect(await field.boundingBox()).toEqual(before)
      await expect(field).toBeInViewport()
    }
    await expect(field).toHaveValue('A reply I am still writing')
    await page.screenshot({ path: testInfo.outputPath('discussion.png') })
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
  })
}

test('pinned reply keeps mentions, emoji and attachments usable', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.route('**/api/**', (route) => route.fulfill({ json: { entries: [] } }))
  await page.goto('/iframe.html?id=heard-post-feed-focus--discussion&viewMode=story')
  await page.getByRole('button', { name: 'Open comments' }).first().click()
  const focused = page.getByRole('dialog', { name: 'Focused post', exact: true })
  const field = focused.getByPlaceholder('Add a comment')
  await field.fill('@sa')
  const sam = focused.getByRole('option', { name: /Sam/ })
  await expect(sam).toBeInViewport()
  await sam.click()
  await expect(field).toHaveValue('@sam ')
  await focused.getByRole('button', { name: 'Add emoji' }).click()
  await expect(focused.getByRole('dialog', { name: 'Emoji', exact: true })).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(focused).toBeVisible()
  await focused.getByTestId('comment-photo-input').setInputFiles({
    name: 'test.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    ),
  })
  await expect(focused.getByRole('button', { name: 'Remove photo 1' })).toBeInViewport()
  await expect(focused.getByRole('button', { name: 'Send comment', exact: true })).toBeInViewport()
  await focused.getByRole('button', { name: 'Remove photo 1' }).click()
  await expect(focused.getByTestId('comment-photos')).toHaveCount(0)
})

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`agent comment names stay inside the discussion at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-post-feed-focus--agent-comments&viewMode=story')
    await page.locator('.feed-open').first().press('Enter')
    const focused = page.getByRole('dialog', { name: 'Focused post', exact: true })
    const authors = focused.getByTestId('comment-author')
    await expect(authors.nth(0).locator('a')).toHaveText('Salem Silva')
    await expect(authors.nth(1).locator('a')).toHaveText('Nova Cane')
    await expect(authors.nth(2).locator('a')).toHaveText('AI agent')
    await expect(authors.nth(3).locator('a')).toContainText('A very long chosen display name')
    for (const author of await authors.all()) {
      expect(await author.locator('a').textContent()).not.toContain('@')
      expect(
        await author.evaluate(
          (el) =>
            el.getBoundingClientRect().right <=
            el.closest('[data-testid="comment-bubble"]')!.getBoundingClientRect().right,
        ),
      ).toBe(true)
    }
    await authors.first().scrollIntoViewIfNeeded()
    await page.screenshot({ path: testInfo.outputPath('agent-comments.png') })
    const send = focused.getByRole('button', { name: 'Send comment', exact: true })
    await expect(send).toHaveClass(/composer-submit/)
    await expect(send.locator('.composer-submit-arrow')).toHaveCount(1)
    await expect(send).toBeDisabled()
    await focused.getByPlaceholder('Add a comment').fill('A new reply')
    await expect(send).toBeEnabled()
    await expect(send).toHaveText('')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}
