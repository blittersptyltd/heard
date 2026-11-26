import { expect, test } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`photo zoom, pan and navigation at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(
      `/iframe.html?id=heard-post-photos--zoom&viewMode=story&globals=theme:${width >= 1180 ? 'dark' : 'light'}`,
    )
    const open = page.getByRole('button', { name: 'Enlarge photo' })
    await open.click()
    const dialog = page.getByRole('dialog', { name: 'Full-size photo' })
    const image = page.getByTestId('photo-zoom-image')
    await expect(image).toHaveAttribute('data-scale', '1')
    await expect(dialog.getByRole('button', { name: 'Zoom out' })).toBeDisabled()
    const stage = page.locator('.photo-viewer-stage')
    const box = (await stage.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, -300)
    await expect.poll(async () => Number(await image.getAttribute('data-scale'))).toBeGreaterThan(1)
    await dialog.getByRole('button', { name: 'Zoom in', exact: true }).click()
    await dialog.getByRole('button', { name: 'Zoom in', exact: true }).click()
    const before = await image.getAttribute('style')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 - 70, box.y + box.height / 2 - 90, { steps: 5 })
    await page.mouse.up()
    await expect(image).not.toHaveAttribute('style', before!)
    await expect(page.getByTestId('photo-viewer-count')).toHaveText('1 / 2')
    await page.screenshot({ path: testInfo.outputPath(`zoom-${width}.png`) })
    await dialog.getByRole('button', { name: 'Reset zoom' }).click()
    await expect(image).toHaveAttribute('data-scale', '1')
    await page.keyboard.press('+')
    await expect(image).toHaveAttribute('data-scale', '1.25')
    await page.keyboard.press('-')
    await expect(image).toHaveAttribute('data-scale', '1')
    await page.keyboard.press('+')
    await dialog.getByRole('button', { name: 'Next photo' }).click()
    await expect(image).toHaveAttribute('data-scale', '1')
    await expect(page.getByTestId('photo-viewer-count')).toHaveText('2 / 2')
    // At fit, horizontal swipes still navigate; zoomed drags above did not.
    await image.dispatchEvent('pointerdown', {
      pointerId: 1,
      isPrimary: true,
      button: 0,
      clientX: 100,
      clientY: 200,
    })
    await image.dispatchEvent('pointerup', {
      pointerId: 1,
      isPrimary: true,
      button: 0,
      clientX: 180,
      clientY: 200,
    })
    await expect(page.getByTestId('photo-viewer-count')).toHaveText('1 / 2')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(open).toBeFocused()
  })
}

test('controls fit at 200% text size with reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/iframe.html?id=heard-post-photos--zoom&viewMode=story')
  await page.addStyleTag({ content: 'html { font-size: 200% }' })
  await page.getByRole('button', { name: 'Enlarge photo' }).click()
  const controls = page.getByRole('group', { name: 'Image zoom controls' })
  const box = (await controls.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(320)
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await expect(page.getByTestId('photo-zoom-image')).toHaveAttribute('data-scale', '1.25')
  await page.keyboard.press('0')
  await expect(page.getByTestId('photo-zoom-image')).toHaveAttribute('data-scale', '1')
})
