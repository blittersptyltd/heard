import { test, expect } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`post formatting, source and copy at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            ;(window as unknown as { copied: string }).copied = text
          },
        },
        configurable: true,
      }),
    )
    await page.goto(
      `/iframe.html?id=heard-herds-feed--markdown&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
    )
    let card = page.locator('article').first()
    await expect(card.getByRole('heading', { name: 'GPU upgrade' })).toBeVisible()
    if (width >= 1024) {
      await card.locator('.feed-open').focus()
      await page.keyboard.press('Enter')
      card = page.getByTestId('focused-post')
    }
    await expect(card.locator('strong')).toHaveText('More performance')
    await expect(card.getByRole('table')).toBeVisible()
    await expect(card.getByRole('link', { name: 'Read the notes' })).toHaveAttribute(
      'href',
      'https://example.com/notes',
    )
    await card.getByRole('button', { name: 'Copy post', exact: true }).click()
    const copied = await page.evaluate(() => (window as unknown as { copied: string }).copied)
    expect(copied).toContain('**More performance**')
    await card.getByRole('button', { name: 'Show Markdown', exact: true }).click()
    await expect(card.locator('.message-markdown-source')).toHaveText(copied)
    await card.getByRole('button', { name: 'Show formatted', exact: true }).press('Enter')
    await expect(card.getByRole('heading', { name: 'GPU upgrade' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `/tmp/heard-post-markdown-${width}.png`, fullPage: true })
    if (width === 1440) {
      await page.addStyleTag({ content: 'html {zoom:2;}' })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      )
    }
  })
}

test('editing an assistant photo post encrypts retained media and keeps the original thread target', async ({
  page,
}) => {
  await page.route('**/storybook/existing-photo', (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lfoAAAAASUVORK5CYII=',
        'base64',
      ),
    }),
  )
  let uploads = 0
  await page.route('**/storybook/post-upload', (route) => {
    uploads++
    return route.fulfill({ json: { content_uri: 'mxc://fixture.test/encrypted' } })
  })
  const sent: Record<string, any>[] = []
  await page.route('**/storybook/post-submit', (route) => {
    sent.push(route.request().postDataJSON())
    return route.fulfill({ json: { event_id: '$edit' } })
  })
  await page.goto('/iframe.html?id=heard-post-composer--edit-assistant-post&viewMode=story')
  const body = '# Updated post\n\n**Bold** and *italic*.\n\n- Original image retained'
  await page.getByRole('textbox', { name: 'Edit post text' }).fill(body)
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(page.getByText('Post changes saved.')).toBeVisible()
  expect(uploads).toBe(1)
  expect(sent).toHaveLength(1)
  expect(sent[0]?.content['m.relates_to']).toEqual({ rel_type: 'm.replace', event_id: '$existing' })
  expect(sent[0]?.content['m.new_content'].body).toBe(body)
  expect(sent[0]?.content['m.new_content'].images[0].file.url).toBe('mxc://fixture.test/encrypted')
  expect(sent[0]?.content['m.new_content'].images[0].url).toBeUndefined()
})
