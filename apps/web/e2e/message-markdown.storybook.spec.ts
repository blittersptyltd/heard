import { test, expect } from '@playwright/test'
for (const width of [320, 390, 820, 1180, 1440]) {
  test(`formats agent replies with source and copy options at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            ;(window as unknown as { copied: string }).copied = text
          },
        },
      })
    })
    const images: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('images.example.test')) images.push(request.url())
    })
    await page.goto(
      `/iframe.html?id=heard-message-markdown--agent-reply&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
    )
    await expect(page.getByRole('heading', { name: 'Project update' })).toBeVisible()
    await expect(page.locator('.message-markdown strong').first()).toHaveText('Ready for review.')
    await expect(page.getByRole('table')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Reference photo' })).toBeVisible()
    await expect(page.locator('.message-rich-text img')).toHaveCount(0)
    expect(images).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    const code = page.getByLabel('Code block')
    await code.focus()
    await code.press('ArrowRight')
    await expect.poll(() => code.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
    await code.evaluate((element) => {
      element.scrollLeft = 0
    })
    await page.screenshot({ path: `/tmp/heard-markdown-${width}.png`, fullPage: true })
    await page.getByRole('button', { name: 'Copy Markdown', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('Copied')
    const copied = await page.evaluate(() => (window as unknown as { copied: string }).copied)
    expect(copied).toContain('### Project update')
    expect(copied).toContain('**Ready for review.**')
    await page.getByRole('button', { name: 'Show Markdown', exact: true }).click()
    await expect(page.locator('.message-markdown-source')).toHaveText(copied)
    await expect(page.getByRole('heading', { name: 'Project update' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Show formatted', exact: true }).press('Enter')
    await expect(page.getByRole('heading', { name: 'Project update' })).toBeVisible()
    if (width === 1440) {
      await page.addStyleTag({ content: 'html { zoom: 2; }' })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      )
    }
  })
}
test('clipboard failure exposes selectable source without discarding the reply', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error('Denied')
        },
      },
    })
  })
  await page.goto('/iframe.html?id=heard-message-markdown--untrusted-content&viewMode=story')
  await expect(page.locator('.message-markdown')).toContainText('Safe text')
  await expect(page.locator('.message-markdown a[href^="javascript:"]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Copy Markdown' }).click()
  await expect(page.getByRole('status')).toContainText('Select the Markdown above')
  await expect(page.locator('.message-markdown-source')).toContainText('**Safe text**')
})
