import { test, expect } from '@playwright/test'
const url = (name: string) =>
  `/iframe.html?id=heard-linked-agent-identities--${name}&viewMode=story`
for (const width of [320, 390, 820, 1180, 1440]) {
  test(`link and unlink keep separate destinations at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(url('link') + `&globals=theme:${width === 1440 ? 'dark' : 'light'}`)
    await page.getByText('Add public persona', { exact: true }).click()
    await page.getByLabel('Existing managed persona').selectOption('@ai.nova:heard.test')
    await page.getByRole('button', { name: 'Link persona', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Nova Cane', exact: true })).toHaveCount(1)
    await expect(page.getByRole('heading', { name: 'Nova Cane public identity' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Direct Chat', exact: true })).toHaveAttribute(
      'href',
      '/messages/%21direct%3Aheard.test',
    )
    await page.getByRole('button', { name: 'Social Chat', exact: true }).click()
    await expect(page.getByText('Social Chat opened; Direct Chat history unchanged')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Public profile', exact: true })).toHaveAttribute(
      'href',
      '/u/ai.nova',
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `/tmp/heard-linked-agents-${width}.png`, fullPage: true })
    await page.getByText('Identity link', { exact: true }).click()
    await page.getByRole('button', { name: 'Unlink persona', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Nova Cane public identity' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Direct Chat', exact: true })).toBeVisible()
  })
}
test('a failed save retains the separate entries and provides recovery', async ({ page }) => {
  await page.goto(url('failure'))
  await page.getByText('Add public persona', { exact: true }).click()
  await page.getByLabel('Existing managed persona').selectOption('@ai.nova:heard.test')
  await page.getByRole('button', { name: 'Link persona', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveText('Could not save the link. Try again.')
  await expect(page.getByRole('heading', { name: 'Nova Cane public identity' })).toBeVisible()
  await expect(page.getByLabel('Existing managed persona')).toHaveValue('@ai.nova:heard.test')
  await page.goto(url('unavailable'))
  await expect(page.getByRole('button', { name: 'Social Chat', exact: true })).toBeDisabled()
  await expect(page.getByRole('link', { name: 'Direct Chat', exact: true })).toBeVisible()
})
test('setup prompt, keyboard and 200 percent zoom remain usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 1000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(url('link'))
  await page.evaluate(() => {
    document.body.style.zoom = '2'
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => {} },
    })
  })
  await page.getByText('Add public persona', { exact: true }).focus()
  await page.keyboard.press('Enter')
  await page.getByText('Set up a public persona in your harness', { exact: true }).click()
  await expect(page.getByRole('textbox')).toContainText('Do not re-pair')
  await page.getByRole('button', { name: 'Copy setup prompt' }).click()
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({ path: '/tmp/heard-linked-agents-zoom.png', fullPage: true })
})
test('online indicator aligns with the name, above the Direct Chat label', async ({ page }) => {
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 700 })
    await page.goto(url('heading') + `&globals=theme:${width === 1440 ? 'dark' : 'light'}`)
    const line = page.getByTestId('dm-name-line')
    const status = line.getByRole('status')
    await expect(status).toHaveText('Online')
    await expect(page.getByTestId('agent-role')).toHaveText('AI Agent · Direct Chat')
    const nameBox = (await line.getByText('Nova Cane', { exact: true }).boundingBox())!
    const statusBox = (await status.boundingBox())!
    expect(
      Math.abs(nameBox.y + nameBox.height / 2 - statusBox.y - statusBox.height / 2),
    ).toBeLessThan(2)
    expect(statusBox.x - nameBox.x - nameBox.width).toBeLessThan(20)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `/tmp/heard-name-status-${width}.png` })
  }
})
