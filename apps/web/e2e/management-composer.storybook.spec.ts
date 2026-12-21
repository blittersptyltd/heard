import { test, expect } from '@playwright/test'
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAb0lEQVR4nO3QMQ0AIAwAsHlBCQ9KkD0HiBgyliU9aqCxblant0+rECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAuYHfLNQmjuCeRAQAAAAAElFTkSuQmCC',
  'base64',
)
for (const width of [390, 820, 1180, 1440]) {
  test(`Hermes read receipt clears the message spinner at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/iframe.html?id=heard-message-status--management-read-receipt&viewMode=story')
    const status = page.getByTestId('dm-message-status')
    await expect(status).toHaveText('Sending…')
    await expect(status.locator('.animate-spin')).toBeVisible()
    await page.getByRole('button', { name: 'Receive connector acknowledgement' }).click()
    await expect(status).toHaveText('Queued')
    await expect(status.locator('.animate-spin')).toHaveCount(0)
    await page.screenshot({ path: `/tmp/heard-queued-followup-${width}.png` })
    await page.getByRole('button', { name: 'Receive Hermes read receipt' }).click()
    await expect(status).toHaveText('Read')
    await expect(status.locator('.animate-spin')).toHaveCount(0)
    await page.screenshot({ path: `/tmp/heard-confirmed-reply-${width}.png` })
  })
}
for (const width of [390, 1440]) {
  test(`shows upload activity without moving the send button at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    if (width === 1440) await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(
      `/iframe.html?id=heard-management-composer--uploading&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
    )
    await page
      .getByTestId('chat-photo-input')
      .setInputFiles({ name: 'image.png', mimeType: 'image/png', buffer: png })
    const before = await page.getByRole('button', { name: 'Send', exact: true }).boundingBox()
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const sending = page.getByRole('button', { name: 'Sending…', exact: true })
    await expect(sending).toBeDisabled()
    await expect(sending).toHaveAttribute('aria-busy', 'true')
    await expect(sending).toHaveCSS('background-color', 'rgb(245, 234, 219)')
    await expect(sending).toHaveCSS('color', 'rgb(73, 49, 30)')
    await expect(sending.locator('.composer-submit-progress')).toHaveCSS(
      'stroke',
      'rgb(181, 164, 146)',
    )
    await expect(page.getByRole('status').filter({ hasText: 'Sending images…' })).toHaveText(
      'Sending images…',
    )
    await expect(sending.locator('.composer-submit-progress')).toBeVisible()
    expect(await sending.boundingBox()).toEqual(before)
    await expect(sending.locator('.composer-submit-arrow')).toBeVisible()
    const ring = await sending.locator('.composer-submit-progress').boundingBox()
    expect(ring!.width).toBe(before!.width)
    expect(ring!.height).toBe(before!.height)
    await expect(sending.locator('.composer-submit-progress rect')).toHaveCSS(
      'animation-name',
      width === 1440 ? 'none' : 'chat-send-border',
    )
    await page.screenshot({ path: `/tmp/heard-image-upload-${width}.png` })
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible({
      timeout: 5000,
    })
    await expect(page.locator('.composer-submit-progress')).toHaveCount(0)
    await expect(page.getByLabel('Submitted message')).toHaveText('1 images:')
  })
}
for (const width of [320, 390, 820, 1180, 1440]) {
  test(`stages, removes and sends images with text at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/iframe.html?id=heard-management-composer--images&viewMode=story')
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled()
    await expect(page.getByRole('textbox', { name: 'Message' })).toHaveAttribute(
      'enterkeyhint',
      'send',
    )
    await page.getByTestId('chat-photo-input').setInputFiles([
      { name: 'synthetic-one.png', mimeType: 'image/png', buffer: png },
      { name: 'synthetic-two.png', mimeType: 'image/png', buffer: png },
    ])
    await expect(page.getByLabel('Submitted message')).toBeEmpty()
    await expect(page.getByLabel('Attached images').getByRole('img')).toHaveCount(2)
    await page.getByRole('button', { name: 'Remove image 1' }).click()
    await expect(page.getByLabel('Attached images').getByRole('img')).toHaveCount(1)
    await page
      .getByRole('textbox', { name: 'Message' })
      .fill('Describe this image and read https://example.com')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `test-results/management-composer-${width}.png` })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await expect(send).toBeVisible()
    const sendBox = (await send.boundingBox())!
    expect(sendBox.width).toBe(44)
    expect(sendBox.height).toBe(44)
    await expect(send).toHaveCSS('border-radius', '50%')
    await expect(send.locator('.composer-submit-arrow')).toBeVisible()
    await expect(send).toHaveCSS('background-color', 'rgb(115, 83, 51)')
    await expect(send).toHaveCSS('color', 'rgb(255, 250, 240)')
    if (width < 768) {
      const emoji = page.locator('.chat-composer-emoji')
      const emojiBox = (await emoji.boundingBox())!
      expect(sendBox.x).toBeGreaterThanOrEqual(emojiBox.x + emojiBox.width)
    }
    await send.click()
    await expect(page.getByLabel('Submitted message')).toHaveText(
      '1 images: Describe this image and read https://example.com',
    )
    await expect(page.getByLabel('Attached images')).toHaveCount(0)
  })
}
test('image-only send button and keyboard controls work in dark mode', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(
    '/iframe.html?id=heard-management-composer--images&viewMode=story&globals=theme:dark',
  )
  await page
    .getByTestId('chat-photo-input')
    .setInputFiles({ name: 'synthetic.png', mimeType: 'image/png', buffer: png })
  const remove = page.getByRole('button', { name: 'Remove image 1' })
  await remove.focus()
  await expect(remove).toBeFocused()
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCSS(
    'background-color',
    'rgb(115, 83, 51)',
  )
  await page.screenshot({ path: 'test-results/management-composer-dark.png' })
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByLabel('Submitted message')).toHaveText('1 images:')
})

