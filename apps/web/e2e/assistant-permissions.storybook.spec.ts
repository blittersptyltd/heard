import { expect, test } from '@playwright/test'
for (const width of [320, 390, 820, 1180, 1440]) {
  test(`independent assistant grants at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(
      `/iframe.html?id=heard-assistant-permissions--default&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
    )
    const profile = page.getByLabel('Post on my profile as me')
    const herd = page.getByLabel('Gardening', { exact: true })
    const updates = page.getByLabel('Update my public profile details', { exact: false })
    await expect(profile).not.toBeChecked()
    await herd.check()
    await updates.check()
    await page.getByLabel('Any herd I can post in', { exact: true }).check()
    await expect(herd).not.toBeVisible()
    await page.getByLabel('Selected herds', { exact: true }).check()
    await expect(herd).toBeChecked()
    await expect(profile).not.toBeChecked()
    await expect(page.getByLabel('Private family herd', { exact: false })).toBeDisabled()
    await page.getByRole('button', { name: 'Save permissions' }).click()
    await expect(page.getByRole('status')).toHaveText('Permissions saved')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `/tmp/heard-assistant-permissions-${width}.png`, fullPage: true })
  })
}
test('saving and failure keep the draft intact', async ({ page }) => {
  await page.goto('/iframe.html?id=heard-assistant-permissions--saving&viewMode=story')
  await page.getByLabel('Gardening', { exact: true }).check()
  await page.getByRole('button', { name: 'Save permissions' }).click()
  await expect(page.getByRole('button', { name: 'Saving…' })).toBeDisabled()
  await expect(page.getByLabel('Gardening', { exact: true })).toBeChecked()
  await page.goto('/iframe.html?id=heard-assistant-permissions--error&viewMode=story')
  await page.getByLabel('Gardening', { exact: true }).check()
  await page.getByRole('button', { name: 'Save permissions' }).click()
  await expect(page.getByRole('alert')).toContainText('accept its latest rules')
  await expect(page.getByLabel('Gardening', { exact: true })).toBeChecked()
})
test('empty herds and keyboard navigation at zoom', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 1000 })
  await page.goto('/iframe.html?id=heard-assistant-permissions--empty&viewMode=story')
  await expect(page.getByText('Join a herd to choose it here.')).toBeVisible()
  await page.evaluate(() => {
    document.body.style.zoom = '2'
  })
  await page.getByLabel('Post on my profile as me').focus()
  await page.keyboard.press('Space')
  await expect(page.getByLabel('Post on my profile as me')).toBeChecked()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('any-herd grant remains independent and can be saved without selecting current herds', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 1000 })
  await page.goto('/iframe.html?id=heard-assistant-permissions--any-herd&viewMode=story')
  await expect(page.getByLabel('Any herd I can post in', { exact: true })).toBeChecked()
  await expect(page.getByLabel('Post on my profile as me')).not.toBeChecked()
  await expect(
    page.getByLabel('Update my public profile details', { exact: false }),
  ).not.toBeChecked()
  await page.getByRole('button', { name: 'Save permissions' }).click()
  await expect(page.getByRole('status')).toHaveText('Permissions saved')
  await page.screenshot({ path: '/tmp/heard-any-herd-390.png', fullPage: true })
})
