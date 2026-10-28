import { openProfileComposer, publishAndViewHome } from './posting'
import { expect, test, type Browser, type Page } from '@playwright/test'
import sharp from 'sharp'

// Two-second blue WebM fixture, generated with ffmpeg (160×100, VP9).
const VIDEO = Buffer.from(
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAOvEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggOZ7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjIuMy4xMDBXQYxMYXZmNjIuMy4xMDBEiYhAn0AAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WIX6wglyi7r4OcgQAitZyDdW5kiIEAhoVWX1ZQOYOBASPjg4QF9eEA4JCwgaC6gWSagQJVsIRVuYEBElTDZ0B/c3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2Mi4zLjEwMHNz2mPAi2PFiF+sIJcou6+DZ8ilRaOHRU5DT0RFUkSHmExhdmM2Mi4xMS4xMDAgbGlidnB4LXZwOWfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDIuMDAwMDAwMDAwAB9DtnVB6+eBAKOxgQAAgIJJg0IACfAGNgA4JBwYSgAAMGAAAGc///7/Tv/////Udh////1fHUVMkMKoAKOVgQBkAIYAQJKcAFAAAAMgAABZ+veAo5WBAMgAhgBAkpwATuAAAyAAAFn694CjlYEBLACGAECSnABQAAADIAAAWfr3gKOVgQGQAIYAQJKcAE1AAAMgAABZ+veAo5WBAfQAhgBAkpwAUAAAAyAAAFn694CjlYECWACGAECSnABO4AADIAAAWfr3gKOVgQK8AIYAQJKcAFAAAAMgAABZ+veAo5WBAyAAhgBAkpwASiAAAyAAAFn694CjlYEDhACGAECSnABQAAADIAAAWfr3gKOVgQPoAIYAwJKcAEogAAMgAABZ+veAo5WBBEwAhgBAkpwAUAAAAyAAAFn694CjlYEEsACGAECSnABNQAADIAAAWfr3gKOVgQUUAIYAQJKcAFAAAAMgAABZ+veAo5WBBXgAhgBAkpwATuAAAyAAAFn694CjlYEF3ACGAECSnABQAAADIAAAWfr3gKOVgQZAAIYAQJKcAEogAAMgAABZ+veAo5WBBqQAhgBAkpwAUAAAAyAAAFn694CjlYEHCACGAECSnABO4AADIAAAWfr3gKOVgQdsAIYAQJKcAFAAAAMgAABZ+veAHFO7a5G7j7OBALeK94EB8YIBqPCBAw==',
  'base64',
)

// QuickTime container with H.264 video, matching the camera picker MIME type.
const MOV = Buffer.from(
  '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',
  'base64',
)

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