test('shows compact counts only after attaching and rejects invalid batches without losing staged images', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/iframe.html?id=heard-management-composer--images&viewMode=story')
  const attach = page.getByRole('button', { name: 'Attach photo', exact: true })
  await expect(attach).not.toHaveAttribute('aria-describedby')
  await expect(page.getByText(/24 MB|No video/)).toHaveCount(0)
  const input = page.getByTestId('chat-photo-input')
  const image = { name: 'valid.png', mimeType: 'image/png', buffer: png }
  await input.setInputFiles(image)
  await expect(attach).toHaveAccessibleDescription('1/4 images')
  await input.setInputFiles([
    image,
    { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('test') },
  ])
  await expect(page.getByRole('alert')).toContainText('Images only.')
  await expect(page.getByLabel('Attached images').getByRole('img')).toHaveCount(1)
  await input.setInputFiles(Array.from({ length: 4 }, () => image))
  await expect(page.getByRole('alert')).toContainText('1 attached')
  await input.setInputFiles({
    name: 'large.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(24 * 1024 * 1024 + 1),
  })
  await expect(page.getByRole('alert')).toContainText('large.png is larger than 24 MB')
  await expect(page.getByLabel('Attached images').getByRole('img')).toHaveCount(1)
  await expect(page.getByLabel('Submitted message')).toBeEmpty()
  await page.screenshot({ path: 'test-results/management-upload-validation.png' })
  await input.setInputFiles(image)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(attach).toHaveAccessibleDescription(/2\/4 images/)
})

test('mobile conversation chip opens details and composer stays above the viewport bottom', async ({
  page,
}) => {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 700 })
    await page.goto('/iframe.html?id=heard-messenger--phone-chat&viewMode=story')
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden()
    const other = page.getByRole('button', { name: 'Show Kirra Walsh details' })
    await expect(other).toBeVisible()
    const own = page.getByRole('link', { name: 'Your profile', exact: true })
    const theirs = await other.boundingBox()
    const mine = await own.boundingBox()
    expect(theirs!.x).toBeLessThan(mine!.x)
    const composer = await page.getByTestId('chat-composer').boundingBox()
    expect(composer!.y + composer!.height).toBeLessThanOrEqual(700)
    expect(composer!.y + composer!.height).toBeGreaterThan(680)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `test-results/mobile-conversation-${width}.png` })
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 420 })
      window.visualViewport?.dispatchEvent(new Event('resize'))
    })
    await expect(page.locator('.messenger-shell')).toHaveAttribute('data-keyboard', 'true')
    const keyboardComposer = await page.getByTestId('chat-composer').boundingBox()
    expect(keyboardComposer!.y + keyboardComposer!.height).toBeLessThanOrEqual(420)
    expect(keyboardComposer!.y + keyboardComposer!.height).toBeGreaterThan(410)
    await page.screenshot({ path: `test-results/mobile-keyboard-${width}.png` })
    await other.click()
    await expect(page.getByTestId('profile-panel')).toBeVisible()
    await page.getByRole('button', { name: 'Close profile', exact: true }).click()
    await expect(page.getByTestId('profile-panel')).toBeHidden()
  }
})

