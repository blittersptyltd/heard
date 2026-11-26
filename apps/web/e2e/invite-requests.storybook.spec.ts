import { expect, test } from '@playwright/test'

for (const width of [390, 1440]) {
  test(`invitation request and review stories at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(
      `/iframe.html?id=heard-invite-requests--request&viewMode=story&globals=theme:${width === 390 ? 'light' : 'dark'}`,
    )
    await page.getByRole('button', { name: 'Request invite' }).click()
    await expect(page.getByRole('alert')).toContainText('Enter your name')
    await page.screenshot({ path: `/tmp/invite-request-story-${width}.png` })
    await page.goto(
      `/iframe.html?id=heard-invite-requests--review&viewMode=story&globals=theme:dark`,
    )
    await expect(page.getByText('Email needs retry')).toBeVisible()
    const approve = page.getByRole('button', { name: 'Approve and send invite' })
    await approve.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByText('Invitation sent')).toBeVisible()
    await page.screenshot({ path: `/tmp/invite-review-story-${width}.png` })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2'
    })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}