for (const clip of [
  { name: 'clip.webm', mimeType: 'video/webm', buffer: VIDEO },
  { name: 'camera.MOV', mimeType: 'video/quicktime', buffer: MOV },
]) {
  test(`photos and ${clip.mimeType} video in posts and DMs are encrypted and playable`, async ({
    browser,
  }) => {
    const stamp = Date.now().toString(36)
    const jo = await person(browser, `jo_${stamp}`, 'Jo')
    const kim = await person(browser, `kim_${stamp}`, 'Kim')

    // Jo posts a photo.
    await openProfileComposer(jo)
    await jo
      .getByTestId('post-photo-input')
      .setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG })
    await expect(jo.getByTestId('composer-previews').locator('img')).toHaveCount(1)
    if (!(await jo.getByLabel('Share something').isVisible())) await openProfileComposer(jo)
    await jo.getByLabel('Share something').fill(`photo post ${stamp}`)
    await publishAndViewHome(jo)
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
                getLiveTimeline(): {
                  getEvents(): { getType(): string; getWireContent(): unknown }[]
                }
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
    await expect(kim).toHaveURL(/\/messages\/./, { timeout: 30_000 })
    await kim
      .getByTestId('chat-photo-input')
      .setInputFiles({ name: 'chat.jpg', mimeType: 'image/jpeg', buffer: chatPhoto })
    await expect(kim.getByTestId('messages').getByTestId('attachment-image')).toHaveCount(1, {
      timeout: 30_000,
    })
    await jo.goto('/home')
    await jo.getByTestId('messages-link').click()
    // Connected people's DM invites are accepted automatically (acceptConnectedDmInvites).
    await jo.getByTestId('dms').getByRole('link', { name: /Kim/ }).click()
    await expect(jo).toHaveURL(/\/messages\/./, { timeout: 30_000 })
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

    // Videos use the same private media path and only fetch the clip after Play.
    await kim.getByTestId('chat-photo-input').setInputFiles(clip)
    const received = jo.getByTestId('messages').getByTestId('attachment-video')
    await expect(received.getByRole('button', { name: 'Play video' })).toBeVisible({
      timeout: 30000,
    })
    await expect(received.locator('video')).toHaveCount(0)
    await received.getByRole('button', { name: 'Play video' }).click()
    const player = received.locator('video')
    await expect
      .poll(() => player.evaluate((v) => (v as HTMLVideoElement).readyState))
      .toBeGreaterThanOrEqual(2)
    await player.evaluate(async (v) => {
      ;(v as HTMLVideoElement).currentTime = 0.5
      await (v as HTMLVideoElement).play()
    })
    await expect
      .poll(() => player.evaluate((v) => (v as HTMLVideoElement).currentTime))
      .toBeGreaterThan(0.5)
    await received.evaluate((el) => {
      el.style.display = 'none'
    })
    await expect.poll(() => player.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true)
    await received.evaluate((el) => {
      el.style.display = ''
    })

    const sourceBefore = await player.getAttribute('src')
    await kim.getByLabel('Message', { exact: true }).fill('Video stays loaded')
    await kim.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(jo.getByTestId('messages')).toContainText('Video stays loaded')
    await expect(player).toHaveAttribute('src', sourceBefore!)

    await kim
      .getByTestId('chat-photo-input')
      .setInputFiles({ name: 'bad.avi', mimeType: 'video/x-msvideo', buffer: VIDEO })
    await expect(kim.getByTestId('chat-error')).toContainText('MP4, MOV or WebM')
    await kim.getByTestId('chat-photo-input').setInputFiles({
      name: 'big.webm',
      mimeType: 'video/webm',
      buffer: Buffer.alloc(24 * 1024 * 1024 + 1),
    })
    await expect(kim.getByTestId('chat-error')).toContainText('too big')

    await jo.goto('/home')
    await openProfileComposer(jo)
    await jo.getByTestId('post-photo-input').setInputFiles({
      ...clip,
      mimeType: clip.mimeType === 'video/quicktime' ? '' : clip.mimeType,
    })
    await jo.getByLabel('Share something').fill('Video post')
    await publishAndViewHome(jo)
    await expect(jo.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
    const videoPost = jo.getByTestId('post').filter({ hasText: 'Video post' })
    await expect(videoPost.getByRole('button', { name: 'Play video' })).toBeVisible({
      timeout: 30000,
    })
    await videoPost.getByRole('button', { name: 'Play video' }).click()
    await expect
      .poll(() => videoPost.locator('video').evaluate((v) => (v as HTMLVideoElement).readyState))
      .toBeGreaterThanOrEqual(2)
    await jo.screenshot({ path: '/tmp/heard-video-mobile.png' })
    await jo.setViewportSize({ width: 1440, height: 1000 })
    await videoPost.scrollIntoViewIfNeeded()
    await jo.screenshot({ path: '/tmp/heard-video-desktop.png' })
    await videoPost.locator('.mobile-post-copy').click()
    const focus = jo.getByTestId('focused-post')
    await focus.getByLabel('Post options').click()
    await focus.getByRole('button', { name: 'Edit post', exact: true }).click()
    await focus.getByLabel('Edit post text').fill('Edited video')
    await focus.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(focus.getByLabel('Edit post text')).toHaveCount(0)
    await expect(focus.getByRole('button', { name: 'Play video' })).toBeVisible()
    await focus.getByRole('button', { name: 'Play video' }).click()
    await expect
      .poll(() => focus.locator('video').evaluate((v) => (v as HTMLVideoElement).readyState))
      .toBeGreaterThanOrEqual(2)
    await focus.getByLabel('Post options').click()
    await focus.getByRole('button', { name: 'Edit post', exact: true }).click()
    await focus.getByRole('button', { name: 'Remove video', exact: true }).click()
    await focus.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(focus.getByLabel('Edit post text')).toHaveCount(0)
    await expect(focus.getByTestId('attachment-video')).toHaveCount(0)

    await jo.context().close()
    await kim.context().close()
  })
}

