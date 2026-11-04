import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'

/** Needs the local homeserver and Supabase stack running with the dev invite seeded. */

async function join(page: Page, username: string, name: string): Promise<void> {
  await page.goto('/signup')
  await page.getByLabel('Invite code').fill('heard-dev-invite')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill('a long enough password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/recovery\/setup$/, { timeout: 60_000 })
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/welcome$/)
  await page.getByLabel('Your name').fill(name)
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/home$/, { timeout: 30_000 })
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
}

async function person(browser: Browser, username: string, name: string): Promise<Page> {
  const context = await browser.newContext()
  const page = await context.newPage()
  await join(page, username, name)
  return page
}

/** A one-finger horizontal drag, dispatched as touch events from whatever is at (fromX, y). */
async function swipe(page: Page, fromX: number, toX: number, y: number, on?: Locator) {
  const handle = on ? await on.elementHandle() : null
  await page.evaluate(
    ({ fromX, toX, y, target }) => {
      const element = (target as Element | null) ?? document.elementFromPoint(fromX, y)!
      const touch = (x: number) =>
        new Touch({ identifier: 1, target: element, clientX: x, clientY: y })
      const fire = (type: string, x: number, active: boolean) =>
        element.dispatchEvent(
          new TouchEvent(type, {
            touches: active ? [touch(x)] : [],
            changedTouches: [touch(x)],
            bubbles: true,
            cancelable: true,
          }),
        )
      fire('touchstart', fromX, true)
      const step = (toX - fromX) / 4
      for (let i = 1; i <= 4; i++) fire('touchmove', fromX + step * i, true)
      fire('touchend', toX, false)
    },
    { fromX, toX, y, target: handle },
  )
}

const PANEL_KEY = 'heard.messages.profilePanel'

/**
 * Send sits beside the field (not a full-width bar below it), the emoji button sits inside the
 * field's right edge, and attach stays outside the field.
 */
async function expectCompactComposer(page: Page) {
  const compose = page.getByRole('form', { name: 'Compose' })
  const field = (await compose
    .getByRole('textbox', { name: 'Message', exact: true })
    .boundingBox())!
  const send = (await compose.getByRole('button', { name: 'Send' }).boundingBox())!
  const emoji = (await compose.getByRole('button', { name: 'Add emoji' }).boundingBox())!
  const attach = (await compose
    .getByRole('button', { name: 'Attach photo or video' })
    .boundingBox())!
  expect(Math.abs(send.y + send.height / 2 - (field.y + field.height / 2))).toBeLessThan(4)
  expect(send.x).toBeGreaterThan(field.x + field.width)
  expect(send.width).toBeLessThan(160)
  expect(emoji.x).toBeGreaterThan(field.x)
  expect(emoji.x + emoji.width).toBeLessThanOrEqual(field.x + field.width)
  expect(emoji.y).toBeGreaterThanOrEqual(field.y)
  expect(emoji.y + emoji.height).toBeLessThanOrEqual(field.y + field.height)
  expect(attach.x).toBeGreaterThanOrEqual(field.x + field.width)
}

