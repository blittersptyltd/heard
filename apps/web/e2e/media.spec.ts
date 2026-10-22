import { expect, test, type Browser, type Page } from '@playwright/test'
import sharp from 'sharp'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP4/wMAAgQB/Zj9m+YAAAAASUVORK5CYII=',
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

async function person(browser: Browser, username: string, name: string): Promise<Page> {
  const context = await browser.newContext()
  const page = await context.newPage()
  await join(page, username, name)
  return page
}

test('photos in a post and in a DM are encrypted on the way and visible on the other side', async ({
  browser,
}) => {
  const stamp = Date.now().toString(36)
  const jo = await person(browser, `jo_${stamp}`, 'Jo')
  const kim = await person(browser, `kim_${stamp}`, 'Kim')

  // Jo posts a photo.
  await jo.getByTestId('create-post').locator('summary').click()
  await jo
    .getByTestId('post-photo-input')
    .setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG })
  await expect(jo.getByTestId('composer-previews').locator('img')).toHaveCount(1)
  if (!(await jo.getByLabel('Share something').isVisible()))
    await jo.getByTestId('create-post').locator('summary').click()
  await jo.getByLabel('Share something').fill(`photo post ${stamp}`)
  await jo.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(jo.getByTestId('post-images').locator('img')).toHaveCount(1, {
    timeout: 30_000,
  })

  // Kim connects, Jo accepts; Kim sees the photo rendered on Jo's profile.
  await jo.goto('/settings')
  const link = (await jo.getByTestId('share-link').textContent())?.trim() ?? ''
  await kim.goto(link)
  await kim.getByRole('button', { name: 'Connect' }).click()
  await jo.goto('/connections')
  await expect(jo.getByTestId('requests')).toContainText('Kim', { timeout: 30_000 })
  await jo.getByRole('button', { name: 'Accept' }).click()
  await expect(kim.getByTestId('relation')).toHaveText(/You are connected/, { timeout: 30_000 })
  const img = kim.getByTestId('post-images').locator('img').first()
  await expect(img).toBeVisible({ timeout: 30_000 })
  expect(await img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)

  // On the wire the post is m.room.encrypted; no media url is visible to the server.
  const wire = await kim.evaluate(async () => {
    const h = (
      window as unknown as {
        __heard: {
          matrix: {
            getRooms(): {
              name: string
              getLiveTimeline(): { getEvents(): { getType(): string; getWireContent(): unknown }[] }
            }[]
          }
        }
      }
    ).__heard
    const room = h.matrix.getRooms().find((r) => r.name === 'Jo')!
    return room
      .getLiveTimeline()
      .getEvents()
      .filter((e) => e.getType() === 'au.heard.post')
      .map((e) => JSON.stringify(e.getWireContent()))
      .join('')
  })
  expect(wire).toContain('ciphertext')
  expect(wire).not.toContain('mxc://')

  // Kim sends a photo in a DM; Jo sees it.
  const chatPhoto = await sharp({
    create: { width: 1600, height: 1000, channels: 3, background: '#287ca0' },
  })
    .jpeg()
    .toBuffer()
  await kim.getByRole('button', { name: 'Message' }).click()
  await expect(kim).toHaveURL(/\/dm\//, { timeout: 30_000 })
  await kim
    .getByTestId('chat-photo-input')
    .setInputFiles({ name: 'chat.jpg', mimeType: 'image/jpeg', buffer: chatPhoto })
  await expect(kim.getByTestId('messages').getByTestId('attachment-image')).toHaveCount(1, {
    timeout: 30_000,
  })
  await jo.goto('/home')
  await jo
    .locator('summary')
    .filter({ hasText: /^Messages/ })
    .click()
  await jo.getByRole('button', { name: 'Accept' }).click()
  await expect(jo).toHaveURL(/\/dm\//, { timeout: 30_000 })
  await expect(jo.getByTestId('messages').getByTestId('attachment-image')).toHaveCount(1, {
    timeout: 30_000,
  })

  // Both sender and recipient can enlarge the encrypted image and return to the chat.
  for (const [page, viewport] of [
    [kim, { width: 1440, height: 1000 }],
    [jo, { width: 390, height: 844 }],
  ] as const) {
    await page.setViewportSize(viewport)
    await page.getByLabel('Message', { exact: true }).fill('Draft stays here')
    const enlarge = page.getByRole('button', { name: 'Enlarge photo: chat.jpg' })
    await enlarge.click()
    const viewer = page.getByRole('dialog', { name: 'Full-size photo' })
    await expect(viewer).toBeVisible()
    const photo = viewer.getByRole('img', { name: 'Full-size photo' })
    await expect
      .poll(() => photo.evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBe(1600)
    const bounds = (await photo.boundingBox())!
    expect(Math.abs(bounds.x + bounds.width / 2 - viewport.width / 2)).toBeLessThan(2)
    expect(Math.abs(bounds.y + bounds.height / 2 - viewport.height / 2)).toBeLessThan(2)
    await page.keyboard.press('Escape')
    await expect(viewer).toHaveCount(0)
    await expect(enlarge).toBeFocused()
    await expect(page.getByLabel('Message', { exact: true })).toHaveValue('Draft stays here')
    await enlarge.press('Enter')
    await page.getByRole('button', { name: 'Close photo', exact: true }).click()
    await expect(viewer).toHaveCount(0)
  }

  await jo.context().close()
  await kim.context().close()
})
