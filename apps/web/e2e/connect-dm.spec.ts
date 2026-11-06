import { openProfileComposer, publishAndViewHome } from './posting'
import { expect, test, type Browser, type Page } from '@playwright/test'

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

test('two people connect through a share link and exchange an encrypted DM', async ({
  browser,
}) => {
  test.setTimeout(300_000)
  const stamp = Date.now().toString(36)
  const ann = await person(browser, `ann_${stamp}`, 'Ann')
  const ben = await person(browser, `ben_${stamp}`, 'Ben')

  const annPost = `Ann feed ${stamp}`
  const benPost = `Ben feed ${stamp}`
  for (const [page, body] of [
    [ann, annPost],
    [ben, benPost],
  ] as const) {
    if (!(await page.getByLabel('Share something').isVisible())) await openProfileComposer(page)
    await page.getByLabel('Share something').fill(body)
    await publishAndViewHome(page)
    await expect(page.getByTestId('posts')).toContainText(body)
  }

  // Connections settings owns invitations, and empty states remain usable on a narrow phone.
  await ann.goto('/connections')
  await expect(ann.getByText('No one is waiting.')).toBeVisible()
  await expect(ann.getByText('Share your link to connect with family and friends.')).toBeVisible()
  await ann.getByTestId('invites-link').click()
  await expect(ann.getByRole('dialog', { name: 'Invite someone' })).toBeVisible()

  // A private introduction is revealed only after the connection is accepted.
  await ben.goto('/settings/profile')
  await ben.getByTestId('profile-bio-input').fill('Weekend rides and new adventures.')
  await ben.getByRole('button', { name: 'Save profile', exact: true }).click()
  await expect(ben.getByRole('status')).toContainText('Profile saved.')

  // Ann shares her link; Ben opens it and asks to connect.
  await ann.goto('/settings')
  const link = (await ann.getByTestId('share-link').textContent())?.trim() ?? ''
  expect(link).toMatch(/\/u\/ann_/)
  await ben.goto(link)
  await expect(ben.getByTestId('profile-name')).toHaveText('Ann')
  await ben.getByRole('button', { name: 'Connect' }).click()
  await expect(ben.getByTestId('relation')).toHaveText(/Request sent/)

  // The shared header alerts Ann without requiring a visit to Activity.
  await expect(ann.getByTestId('activity-badge')).toHaveText('1', { timeout: 30_000 })

  await ann.getByTestId('activity-link').click()
  const requestActivity = ann
    .getByTestId('notifications')
    .getByRole('link')
    .filter({ hasText: 'Ben wants to connect' })
  await expect(requestActivity).toBeVisible({ timeout: 30_000 })
  await expect(requestActivity).toHaveAttribute('href', '/connections#requests')
  await requestActivity.click()
  await expect(ann).toHaveURL(/\/connections#requests$/)

  // Ann sees the request and accepts.
  await expect(ann.getByTestId('requests')).toContainText('Ben', { timeout: 30_000 })
  await expect(ann.getByTestId('requests').getByTestId('profile-bio')).toHaveCount(0)
  await ann.getByRole('button', { name: 'Accept' }).click()
  await expect(ann.getByTestId('connections')).toContainText('Ben', { timeout: 30_000 })

  const benCard = ann.getByTestId('connections').getByTestId('person-card')
  await expect(benCard.getByTestId('profile-bio')).toHaveText('Weekend rides and new adventures.', {
    timeout: 30_000,
  })
  await expect(benCard.getByRole('heading', { name: 'Ben', exact: true })).toBeVisible()
  // The whole card is the link (no View profile button); its name says where it goes.
  await expect(
    benCard.getByRole('link', { name: 'View profile: Ben', exact: true }),
  ).toHaveAttribute('href', `/u/ben_${stamp}`)
  await ann.goto('/notifications')
  await expect(ann.getByTestId('notifications')).toContainText('Ben connected with you', {
    timeout: 30_000,
  })
  await ann.goto('/connections')
  for (const width of [320, 390, 820, 1180, 1440]) {
    await ann.setViewportSize({ width, height: 900 })
    await ann.emulateMedia({
      colorScheme: width >= 820 ? 'dark' : 'light',
      reducedMotion: 'reduce',
    })
    await expect(ann.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
    await expect(ann.getByTestId('invites-link')).toBeVisible()
    expect(await ann.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const action = await benCard
      .getByRole('link', { name: 'View profile: Ben', exact: true })
      .boundingBox()
    expect(action!.height).toBeGreaterThanOrEqual(44)
    await expect(benCard.getByText('View profile', { exact: true })).toHaveCount(0)
    await ann.screenshot({ path: `/tmp/heard-people-${width}.png`, fullPage: true })
  }
  // Tapping anywhere on the card, here the bio text, opens the profile.
  const bio = await benCard.getByTestId('profile-bio').boundingBox()
  await ann.mouse.click(bio!.x + bio!.width / 2, bio!.y + bio!.height / 2)
  await expect(ann.getByTestId('profile-name')).toHaveText('Ben')

  await ann.goto('/settings')
  await expect(ann.getByTestId('activity-badge')).toHaveCount(0)

  // Ben is joined automatically and can now message.
  await expect(ben.getByTestId('relation')).toHaveText(/You are connected/, { timeout: 30_000 })
  await ben.getByRole('button', { name: 'Message' }).click()
  await expect(ben).toHaveURL(/\/messages\/./, { timeout: 30_000 })
  await expect(ben.getByTestId('dm-title')).toContainText('Ann')
  // Phone: the header opens Ann's profile panel as a history entry; closing returns to the chat.
  await ben.getByRole('button', { name: "Show Ann's profile" }).click()
  await expect(ben).toHaveURL(/\?panel=profile$/)
  await expect(
    ben.getByTestId('profile-panel').getByRole('link', { name: 'View profile: Ann', exact: true }),
  ).toHaveAttribute('href', `/u/ann_${stamp}`)
  await ben.getByRole('button', { name: 'Close profile' }).click()
  await expect(ben.getByTestId('profile-panel')).toHaveCount(0)
  await expect(ben).not.toHaveURL(/panel=profile/)
  const secret = `hello from ben ${stamp}`
  await ben.getByRole('textbox', { name: 'Message', exact: true }).fill(secret)
  await ben.getByRole('button', { name: 'Send' }).click()
  await expect(ben.getByTestId('messages')).toContainText(secret)
  const roomId = decodeURIComponent(ben.url().split('/messages/')[1]?.split('?')[0] ?? '')

  // Ann accepts the conversation and reads the message, decrypted.
  await ann.goto('/home')
  await ann.getByTestId('messages-link').click()
  await ann
    .getByTestId('dms')
    .getByRole('link', { name: new RegExp(`Ben .*${secret}`) })
    .click()
  await expect(ann).toHaveURL(/\/messages\/./, { timeout: 30_000 })
  await expect(ann.getByTestId('messages')).toContainText(secret, { timeout: 30_000 })
  await expect(ben.getByTestId('dm-message-status')).toHaveText('Read', { timeout: 30_000 })
  // Typing in the composer sends a Matrix typing notification; clearing the draft ends it.
  const annField = ann.getByRole('textbox', { name: 'Message', exact: true })
  await annField.fill('draft')
  await expect(ben.getByTestId('dm-partner-typing')).toHaveText('Ann is replying…', {
    timeout: 30_000,
  })
  await annField.fill('')
  await expect(ben.getByTestId('dm-partner-typing')).not.toContainText('replying', {
    timeout: 30_000,
  })
  const reply = `hi ben ${stamp}`
  await ben.goto('/home')
  await ann.getByRole('textbox', { name: 'Message', exact: true }).fill(reply)
  await ann.getByRole('button', { name: 'Send' }).click()
  await expect(ben.getByTestId('messages-badge')).toHaveText('1', { timeout: 30_000 })
  await ben.getByTestId('messages-link').click()
  await expect(ben.getByTestId('conversation-unread')).toHaveText('1')
  await expect(ben.getByTestId('conversation-unread')).toHaveAttribute(
    'aria-label',
    '1 unread message',
  )
  for (const width of [320, 390, 820, 1180, 1440]) {
    await ben.setViewportSize({ width, height: 900 })
    await expect(ben.getByTestId('conversation-unread')).toBeVisible()
    expect(await ben.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await ben
    .getByTestId('dms')
    .getByRole('link', { name: new RegExp(`Ann .*${reply}`) })
    .click()
  await expect(ben.getByTestId('messages')).toContainText(reply, { timeout: 30_000 })
  await expect(ben.getByTestId('messages-badge')).toHaveCount(0, { timeout: 30_000 })
  await expect(ben.getByTestId('message-time')).toHaveCount(2)
  const conversationUrl = ben.url()
  await ben.getByTestId('messages-link').click()
  await expect(ben.getByTestId('conversation-unread')).toHaveCount(0)
  await ben.goto(conversationUrl)

  // The composer remains inside the viewport at phone, tablet and desktop sizes.
  for (const width of [320, 390, 820, 1180, 1440]) {
    await ben.setViewportSize({ width, height: 900 })
    await ben.emulateMedia({ colorScheme: width >= 820 ? 'dark' : 'light' })
    await expect(ben.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
    const composer = await ben.getByRole('form', { name: 'Compose' }).boundingBox()
    expect(composer!.y).toBeGreaterThan(0)
    expect(composer!.y + composer!.height).toBeLessThanOrEqual(900)
    expect(await ben.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width < 1024) {
      const nav = await ben.getByRole('navigation', { name: 'Main navigation' }).boundingBox()
      expect(composer!.y + composer!.height).toBeLessThanOrEqual(nav!.y)
    }
    await ben.screenshot({ path: `/tmp/heard-dm-${width}.png` })
  }

  // The server holds only ciphertext for this room.
  const raw = await ben.evaluate(async (id) => {
    const h = (
      window as unknown as { __heard: { matrix: { getAccessToken(): string; baseUrl: string } } }
    ).__heard
    const res = await fetch(
      `${h.matrix.baseUrl}/_matrix/client/v3/rooms/${encodeURIComponent(id)}/messages?dir=b&limit=50`,
      {
        headers: { Authorization: `Bearer ${h.matrix.getAccessToken()}` },
      },
    )
    return res.text()
  }, roomId)
  expect(raw).toContain('m.room.encrypted')
  expect(raw).not.toContain(secret)
  expect(raw).not.toContain(reply)

  // Acceptance shares both profile feeds, including posts from before connecting.
  await ann.goto('/home')
  await ben.goto('/home')
  await expect(ann.getByTestId('posts')).toContainText(benPost, { timeout: 30_000 })
  await expect(ben.getByTestId('posts')).toContainText(annPost, { timeout: 30_000 })

  // Asking again reuses the same conversation.
  await ben.goto(link)
  await ben.getByRole('button', { name: 'Message' }).click()
  await expect(ben).toHaveURL(
    new RegExp(`/messages/${encodeURIComponent(roomId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
    { timeout: 30_000 },
  )

  await ben.getByTestId('messages-link').click()
  await expect(ben).toHaveURL(/\/messages$/)
  await expect(ben.getByTestId('dms')).toContainText('Ann')
  await expect(ben.getByTestId('dms')).toContainText(reply)
  for (const width of [320, 390, 820, 1180, 1440]) {
    await ben.setViewportSize({ width, height: 900 })
    await expect(ben.getByTestId('messages-link')).toHaveAttribute('aria-current', 'page')
    expect(await ben.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await ben.screenshot({ path: `/tmp/heard-messages-${width}.png` })
  }
  await ben.getByTestId('dms').getByRole('link').click()
  await expect(ben.getByTestId('messages')).toContainText(reply)
  await ben.goto('/home')
  await expect(ben.getByTestId('home-controls')).toHaveCount(0)
  // Desktop (1440): the avatar links to your profile page; the You panel is phones only.
  await expect(ben.getByTestId('profile-link')).toBeVisible()
  await expect(ben.getByTestId('you-button')).toHaveCount(0)
  await expect(ben.getByTestId('people-link')).toHaveCount(0)
  await expect(ben.getByTestId('settings-link')).toBeVisible()
  await ben.screenshot({ path: '/tmp/heard-home-nav-1440.png' })

  await ann.context().close()
  await ben.context().close()
})