test('messenger: list beside chat, profile panel per width, phone swipe and old links', async ({
  browser,
}) => {
  test.setTimeout(300_000)
  const stamp = Date.now().toString(36)
  const ann = await person(browser, `mann_${stamp}`, 'Ann')
  const ben = await person(browser, `mben_${stamp}`, 'Ben')

  // Ben asks to connect, Ann accepts, Ben opens a conversation.
  await ben.goto(`/u/mann_${stamp}`)
  await ben.getByRole('button', { name: 'Connect' }).click()
  await ann.goto('/connections')
  await expect(ann.getByTestId('requests')).toContainText('Ben', { timeout: 30_000 })
  await ann.getByRole('button', { name: 'Accept' }).click()
  await expect(ben.getByTestId('relation')).toHaveText(/You are connected/, { timeout: 30_000 })
  await ben.getByRole('button', { name: 'Message' }).click()
  await expect(ben).toHaveURL(/\/messages\/[^?]+$/, { timeout: 30_000 })
  const conversation = new URL(ben.url()).pathname
  const roomId = decodeURIComponent(conversation.split('/messages/')[1]!)
  await ben.getByRole('textbox', { name: 'Message', exact: true }).fill(`hello ${stamp}`)
  await ben.getByRole('button', { name: 'Send' }).click()
  await expect(ben.getByTestId('messages')).toContainText(`hello ${stamp}`)

  // Phone (390px): one screen at a time; the chat has a back button and no list.
  // Reduced motion: the panel appears without sliding, so touches land on it at once.
  await ben.emulateMedia({ reducedMotion: 'reduce' })
  await expect(ben.getByTestId('messenger-list')).toBeHidden()
  await expect(ben.getByRole('link', { name: 'Back to conversations' })).toBeVisible()
  await expect(ben.getByTestId('profile-panel')).toHaveCount(0)

  // A swipe that starts on the composer is left alone.
  await swipe(ben, 300, 100, 0, ben.getByRole('textbox', { name: 'Message', exact: true }))
  await expect(ben.getByTestId('profile-panel')).toHaveCount(0)

  // Swipe left on the chat: the profile slides in as a history entry.
  await swipe(ben, 300, 120, 400)
  await expect(ben.getByTestId('profile-panel')).toBeVisible()
  await expect(ben).toHaveURL(/\?panel=profile$/)
  await expect(ben.getByTestId('profile-panel').getByTestId('profile-name')).toContainText('Ann')
  // The avatar and name are the link to the full profile; there is no separate button.
  const panelLink = ben
    .getByTestId('profile-panel')
    .getByRole('link', { name: 'View profile: Ann', exact: true })
  await expect(panelLink).toHaveAttribute('href', `/u/mann_${stamp}`)
  await expect(panelLink.getByTestId('profile-name')).toContainText('Ann')
  await expect(panelLink.locator('button')).toHaveCount(0)
  expect((await panelLink.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expect(
    ben.getByTestId('profile-panel').getByText('View profile', { exact: true }),
  ).toHaveCount(0)
  await expect(ben.getByRole('heading', { name: 'Profile', level: 2 })).toBeFocused()

  // System back closes the panel first, staying in the chat.
  await ben.goBack()
  await expect(ben.getByTestId('profile-panel')).toHaveCount(0)
  await expect(ben).toHaveURL(new RegExp(`${conversation.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`))
  await expect(ben.getByTestId('messages')).toBeVisible()

  // Swipe right on the panel closes it as well.
  await swipe(ben, 300, 120, 400)
  await expect(ben.getByTestId('profile-panel')).toBeVisible()
  await swipe(ben, 100, 330, 400)
  await expect(ben.getByTestId('profile-panel')).toHaveCount(0)

  // Deep link straight to the panel; the close button returns to the chat.
  await ben.goto(`${conversation}?panel=profile`)
  await expect(ben.getByTestId('profile-panel')).toBeVisible({ timeout: 30_000 })
  await ben.getByRole('button', { name: 'Close profile' }).click()
  await expect(ben).not.toHaveURL(/panel=profile/)

  // Old /dm/ links (push notifications, bookmarks) land on the same conversation.
  await ben.goto(`/dm/${encodeURIComponent(roomId)}?event=%24x`)
  await expect(ben).toHaveURL(/\/messages\/[^?]+\?event=%24x$/)
  await expect(ben.getByTestId('messages')).toContainText(`hello ${stamp}`, { timeout: 30_000 })

  // Desktop 1440px: list, chat and profile side by side, main navigation in the header.
  await ben.goto(conversation)
  await ben.evaluate((key) => localStorage.removeItem(key), PANEL_KEY)
  await ben.setViewportSize({ width: 1440, height: 900 })
  await ben.reload()
  await expect(ben.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
  await expect(ben.getByTestId('messenger-list')).toBeVisible({ timeout: 30_000 })
  await expect(ben.getByTestId('dms').getByRole('link', { name: /Ann/ })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(ben.getByTestId('profile-panel')).toBeVisible()
  await expect(ben.getByRole('complementary', { name: 'Profile' })).toBeVisible()
  await ben.screenshot({ path: '/tmp/heard-messenger-1440.png' })
  await expectCompactComposer(ben)
  // Keyboard focus shows a clear 2px ring, light and dark.
  for (const [scheme, colour] of [
    ['light', 'rgb(79, 70, 229)'],
    ['dark', 'rgb(165, 180, 252)'],
  ] as const) {
    await ben.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await ben.getByRole('textbox', { name: 'Message', exact: true }).focus()
    await ben.keyboard.press('Tab')
    const emojiButton = ben.getByRole('button', { name: 'Add emoji' })
    await expect(emojiButton).toBeFocused()
    await expect(emojiButton).toHaveCSS('outline-width', '2px')
    await expect(emojiButton).toHaveCSS('outline-color', colour)
  }
  await ben.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  // Desktop: the panel's avatar and name open the full profile.
  await ben
    .getByTestId('profile-panel')
    .getByRole('link', { name: 'View profile: Ann', exact: true })
    .click()
  await expect(ben).toHaveURL(new RegExp(`/u/mann_${stamp}$`))
  await ben.goBack()
  await expect(ben.getByTestId('messages')).toBeVisible({ timeout: 30_000 })

  // 1280px: closed by default; the participant opens it and the choice survives a reload.
  await ben.setViewportSize({ width: 1280, height: 900 })
  await ben.reload()
  await expect(ben.getByTestId('messages')).toBeVisible({ timeout: 30_000 })
  await expect(ben.getByTestId('profile-panel')).toHaveCount(0)
  await ben.screenshot({ path: '/tmp/heard-messenger-1280.png' })
  await ben.getByTestId('dm-participant').click()
  await expect(ben.getByTestId('profile-panel')).toBeVisible()
  await ben.reload()
  await expect(ben.getByTestId('profile-panel')).toBeVisible({ timeout: 30_000 })
  await ben.getByRole('button', { name: 'Close profile', exact: true }).click()
  await expect(ben.getByTestId('profile-panel')).toHaveCount(0)
  await ben.setViewportSize({ width: 1440, height: 900 })
  await expect(ben.getByTestId('profile-panel')).toHaveCount(0)
  await ben.evaluate((key) => localStorage.removeItem(key), PANEL_KEY)

  // Tablet 1024px: list beside chat, profile as a drawer that Esc closes.
  await ben.setViewportSize({ width: 1024, height: 900 })
  await ben.reload()
  await expect(ben.getByTestId('messenger-list')).toBeVisible({ timeout: 30_000 })
  await expect(ben.getByTestId('profile-panel')).toHaveCount(0)
  await ben.getByTestId('dm-participant').click()
  await expect(ben.getByTestId('profile-panel')).toBeVisible()
  await ben.keyboard.press('Escape')
  await expect(ben.getByTestId('profile-panel')).toHaveCount(0)
  await expect(ben.getByTestId('dm-participant')).toBeFocused()

  // Arrow keys move between conversations in the list (one here: focus stays put).
  await ben.getByTestId('dms').getByRole('link').first().focus()
  await ben.keyboard.press('ArrowDown')
  await expect(ben.getByTestId('dms').getByRole('link').first()).toBeFocused()

  // No horizontal overflow at any width, on the list and in the chat.
  for (const path of ['/messages', conversation]) {
    await ben.goto(path)
    for (const width of [320, 390, 820, 1180, 1440]) {
      await ben.setViewportSize({ width, height: 900 })
      await expect(ben.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
      expect(await ben.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      if (path === conversation) await expectCompactComposer(ben)
      await ben.screenshot({
        path: `/tmp/heard-messenger-${path === '/messages' ? 'list' : 'chat'}-${width}.png`,
      })
    }
  }
  await expect(ben.getByTestId('messenger-empty')).toHaveCount(0)
  await ben.goto('/messages')
  await expect(ben.getByTestId('messenger-empty')).toBeVisible()

  await ann.context().close()
  await ben.context().close()
})