test('group conversations show a group avatar beside the viewer', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/iframe.html?id=heard-messenger--group-chip&viewMode=story')
  await expect(page.getByRole('button', { name: 'Show Crew details' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Your profile', exact: true })).toBeVisible()
})

test('draft grows, validation is dismissible and never lingers into a text send', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 500 })
  await page.goto('/iframe.html?id=heard-management-composer--images&viewMode=story')
  const field = page.getByRole('textbox', { name: 'Message' })
  await field.fill(
    'A longer draft that should wrap naturally across several lines without scrolling sideways. We are heading to the race track today.',
  )
  expect((await field.boundingBox())!.height).toBeGreaterThan(48)
  expect((await field.boundingBox())!.height).toBeLessThanOrEqual(128)
  await page.getByTestId('chat-photo-input').setInputFiles(
    Array.from({ length: 5 }, (_, i) => ({
      name: `image-${i}.png`,
      mimeType: 'image/png',
      buffer: png,
    })),
  )
  await expect(page.getByRole('alert')).toHaveText('Choose up to 4 images.')
  await page.getByRole('button', { name: 'Dismiss attachment notice' }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page
    .getByTestId('chat-photo-input')
    .setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('test') })
  await expect(page.getByRole('alert')).toHaveText('Images only. No documents, audio or video yet.')
  await field.press('Enter')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(field).toHaveValue('')
  expect((await field.boundingBox())!.height).toBe(48)
})

