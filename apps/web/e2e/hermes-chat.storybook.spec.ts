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

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`a Hermes notification opens at the newest row of a shared snapshot at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 })
    await page.goto(
      '/iframe.html?id=heard-hermes-chat-integration--mirror-notification&viewMode=story&event=%24notification&globals=theme:dark',
    )
    const timeline = page.getByTestId('messages')
    const latest = timeline.getByText('Conversation update 70 from the longer chat history.')
    await expect(latest).toBeInViewport()
    await expect(timeline.locator('.chat-message-row:focus')).toHaveCount(0)
    await expect(timeline.locator('[data-event-id="$notification"]')).toHaveCount(60)
    await expect
      .poll(() => timeline.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
      .toBeLessThan(4)
    await page.screenshot({ path: `/tmp/heard-chat-newest-${width}.png` })
    if (width < 768) {
      // Playwright has no swipe gesture in mobile WebKit. Simulate the input and scroll.
      await timeline.evaluate((el) => {
        el.dispatchEvent(new Event('touchmove', { bubbles: true }))
        el.scrollTop -= 500
      })
    } else {
      await timeline.hover()
      await page.mouse.wheel(0, -500)
    }
    await expect(latest).not.toBeInViewport()
    await page.setViewportSize({ width, height: 660 })
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    await expect(latest).not.toBeInViewport()
  })
}

for (const width of [390, 1180]) {
  test(`ordinary message links follow the phone or desktop opening policy at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 })
    await page.goto(
      '/iframe.html?id=heard-hermes-chat-integration--ordinary-notification&viewMode=story&event=%24ordinary-4',
    )
    const timeline = page.getByTestId('messages')
    const latest = timeline.getByText('Conversation update 70 from the longer chat history.')
    if (width < 768) {
      await expect(latest).toBeInViewport()
      await expect(timeline.locator('.chat-message-row:focus')).toHaveCount(0)
    } else {
      await expect(timeline.locator('[data-event-id="$ordinary-4"]')).toBeFocused()
      await expect(latest).not.toBeInViewport()
    }
  })

  test(`an encrypted photo replaces the saving bubble once at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 })
    await page.goto(
      '/iframe.html?id=heard-hermes-chat-integration--photo-reply&viewMode=story&globals=theme:dark',
    )
    const timeline = page.getByTestId('messages')
    const live = page.getByTestId('hermes-live-reply')
    await expect(live).toContainText('Saving reply')
    await expect(live).toContainText('How does it look?')
    await expect(timeline).not.toContainText('/private/')
    await expect(timeline).not.toContainText('MEDIA:')
    await page.getByRole('button', { name: 'Save photo reply' }).click()
    await expect(timeline.getByRole('img', { name: 'Image 1' })).toBeInViewport()
    await expect(live).toHaveCount(0, { timeout: 3000 })
    await expect(timeline.getByText('Here is the revised version.', { exact: true })).toHaveCount(1)
    await expect(timeline.getByText('How does it look?', { exact: true })).toHaveCount(1)
    await expect(timeline).not.toContainText('Saving reply')
    await page.screenshot({ path: `/tmp/heard-chat-photo-${width}.png` })
    await page.getByRole('button', { name: 'Queue next message' }).click()
    await expect(timeline.getByText('Another one please')).toBeInViewport()
    await expect(live).toHaveCount(0)
    await expect(timeline.getByText('How does it look?', { exact: true })).toHaveCount(1)
    await expect(timeline.getByRole('img', { name: 'Image 1' })).toHaveCount(1)
  })
}

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`early photo and its saving caption share one row at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 })
    await page.goto(
      '/iframe.html?id=heard-hermes-chat-integration--photo-reply&viewMode=story&globals=theme:dark',
    )
    const timeline = page.getByTestId('messages')
    await expect(page.getByTestId('hermes-live-reply')).toContainText('Saving reply')
    await page.getByRole('button', { name: 'Deliver early photo' }).click()
    const image = timeline.getByRole('img', { name: 'Image 1' })
    const row = timeline
      .locator('.chat-message-row')
      .filter({ has: page.getByRole('img', { name: 'Image 1' }) })
    for (const stage of ['preview', 'saved']) {
      if (stage === 'saved') {
        await page.getByRole('button', { name: 'Save photo reply' }).click()
        await expect(row).not.toHaveAttribute('id', /preview-/)
      }
      await expect(image).toBeInViewport()
      await expect(row).toContainText('How does it look?')
      await expect(timeline.getByText('How does it look?', { exact: true })).toHaveCount(1)
      await expect(page.getByTestId('hermes-live-reply')).toHaveCount(0)
      await expect(timeline).not.toContainText(/Saving reply|MEDIA:|\/private\//)
      await page.screenshot({ path: `/tmp/heard-handoff-${stage}-${width}.png` })
    }
  })
}
