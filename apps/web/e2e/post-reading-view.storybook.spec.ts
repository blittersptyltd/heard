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
    const content = reader.getByRole('region', {
      name: width >= 1100 ? 'Post body' : 'Post content',
    })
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
    const fitted = (await photo.getByRole('img').boundingBox())!
    await photo.getByRole('button', { name: 'Zoom in', exact: true }).click()
    await expect(photo.getByTestId('photo-zoom-image')).toHaveAttribute('data-scale', '1.25')
    expect((await photo.getByRole('img').boundingBox())!.width).toBeCloseTo(fitted.width * 1.25, 0)
    await photo.getByRole('button', { name: 'Next photo' }).click()
    await expect(photo.getByTestId('photo-viewer-count')).toHaveText('2 / 2')
    await expect(photo.getByTestId('photo-zoom-image')).toHaveAttribute('data-scale', '1')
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
    await expect(focused.getByText(/^Comment 1:/)).toBeVisible()
    await expect(
      focused.getByRole('button', { name: 'React ❤️', exact: true }).first(),
    ).toBeVisible()
    await expect(focused.getByPlaceholder('Add a comment')).toHaveValue('An unfinished reply')
    await expect(focused.getByRole('button', { name: 'Send comment', exact: true })).toBeEnabled()
    await focused.getByPlaceholder('Add a comment').fill('Continue the same reply in focus')
    await page.screenshot({ path: test.info().outputPath('focused-post.png') })
    await page.keyboard.press('Escape')
    await expect(focused).toHaveCount(0)
    await expect(draft).toHaveValue('Continue the same reply in focus')
    await expect(page.getByTestId('comment-form')).toHaveCount(1)
  })
}

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`author and all post controls share a pinned header at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-post-reading-view--own-post&viewMode=story')
    await page.getByRole('button', { name: 'Focus post' }).click()
    const reader = page.getByRole('dialog', { name: 'Focused post', exact: true })
    const header = reader.locator('.post-reader-header')
    await expect(reader.getByText('Focused post', { exact: true })).toHaveCount(0)
    await expect(header.locator('.post-reader-author')).toContainText('Alex')
    const close = header.getByRole('button', { name: 'Close focused post' })
    const remove = header.getByRole('button', { name: 'Delete post' })
    await expect(close).toHaveText('')
    await expect(
      header.getByRole('button', { name: 'Show Markdown', exact: true }),
    ).toBeInViewport()
    await expect(header.getByRole('button', { name: 'Copy post', exact: true })).toBeInViewport()
    await expect(header.getByRole('button', { name: 'Edit post' })).toBeInViewport()
    const cross = (await close.boundingBox())!,
      trash = (await remove.boundingBox())!
    expect(cross.x).toBeGreaterThan(trash.x)
    expect(Math.abs(cross.y - trash.y)).toBeLessThan(1)
    expect(cross.width).toBeGreaterThanOrEqual(44)
    if (width >= 390) {
      const author = (await header.locator('.post-reader-author').boundingBox())!
      expect(Math.abs(author.y + author.height / 2 - (cross.y + cross.height / 2))).toBeLessThan(1)
    }
    const before = await header.boundingBox()
    await reader
      .getByRole('region', { name: width >= 1100 ? 'Post body' : 'Post content' })
      .evaluate((el) => {
        el.scrollTop = el.scrollHeight
      })
    expect(await header.boundingBox()).toEqual(before)
    await expect(close).toBeInViewport()
    await page.screenshot({ path: testInfo.outputPath('post-header.png') })
    // The moved controls still operate on this post, without closing its discussion.
    page.once('dialog', (dialog) => dialog.dismiss())
    await remove.click()
    await expect(reader).toBeVisible()
    await header.getByRole('button', { name: 'Edit post' }).click()
    await expect(close).toBeInViewport()
    await reader.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(header.getByRole('button', { name: 'Edit post' })).toBeVisible()
    await close.click()
    await expect(reader).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}
