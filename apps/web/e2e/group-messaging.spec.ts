import { devices, expect, test, type Browser, type Page } from '@playwright/test'

/** Needs the local homeserver and Supabase stack running with the dev invite seeded. */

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

// A 60x40 PNG: still photos only, cropped to a circle on the device before upload.
const PNG = Buffer.from(
  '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',
  'base64',
)

async function createGroup(page: Page, name: string, members: string[], withPicture: boolean) {
  await page.goto('/messages')
  const plus = page.getByRole('button', { name: 'New message' })
  await expect(plus).toBeVisible({ timeout: 30_000 })
  const box = (await plus.boundingBox())!
  expect(Math.round(box.width)).toBe(44)
  expect(Math.round(box.height)).toBe(44)
  await expect(plus).toHaveAttribute('aria-haspopup', 'menu')

  // Opens a menu: New group first, then connections. Escape closes it and returns focus.
  await plus.click()
  const menu = page.getByRole('menu', { name: 'New message' })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem').first()).toHaveText('New group')
  for (const member of members)
    await expect(menu.getByRole('menuitem', { name: member })).toBeVisible()
  await expect(page.getByRole('searchbox', { name: 'Search connections' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: 'New group' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(plus).toBeFocused()

  await plus.click()
  await page.getByRole('menuitem', { name: 'New group' }).click()
  const dialog = page.getByRole('dialog', { name: 'New group' })
  await expect(dialog).toBeVisible()
  const next = dialog.getByRole('button', { name: 'Next' })
  await expect(next).toBeDisabled()
  for (const member of members) {
    await dialog.getByRole('searchbox', { name: 'Search connections' }).fill(member.slice(0, 3))
    await dialog.getByRole('checkbox', { name: member }).check()
  }
  await dialog.getByRole('searchbox', { name: 'Search connections' }).fill('')
  await expect(dialog.getByTestId('group-selected-count')).toHaveText(
    `${members.length} people selected`,
  )
  await next.click()

  const details = page.getByRole('dialog', { name: 'Group details' })
  const create = details.getByRole('button', { name: 'Create group' })
  await expect(create).toBeDisabled()
  if (withPicture) {
    await details.getByTestId('group-picture-input').setInputFiles({
      name: 'group.png',
      mimeType: 'image/png',
      buffer: PNG,
    })
    await expect(details.getByRole('img', { name: 'Group picture preview' })).toBeVisible()
  }
  await details.getByLabel('Group name').fill(name)
  return { details, create }
}

async function sendAndSee(from: Page, to: Page, roomId: string, body: string) {
  await from.getByRole('textbox', { name: 'Message', exact: true }).fill(body)
  await from.getByRole('button', { name: 'Send' }).click()
  await expect(from.getByTestId('messages')).toContainText(body)
  await to.goto(`/messages/${encodeURIComponent(roomId)}`)
  await expect(to.getByTestId('messages')).toContainText(body, { timeout: 60_000 })
}

test('group messaging (desktop): + menu, new group with 2 connections, everyone chats', async ({
  browser,
}) => {
  test.setTimeout(420_000)
  const stamp = Date.now().toString(36)
  const ann = await person(browser, `gann_${stamp}`, 'Ann')
  const ben = await person(browser, `gben_${stamp}`, 'Ben')
  const cara = await person(browser, `gcara_${stamp}`, 'Cara')
  await connect(ann, `gann_${stamp}`, ben, 'Ben')
  await connect(ann, `gann_${stamp}`, cara, 'Cara')

  const name = `Weekend ${stamp}`
  const { details, create } = await createGroup(ann, name, ['Ben', 'Cara'], true)
  await ann.screenshot({ path: `${SHOTS}/e2e-desktop-details.png` })
  await create.click()
  await expect(ann).toHaveURL(/\/messages\/[^?]+$/, { timeout: 60_000 })
  await expect(details).toHaveCount(0)
  const roomId = decodeURIComponent(new URL(ann.url()).pathname.split('/messages/')[1]!)

  // The chat header and the right-hand panel show the group, its picture and members.
  await expect(ann.getByTestId('group-chat-heading')).toContainText(name)
  await expect(
    ann.getByTestId('dms').getByRole('link', { name: new RegExp(name) }),
  ).toHaveAttribute('aria-current', 'page')
  await expect(
    ann
      .getByTestId('dms')
      .getByRole('link', { name: new RegExp(name) })
      .locator('img'),
  ).toBeVisible({ timeout: 30_000 })
  const panel = ann.getByRole('complementary', { name: 'Group' })
  await expect(panel).toBeVisible()
  await expect(panel.getByTestId('group-chat-name')).toHaveText(name)
  // A member opens their column profile in place of the group panel, with a way back.
  await panel.getByRole('button', { name: 'View profile: Ben' }).click()
  const profile = ann.getByRole('complementary', { name: 'Profile' })
  await expect(profile.getByTestId('profile-name')).toContainText('Ben')
  await expect(profile.getByTestId('profile-link')).toHaveAttribute(
    'href',
    new RegExp(`/u/gben_${stamp}$`),
  )
  await ann.screenshot({ path: `${SHOTS}/e2e-desktop-member-profile.png` })
  await profile.getByRole('button', { name: 'Back to group' }).click()
  await expect(panel.getByTestId('group-chat-name')).toHaveText(name)
  await expect(panel.getByRole('button', { name: 'View profile: Cara' })).toBeVisible()

  // Connections join at once; everyone can chat.
  await sendAndSee(ann, ben, roomId, `hello all ${stamp}`)
  await expect(ben.getByTestId('group-chat-heading')).toContainText(name)
  await sendAndSee(ben, cara, roomId, `hi from ben ${stamp}`)
  await expect(cara.getByTestId('messages')).toContainText(`hello all ${stamp}`)
  await sendAndSee(cara, ann, roomId, `cara here ${stamp}`)
  await expect(ann.getByTestId('messages')).toContainText(`hi from ben ${stamp}`)
  // Once everyone has joined the header lists them, with no one left waiting.
  await expect(ann.getByTestId('group-chat-subtitle')).toHaveText('Ben, Cara')
  // Read receipts: both have opened Ann's message. Typing shows by name.
  await expect(ann.getByTestId('dm-message-status')).toHaveText('Read by everyone', {
    timeout: 30_000,
  })
  await ben.goto(`/messages/${encodeURIComponent(roomId)}`)
  await ben.getByRole('textbox', { name: 'Message', exact: true }).fill('thinking')
  await expect(ann.getByTestId('chat-typing')).toHaveText('Ben is replying…', {
    timeout: 30_000,
  })
  await ben.getByRole('textbox', { name: 'Message', exact: true }).fill('')
  await expect(ann.getByTestId('chat-typing')).not.toContainText('replying', { timeout: 30_000 })
  await ann.screenshot({ path: `${SHOTS}/e2e-desktop-chat.png` })

  // It is a Messages chat, not a Groups-area group.
  await ann.goto('/groups')
  await expect(ann.getByText(name)).toHaveCount(0)
})

test('group messaging (phone): full-screen sheet, create with 2 connections, send', async ({
  browser,
}) => {
  test.setTimeout(420_000)
  const stamp = Date.now().toString(36)
  const ann = await person(browser, `pann_${stamp}`, 'Ann', true)
  const ben = await person(browser, `pben_${stamp}`, 'Ben', true)
  const cara = await person(browser, `pcara_${stamp}`, 'Cara', true)
  await connect(ann, `pann_${stamp}`, ben, 'Ben')
  await connect(ann, `pann_${stamp}`, cara, 'Cara')

  const name = `Phone crew ${stamp}`
  const { details, create } = await createGroup(ann, name, ['Ben', 'Cara'], false)
  // Full screen on a phone.
  const sheet = (await details.boundingBox())!
  expect(Math.round(sheet.width)).toBe(390)
  await ann.screenshot({ path: `${SHOTS}/e2e-phone-details.png` })
  await create.click()
  await expect(ann).toHaveURL(/\/messages\/[^?]+$/, { timeout: 60_000 })
  const roomId = decodeURIComponent(new URL(ann.url()).pathname.split('/messages/')[1]!)
  await expect(ann.getByTestId('group-chat-heading')).toContainText(name)
  await sendAndSee(ann, cara, roomId, `phone hello ${stamp}`)
  await ann.screenshot({ path: `${SHOTS}/e2e-phone-chat.png` })

  // The list (the phone's home view) shows the group with the stacked-avatar fallback.
  await ben.goto('/messages')
  const row = ben.getByTestId('dms').getByRole('link', { name: new RegExp(name) })
  await expect(row).toBeVisible({ timeout: 60_000 })
  await expect(row.getByTestId('group-avatar-stack')).toBeVisible()
  await expect(row).toContainText(`Ann: phone hello ${stamp}`)
  await ben.screenshot({ path: `${SHOTS}/e2e-phone-list.png` })

  // Header opens the group panel with its members.
  await row.click()
  await ben.getByTestId('group-chat-heading').click()
  await expect(ben.getByTestId('group-chat-members')).toContainText('Cara')
})
