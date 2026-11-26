import { test, expect } from '@playwright/test'
for (const width of [390, 820, 1180, 1440]) {
  test(`conversation selection stays wider than dividers at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(
      `/iframe.html?id=heard-messenger--${width < 768 ? 'phone-list' : 'desktop-panel-closed'}&viewMode=story`,
    )
    const selected = page.locator('.conversation-row[aria-current="page"]')
    await expect(selected).toBeVisible()
    await expect(selected).toHaveCSS('box-shadow', 'none')
    const bounds = (await selected.boundingBox())!
    const divider = (await selected.locator('..').boundingBox())!
    expect(bounds.x + bounds.width).toBeGreaterThan(divider.x + divider.width + 5)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await selected.focus()
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('.conversation-row').nth(1)).toBeFocused()
    await page.screenshot({ path: testInfo.outputPath('conversation-selection.png') })
  })
}
