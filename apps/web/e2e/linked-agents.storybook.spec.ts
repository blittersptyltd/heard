import { test, expect } from '@playwright/test'
const url = (name: string) =>
  `/iframe.html?id=heard-linked-agent-identities--${name}&viewMode=story`
for (const width of [320, 390, 820, 1180, 1440]) {
  test(`separate agent list, setup and chats at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(url('list') + `&globals=theme:${width === 1440 ? 'dark' : 'light'}`)
    const connect = page.getByRole('button', { name: 'Connect an agent' })
    await expect(connect).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Nova Cane', exact: true })).toHaveCount(2)
    await expect(page.getByText('1. What would you like to do?')).toHaveCount(0)
    const table = page.getByRole('table', { name: 'Connected agents' })
    await expect(table.getByRole('rowheader')).toHaveCount(2)
    await expect(table.locator('details, select, textarea')).toHaveCount(0)
    await expect(table.getByRole('status').first().locator('span')).toHaveClass(/bg-white/)
    await expect(table.getByRole('status').last().locator('span')).toHaveClass(/bg-emerald-500/)
    const search = page.getByRole('searchbox', { name: 'Search agents' })
    await search.fill('@ai.nova')
    await expect(table.getByRole('rowheader')).toHaveCount(1)
    await expect(table.getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/settings/agents/%40ai.nova%3Aheard.test',
    )
    await search.fill('')
    await expect(page.getByRole('link', { name: 'Direct Chat', exact: true })).toHaveAttribute(
      'href',
      '/messages/%21direct%3Aheard.test',
    )
    await expect(page.getByRole('link', { name: 'View profile' })).toHaveAttribute(
      'href',
      '/u/ai.nova',
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `/tmp/heard-agents-separate-${width}.png`, fullPage: true })
    await connect.click()
    const dialog = page.getByRole('dialog', { name: 'Connect an agent' })
    await expect(dialog.getByText('1. What would you like to do?')).toBeVisible()
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(connect).toBeFocused()
    await page.goto(url('chats'))
    const light = page.getByRole('img', { name: 'Direct management chat', exact: true })
    await expect(light).toHaveCSS('border-width', '0px')
    await expect(light).toHaveCSS('box-shadow', 'none')
    await expect(light).toBeVisible()
    await expect(page.getByRole('img', { name: 'Online', exact: true })).toBeVisible()
    await expect(page.getByTestId('conversation-agent-role')).toHaveText([
      'AI Agent · Direct Chat',
      'AI Persona · Social Chat',
    ])
    await expect(page.getByRole('link').filter({ hasText: 'Direct Chat' })).toHaveAttribute(
      'href',
      '/messages/%21direct%3Aheard.test',
    )
    await expect(page.getByRole('link').filter({ hasText: 'Social Chat' })).toHaveAttribute(
      'href',
      '/messages/%21social%3Aheard.test',
    )
    await page.screenshot({ path: `/tmp/heard-separate-chats-${width}.png`, fullPage: true })
  })
}
test('copy failure is recoverable, keyboard and zoom remain usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 1000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(url('public-persona-setup'))
  await page.evaluate(() => {
    document.body.style.zoom = '2'
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error('Denied')
        },
      },
    })
  })
  await page.getByText('Add a public persona', { exact: true }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Copy setup prompt' }).click()
  await expect(page.getByRole('alert')).toContainText('Select and copy the setup prompt below')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => {} },
    })
  })
  await page.getByRole('button', { name: 'Copy setup prompt' }).click()
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({ path: '/tmp/heard-agents-separate-zoom.png', fullPage: true })
})
test('online indicator aligns with the name, above the Direct Chat label', async ({ page }) => {
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 700 })
    await page.goto(url('heading') + `&globals=theme:${width === 1440 ? 'dark' : 'light'}`)
    await expect(page.locator('.agent-avatar-light')).toHaveCount(0)
    const line = page.getByTestId('dm-name-line')
    const status = line.getByRole('status')
    await expect(status).toHaveText('Online')
    await expect(status.locator('span')).toHaveClass(/bg-white/)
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
    await page.goto(url('social-heading') + `&globals=theme:${width === 1440 ? 'dark' : 'light'}`)
    await expect(line.getByRole('status')).toHaveText('Online')
    await expect(line.getByRole('status').locator('span')).toHaveClass(/bg-emerald-500/)
    await expect(page.getByTestId('agent-role')).toHaveText('AI Persona · Social Chat')
    await expect(page.getByRole('button', { name: 'About AI replies' })).toHaveCount(0)
    await page.screenshot({ path: `/tmp/heard-social-header-${width}.png` })
  }
})
