import { test, expect } from '@playwright/test'

for (const width of [390, 820, 1180, 1440]) {
  test(`post and photo focus rings follow keyboard navigation at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-post-reading-view--with-media&viewMode=story')
    await page.getByRole('button', { name: 'Focus post' }).click()
    const post = page.getByRole('dialog', { name: 'Focused post', exact: true })
    const close = post.getByRole('button', { name: 'Close focused post' })
    await expect(close).toBeFocused()
    await expect(close).toHaveCSS('outline-style', 'none')
    const body = post.getByRole('region', { name: 'Post body', exact: true })
    await body.focus()
    await expect(body).toHaveCSS('outline-style', 'none')
    // Explicit keyboard navigation must still have a visible focus indicator.
    await close.focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(close).toBeFocused()
    await expect(close).not.toHaveCSS('outline-style', 'none')
    await body.dispatchEvent('pointerdown', { pointerType: 'touch' })
    await body.focus()
    await expect(body).toHaveCSS('outline-style', 'none')
    await page.screenshot({ path: testInfo.outputPath('post-touch-focus.png') })
    const enlarge = post.getByRole('button', { name: 'Enlarge photo 1', exact: true })
    await enlarge.click()
    const photo = page.getByRole('dialog', { name: 'Full-size photo', exact: true })
    const photoClose = photo.getByRole('button', { name: 'Close photo', exact: true })
    await expect(photoClose).toBeFocused()
    await expect(photoClose).toHaveCSS('outline-style', 'none')
    await photoClose.click()
    await expect(photo).toHaveCount(0)
    await expect(enlarge).toBeFocused()
    await expect(enlarge).toHaveCSS('outline-style', 'none')
    await close.click()
    await expect(post).toHaveCount(0)
  })
}
