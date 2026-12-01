import { test, expect } from '@playwright/test'
for (const width of [320, 390, 820, 1180, 1440]) {
  test(`saves streamed replies and loads history at ${width}px`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(
      `/iframe.html?id=heard-hermes-chat-integration--conversation&viewMode=story&globals=theme:${width >= 820 ? 'dark' : 'light'}`,
    )
    await expect(page.getByText('Stored before this reply')).toBeVisible()
    await expect(page.getByTestId('hermes-live-reply')).toContainText('The complete saved reply')
    const streamingBubble = page
      .locator('.chat-message')
      .filter({ hasText: 'The complete saved reply' })
    const indicator = page.getByTestId('management-typing')
    await expect(indicator).toBeVisible()
    await expect(streamingBubble.getByTestId('management-typing')).toHaveCount(0)
    const bubbleBounds = await streamingBubble.boundingBox()
    const indicatorBounds = await indicator.boundingBox()
    expect(indicatorBounds!.y).toBeGreaterThanOrEqual(bubbleBounds!.y + bubbleBounds!.height)
    await page.screenshot({ path: `/tmp/heard-streaming-typing-${width}.png` })
    await page.getByRole('button', { name: 'Show typing' }).click()
    await expect(page.getByTestId('management-typing')).toContainText('Typing')
    await expect(page.getByText('Working…', { exact: true })).toHaveCount(0)
    await page.screenshot({ path: `/tmp/heard-hermes-typing-${width}.png` })
    await page.getByRole('button', { name: 'Finish streaming reply' }).click()
    await expect(
      page
        .getByTestId('messages')
        .getByRole('listitem')
        .filter({ hasText: 'Question from Desktop' }),
    ).toBeVisible()
    await expect(
      page.getByText('The complete saved reply stays here.', { exact: true }),
    ).toHaveCount(1)
    await expect(page.getByTestId('hermes-live-reply')).toHaveCount(0)
    await page.getByRole('button', { name: 'Load earlier messages' }).click()
    await expect(page.getByText('Earlier Desktop reply', { exact: true })).toBeVisible()
    await expect(
      page.getByText('The complete saved reply stays here.', { exact: true }),
    ).toHaveCount(1)
    await page
      .getByTestId('messages')
      .getByRole('button', { name: 'View original Heard history' })
      .click()
    await expect(page.getByText('Stored before this reply')).toBeVisible()
    await page.getByRole('button', { name: 'Return to Hermes Bot Chat' }).click()
    await expect(
      page
        .getByTestId('messages')
        .getByRole('listitem')
        .filter({ hasText: 'Question from Desktop' }),
    ).toBeVisible()
    expect(errors).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-hermes-chat-${width}.png` })
  })
}
test('makes a deferred update visible and keyboard accessible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/iframe.html?id=heard-hermes-chat-integration--update-ready&viewMode=story')
  await expect(page.getByRole('status')).toContainText('A Heard update is ready.')
  await page.getByRole('button', { name: 'Reload' }).focus()
  await expect(page.getByRole('button', { name: 'Reload' })).toBeFocused()
  await page.evaluate(() => {
    document.documentElement.style.zoom = '2'
  })
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: '/tmp/heard-update-ready.png' })
})

test('retains earlier Hermes messages on reopening and reloading a saved chat', async ({
  page,
}) => {
  await page.goto('/iframe.html?id=heard-hermes-chat-integration--saved-history&viewMode=story')
  const checkHistory = async () => {
    const messages = page.getByTestId('messages')
    await expect(messages.getByText('Earlier Desktop reply', { exact: true })).toBeVisible()
    await expect(
      messages.getByText('The complete saved reply stays here.', { exact: true }),
    ).toHaveCount(1)
    await expect(messages.getByText('Used terminal', { exact: true })).toHaveCount(0)
  }
  await checkHistory()
  await page.goto('/iframe.html?id=heard-hermes-chat-integration--update-ready&viewMode=story')
  await page.goBack()
  await checkHistory()
  await page.reload()
  await checkHistory()
})
