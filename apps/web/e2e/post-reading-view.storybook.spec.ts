import { test, expect } from '@playwright/test'

for (const width of [390, 820, 1180, 1440]) {
  test(`focused reading at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-post-reading-view--article&viewMode=story')
    await page.getByTestId('post-reading-text').locator('p').first().click()
    const reader = page.getByRole('dialog', { name: 'Focused post', exact: true })
    await expect(reader).toBeVisible()
    await expect(reader.getByRole('heading', { name: 'A quieter place to read' })).toBeVisible()
    await reader.getByRole('button', { name: 'Show Markdown', exact: true }).click()
    await expect(reader.locator('.message-markdown-source')).toContainText('# A quieter place')
    await reader.getByRole('button', { name: 'Show formatted', exact: true }).click()
    const content = reader.getByRole('region', { name: 'Post content' })
    await content.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await reader.getByText('The final paragraph.', { exact: true }).scrollIntoViewIfNeeded()
    await expect(reader.getByText('The final paragraph.', { exact: true })).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(reader).toHaveCount(0)
    await page.getByRole('button', { name: 'Focus post' }).press('Enter')
    await expect(reader).toBeVisible()
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab')
      expect(await reader.evaluate((el) => el.contains(document.activeElement))).toBe(true)
    }
    if (width >= 640) await page.mouse.click(4, 4)
    else await reader.getByRole('button', { name: 'Close focused post' }).click()
    await expect(reader).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Focus post' })).toBeFocused()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('closing reading view preserves the selected post and scroll positions', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/iframe.html?id=heard-post-preview-position--long-post&viewMode=story')
  await page.locator('.feed-open').first().press('Enter')
  const preview = page.getByRole('dialog', { name: 'Post details', exact: true })
  await preview.evaluate((el) => {
    el.scrollTop = 180
  })
  const before = await preview.evaluate((el) => ({ preview: el.scrollTop, page: window.scrollY }))
  await preview.getByTestId('post-reading-text').locator('p').nth(6).click()
  const reader = page.getByRole('dialog', { name: 'Focused post', exact: true })
  await expect(reader).toBeVisible()
  await reader.getByRole('region', { name: 'Post content' }).evaluate((el) => {
    el.scrollTop = 800
  })
  await page.keyboard.press('Escape')
  await expect(reader).toHaveCount(0)
  await expect(preview).toBeVisible()
  expect(await preview.evaluate((el) => ({ preview: el.scrollTop, page: window.scrollY }))).toEqual(
    before,
  )
})

test('selecting text does not open the reader', async ({ page }) => {
  await page.goto('/iframe.html?id=heard-post-reading-view--article&viewMode=story')
  await page
    .getByTestId('post-reading-text')
    .locator('p')
    .first()
    .evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      window.getSelection()?.removeAllRanges()
      window.getSelection()?.addRange(range)
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
  await expect(page.getByRole('dialog', { name: 'Focused post', exact: true })).toHaveCount(0)
})

for (const width of [390, 820, 1180, 1440]) {
  test(`reading view includes usable media at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-post-reading-view--with-media&viewMode=story')
    await page.getByRole('button', { name: 'Focus post' }).click()
    const reader = page.getByRole('dialog', { name: 'Focused post', exact: true })
    await expect(reader.getByTestId('post-images')).toBeVisible()
    await reader.getByRole('button', { name: 'Enlarge photo 1', exact: true }).click()
    const photo = page.getByRole('dialog', { name: 'Full-size photo', exact: true })
    await expect(photo.getByRole('img')).toBeVisible()
    await photo.getByRole('button', { name: 'Next photo' }).click()
    await expect(photo.getByTestId('photo-viewer-count')).toHaveText('2 / 2')
    await page.keyboard.press('Escape')
    await expect(photo).toHaveCount(0)
    await expect(reader).toBeVisible()
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden')
    await reader.getByRole('button', { name: 'Play video', exact: true }).click()
    await expect(reader.getByLabel('Video player')).toBeVisible()
    await expect
      .poll(() => reader.locator('video').evaluate((el) => (el as HTMLVideoElement).readyState))
      .toBeGreaterThanOrEqual(2)
    const preview = reader.getByTestId('link-preview')
    await preview.scrollIntoViewIfNeeded()
    await expect(preview).toContainText('Planning a weekend outdoors')
    await expect(preview.locator('img')).toBeVisible()
    await expect(preview).toHaveAttribute('href', 'https://example.com/reference')
    await expect(preview).toHaveAttribute('target', '_blank')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(reader).toHaveCount(0)
  })
}

test('media-only posts can open the reading view', async ({ page }) => {
  await page.goto('/iframe.html?id=heard-post-reading-view--media-only&viewMode=story')
  await page.getByRole('button', { name: 'Focus post' }).click()
  await expect(
    page.getByRole('dialog', { name: 'Focused post', exact: true }).getByTestId('post-images'),
  ).toBeVisible()
})

for (const width of [390, 1440]) {
  test(`whole post focus keeps comments and the same reply draft at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-post-reading-view--plain-text&viewMode=story')
    const draft = page.getByPlaceholder('Add a comment')
    await draft.fill('An unfinished reply')
    await page.getByRole('button', { name: 'Focus post' }).click()
    const focused = page.getByRole('dialog', { name: 'Focused post', exact: true })
    await expect(focused.getByText('Thanks for sharing the details.')).toBeVisible()
    await expect(
      focused.getByRole('button', { name: 'React ❤️', exact: true }).first(),
    ).toBeVisible()
    await expect(focused.getByPlaceholder('Add a comment')).toHaveValue('An unfinished reply')
    await expect(focused.getByRole('button', { name: 'Reply', exact: true })).toBeEnabled()
    await focused.getByPlaceholder('Add a comment').fill('Continue the same reply in focus')
    await page.screenshot({ path: test.info().outputPath('focused-post.png') })
    await page.keyboard.press('Escape')
    await expect(focused).toHaveCount(0)
    await expect(draft).toHaveValue('Continue the same reply in focus')
    await expect(page.getByTestId('comment-form')).toHaveCount(1)
  })
}
