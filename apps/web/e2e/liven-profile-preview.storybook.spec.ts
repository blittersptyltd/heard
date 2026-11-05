import { test, expect } from '@playwright/test'
for (const width of [390, 820, 1180, 1440]) {
  test(`crop controls at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/iframe.html?id=heard-liven-profile-preview--ready&viewMode=story')
    const zoom = page.getByRole('slider', { name: 'Zoom', exact: true })
    await expect(zoom).toBeEnabled()
    await zoom.focus()
    await page.keyboard.press('ArrowRight')
    await expect(zoom).toHaveValue('1.01')
    await page.getByRole('button', { name: 'Reset crop' }).click()
    await expect(zoom).toHaveValue('1')
    const preview = page.getByRole('img', { name: 'Circular avatar crop preview' })
    const box = await preview.boundingBox()
    if (!box) throw new Error('Missing preview')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 30)
    await page.mouse.up()
    expect(
      Number(await page.getByRole('slider', { name: 'Vertical position' }).inputValue()),
    ).toBeGreaterThan(0.5)
    await expect(page.getByRole('button', { name: 'Apply profile' })).toBeEnabled()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-liven-preview-${width}.png`, fullPage: true })
  })
}
test('preview-only and failed states do not permit applying', async ({ page }) => {
  await page.goto('/iframe.html?id=heard-liven-profile-preview--preview-only&viewMode=story')
  await expect(page.getByText('Preview only. Your Heard profile has not changed.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Apply profile' })).toHaveCount(0)
  await page.goto('/iframe.html?id=heard-liven-profile-preview--failed&viewMode=story')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Apply profile' })).toBeDisabled()
})
