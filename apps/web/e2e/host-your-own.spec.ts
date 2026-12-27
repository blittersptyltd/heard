import { expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { __heardStarting: new Promise(() => {}) })
    localStorage.setItem(
      'heard.session',
      JSON.stringify({
        userId: '@member:heard.test',
        deviceId: 'fixture',
        accessToken: 'fixture',
        homeserverUrl: 'https://matrix.example.test',
      }),
    )
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          window.sessionStorage.setItem('test-copied', text)
        },
      },
    })
  })
})
for (const width of [320, 390, 820, 1180, 1440]) {
  test('Host your own settings at ' + width + 'px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.emulateMedia({
      colorScheme: width === 390 || width === 1440 ? 'dark' : 'light',
      reducedMotion: 'reduce',
    })
    await page.goto('/settings')
    const link = page
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('link', { name: 'Host your own' })
    await link.click()
    await expect(page).toHaveURL(/\/settings\/host-your-own$/)
    await expect(link).toHaveAttribute('aria-current', 'page')
    await expect(link).toBeInViewport()
    await expect(page.getByRole('heading', { name: 'Host your own', exact: true })).toBeVisible()
    const cloud = page.getByRole('radio', { name: 'Cloud' })
    await expect(cloud).toBeChecked()
    await expect(page.getByText('./heard install --cloud', { exact: true })).toBeVisible()
    await expect(page.getByText(/accounts with Supabase, Railway and Vercel/)).toBeVisible()
    if (width === 1440 || width === 390)
      await page.screenshot({
        path: testInfo.outputPath('hosting.png'),
        fullPage: true,
        scale: 'css',
      })
    await cloud.focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: 'VPS' })).toBeChecked()
    await expect(page.getByText('./heard install --vps', { exact: true })).toBeVisible()
    const copy = page.getByRole('button', { name: 'Copy command' })
    await copy.click()
    await expect(copy).toHaveText('Copied')
    expect(await page.evaluate(() => sessionStorage.getItem('test-copied'))).toBe(
      './heard install --vps',
    )
    await page.getByRole('radio', { name: 'Local' }).check()
    await expect(page.getByText('./heard install --local', { exact: true })).toBeVisible()
    await expect(page.getByText(/localhost:3000/)).toBeVisible()
    await expect(copy).toHaveText('Copy')
    await page.getByText('Get help from an AI agent').click()
    await page.getByRole('button', { name: 'Copy prompt' }).click()
    expect(await page.evaluate(() => sessionStorage.getItem('test-copied'))).toContain(
      './heard install --local',
    )
    await page.getByText('Get help from an AI agent').click()
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
    await copy.click()
    await expect(page.getByText(/copy it manually/)).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width === 320 || width === 820)
      await page.screenshot({
        path: testInfo.outputPath('local.png'),
        fullPage: true,
        scale: 'css',
      })
    if (width === 1440) {
      await page.evaluate(() => {
        document.documentElement.style.zoom = '200%'
      })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
    }
  })
}
test('the universal installer matches the tested release', async ({ page, request }) => {
  await page.goto('/settings/host-your-own')
  const url = await page.getByRole('link', { name: 'Download installer' }).getAttribute('href')
  expect(url).toMatch(/^\/downloads\/heard-server-universal-/)
  const file = await request.get(url!)
  expect(file.ok()).toBe(true)
  expect(
    createHash('sha256')
      .update(await file.body())
      .digest('hex'),
  ).toBe('2fd15610e8af7503b64a36955586762c6dfab36fb04b2bf8ecafd08e2cae46af')
})
