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
    const agent = page.locator('[data-sender="them"]')
    const copyButton = agent.getByRole('button', { name: 'Copy message', exact: true })
    const toggle = agent.getByRole('button', { name: 'Show Markdown', exact: true })
    await expect(copyButton).toHaveText('')
    await expect(toggle).toHaveText('')
    const timeBox = (await agent.getByTestId('message-time').boundingBox())!
    const copyBox = (await copyButton.boundingBox())!
    const toggleBox = (await toggle.boundingBox())!
    expect(Math.abs(copyBox.y + copyBox.height / 2 - timeBox.y - timeBox.height / 2)).toBeLessThan(
      2,
    )
    expect(toggleBox.x).toBeLessThan(copyBox.x)
    expect(copyBox.x).toBeLessThan(timeBox.x)
    await copyButton.click()
    await expect(agent.getByRole('status')).toHaveText('Copied')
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
  const agent = page.locator('[data-sender="them"]')
  await agent.getByRole('button', { name: 'Copy message' }).click()
  await expect(agent.getByRole('status')).toContainText('Select the message text')
  await expect(page.locator('.message-markdown-source')).toContainText('**Safe text**')
})

test('copy icons work on both incoming and outgoing plain messages', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          ;(window as unknown as { copied: string }).copied = text
        },
      },
    })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/iframe.html?id=heard-message-markdown--plain-messages&viewMode=story')
  await expect(page.getByRole('button', { name: 'Show Markdown' })).toHaveCount(0)
  for (const [sender, text] of [
    ['them', 'See you at 6!'],
    ['me', 'OK'],
  ]) {
    const message = page.locator(`[data-sender="${sender}"]`)
    await message.getByRole('button', { name: 'Copy message' }).press('Enter')
    await expect(message.getByRole('status')).toHaveText('Copied')
    expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(text)
  }
  await expect(page.getByTestId('dm-message-status')).toHaveText('Read')
  await page.screenshot({ path: '/tmp/heard-message-copy-plain.png' })
})

test('touchscreens keep 44px targets for compact footer icons', async ({ browser }) => {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  })
  const page = await context.newPage()
  await page.goto(
    'http://127.0.0.1:' +
      (process.env.HEARD_STORYBOOK_PORT ?? '6007') +
      '/iframe.html?id=heard-message-markdown--agent-reply&viewMode=story',
  )
  const agent = page.locator('[data-sender="them"]')
  const toggle = agent.getByRole('button', { name: 'Show Markdown' })
  await expect(toggle).toHaveCSS('width', '44px')
  await expect(toggle).toHaveCSS('height', '44px')
  await toggle.tap()
  await expect(page.locator('.message-markdown-source')).toBeVisible()
  await agent.getByRole('button', { name: 'Show formatted' }).tap()
  await page.screenshot({ path: '/tmp/heard-message-icons-touch.png', fullPage: true })
  await context.close()
})
