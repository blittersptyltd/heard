import { expect, test } from '@playwright/test'

test('the first tap opens one editor while the account is still loading', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.install({ time: new Date('2026-01-01T10:00:00') })
  await page.clock.pauseAt(new Date('2026-01-01T10:00:01'))
  let sends = 0
  await page.route('**/storybook/post-submit', (route) => {
    sends++
    return route.fulfill({ json: { event_id: '$new' } })
  })
  await page.goto('/iframe.html?id=heard-post-composer--from-home&viewMode=story', {
    waitUntil: 'domcontentloaded',
  })
  const trigger = page.getByRole('button', { name: 'Post as Alex' })
  const dialog = page.getByRole('dialog', { name: 'Create a post' })
  await trigger.click()
  await expect(dialog.getByRole('status')).toHaveText('Opening post editor…')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expect(dialog).not.toBeVisible()
  await trigger.press('Enter')
  await expect(dialog.getByRole('status')).toBeVisible()
  await page.clock.fastForward(5000)
  await dialog.getByLabel('Share something').fill('Hello from the home feed')
  await dialog.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(sends).toBe(1)
  await trigger.click()
  await expect(dialog.getByLabel('Share something')).toHaveValue('')
})
