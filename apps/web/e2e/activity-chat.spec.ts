import { devices, expect, test, type Browser, type Page } from '@playwright/test'

/**
 * BLI-1725: a Messages group chat never appears as a Groups-area group, and Activity for it opens
 * the chat in Messages with context. Agents answer in a thread (m.thread with a reply fallback);
 * this sends the same shape from Ben's client. Needs the local stack and dev invite.
 */

const SHOTS = process.env['HEARD_SHOTS_DIR'] ?? '/tmp'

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

async function person(
  browser: Browser,
  username: string,
  name: string,
  phone = false,
): Promise<Page> {
  const { defaultBrowserType: _browser, ...iphone } = devices['iPhone 14']
  void _browser
  const context = await browser.newContext(
    phone ? iphone : { viewport: { width: 1440, height: 900 } },
  )
  const page = await context.newPage()
  await join(page, username, name)
  return page
}

/** `other` asks to connect with `owner` (username ownerName), and `owner` accepts. */
async function connect(owner: Page, ownerUsername: string, other: Page, otherName: string) {
  await other.goto(`/u/${ownerUsername}`)
  await other.getByRole('button', { name: 'Connect' }).click()
  await owner.goto('/connections')
  const requests = owner.getByTestId('requests')
  await expect(requests).toContainText(otherName, { timeout: 30_000 })
  await requests.getByRole('button', { name: 'Accept' }).first().click()
  await expect(other.getByTestId('relation')).toHaveText(/You are connected/, { timeout: 30_000 })
}

type Matrix = {
  getRoom(id: string): {
    getLiveTimeline(): { getEvents(): { getId(): string; getContent(): { body?: string } }[] }
  } | null
  sendMessage(roomId: string, content: Record<string, unknown>): Promise<{ event_id: string }>
  sendEvent(
    roomId: string,
    type: string,
    content: Record<string, unknown>,
  ): Promise<{ event_id: string }>
}

async function eventIdOf(page: Page, roomId: string, body: string): Promise<string> {
  return page.evaluate(
    ({ roomId, body }) => {
      const m = (window as unknown as { __heard: { matrix: Matrix } }).__heard.matrix
      const event = m
        .getRoom(roomId)
        ?.getLiveTimeline()
        .getEvents()
        .find((e) => e.getContent().body === body)
      return event?.getId() ?? ''
    },
    { roomId, body },
  )
}

test('group chat activity opens Messages with context; the chat has no Groups page', async ({
  browser,
}) => {
  test.setTimeout(300_000)
  const stamp = Date.now().toString(36)
  const ann = await person(browser, `aann_${stamp}`, 'Ann')
  const ben = await person(browser, `aben_${stamp}`, 'Ben')
  await connect(ann, `aann_${stamp}`, ben, 'Ben')

  const name = `Crew ${stamp}`
  await ann.goto('/messages')
  await ann.getByRole('button', { name: 'New message' }).click()
  await ann.getByRole('menuitem', { name: 'New group' }).click()
  const dialog = ann.getByRole('dialog', { name: 'New group' })
  await dialog.getByRole('searchbox', { name: 'Search connections' }).fill('Ben')
  await dialog.getByRole('checkbox', { name: 'Ben' }).check()
  await dialog.getByRole('button', { name: 'Next' }).click()
  const details = ann.getByRole('dialog', { name: 'Group details' })
  await details.getByLabel('Group name').fill(name)
  await details.getByRole('button', { name: 'Create group' }).click()
  await expect(ann).toHaveURL(/\/messages\/[^?]+$/, { timeout: 60_000 })
  const roomId = decodeURIComponent(new URL(ann.url()).pathname.split('/messages/')[1]!)

  const mine = `Nice one I am heading to Hugos in Manly tonight ${stamp}`
  await ann.getByRole('textbox', { name: 'Message', exact: true }).fill(mine)
  await ann.getByRole('button', { name: 'Send' }).click()
  await expect(ann.getByTestId('messages')).toContainText(mine)
  await ben.goto(`/messages/${encodeURIComponent(roomId)}`)
  await expect(ben.getByTestId('messages')).toContainText(mine, { timeout: 60_000 })
  const target = await eventIdOf(ben, roomId, mine)
  expect(target).toMatch(/^\$/)

  // Ben answers in a thread, as agents do, and hearts the message.
  const reply = `A whole ocean ski team at Hugos ${stamp}`
  await ben.evaluate(
    async ({ roomId, target, reply }) => {
      const m = (window as unknown as { __heard: { matrix: Matrix } }).__heard.matrix
      await m.sendMessage(roomId, {
        msgtype: 'm.text',
        body: reply,
        'm.relates_to': {
          rel_type: 'm.thread',
          event_id: target,
          is_falling_back_to_reply: true,
          'm.in_reply_to': { event_id: target },
        },
      })
      await m.sendEvent(roomId, 'm.reaction', {
        'm.relates_to': { rel_type: 'm.annotation', event_id: target, key: '❤️' },
      })
    },
    { roomId, target, reply },
  )

  // Activity says what happened, where, and quotes it, then opens the chat in Messages.
  await ann.goto('/notifications')
  const rows = ann.getByTestId('notifications')
  const replied = rows.getByRole('link').filter({ hasText: `replied in ${name} to` })
  await expect(replied).toContainText('“Nice one I am heading to Hugos in Manly', {
    timeout: 60_000,
  })
  await expect(replied.getByTestId('activity-snippet')).toHaveText(`“${reply}”`)
  await expect(rows.getByRole('link').filter({ hasText: `reacted ❤️ in ${name} to` })).toBeVisible()
  await expect(rows).not.toContainText('commented')
  await expect(replied).toHaveAttribute(
    'href',
    new RegExp(
      `^/messages/${encodeURIComponent(roomId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\?event=`,
    ),
  )
  await ann.screenshot({ path: `${SHOTS}/e2e-activity-chat-desktop.png` })
  await ann.setViewportSize({ width: 390, height: 844 })
  expect(await ann.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await ann.screenshot({ path: `${SHOTS}/e2e-activity-chat-390.png` })
  await ann.setViewportSize({ width: 1440, height: 900 })
  await replied.click()
  await expect(ann).toHaveURL(/\/messages\//)
  await expect(ann.getByTestId('group-chat-heading')).toContainText(name)
  await expect(ann.getByTestId('messages')).toContainText(reply)

  // The chat has no Groups page: an old /g/ link opens Messages, and Groups does not list it.
  await ann.goto(`/g/${encodeURIComponent(roomId)}`)
  await expect(ann).toHaveURL(/\/messages\//, { timeout: 30_000 })
  await expect(ann.getByTestId('group-chat-heading')).toContainText(name)
  await expect(ann.getByTestId('posts')).toHaveCount(0)
  await ann.goto('/groups')
  await expect(ann.getByText(name)).toHaveCount(0)
  await ann.goto(`/open/${encodeURIComponent(roomId)}`)
  await expect(ann).toHaveURL(/\/messages\//, { timeout: 30_000 })
})
