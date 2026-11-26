import { test, expect } from '@playwright/test'

for (const width of [390, 820, 1180, 1440]) {
  test(`focused reading at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-post-reading-view--article&viewMode=story')
    await page.getByTestId('post-reading-text').locator('p').first().click()
    const reader = page.getByRole('dialog', { name: 'Reading view', exact: true })
    await expect(reader).toBeVisible()
    await expect(reader.getByRole('heading', { name: 'A quieter place to read' })).toBeVisible()
    await reader.getByRole('button', { name: 'Show Markdown', exact: true }).click()
    await expect(reader.locator('.message-markdown-source')).toContainText('# A quieter place')
    await reader.getByRole('button', { name: 'Show formatted', exact: true }).click()
    const content = reader.getByRole('region', { name: 'Post content' })
    await content.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await expect(reader.getByText('The final paragraph.', { exact: true })).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(reader).toHaveCount(0)
    await page.getByRole('button', { name: 'Open reading view' }).press('Enter')
    await expect(reader).toBeVisible()
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab')
      expect(await reader.evaluate((el) => el.contains(document.activeElement))).toBe(true)
    }
    if (width >= 640) await page.mouse.click(4, 4)
    else await reader.getByRole('button', { name: 'Close reading view' }).click()
    await expect(reader).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Open reading view' })).toBeFocused()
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
  const reader = page.getByRole('dialog', { name: 'Reading view', exact: true })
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
  await expect(page.getByRole('dialog', { name: 'Reading view', exact: true })).toHaveCount(0)
})
