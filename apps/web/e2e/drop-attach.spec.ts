import { devices, expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import { openProfileComposer, publishAndViewHome } from './posting'

/**
 * BLI-1724: group chat sender portraits open the person's profile; photos dropped on the message
 * bar, a comment or the post composer use the attach flow. Needs the local stack and dev invite.
 */

const SHOTS = process.env['HEARD_SHOTS_DIR'] ?? '/tmp'
const PNG = Buffer.from(
  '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',
  'base64',
)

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

async function connect(owner: Page, ownerUsername: string, other: Page, otherName: string) {
  await other.goto(`/u/${ownerUsername}`)
  await other.getByRole('button', { name: 'Connect' }).click()
  await owner.goto('/connections')
  const requests = owner.getByTestId('requests')
  await expect(requests).toContainText(otherName, { timeout: 30_000 })
  await requests.getByRole('button', { name: 'Accept' }).first().click()
  await expect(other.getByTestId('relation')).toHaveText(/You are connected/, { timeout: 30_000 })
}

/** Drags files over a drop target (checking the highlight), then drops them. */
async function dropFiles(
  page: Page,
  target: Locator,
  files: { name: string; mimeType: string; buffer: Buffer }[],
): Promise<void> {
  const dataTransfer = await page.evaluateHandle(
    (list) => {
      const transfer = new DataTransfer()
      for (const file of list) {
        const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))
        transfer.items.add(new File([bytes], file.name, { type: file.mimeType }))
      }
      return transfer
    },
    files.map((f) => ({ name: f.name, mimeType: f.mimeType, data: f.buffer.toString('base64') })),
  )
  await target.dispatchEvent('dragenter', { dataTransfer })
  await target.dispatchEvent('dragover', { dataTransfer })
  await expect(target.getByTestId('drop-hint')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/e2e-drop-hint-${files[0]!.name}.png` })
  await target.dispatchEvent('drop', { dataTransfer })
  await expect(target.getByTestId('drop-hint')).toHaveCount(0)
}

const photo = (name: string) => ({ name, mimeType: 'image/png', buffer: PNG })

test('group chat: sender portraits open the profile; a dropped photo sends', async ({
  browser,
}) => {
  test.setTimeout(420_000)
  const stamp = Date.now().toString(36)
  const ann = await person(browser, `pann_${stamp}`, 'Ann')
  const ben = await person(browser, `pben_${stamp}`, 'Ben')
  const cara = await person(browser, `pcara_${stamp}`, 'Cara', true)
  await connect(ann, `pann_${stamp}`, ben, 'Ben')
  await connect(ann, `pann_${stamp}`, cara, 'Cara')

  // Ann creates a group with Ben and Cara.
  const name = `Portraits ${stamp}`
  await ann.goto('/messages')
  await ann.getByRole('button', { name: 'New message' }).click()
  await ann.getByRole('menuitem', { name: 'New group' }).click()
  const dialog = ann.getByRole('dialog', { name: 'New group' })
  for (const member of ['Ben', 'Cara']) {
    await dialog.getByRole('searchbox', { name: 'Search connections' }).fill(member.slice(0, 3))
    await dialog.getByRole('checkbox', { name: member }).check()
  }
  await dialog.getByRole('button', { name: 'Next' }).click()
  const details = ann.getByRole('dialog', { name: 'Group details' })
  await details.getByLabel('Group name').fill(name)
  await details.getByRole('button', { name: 'Create group' }).click()
  await expect(ann).toHaveURL(/\/messages\/[^?]+$/, { timeout: 60_000 })
  const roomId = decodeURIComponent(new URL(ann.url()).pathname.split('/messages/')[1]!)
  const chat = `/messages/${encodeURIComponent(roomId)}`

  await ann.getByRole('textbox', { name: 'Message', exact: true }).fill(`hello all ${stamp}`)
  await ann.getByRole('button', { name: 'Send' }).click()
  // Ben sends two messages in a row: one run, one name, one portrait.
  await ben.goto(chat)
  await expect(ben.getByTestId('messages')).toContainText(`hello all ${stamp}`, {
    timeout: 60_000,
  })
  for (const body of [`first ${stamp}`, `second ${stamp}`]) {
    await ben.getByRole('textbox', { name: 'Message', exact: true }).fill(body)
    await ben.getByRole('button', { name: 'Send' }).click()
    await expect(ben.getByTestId('messages')).toContainText(body)
  }
  const messages = ann.getByTestId('messages')
  await expect(messages).toContainText(`second ${stamp}`, { timeout: 60_000 })
  await expect(messages.getByRole('button', { name: 'View profile: Ben' })).toHaveCount(1)
  await expect(messages.getByTestId('sender-name')).toHaveText(['Ben'])
  // Ann's own messages carry no portrait.
  await expect(messages.locator('[data-sender="me"]').getByTestId('chat-portrait')).toHaveCount(0)
  const portrait = messages.getByRole('button', { name: 'View profile: Ben' })
  const last = messages.locator('li').filter({ hasText: `second ${stamp}` })
  await expect(last.getByRole('button', { name: 'View profile: Ben' })).toBeVisible()
  // Portrait sits beside the bubble's bottom edge.
  const pBox = (await portrait.boundingBox())!
  const bBox = (await last.locator('.chat-message').boundingBox())!
  expect(Math.abs(pBox.y + pBox.height - (bBox.y + bBox.height))).toBeLessThanOrEqual(4)
  expect(pBox.x + pBox.width).toBeLessThanOrEqual(bBox.x)
  await ann.screenshot({ path: `${SHOTS}/e2e-group-portraits-desktop.png` })

  // The portrait opens Ben's profile in the column, with a way back.
  await portrait.click()
  const profile = ann.getByRole('complementary', { name: 'Profile' })
  await expect(profile.getByTestId('profile-name')).toContainText('Ben')
  await ann.screenshot({ path: `${SHOTS}/e2e-group-portrait-profile.png` })
  await profile.getByRole('button', { name: 'Back to group' }).click()
  await messages.getByTestId('sender-name').click()
  await expect(profile.getByTestId('profile-name')).toContainText('Ben')

  // Dropping a non-media file explains; a dropped photo sends like the attach button.
  const composer = ann.getByTestId('chat-composer')
  await dropFiles(ann, composer, [
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') },
  ])
  await expect(ann.getByTestId('chat-error')).toHaveText('Only photos and videos can be attached.')
  await dropFiles(ann, composer, [photo('dropped.png')])
  await expect(messages.getByTestId('attachment-image')).toHaveCount(1, { timeout: 60_000 })
  await expect(ben.getByTestId('messages').getByTestId('attachment-image')).toHaveCount(1, {
    timeout: 60_000,
  })

  // At 390px Cara sees both runs with portraits and nothing overflows.
  await cara.goto(chat)
  const caraMessages = cara.getByTestId('messages')
  await expect(caraMessages.getByTestId('attachment-image')).toHaveCount(1, { timeout: 60_000 })
  await expect(caraMessages.getByRole('button', { name: 'View profile: Ben' })).toBeVisible()
  await expect(caraMessages.getByRole('button', { name: 'View profile: Ann' })).toHaveCount(2)
  expect(await cara.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await cara.screenshot({ path: `${SHOTS}/e2e-group-portraits-390.png` })
  await caraMessages.getByRole('button', { name: 'View profile: Ben' }).click()
  await expect(
    cara.getByRole('complementary', { name: 'Profile' }).getByTestId('profile-name'),
  ).toContainText('Ben')
  await cara.screenshot({ path: `${SHOTS}/e2e-group-portrait-profile-390.png` })
})

test('a dropped photo goes into a post and a comment', async ({ browser }) => {
  test.setTimeout(300_000)
  const stamp = Date.now().toString(36)
  const hal = await person(browser, `dhal_${stamp}`, 'Hal', true)
  const ivy = await person(browser, `divy_${stamp}`, 'Ivy', true)

  // The post composer takes a dropped photo into its previews.
  const body = `track photos ${stamp}`
  if (!(await hal.getByLabel('Share something').isVisible())) await openProfileComposer(hal)
  await dropFiles(hal, hal.getByTestId('post-composer'), [photo('post.png')])
  await expect(hal.getByTestId('composer-previews').locator('img')).toHaveCount(1)
  await hal.getByLabel('Share something').fill(body)
  await publishAndViewHome(hal)
  await expect(hal.getByTestId('posts')).toContainText(body)

  await connect(hal, `dhal_${stamp}`, ivy, 'Ivy')
  await ivy.goto(`/u/dhal_${stamp}`)
  await expect(ivy.getByTestId('posts')).toContainText(body, { timeout: 30_000 })
  const post = ivy.getByTestId('inline-post').first()
  await post.getByTestId('comments-toggle').click()
  const form = post.getByTestId('comment-form')

  // Only photos go on comments; a dropped photo waits in the tray until Reply.
  await dropFiles(ivy, form, [{ name: 'clip.mp4', mimeType: 'video/mp4', buffer: PNG }])
  await expect(post.getByRole('alert')).toHaveText('Only photos can be attached here.')
  await dropFiles(ivy, form, [photo('comment.png')])
  await expect(post.getByTestId('comment-photos').locator('img')).toHaveCount(1)
  await post.getByRole('button', { name: 'Remove photo 1' }).click()
  await expect(post.getByTestId('comment-photos')).toHaveCount(0)
  await dropFiles(ivy, form, [photo('comment.png')])
  await post.getByLabel('Add a comment').fill(`nice ${stamp}`)
  expect(await ivy.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await ivy.screenshot({ path: `${SHOTS}/e2e-comment-tray-390.png` })
  await post.getByRole('button', { name: 'Reply' }).click()
  await expect(post.getByTestId('comment-image').getByTestId('attachment-image')).toBeVisible({
    timeout: 60_000,
  })
  await expect(post.getByTestId('comments')).toContainText(`nice ${stamp}`)
  await expect(post.getByTestId('comments-toggle')).toHaveText('2 comments')

  // Hal sees the photo comment, decrypted on his device.
  await hal.goto('/home')
  const halPost = hal.getByTestId('inline-post').first()
  await halPost.getByTestId('comments-toggle').click()
  await expect(halPost.getByTestId('comment-image').getByTestId('attachment-image')).toBeVisible({
    timeout: 60_000,
  })
  await expect(halPost.getByRole('img', { name: 'Photo from Ivy' })).toBeVisible()
  await hal.screenshot({ path: `${SHOTS}/e2e-comment-photo-390.png` })
})