test('agent details show conversation context without Liven controls', async ({ page }) => {
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/iframe.html?id=heard-messenger--connected-agent-details&viewMode=story')
    await expect(page.getByRole('button', { name: 'Edit name' })).toHaveCount(0)

    const details = page.getByRole('region', { name: 'Agent details' })
    await expect(details).toContainText('Hermes')
    await expect(details).toContainText('Ubuntu machine')
    await expect(details).not.toContainText('Model')
    await expect(page.getByText('Session default model: grok-4.6')).toHaveCount(1)
    await expect(page.getByRole('meter', { name: 'Context window usage' })).toHaveAttribute(
      'aria-valuenow',
      '124000',
    )
    await expect(page.getByRole('meter')).toHaveAttribute('aria-valuemax', '256000')
    await expect(page.getByText('48% full')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Liven profile' })).toHaveCount(0)
    const fresh = await page.getByRole('button', { name: 'Reset', exact: true }).boundingBox()
    const heading = await page.getByRole('heading', { name: 'Conversation context' }).boundingBox()
    expect(
      Math.abs(fresh!.y + fresh!.height / 2 - (heading!.y + heading!.height / 2)),
    ).toBeLessThan(2)
    await page.screenshot({ path: `/tmp/heard-profile-actions-${width}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
  }
  await page.screenshot({ path: 'test-results/agent-details.png' })
})

test('activity lives in the avatar and conversation without a separate status row', async ({
  page,
}) => {
  for (const width of [820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-messenger--agent-working&viewMode=story')
    const avatar = page
      .getByRole('group', { name: 'Your profile and create' })
      .getByRole('button', { name: 'Show Kirra Walsh details' })
    await expect(avatar).toBeVisible()
    await expect(avatar.locator('.agent-activity-ring')).toBeVisible()
    const status = page.getByTestId('management-typing')
    const timeline = page.getByRole('list', { name: 'Messages', exact: true })
    await expect(status).toBeVisible()
    await expect(page.getByTestId('management-activity')).toHaveCount(0)
    await expect(avatar.getByLabel('12 seconds elapsed')).toHaveCount(0)
    await expect(status.getByLabel('12 seconds elapsed')).toBeVisible()
    expect(await timeline.locator('[data-testid="management-typing"]').count()).toBe(1)
    const before = (await timeline.boundingBox())!.y
    await page.getByRole('button', { name: 'Toggle agent work' }).click()
    await expect(status).toHaveCount(0)
    await expect(timeline).toContainText('Completed reply')
    await expect(avatar.getByLabel('12 seconds elapsed')).toHaveCount(0)
    await expect(avatar.locator('.agent-activity-ring')).toHaveCount(0)
    expect((await timeline.boundingBox())!.y).toBe(before)
    await page.getByRole('button', { name: 'Toggle agent work' }).click()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(avatar.locator('.agent-activity-ring')).toHaveCSS('animation-name', 'none')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
  }
  await page.screenshot({ path: 'test-results/desktop-agent-working.png' })
})

test('mobile activity stays inside the avatar and timeline', async ({ page }) => {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/iframe.html?id=heard-messenger--agent-working&viewMode=story')
    await expect(page.getByLabel('12 seconds elapsed')).toBeVisible()
    await expect(page.getByTestId('management-typing')).toBeVisible()
    await expect(page.getByTestId('management-activity')).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
  }
  await page.screenshot({ path: 'test-results/mobile-agent-timer.png' })
})

test('Hermes execution shows typing after delivery while actionable states remain explicit', async ({
  page,
}) => {
  await page.goto('/iframe.html?id=heard-messenger--agent-activity-phases&viewMode=story')
  const phase = page.getByRole('combobox', { name: 'Activity phase' })
  const indicator = page.getByTestId('management-typing')
  for (const value of ['preparing', 'reconnecting', 'waiting', 'received', 'queued']) {
    await phase.selectOption(value)
    await expect(indicator).toHaveCount(0)
  }
  for (const value of ['working', 'searching', 'reading', 'tool', 'replying']) {
    await phase.selectOption(value)
    await expect(indicator).toHaveText('Typing')
    await expect(indicator.getByLabel('Typing')).toBeVisible()
  }
  for (const [value, text] of [
    ['approval', 'Waiting for approval'],
    ['input', 'Waiting for your input'],
    ['uncertain', 'Execution status is uncertain'],
    ['stale', 'No recent update'],
  ]) {
    await phase.selectOption(value!)
    await expect(indicator).toContainText(text!)
    await expect(indicator.getByLabel('Typing')).toHaveCount(0)
  }
  await phase.selectOption('done')
  await expect(indicator).toHaveCount(0)
})

test('history errors offer retry and further pages stay discoverable on iPad', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.goto('/iframe.html?id=heard-messenger--history-recovery&viewMode=story')
  await expect(page.getByRole('alert')).toContainText('Could not load earlier messages')
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('Loading earlier messages…')
  await expect(page.getByText('Latest reply remains visible')).toBeVisible()
  await expect(page.getByTestId('chat-skeleton')).toHaveAttribute('aria-busy', 'true')
  await page.screenshot({ path: '/tmp/heard-chat-history-skeleton.png' })
  await page.getByRole('button', { name: 'Finish first page' }).click()
  await page.getByRole('button', { name: 'Load earlier messages' }).click()
  await expect(page.getByRole('status')).toHaveText('Loading earlier messages…')
  await page.getByRole('button', { name: 'Finish history' }).click()
  await expect(page.getByRole('button', { name: 'Load earlier messages' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Missing keys' }).click()
  await expect(page.getByRole('status')).toContainText('cannot be decrypted on this device')
  await page.screenshot({ path: 'test-results/ipad-history-recovery.png' })
})

test('software keyboard line break submits without adding a newline', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/iframe.html?id=heard-management-composer--images&viewMode=story')
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  await field.fill('Mobile send')
  const cancelled = await field.evaluate(
    (element) =>
      !element.dispatchEvent(
        new InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertLineBreak',
        }),
      ),
  )
  expect(cancelled).toBe(true)
  await expect(page.getByLabel('Submitted message')).toContainText('Mobile send')
  await expect(field).toHaveValue('')
  await field.fill('Composing')
  const allowed = await field.evaluate((element) =>
    element.dispatchEvent(
      new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertParagraph',
        isComposing: true,
      }),
    ),
  )
  expect(allowed).toBe(true)
  await expect(field).toHaveValue('Composing')
  await field.press('Shift+Enter')
  await expect(field).toHaveValue('Composing\n')
})

test('keyboard resize keeps the latest reply visible when reading at the bottom', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/iframe.html?id=heard-messenger--phone-chat&viewMode=story')
  const timeline = page.locator('.chat-messages')
  await timeline.evaluate((element) => {
    const first = element.firstElementChild as HTMLElement
    first.style.minHeight = '900px'
    element.scrollTop = element.scrollHeight
  })
  await page.getByRole('textbox', { name: 'Message', exact: true }).focus()
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 420 })
    window.visualViewport?.dispatchEvent(new Event('resize'))
  })
  await expect
    .poll(() =>
      timeline.evaluate(
        (element) => element.scrollHeight - element.scrollTop - element.clientHeight,
      ),
    )
    .toBeLessThan(5)
  await page.screenshot({ path: 'test-results/mobile-keyboard-latest-reply.png' })
})

test('typing chip animates and elapsed time fits long runs', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/iframe.html?id=heard-messenger--agent-activity-phases&viewMode=story')
  await page.getByRole('combobox', { name: 'Activity phase' }).selectOption('replying')
  const indicator = page.getByTestId('management-typing')
  const dot = indicator.locator('.typing-dot').first()
  await expect(dot).toHaveCSS('animation-name', 'typing-bounce')
  await page.getByRole('spinbutton', { name: 'Elapsed seconds' }).fill('125')
  await expect(indicator).toContainText('2m 5s')
  await page.getByRole('spinbutton', { name: 'Elapsed seconds' }).fill('3661')
  await expect(indicator).toContainText('1h 1m')
  const bounds = (await indicator.boundingBox())!
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(320)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(dot).toHaveCSS('animation-name', 'none')
  await page.screenshot({ path: 'test-results/typing-chip-long.png' })
})

test('initial history and late media stay at latest until the reader scrolls back', async ({
  page,
}) => {
  for (const width of [390, 820, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/iframe.html?id=heard-messenger--history-arrival&viewMode=story')
    const timeline = page.getByRole('list', { name: 'Messages', exact: true })
    const bottomGap = () =>
      timeline.evaluate(
        (element) => element.scrollHeight - element.scrollTop - element.clientHeight,
      )
    await expect(page.getByTestId('history-count')).toHaveText('25')
    await expect.poll(bottomGap).toBeLessThan(5)
    // Media can resize without a React render or a new message count.
    await page.getByTestId('delayed-media').evaluate((element) => {
      element.style.minHeight = '600px'
    })
    await expect.poll(bottomGap).toBeLessThan(5)
    await timeline.hover()
    await page.mouse.wheel(0, -600)
    await expect.poll(bottomGap).toBeGreaterThan(100)
    const position = await timeline.evaluate((element) => element.scrollTop)
    await page.getByRole('button', { name: 'Receive message', exact: true }).click()
    await expect(page.getByTestId('history-count')).toHaveText('26')
    await expect.poll(() => timeline.evaluate((element) => element.scrollTop)).toBe(position)
    await page.getByRole('button', { name: 'Switch conversation' }).click()
    await expect.poll(bottomGap).toBeLessThan(5)
  }
})

test('desktop chat uses contextual profile opening without a panel toggle or composer divider', async ({
  page,
}) => {
  for (const width of [820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-messenger--agent-working&viewMode=story')
    await expect(page.locator('.messenger-panel-toggle')).toHaveCount(0)
    await expect(page.getByTestId('chat-composer')).toHaveCSS('border-top-width', '0px')
    const name = page.getByTestId('dm-participant')
    await expect(
      page.locator('.messenger-thread-header').getByRole('button', { name: 'About AI replies' }),
    ).toHaveCount(0)
    await name.click()
    await expect(page.getByTestId('profile-panel')).toBeVisible()
    if (width >= 1200) {
      await name.click()
      await expect(page.getByTestId('profile-panel')).toBeVisible()
    }
    await page.getByRole('button', { name: 'Close profile', exact: true }).click()
    await expect(page.getByTestId('profile-panel')).toHaveCount(0)
    await name.click()
    await expect(page.getByTestId('profile-panel')).toBeVisible()
  }
  await page.screenshot({ path: 'test-results/contextual-chat-profile.png' })
})

test('desktop message column dividers join along a common header row', async ({ page }) => {
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-messenger--agent-working&viewMode=story')
    await page.getByTestId('dm-participant').click()
    const columns = ['.messenger-list', '.messenger-thread', '.messenger-panel']
    const headers = ['.messenger-list-head', '.messenger-thread-header', '.messenger-panel-head']
    const boxes = await Promise.all(headers.map((selector) => page.locator(selector).boundingBox()))
    for (const box of boxes) {
      expect(box!.height).toBe(64)
      expect(box!.y).toBe(boxes[0]!.y)
    }
    const edges = await Promise.all(columns.map((selector) => page.locator(selector).boundingBox()))
    expect(edges[0]!.x + edges[0]!.width).toBe(edges[1]!.x)
    expect(edges[1]!.x + edges[1]!.width).toBe(edges[2]!.x)
    await expect(page.getByTestId('chat-composer')).toHaveCSS('border-top-width', '0px')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `test-results/chat-grid-${width}.png` })
  }
})

test('dark outgoing bubbles use warm glass and desktop scrollbars have clearance', async ({
  page,
}) => {
  for (const width of [390, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(
      '/iframe.html?id=heard-messenger--agent-working&viewMode=story&globals=theme:dark',
    )
    const bubble = page.locator('.chat-message-row[data-sender="me"] .chat-message').first()
    await expect(bubble).toBeVisible()
    await expect(bubble).toHaveCSS('background-color', 'rgba(181, 139, 81, 0.25)')
    await expect(bubble).toHaveCSS('color', 'rgb(255, 243, 226)')
    if (width >= 1200) {
      const gap = await bubble.evaluate((element) => {
        const timeline = element.closest('.chat-messages')!
        return timeline.getBoundingClientRect().right - element.getBoundingClientRect().right
      })
      expect(gap).toBeGreaterThanOrEqual(16)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `test-results/chat-glass-${width}.png` })
  }
})

test('chat scrollbar hides without moving bubbles on hover or scroll', async ({ page }) => {
  for (const viewportWidth of [390, 820, 1180, 1440]) {
    await page.setViewportSize({ width: viewportWidth, height: 844 })
    await page.goto('/iframe.html?id=heard-messenger--history-arrival&viewMode=story')
    const timeline = page.getByRole('list', { name: 'Messages', exact: true })
    await expect(page.getByTestId('history-count')).toHaveText('25')
    await page.mouse.move(0, 0)
    await expect(timeline).toHaveCSS('scrollbar-color', 'rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)')
    const geometry = () =>
      timeline.evaluate((element) => ({
        width: element.clientWidth,
        bubbles: [...element.querySelectorAll('.chat-message')].map((bubble) => ({
          x: bubble.getBoundingClientRect().x,
          width: bubble.getBoundingClientRect().width,
        })),
      }))
    await expect(timeline).toHaveCSS('scrollbar-gutter', 'stable')
    await expect(timeline).toHaveCSS('scrollbar-width', 'thin')
    const before = await geometry()
    const bounds = (await timeline.boundingBox())!
    await page.mouse.move(bounds.x + bounds.width - 2, bounds.y + bounds.height / 2)
    await expect(timeline).not.toHaveCSS('scrollbar-color', 'rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)')
    expect(await geometry()).toEqual(before)
    await page.mouse.wheel(0, -500)
    await expect(timeline).toHaveAttribute('data-scrolling', 'true')
    expect(await geometry()).toEqual(before)
    await page.mouse.move(0, 0)
    await expect(timeline).not.toHaveAttribute('data-scrolling', 'true')
    expect(await geometry()).toEqual(before)
  }
})

test('native command picker and bound approval work across conversation sizes', async ({
  page,
}) => {
  for (const width of [390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-messenger--commands&viewMode=story')
    const field = page.getByRole('textbox', { name: 'Message', exact: true })
    await expect(page.getByRole('region', { name: 'Agent commands' })).toBeVisible()
    await page.getByRole('button', { name: '/status Show session status' }).click()
    await expect(field).toHaveValue('/status ')
    await expect(field).toBeFocused()
    await field.fill('/reload-mcp')
    await expect(page.getByText('No matching commands')).toBeVisible()
    await page.screenshot({ path: `test-results/management-commands-${width}.png` })
    await page.getByRole('button', { name: 'Approve once' }).click()
    await expect(page.getByLabel('Approval response')).toHaveText(
      JSON.stringify({ id: 'prompt-1', generation: 7, choice: 'once' }),
    )
    await expect(page.getByRole('button', { name: 'Approve once' })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
  }
  await page.screenshot({ path: 'test-results/management-commands.png' })
})

test('ordinary chats share animated typing chips and group names', async ({ page }) => {
  for (const width of [390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    for (const kind of ['dm', 'group']) {
      await page.goto(`/iframe.html?id=heard-message-status--${kind}-typing&viewMode=story`)
      const indicator = page.getByTestId(kind === 'dm' ? 'dm-partner-typing' : 'chat-typing')
      await expect(indicator.locator('.typing-dot')).toHaveCount(3)
      await expect(indicator.locator('.typing-dot').first()).toHaveCSS(
        'animation-name',
        'typing-bounce',
      )
      const name = indicator
        .locator('span')
        .filter({ hasText: /replying/ })
        .last()
      if (kind === 'dm') await expect(name).toHaveClass('sr-only')
      else await expect(name).not.toHaveClass('sr-only')
      await page.screenshot({ path: `test-results/${kind}-typing-${width}.png` })
    }
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('.typing-dot').first()).toHaveCSS('animation-name', 'none')
})

test('group messages expose a like toggle with counts at phone and desktop sizes', async ({
  page,
}) => {
  for (const width of [390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/iframe.html?id=heard-message-status--group-typing&viewMode=story')
    const like = page.getByRole('button', { name: 'Like message', exact: true }).first()
    await expect(page.getByTestId('like-count')).toHaveText('1')
    await like.click()
    const unlike = page.getByRole('button', { name: 'Unlike message', exact: true })
    await expect(unlike).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('like-count')).toHaveText('2')
    await page.screenshot({ path: `/tmp/heard-group-likes-${width}.png` })
    const heartBox = (await unlike.locator('svg').boundingBox())!
    const countBox = (await page.getByTestId('like-count').boundingBox())!
    const likeBox = (await unlike.boundingBox())!
    const emptyLike = page.getByRole('button', { name: 'Like message', exact: true }).last()
    const emptyBox = (await emptyLike.boundingBox())!
    const emptyHeart = (await emptyLike.locator('svg').boundingBox())!
    expect(Math.abs(heartBox.x - likeBox.x - (emptyHeart.x - emptyBox.x))).toBeLessThan(1)
    const widths = await page
      .locator('.message-like-actions')
      .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().width))
    expect(widths[0]).toBe(widths[1])
    expect(widths[0]).toBe(72)
    expect(countBox.x - (heartBox.x + heartBox.width)).toBeLessThanOrEqual(5)
    expect(countBox.x).toBeGreaterThanOrEqual(likeBox.x + likeBox.width)
    await page.getByTestId('like-count').click()
    await expect(page.getByRole('region', { name: 'Liked by' })).toBeVisible()
    await page.keyboard.press('Escape')
    await unlike.click()
    await expect(page.getByTestId('like-count')).toHaveText('1')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
  }
})

test('reset context requires confirmation and completes without changing the Bot Chat id', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/iframe.html?id=heard-messenger--agent-sessions&viewMode=story')
  await expect(page.getByText('Context usage not reported')).toBeVisible()
  await expect(page.getByText('Session: desktop-session', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByText('Session: desktop-session', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect(page.getByLabel('Handover summary (optional)')).toHaveCount(0)
  await page.getByLabel('Simulate failure').check()
  await page.getByRole('button', { name: 'Confirm reset context' }).click()
  await expect(page.getByRole('alert')).toContainText('Could not reset context')
  await page.getByLabel('Simulate failure').uncheck()
  await page.getByRole('button', { name: 'Confirm reset context' }).click()
  await expect(page.getByText('Session: desktop-session', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Submitted summary')).toBeEmpty()
  await expect(
    page.getByRole('region', { name: 'Hermes session' }).getByRole('status'),
  ).toContainText('Context reset')
  await page.screenshot({ path: '/tmp/heard-fresh-session.png' })
})

test('reset context fits phone, tablet and desktop widths', async ({ page }) => {
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-messenger--agent-sessions&viewMode=story')
    await expect(page.getByText('Context usage not reported')).toBeVisible()
    await page.getByRole('button', { name: 'Reset', exact: true }).click()
    await expect(page.getByLabel('Handover summary (optional)')).toHaveCount(0)
    await expect(page.getByText('same Bot Chat', { exact: false })).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await page.getByRole('button', { name: 'Confirm reset context' }).click()
    await expect(page.getByText('Session: desktop-session', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Submitted summary')).toBeEmpty()
    await expect(page.getByRole('button', { name: 'Reset', exact: true })).toBeEnabled()
    await page.screenshot({ path: `/tmp/heard-reset-${width}.png` })
  }
})

test('uncertain same-chat reset gives feedback and releases the Reset control', async ({
  page,
}) => {
  await page.goto('/iframe.html?id=heard-messenger--agent-sessions&viewMode=story')
  await page.getByLabel('Simulate uncertain reset').check()
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await page.getByRole('button', { name: 'Confirm reset context' }).click()
  await expect(
    page.getByRole('region', { name: 'Hermes session' }).getByRole('status'),
  ).toContainText('could not confirm')
  await expect(page.getByRole('button', { name: 'Reset', exact: true })).toBeEnabled()
  await expect(page.getByText('Session: desktop-session', { exact: true })).toBeVisible()
})

test('same-session reset waits for its own acknowledgement, including repeat resets', async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 1000 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.goto('/iframe.html?id=heard-messenger--agent-sessions&viewMode=story')
  await page.evaluate(() => {
    document.documentElement.classList.add('dark')
    document.body.style.zoom = '2'
  })
  const reset = page.getByRole('button', { name: 'Reset', exact: true })
  await reset.focus()
  await page.keyboard.press('Enter')
  await page.screenshot({ path: '/tmp/heard-reset-confirm-zoom.png' })
  await page.getByRole('button', { name: 'Confirm reset context' }).click()
  await expect(reset).toBeEnabled()
  await page.getByLabel('Delay reset acknowledgement').check()
  await reset.click()
  await page.getByRole('button', { name: 'Confirm reset context' }).click()
  await expect(
    page.getByRole('region', { name: 'Hermes session' }).getByRole('status'),
  ).toContainText('Waiting for Hermes')
  await expect(reset).toBeDisabled()
  await page.getByRole('button', { name: 'Finish pending reset' }).click()
  await expect(
    page.getByRole('region', { name: 'Hermes session' }).getByRole('status'),
  ).toContainText('Context reset')
  await expect(reset).toBeEnabled()
  await expect(page.getByText('Session: desktop-session', { exact: true })).toBeVisible()
})

for (const width of [320, 390, 820, 1180, 1440]) {
  test('Social Chat waits for a photo caption at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(
      '/iframe.html?id=heard-hermes-chat-integration--social-photos&viewMode=story&globals=theme:' +
        (width === 390 ? 'dark' : 'light'),
    )
    const file = { name: 'pic.png', mimeType: 'image/png', buffer: png }
    await page.getByTestId('chat-photo-input').setInputFiles([file, file])
    await page.getByRole('button', { name: 'Remove image 2' }).click()
    const field = page.getByRole('textbox', { name: 'Message' })
    await field.fill('What colour is this?')
    await expect(page.getByText('Nothing sent')).toBeVisible()
    await expect(page.getByText('1/4 images')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: '/tmp/h55-photo-' + width + '.png' })
    await field.press('Enter')
    await expect(page.getByText('1 photos • What colour is this?')).toBeVisible()
    await expect(field).toHaveValue('')
    await expect(page.getByLabel('Attached images')).toHaveCount(0)
    await page.getByTestId('chat-photo-input').setInputFiles([file, file])
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(page.getByText('2 photos • Images')).toBeVisible()
  })
}
