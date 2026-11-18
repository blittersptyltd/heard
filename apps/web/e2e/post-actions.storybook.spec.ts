import { test, expect } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`compact profile and herd post actions at ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width, height: 1000 },
      hasTouch: width < 821,
    })
    const page = await context.newPage()
    for (const kind of ['profile', 'herd']) {
      await page.goto(
        `/iframe.html?id=heard-herds-feed--own-${kind}-post&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
      )
      if (width >= 1024) {
        await expect(
          page.locator('.feed-post').getByRole('group', { name: 'Post actions' }),
        ).toHaveCount(0)
        await page.locator('.feed-open').press('Enter')
        await expect(
          page.locator('.feed-post').getByRole('group', { name: 'Post actions' }),
        ).toHaveCount(0)
      }
      const card = page.getByTestId(width < 1024 ? 'inline-post' : 'focused-post')
      const actions = card.getByRole('group', { name: 'Post actions' })
      await expect(actions.getByRole('button')).toHaveCount(4)
      await expect(card.getByLabel('Post options')).toHaveCount(0)
      const buttons = actions.getByRole('button')
      for (const [index, name] of [
        'Show Markdown',
        'Copy post',
        'Edit post',
        'Delete post',
      ].entries()) {
        await expect(buttons.nth(index)).toHaveAccessibleName(name)
      }
      const boxes = await buttons.evaluateAll((elements) =>
        elements.map((el) => {
          const r = el.getBoundingClientRect()
          return { x: r.x, y: r.y, width: r.width, height: r.height }
        }),
      )
      for (let i = 1; i < boxes.length; i++) {
        expect(boxes[i]!.y).toBe(boxes[0]!.y)
        expect(boxes[i]!.x - boxes[i - 1]!.x - boxes[i - 1]!.width).toBeCloseTo(2)
      }
      if (width < 821) expect(boxes[0]!.width).toBeGreaterThanOrEqual(44)
      await actions.getByRole('button', { name: 'Show Markdown' }).press('Enter')
      await expect(card.locator('.message-markdown-source')).toBeVisible()
      await actions.getByRole('button', { name: 'Show formatted' }).click()
      await page.screenshot({
        path: `/tmp/heard-post-actions-${kind}-${width}.png`,
        fullPage: true,
      })
      await actions.getByRole('button', { name: 'Edit post', exact: true }).click()
      await expect(card.getByRole('textbox', { name: 'Edit post text' })).toHaveValue(/# My update/)
      await card.getByRole('button', { name: 'Cancel', exact: true }).click()
      page.once('dialog', (dialog) => dialog.dismiss())
      await actions.getByRole('button', { name: 'Delete post', exact: true }).click()
      await expect(card.getByRole('alert')).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      )
      if (width === 1440) {
        await page.addStyleTag({ content: 'html {zoom:2}' })
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        )
      }
    }
    await context.close()
  })
}

test('plain posts keep copy and owner controls without a Markdown toggle', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/iframe.html?id=heard-herds-feed--own-plain-post&viewMode=story')
  await expect(page.locator('.feed-post').getByRole('group', { name: 'Post actions' })).toHaveCount(
    0,
  )
  await page.locator('.feed-open').press('Enter')
  const actions = page.getByTestId('focused-post').getByRole('group', { name: 'Post actions' })
  await expect(actions.getByRole('button')).toHaveCount(3)
  await expect(actions.getByRole('button', { name: 'Show Markdown' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: 'Copy post' })).toBeVisible()
})