test('profile introduction: encrypted video, explicit public sharing and animated avatar acceptance', async ({
  browser,
}) => {
  const stamp = Date.now().toString(36)
  const username = `intro_${stamp}`
  const owner = await person(browser, username, 'Intro tester')
  const visitor = await (await browser.newContext()).newPage()
  // No paid provider calls: exercise the UI with a deterministic generated clip.
  let generations = 0
  await owner.route('**/api/avatar-animation*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (req.method() === 'POST') {
      expect(req.postDataJSON().consent).toBe(true)
      expect(req.postDataJSON().provider).toBe('google')
      generations++
      await route.fulfill({ json: { id: '986f6811-5268-4e62-8aa4-e98bbdff4f8e' }, status: 202 })
    } else if (url.searchParams.has('download'))
      await route.fulfill({ body: VIDEO, contentType: 'video/webm' })
    else if (url.searchParams.has('id')) await route.fulfill({ json: { status: 'ready' } })
    else await route.fulfill({ json: { enabled: true, provider: 'google' } })
  })
  await owner.goto('/settings/profile')
  await owner.locator('#photo').setInputFiles({
    name: 'avatar.png',
    mimeType: 'image/png',
    buffer: await sharp({ create: { width: 64, height: 64, channels: 3, background: '#7369ac' } })
      .png()
      .toBuffer(),
  })
  await owner.getByRole('button', { name: 'Save profile', exact: true }).click()
  await expect(owner.getByRole('status')).toHaveText('Profile saved.')
  await owner.goto(`/u/${username}`)
  await expect(owner.getByTestId('posts')).toContainText('Updated my profile photo', {
    timeout: 30_000,
  })
  await owner.getByRole('button', { name: 'Enlarge profile photo' }).click()
  const profilePhoto = owner.getByRole('dialog', { name: 'Full-size profile photo' })
  await expect(profilePhoto).toBeVisible()
  await expect(profilePhoto.locator('img')).toBeVisible()
  await owner.keyboard.press('Escape')
  await expect(profilePhoto).not.toBeVisible()
  await owner.goto('/settings/profile')
  await expect(owner.getByTestId('profile-bio-input')).toBeEnabled()
  await owner.getByTestId('profile-bio-input').fill('A little about me. I love the ocean.')
  await owner
    .getByLabel('Choose intro video')
    .setInputFiles({ name: 'intro.webm', mimeType: 'video/webm', buffer: VIDEO })
  await expect(owner.getByRole('button', { name: 'Remove intro video' })).toBeVisible()
  const generate = owner.getByRole('button', { name: 'Generate animation' })
  await expect(generate).toBeDisabled()
  expect(generations).toBe(0)
  await owner.getByRole('checkbox', { name: /I agree to send my saved photo to Google/ }).check()
  await generate.click()
  await expect(owner.getByRole('button', { name: 'Use animation' })).toBeVisible({
    timeout: 30_000,
  })
  expect(generations).toBe(1)
  await owner.getByRole('button', { name: 'Use animation' }).click()
  await owner.getByRole('button', { name: 'Save profile', exact: true }).click()
  await expect(owner.getByRole('status')).toHaveText('Profile saved.', { timeout: 30_000 })
  await owner.goto(`/u/${username}`)
  await expect(owner.getByTestId('profile-bio')).toHaveText('A little about me. I love the ocean.')
  await expect(owner.getByRole('button', { name: 'Play animated avatar' })).toBeVisible()
  await owner.getByRole('button', { name: 'Play video', exact: true }).click()
  await expect(owner.locator('video[aria-label="Video player"]')).toHaveJSProperty('readyState', 4)
  await owner.setViewportSize({ width: 1440, height: 1000 })
  await owner.screenshot({ path: '/tmp/heard-intro-desktop.png' })
  await visitor.goto(`/p/${username}`)
  await expect(visitor.getByTestId('public-status')).toContainText('not public')
  await owner.goto('/settings')
  owner.on('dialog', (d) => d.accept())
  await owner.getByTestId('public-toggle').click()
  await expect(owner.getByTestId('public-toggle')).toBeChecked()
  await owner.goto('/settings/profile')
  await expect(owner.getByTestId('profile-bio-input')).toHaveValue(
    'A little about me. I love the ocean.',
  )
  // Enabling a public profile does not silently publish the encrypted introduction.
  await visitor.reload()
  await expect(visitor.getByTestId('public-bio')).toHaveCount(0)
  await owner.getByRole('checkbox', { name: /Also show this introduction/ }).check()
  await owner.getByRole('button', { name: 'Save profile', exact: true }).click()
  await expect(owner.getByRole('status')).toHaveText('Profile saved.', { timeout: 30_000 })
  await visitor.reload()
  await expect(visitor.getByTestId('public-bio')).toHaveText('A little about me. I love the ocean.')
  await visitor.getByRole('button', { name: 'Enlarge profile photo' }).click()
  await expect(visitor.getByRole('dialog', { name: 'Full-size profile photo' })).toBeVisible()
  await visitor.getByRole('button', { name: 'Close photo' }).click()
  await expect(visitor.getByLabel('Profile introduction')).toBeVisible()
  await owner.getByTestId('profile-bio-input').fill('My publicly shared bio')
  await owner.getByRole('button', { name: 'Save profile', exact: true }).click()
  await expect(owner.getByRole('status')).toHaveText('Profile saved.')
  await visitor.reload()
  await expect(
    visitor.getByText('Updated my bio\n\nMy publicly shared bio', { exact: true }),
  ).toBeVisible()

  await owner.getByRole('checkbox', { name: /Also show this introduction/ }).uncheck()
  await owner.getByRole('button', { name: 'Remove intro video' }).click()
  await owner.getByRole('button', { name: 'Remove animated avatar' }).click()
  await owner.getByTestId('profile-bio-input').fill('Updated introduction')
  await owner.getByRole('button', { name: 'Save profile', exact: true }).click()
  await expect(owner.getByRole('status')).toHaveText('Profile saved.', { timeout: 30_000 })
  await visitor.reload()
  await expect(visitor.getByTestId('public-bio')).toHaveCount(0)
  await owner.goto(`/u/${username}`)
  await expect(owner.getByTestId('profile-bio')).toHaveText('Updated introduction')
  await expect(owner.getByTestId('post').filter({ hasText: 'Updated my bio' })).toHaveCount(3)
  await expect(visitor.getByText('Updated introduction', { exact: true })).toHaveCount(0)
  await owner.goto('/settings/profile')
  await owner.getByRole('button', { name: 'Save profile', exact: true }).click()
  await expect(owner.getByRole('status')).toHaveText('Profile saved.')
  await owner.goto(`/u/${username}`)
  await expect(owner.getByTestId('post').filter({ hasText: 'Updated my bio' })).toHaveCount(3)
  await expect(owner.getByRole('button', { name: 'Play video' })).toHaveCount(0)
  await owner.context().close()
  await visitor.context().close()
})

test('video without a poster shows a locally generated image before playing', async ({ page }) => {
  await join(page, `poster${Date.now()}`, 'Poster test')
  await openProfileComposer(page)
  await page.getByTestId('post-photo-input').setInputFiles({
    name: 'clip.webm',
    mimeType: 'video/webm',
    buffer: VIDEO,
  })
  await page.getByLabel('Share something').fill('Original video')
  await publishAndViewHome(page)
  await expect(page.getByTestId('post').filter({ hasText: 'Original video' })).toBeVisible()
  await page.evaluate(async () => {
    const heard = (window as unknown as { __heard: import('@heard/core').HeardClient }).__heard
    const roomId = heard.profileRoomId!
    const original = heard.matrix
      .getRoom(roomId)!
      .getLiveTimeline()
      .getEvents()
      .find((e) => e.getType() === 'au.heard.post' && e.getContent().body === 'Original video')!
    const content = structuredClone(original.getContent())
    delete content.videos[0].thumbnail
    content.body = 'Missing poster'
    await heard.matrix.sendEvent(roomId, 'au.heard.post' as never, content as never)
  })
  const post = page.getByTestId('post').filter({ hasText: 'Missing poster' })
  await post.scrollIntoViewIfNeeded()
  const preview = post.getByRole('img', { name: 'Video preview' })
  await expect(preview).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => preview.evaluate((v) => (v as HTMLImageElement).naturalWidth)).toBe(160)
  await expect(preview).toHaveJSProperty('complete', true)
  await expect(post.locator('video')).toHaveCount(0)
  await post.getByRole('button', { name: 'Play video' }).click()
  await expect(post.getByLabel('Video player')).toBeVisible()
})
