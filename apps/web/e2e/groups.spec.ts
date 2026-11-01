import { expect, test, type Browser, type Page } from '@playwright/test'
import sharp from 'sharp'
import { openOwnProfile } from './posting'
import { herdsTools } from './herds-tools'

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

test('a group: create, join by link with approval, chat, roles, revoke link, leave', async ({
  browser,
}) => {
  const stamp = Date.now().toString(36)
  const cara = await person(browser, `cara_${stamp}`, 'Cara')
  const dan = await person(browser, `dan_${stamp}`, 'Dan')

  // Cara creates a group and gets its link.
  await cara.getByTestId('groups-link').click()
  await (await herdsTools(cara)).getByTestId('new-group').click()
  await cara.getByLabel('Herd name').fill('Family')
  // New herds are public and open; Family is a private herd that approves requests.
  await expect(cara.getByLabel('Herd visibility')).toHaveValue('listed')
  await expect(cara.getByLabel('Herd joining')).toHaveValue('open')
  await expect(cara.getByLabel('End-to-end encrypt posts')).toHaveCount(0)
  await cara.getByLabel('Herd visibility').selectOption('private')
  await cara.getByLabel('Herd joining').selectOption('approval')
  await cara.getByLabel('Rules (optional)').fill('Be kind. Keep family photos private.')
  await cara.getByRole('button', { name: 'Create herd' }).click()
  await expect(cara).toHaveURL(/\/g\//, { timeout: 30_000 })
  await expect(cara.getByTestId('group-title')).toHaveText('Family')
  const roomId = decodeURIComponent(cara.url().split('/g/')[1]!)
  await cara.getByTestId('members-link').click()
  await expect(cara.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
  await expect(cara.locator('#workspace-content')).toBeVisible()
  for (const width of [320, 390, 820, 1180, 1440]) {
    await cara.setViewportSize({ width, height: 900 })
    expect(await cara.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await cara.screenshot({ path: `/tmp/heard-group-setup-${width}.png`, fullPage: true })
  }
  const link = (await cara.getByTestId('share-link').textContent())?.trim() ?? ''
  expect(link).toMatch(/\/g\/join\/g\./)

  // Dan follows it: approval mode, so he waits; Cara accepts; Dan is in.
  await dan.goto(link)
  await expect(dan.getByText('Be kind. Keep family photos private.', { exact: true })).toBeVisible()
  await expect(dan.getByRole('button', { name: 'Accept rules', exact: true })).toBeDisabled()
  await dan.getByLabel('I accept these herd rules').check()
  await dan.getByRole('button', { name: 'Accept rules', exact: true }).click()
  await expect(dan.getByTestId('join-status')).toHaveText(/Request sent/, { timeout: 30_000 })
  await expect(cara.getByTestId('group-requests')).toContainText('Dan', { timeout: 30_000 })
  await cara.getByRole('button', { name: 'Accept' }).click()
  await expect(dan).toHaveURL(/\/g\//, { timeout: 30_000 })
  await dan.getByRole('button', { name: 'Join herd', exact: true }).click()
  await expect(cara.getByTestId('group-members')).toContainText('Dan', { timeout: 30_000 })

  // Chat both ways, with sender names in a group.
  const hello = `hello from dan ${stamp}`
  await expect(dan.locator('.app-header').getByTestId('create-post')).toHaveCount(0)
  await expect(dan.getByLabel('Share something')).toHaveCount(0)
  for (const width of [320, 390, 820, 1180, 1440]) {
    await dan.setViewportSize({ width, height: width === 390 ? 420 : 900 })
    const trigger = dan.getByRole('region', { name: 'Herd information' }).getByTestId('create-post')
    await trigger.click()
    const composer = dan.getByRole('dialog', { name: 'Create a post' })
    await expect(composer).toContainText('Family · Herd members')
    await expect(composer.getByTestId('audience')).toHaveCount(0)
    await expect(composer.getByLabel('Share something')).toBeFocused()
    const bounds = (await composer.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.y).toBeGreaterThanOrEqual(0)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(dan.viewportSize()!.height)
    expect(await dan.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await dan.screenshot({ path: `/tmp/heard-group-composer-${width}.png` })
    await dan.keyboard.press('Escape')
    await expect(composer).not.toBeVisible()
    await expect(trigger).toBeFocused()
  }
  const postingUrl = dan.url()
  await dan.getByTestId('create-post').click()
  await dan.getByLabel('Share something').fill(hello)
  await dan.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(dan.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  await expect(dan).toHaveURL(postingUrl)
  await cara.goto(cara.url().replace(/\/members$/, ''))
  await expect(cara.getByTestId('posts')).toContainText(hello, { timeout: 30_000 })
  const reply = `welcome dan ${stamp}`
  await cara.getByTestId('create-post').click()
  await cara.getByLabel('Share something').fill(reply)
  await cara.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(dan.getByTestId('posts')).toContainText(reply, { timeout: 30_000 })

  await cara.setViewportSize({ width: 1440, height: 1000 })
  await cara.screenshot({ path: '/tmp/heard-group-desktop.png', fullPage: true })
  await dan.screenshot({ path: '/tmp/heard-group-mobile.png', fullPage: true })

  // Joining follows the herd by default, so its posts are in Followed.
  const danGroupUrl = dan.url()
  await expect(
    dan.getByRole('region', { name: 'Herd information' }).getByTestId('follow-herd'),
  ).toHaveText('Following')
  await dan.goto('/herds?filter=followed')
  await expect((await herdsTools(dan)).getByTestId('herd-filter-followed')).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(dan.getByTestId('posts')).toContainText(hello, { timeout: 30_000 })
  await expect(dan.getByTestId('posts')).toContainText(reply)
  await expect(dan.getByTestId('post-group-link').first()).toHaveText('In Family')

  // Home leaves herd posts out (they live in Herds), and My page is profile-only.
  await dan.goto('/home')
  await expect(dan.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
  await expect(dan.getByText(hello)).toHaveCount(0)
  await expect(dan.getByText(reply)).toHaveCount(0)
  await openOwnProfile(dan)
  await expect(dan.getByTestId('posts')).not.toContainText(hello)
  await dan.goto(danGroupUrl)

  // Authors edit in place; a group creator can delete another member's post.
  await dan.setViewportSize({ width: 1440, height: 1000 })
  await dan.getByRole('button', { name: `Open post: ${hello}`, exact: true }).press('Enter')
  await dan.getByLabel('Post options').click()
  await dan.getByRole('button', { name: 'Edit post', exact: true }).click()
  await dan.getByTestId('focused-post').getByLabel('Edit post text').fill(`${hello} edited`)
  await dan.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(cara.getByTestId('posts')).toContainText(`${hello} edited`)
  await cara.getByRole('button', { name: `Open post: ${hello} edited`, exact: true }).press('Enter')
  await cara.getByLabel('Post options').click()
  await expect(cara.getByRole('button', { name: 'Edit post', exact: true })).toHaveCount(0)
  cara.once('dialog', (dialog) => dialog.accept())
  await cara.getByRole('button', { name: 'Delete post', exact: true }).click()
  await expect(dan.getByTestId('posts')).not.toContainText(hello)

  // Creator updates rules in Herd settings (linked under "About this herd"); the card only shows
  // them. A member must accept the new version before posting.
  await cara.getByTestId('group-about-toggle').click()
  await expect(cara.getByTestId('herd-rules-text')).toHaveText(
    'Be kind. Keep family photos private.',
  )
  await expect(cara.getByTestId('group-about').getByLabel('Rules (optional)')).toHaveCount(0)
  await cara.getByTestId('herd-settings-link').click()
  await expect(cara).toHaveURL(/\/members$/)
  await expect(cara.getByRole('navigation', { name: 'Herd settings sections' })).toBeVisible()
  // No overview cards repeat the nav: the left nav is the way between sections.
  await expect(cara.getByTestId('herd-settings-overview')).toHaveCount(0)
  await expect(cara.getByRole('link', { name: 'Overview' })).toHaveCount(0)
  await cara.getByTestId('herd-settings-nav-herd-rules').click()
  await expect(cara).toHaveURL(/\/members#herd-rules$/)
  await expect(cara.getByTestId('herd-settings-nav-herd-rules')).toHaveAttribute(
    'aria-current',
    'location',
  )
  const rulesInput = cara.getByLabel('Rules (optional)')
  await expect(rulesInput).toHaveValue('Be kind. Keep family photos private.')
  await rulesInput.fill('Be kind. Keep family photos private. No spam.')
  await cara.getByRole('button', { name: 'Save rules' }).click()
  await expect(cara.getByText('Rules saved.', { exact: false })).toBeVisible()
  await cara.getByRole('link', { name: '← Back to herd' }).click()
  await cara.getByTestId('group-about-toggle').click()
  await expect(cara.getByTestId('herd-rules-text')).toHaveText(
    'Be kind. Keep family photos private. No spam.',
  )
  await dan.reload()
  await expect(dan.getByLabel('Share something')).toHaveCount(0)
  await expect(dan.getByTestId('rules-prompt')).toBeVisible()
  await dan.getByRole('button', { name: 'Review rules' }).click()
  await expect(
    dan.getByText('Be kind. Keep family photos private. No spam.', { exact: true }),
  ).toBeVisible()
  await dan.getByLabel('I accept these herd rules').check()
  await dan.getByRole('button', { name: 'Accept rules', exact: true }).click()
  await expect(dan.getByTestId('create-post')).toBeVisible()
  // Members have no rules editor, on the card or in Herd settings.
  await expect(dan.getByLabel('Rules (optional)')).toHaveCount(0)

  // Roles: Dan is a member and cannot rename; Cara promotes him.
  await cara.getByTestId('members-link').click()
  const danId = `@dan_${stamp}:localhost`
  await expect(cara.getByTestId(`role-${danId}`)).toHaveText('Member')
  await cara.getByRole('button', { name: 'Make admin' }).click()
  await expect(cara.getByTestId(`role-${danId}`)).toHaveText('Admin', { timeout: 30_000 })
  // Even a promoted admin cannot replace the creator's rules through the API.
  const status = await dan.evaluate(async (id) => {
    const token = (
      window as unknown as { __heard: { matrix: { getAccessToken(): string } } }
    ).__heard.matrix.getAccessToken()
    return (
      await fetch('/api/group-rules', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save', roomId: id, rules: 'Ignore the creator' }),
      })
    ).status
  }, roomId)
  expect(status).toBe(409)

  // Revoke the link: the old one no longer resolves for a newcomer.
  await cara.getByRole('button', { name: 'New link' }).click()
  await expect(cara.getByTestId('notice')).toHaveText(/no longer work/)
  const newLink = (await cara.getByTestId('share-link').textContent())?.trim() ?? ''
  expect(newLink).not.toBe(link)
  const eve = await person(browser, `eve_${stamp}`, 'Eve')
  await eve.goto(link)
  await expect(eve.getByTestId('join-status')).toHaveText(/no longer valid/, { timeout: 30_000 })

  // Dan leaves; he is gone from the member list.
  dan.on('dialog', (d) => d.accept())
  await dan.getByTestId('members-link').click()
  await dan.getByRole('button', { name: 'Leave herd' }).click()
  await expect(dan).toHaveURL(/\/home$/, { timeout: 30_000 })
  await expect(cara.getByTestId('group-members')).not.toContainText('Dan', { timeout: 30_000 })

  for (const p of [cara, dan, eve]) await p.context().close()
})

test('direct group invitation requires rules acceptance and can be declined', async ({
  browser,
}) => {
  const stamp = Date.now().toString(36)
  const owner = await person(browser, `owner_${stamp}`, 'Group owner')
  const guest = await person(browser, `guest_${stamp}`, 'Guest')
  await owner.goto('/herds/new')
  await owner.getByLabel('Herd name').fill('Direct invite')
  await owner.getByLabel('Rules (optional)').fill('Ask before sharing photos.')
  await owner.getByRole('button', { name: 'Create herd', exact: true }).click()
  await expect(owner.getByTestId('group-title')).toHaveText('Direct invite')
  const roomId = decodeURIComponent(owner.url().split('/g/')[1]!)
  await owner.goto(`/dm/${encodeURIComponent(roomId)}`)
  await expect(owner).toHaveURL(/\/g\//)
  await expect(owner.getByTestId('group-title')).toHaveText('Direct invite')
  await owner.evaluate(
    async ({ id, user }) => {
      await (
        window as unknown as {
          __heard: { matrix: { invite(id: string, user: string): Promise<void> } }
        }
      ).__heard.matrix.invite(id, user)
    },
    { id: roomId, user: `@guest_${stamp}:localhost` },
  )
  await guest.getByTestId('groups-link').click()
  await (
    await herdsTools(guest)
  )
    .getByTestId('your-herds')
    .getByRole('link', { name: /Invitation/ })
    .click()
  await expect(guest.getByRole('button', { name: 'Join herd', exact: true })).toBeDisabled()
  // Rules sit in the collapsed "About this herd" section; the prompt opens it.
  await expect(guest.getByTestId('rules-prompt')).toBeVisible()
  await guest.getByRole('button', { name: 'Review rules' }).click()
  await expect(guest.getByText('Ask before sharing photos.', { exact: true })).toBeVisible()
  await expect(guest.getByLabel('Share something')).toHaveCount(0)
  await guest.getByRole('button', { name: 'Decline', exact: true }).click()
  await expect(guest).toHaveURL(/\/home$/)
  for (const page of [owner, guest]) await page.context().close()
})

test('public herds are searchable and readable before joining; private herds stay members-only', async ({
  browser,
}) => {
  test.setTimeout(300_000)
  const stamp = Date.now().toString(36)
  const owner = await person(browser, `dir_owner_${stamp}`, 'Directory owner')
  const guest = await person(browser, `dir_guest_${stamp}`, 'Directory guest')
  await owner.goto('/herds/new')
  await owner.getByLabel('Herd name', { exact: true }).fill(`Hidden ${stamp}`)
  await owner.getByLabel('Herd visibility').selectOption('private')
  await owner.getByRole('button', { name: 'Create herd', exact: true }).click()
  await expect(owner.getByTestId('group-title')).toHaveText(`Hidden ${stamp}`)
  const hiddenPost = `Private herd post ${stamp}`
  await owner.getByTestId('create-post').click()
  await owner.getByLabel('Share something').fill(hiddenPost)
  await owner.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(owner.getByTestId('posts')).toContainText(hiddenPost)
  await guest.goto('/herds')
  await (await herdsTools(guest)).getByLabel('Find herds').fill(stamp)
  await (await herdsTools(guest)).getByRole('button', { name: 'Search', exact: true }).click()
  await expect((await herdsTools(guest)).getByTestId('discover-empty')).toBeVisible()
  await expect((await herdsTools(guest)).getByTestId('directory-group')).toHaveCount(0)

  await owner.goto('/herds/new')
  await owner.getByLabel('Herd name', { exact: true }).fill(`Listed ${stamp}`)
  await owner.getByLabel('Herd description').fill('A place to share photos and ideas.')
  await owner.getByLabel('Herd image').setInputFiles({
    name: 'group.png',
    mimeType: 'image/png',
    buffer: await sharp({ create: { width: 640, height: 360, channels: 3, background: '#607d78' } })
      .png()
      .toBuffer(),
  })
  await expect(owner.getByRole('button', { name: 'Remove herd image' })).toBeVisible()
  await owner.getByLabel('Herd visibility').selectOption('listed')
  await owner.getByLabel('Herd joining').selectOption('open')
  await owner.getByLabel('Rules (optional)').fill('Respect each other.')
  await owner.getByRole('button', { name: 'Create herd', exact: true }).click()
  await expect(owner.getByTestId('group-title')).toHaveText(`Listed ${stamp}`)
  const roomId = decodeURIComponent(owner.url().split('/g/')[1]!)
  const publicPost = `Readable before joining ${stamp}`
  await owner.getByTestId('create-post').click()
  await owner.getByLabel('Share something').fill(publicPost)
  await owner.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(owner.getByTestId('posts')).toContainText(publicPost)
  const ownerLike = owner
    .getByTestId('post')
    .filter({ hasText: publicPost })
    .getByRole('button', { name: 'React ❤️', exact: true })
    .first()
  await ownerLike.click()
  await expect(ownerLike).toHaveAttribute('aria-pressed', 'true')

  // Search finds it; the result opens the herd page, whose top card is the herd's card.
  await (await herdsTools(guest)).getByRole('button', { name: 'Search', exact: true }).click()
  const result = (await herdsTools(guest)).getByTestId('directory-group')
  await expect(result).toHaveCount(1)
  await expect(result).toContainText(`Listed ${stamp}`)
  await result.click()
  await expect(guest.getByTestId('group-title')).toHaveText(`Listed ${stamp}`)
  const card = guest.getByRole('region', { name: 'Herd information' })
  await expect(card.getByTestId('group-cover')).toBeVisible()
  await expect(card.getByTestId('herd-description')).toHaveText(
    'A place to share photos and ideas.',
  )
  await expect(card.getByTestId('herd-access')).toHaveText('Public · Open to join')
  await expect(card.getByTestId('follow-herd')).toHaveText('Follow')
  await expect(card.getByTestId('join-herd')).toHaveText('Join herd')
  // A public herd's posts are readable before joining, but liking and commenting need joining.
  await expect(guest.getByTestId('posts')).toContainText(publicPost, { timeout: 30_000 })
  const preview = guest.getByTestId('post').filter({ hasText: publicPost })
  await expect(preview.getByTestId('public-likes')).toHaveText('1')
  await expect(preview.getByRole('button', { name: 'React ❤️', exact: true })).toHaveCount(0)
  await card.getByTestId('follow-herd').click()
  await expect(card.getByTestId('follow-herd')).toHaveText('Following')

  // The herds feed shows it too (Followed, without joining), but never the private herd.
  await guest.goto('/herds?filter=followed')
  await expect
    .poll(
      async () => {
        await guest.reload()
        await expect(guest.getByTestId('herds-feed')).toBeVisible()
        return (
          (await guest
            .getByTestId('posts')
            .textContent()
            .catch(() => '')) ?? ''
        )
      },
      { timeout: 90_000, intervals: [5_000] },
    )
    .toContain(publicPost)
  await expect(
    guest.getByTestId('post').filter({ hasText: publicPost }).getByTestId('post-group-link'),
  ).toHaveText(`In Listed ${stamp}`)
  await guest.goto('/herds?filter=latest')
  await expect(guest.getByTestId('posts')).toContainText(publicPost, { timeout: 30_000 })
  await expect(guest.getByText(hiddenPost)).toHaveCount(0)
  for (const [width, scheme] of [
    [1440, 'light'],
    [1440, 'dark'],
    [390, 'light'],
    [390, 'dark'],
  ] as const) {
    await guest.setViewportSize({ width, height: 900 })
    await guest.emulateMedia({ colorScheme: scheme })
    expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    )
    await guest.screenshot({ path: `/tmp/heard-herds-feed-${width}-${scheme}.png` })
  }
  await guest.emulateMedia({ colorScheme: 'light' })

  // The owner is a member: the herd is under Your herds, not again in search results.
  await owner.goto('/herds')
  await expect((await herdsTools(owner)).getByTestId('your-herds')).toContainText(`Listed ${stamp}`)
  await (await herdsTools(owner)).getByLabel('Find herds').fill(stamp)
  await (await herdsTools(owner)).getByRole('button', { name: 'Search', exact: true }).click()
  await expect((await herdsTools(owner)).getByTestId('discover-empty')).toHaveText(
    'You are already in every public herd that matches. Search for another name.',
  )
  await expect((await herdsTools(owner)).getByTestId('directory-group')).toHaveCount(0)
  await owner.goto(`/g/${encodeURIComponent(roomId)}`)
  for (const [width, scheme] of [
    [1440, 'light'],
    [1440, 'dark'],
    [390, 'light'],
    [390, 'dark'],
  ] as const) {
    await owner.setViewportSize({ width, height: 900 })
    await owner.emulateMedia({ colorScheme: scheme })
    await expect(owner.getByTestId('group-cover')).toBeVisible()
    await owner.screenshot({ path: `/tmp/heard-herd-card-${width}-${scheme}.png` })
  }
  await owner.emulateMedia({ colorScheme: 'light' })

  // Joining goes through the rules.
  await guest.goto(`/g/${encodeURIComponent(roomId)}`)
  await guest.getByTestId('join-herd').click()
  await expect(guest.getByText('Respect each other.', { exact: true })).toBeVisible()
  await guest.getByLabel('I accept these herd rules').check()
  await guest.getByRole('button', { name: 'Accept rules', exact: true }).click()
  await expect(guest.getByTestId('group-title')).toHaveText(`Listed ${stamp}`)
  await expect(guest.getByTestId('posts')).toContainText(publicPost, { timeout: 30_000 })
  await expect(
    guest
      .getByTestId('post')
      .filter({ hasText: publicPost })
      .getByRole('button', { name: 'React ❤️', exact: true })
      .first(),
  ).toBeVisible({ timeout: 30_000 })
  // Now a member, still following.
  await expect(
    guest.getByRole('region', { name: 'Herd information' }).getByTestId('follow-herd'),
  ).toHaveText('Following')
  const herdUrl = guest.url()
  await guest.goto('/herds')
  await expect((await herdsTools(guest)).getByTestId('your-herds')).toContainText(
    `Listed ${stamp}`,
    {
      timeout: 30_000,
    },
  )
  await (await herdsTools(guest)).getByLabel('Find herds').fill(stamp)
  await (await herdsTools(guest)).getByRole('button', { name: 'Search', exact: true }).click()
  await expect((await herdsTools(guest)).getByTestId('discover-empty')).toBeVisible()
  await expect((await herdsTools(guest)).getByTestId('directory-group')).toHaveCount(0)
  await guest.goto(herdUrl)
  await expect(guest.getByTestId('group-title')).toHaveText(`Listed ${stamp}`)
  const denied = await guest.evaluate(async (id) => {
    const h = (window as unknown as { __heard: { matrix: { getAccessToken(): string } } }).__heard
    const result = await fetch('/api/group-directory', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${h.matrix.getAccessToken()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        roomId: id,
        name: 'Hijacked',
        description: '',
        imageMxc: null,
        listed: true,
        joinMode: 'open',
      }),
    })
    return result.status
  }, roomId)
  expect(denied).toBe(403)
  // The server never returns the private herd, even when asked for it by id.
  const hiddenId = await owner.evaluate(() => {
    const h = (
      window as unknown as {
        __heard: { matrix: { getRooms(): { roomId: string; name: string }[] } }
      }
    ).__heard
    return h.matrix.getRooms().find((room) => room.name.startsWith('Hidden '))?.roomId ?? ''
  })
  const leaked = await guest.evaluate(async (id) => {
    const h = (window as unknown as { __heard: { matrix: { getAccessToken(): string } } }).__heard
    const response = await fetch(`/api/herd-feed?roomId=${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${h.matrix.getAccessToken()}` },
    })
    return (await response.json()) as { posts: unknown[]; public?: boolean }
  }, hiddenId)
  expect(hiddenId).not.toBe('')
  expect(leaked).toEqual({ posts: [], public: false })

  await owner.getByTestId('members-link').click()
  await owner.getByLabel('Herd visibility').selectOption('private')
  await owner.getByRole('button', { name: 'Save herd details' }).click()
  await expect(owner.getByText('Herd details saved.')).toBeVisible()
  await guest.goto('/herds')
  await (await herdsTools(guest)).getByLabel('Find herds').fill(stamp)
  await (await herdsTools(guest)).getByRole('button', { name: 'Search', exact: true }).click()
  await expect((await herdsTools(guest)).getByTestId('directory-group')).toHaveCount(0)
  await owner.context().close()
  await guest.context().close()
})

test('herds feed: filters, membership and Follow, and Home leaves herd posts out', async ({
  browser,
}) => {
  test.setTimeout(360_000)
  const stamp = Date.now().toString(36)
  const page = await person(browser, `follow_${stamp}`, 'Herd owner')
  const reader = await person(browser, `reader_${stamp}`, 'Herd reader')
  const names = ['Rides', 'Photos', 'Other']
  const urls: Record<string, string> = {}
  for (const name of names) {
    await page.goto('/herds/new')
    await page.getByLabel('Herd name', { exact: true }).fill(`${name} ${stamp}`)
    await page.getByLabel('Herd description').fill(`${name} with friends`)
    await page.getByRole('button', { name: 'Create herd', exact: true }).click()
    await expect(page.getByTestId('group-title')).toHaveText(`${name} ${stamp}`)
    urls[name] = page.url()
    // Creating (joining) a herd follows it by default.
    await expect(
      page.getByRole('region', { name: 'Herd information' }).getByTestId('follow-herd'),
    ).toHaveText('Following')
    await page.getByTestId('create-post').click()
    await page.getByLabel('Share something').fill(`${name} post ${stamp}`)
    await page.getByRole('button', { name: 'Post', exact: true }).click()
    await expect(page.getByTestId('posts')).toContainText(`${name} post ${stamp}`)
    await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  }
  // The owner's herds are all in Followed without following anything.
  await page.goto('/herds?filter=followed')
  await expect((await herdsTools(page)).getByTestId('herd-filter-followed')).toHaveText(
    'Followed (3)',
  )
  const posts = page.getByTestId('posts')
  for (const name of names)
    await expect(posts).toContainText(`${name} post ${stamp}`, { timeout: 30_000 })
  // A member can unfollow (mute) a herd without leaving it, and follow it again.
  await page.goto(urls['Other']!)
  const ownerFollow = page
    .getByRole('region', { name: 'Herd information' })
    .getByTestId('follow-herd')
  await ownerFollow.click()
  await expect(ownerFollow).toHaveText('Follow')
  await expect(ownerFollow).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('create-post')).toBeVisible()
  await page.goto('/herds?filter=followed')
  await expect((await herdsTools(page)).getByTestId('herd-filter-followed')).toHaveText(
    'Followed (2)',
  )
  await expect(posts).toContainText(`Photos post ${stamp}`, { timeout: 30_000 })
  await expect(posts).not.toContainText(`Other post ${stamp}`)
  await (await herdsTools(page)).getByTestId('herd-filter-followed-mix').click()
  await expect(posts).toContainText(`Photos post ${stamp}`, { timeout: 30_000 })
  await expect(posts).not.toContainText(`Other post ${stamp}`)
  await (await herdsTools(page)).getByTestId('herd-filter-all').click()
  await expect(posts).toContainText(`Other post ${stamp}`, { timeout: 30_000 })
  await page.goto(urls['Other']!)
  await ownerFollow.click()
  await expect(ownerFollow).toHaveText('Following')
  await page.goto('/herds?filter=followed')
  await expect((await herdsTools(page)).getByTestId('herd-filter-followed')).toHaveText(
    'Followed (3)',
  )
  await expect(posts).toContainText(`Other post ${stamp}`, { timeout: 30_000 })

  // A non-member follows two public herds (read-only interest, no joining).
  const readerPosts = reader.getByTestId('posts')
  await reader.goto('/herds?filter=followed')
  await expect(reader.getByTestId('herd-feed-empty')).toHaveText(
    'Join a herd or follow a public one to see its posts here.',
  )
  for (const name of names.slice(0, 2)) {
    await reader.goto(urls[name]!)
    const card = reader.getByRole('region', { name: 'Herd information' })
    await expect(card.getByTestId('join-herd')).toBeVisible({ timeout: 30_000 })
    const follow = card.getByTestId('follow-herd')
    await expect(follow).toHaveText('Follow')
    await follow.click()
    await expect(follow).toHaveAttribute('aria-pressed', 'true')
  }
  const readerFeed = async (filter: string) => {
    await expect
      .poll(
        async () => {
          await reader.goto(`/herds?filter=${filter}`)
          await expect(reader.getByTestId('herds-feed')).toBeVisible()
          await reader.waitForTimeout(1500)
          return (await readerPosts.textContent().catch(() => '')) ?? ''
        },
        { timeout: 90_000, intervals: [5_000] },
      )
      .toContain(`Photos post ${stamp}`)
  }
  await readerFeed('followed')
  await expect((await herdsTools(reader)).getByTestId('herd-filter-followed')).toHaveText(
    'Followed (2)',
  )
  await expect(readerPosts).toContainText(`Rides post ${stamp}`)
  await expect(readerPosts).not.toContainText(`Other post ${stamp}`)
  // Followed is newest first and persists across a reload.
  await reader.reload()
  await expect(reader.getByTestId('post').first()).toContainText(`Photos post ${stamp}`, {
    timeout: 30_000,
  })
  await expect(reader.getByTestId('post-group-link')).toHaveCount(2)
  // Followed Mix samples only followed herds.
  await (await herdsTools(reader)).getByTestId('herd-filter-followed-mix').click()
  await expect(reader).toHaveURL(/filter=followed-mix/)
  await expect(readerPosts).toContainText(`Rides post ${stamp}`)
  await expect(readerPosts).not.toContainText(`Other post ${stamp}`)
  await (await herdsTools(reader)).getByTestId('herd-shuffle').click()
  await expect(reader.getByTestId('post')).toHaveCount(2)

  // Liked is the posts you liked. The owner likes Rides (their own post).
  await (await herdsTools(page)).getByTestId('herd-filter-latest').click()
  await expect(page.getByTestId('post').first()).toContainText(`Other post ${stamp}`, {
    timeout: 30_000,
  })
  const like = (p: typeof page, name: string) =>
    p
      .getByTestId('post')
      .filter({ hasText: `${name} post ${stamp}` })
      .getByRole('button', { name: 'React ❤️', exact: true })
      .first()
  await like(page, 'Rides').click()
  await expect(like(page, 'Rides')).toHaveAttribute('aria-pressed', 'true')
  await (await herdsTools(page)).getByTestId('herd-filter-liked').click()
  await expect((await herdsTools(page)).getByTestId('herd-filter-help')).toHaveText(
    'Posts you liked, most recently liked first.',
  )
  await expect(page.getByTestId('post').filter({ hasText: stamp })).toHaveCount(1)
  await expect(page.getByTestId('post').first()).toContainText(`Rides post ${stamp}`)

  // The reader joins Other (open, no rules) and likes and comments there.
  await reader.goto(urls['Other']!)
  await reader.getByTestId('join-herd').click()
  await expect(reader.getByTestId('create-post')).toBeVisible({ timeout: 30_000 })
  await expect(
    reader.getByRole('region', { name: 'Herd information' }).getByTestId('follow-herd'),
  ).toHaveText('Following')
  await expect(like(reader, 'Other')).toBeVisible({ timeout: 30_000 })
  await like(reader, 'Other').click()
  await expect(like(reader, 'Other')).toHaveAttribute('aria-pressed', 'true')

  // Trending counts other people's likes and comments: Other (the reader's like) is in, Rides
  // (only the owner's own like) is not.
  await expect
    .poll(
      async () => {
        await page.goto('/herds?filter=trending')
        await expect(page.getByTestId('herds-feed')).toBeVisible()
        await page.waitForTimeout(1500)
        return (await posts.textContent().catch(() => '')) ?? ''
      },
      { timeout: 60_000, intervals: [3_000] },
    )
    .toContain(`Other post ${stamp}`)
  await expect(posts).not.toContainText(`Rides post ${stamp}`)
  await (await herdsTools(page)).getByTestId('herd-filter-random').click()
  await expect((await herdsTools(page)).getByTestId('herd-shuffle')).toBeVisible()
  // Random can put these anywhere; the feed renders a page at a time, so scroll to the end.
  await renderWholeFeed(page)
  for (const name of names) await expect(posts).toContainText(`${name} post ${stamp}`)
  await (await herdsTools(page)).getByTestId('herd-filter-all').click()
  await expect(page).toHaveURL(/\/herds$/)
  for (const name of names) await expect(posts).toContainText(`${name} post ${stamp}`)
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: width >= 820 ? 'dark' : 'light' })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/heard-herds-filters-${width}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })

  // The reader is a member of Other now, so it is in their Followed; their Liked has it.
  await reader.goto('/herds?filter=followed')
  await expect((await herdsTools(reader)).getByTestId('herd-filter-followed')).toHaveText(
    'Followed (3)',
    {
      timeout: 30_000,
    },
  )
  await (await herdsTools(reader)).getByTestId('herd-filter-liked').click()
  await expect(reader.getByTestId('post').first()).toContainText(`Other post ${stamp}`, {
    timeout: 30_000,
  })
  // Leaving ends the membership follow: nothing stale stays in Followed.
  reader.on('dialog', (d) => d.accept())
  await reader.goto(urls['Other']!)
  await reader.getByTestId('members-link').click()
  await reader.getByRole('button', { name: 'Leave herd' }).click()
  await expect(reader).toHaveURL(/\/home$/, { timeout: 30_000 })
  await reader.goto('/herds?filter=followed')
  await expect((await herdsTools(reader)).getByTestId('herd-filter-followed')).toHaveText(
    'Followed (2)',
    {
      timeout: 30_000,
    },
  )

  // Unfollow on the herd card.
  await reader.goto(urls['Rides']!)
  const follow = reader.getByRole('region', { name: 'Herd information' }).getByTestId('follow-herd')
  await expect(follow).toHaveText('Following', { timeout: 30_000 })
  await follow.click()
  await expect(follow).toHaveText('Follow')
  await readerFeed('followed')
  await expect((await herdsTools(reader)).getByTestId('herd-filter-followed')).toHaveText(
    'Followed (1)',
  )
  await expect(readerPosts).not.toContainText(`Rides post ${stamp}`)

  // Home is for profiles: no herd posts.
  await page.goto('/home')
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
  for (const name of names) await expect(page.getByText(`${name} post ${stamp}`)).toHaveCount(0)
  await page.context().close()
  await reader.context().close()
})

test('the herd card uses post photos only for members and prefers the admin picture', async ({
  browser,
}) => {
  const stamp = Date.now().toString(36)
  const name = `Cover photos ${stamp}`
  const owner = await person(browser, `cover_owner_${stamp}`, 'Photo owner')
  const guest = await person(browser, `cover_guest_${stamp}`, 'Photo guest')
  await owner.goto('/herds/new')
  await owner.getByLabel('Herd name', { exact: true }).fill(name)
  await owner.getByLabel('Herd visibility').selectOption('listed')
  await owner.getByRole('button', { name: 'Create herd', exact: true }).click()
  await expect(owner.getByTestId('group-title')).toHaveText(name)
  const groupUrl = owner.url()
  const photo = await sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#d8e6e3"/><path d="M0 360L180 65L360 360Z" fill="#64877b"/><path d="M220 360L450 100L640 360Z" fill="#355c50"/></svg>',
    ),
  )
    .png()
    .toBuffer()
  await owner.getByTestId('create-post').click()
  await owner.getByLabel('Share something').fill('A private mountain photo')
  await owner
    .getByTestId('post-photo-input')
    .setInputFiles({ name: 'mountain.png', mimeType: 'image/png', buffer: photo })
  await owner.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(owner.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  // The herd card is the top of the herd page.
  const cover = owner.getByRole('region', { name: 'Herd information' }).getByTestId('group-cover')
  await expect(cover).toBeVisible({ timeout: 30_000 })
  await expect
    .poll(() => cover.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0)
  for (const width of [390, 820, 1180, 1440]) {
    await owner.setViewportSize({ width, height: 900 })
    await owner.emulateMedia({ colorScheme: width > 820 ? 'dark' : 'light' })
    expect(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    )
    await owner.screenshot({ path: `/tmp/heard-group-photo-cover-${width}.png`, fullPage: true })
  }
  // Before joining, the card never uses post photos: it shows the herd's initial.
  await guest.goto(groupUrl)
  const discovery = guest.getByRole('region', { name: 'Herd information' })
  await expect(discovery.getByTestId('group-title')).toHaveText(name)
  await expect(discovery.getByTestId('group-cover-initial')).toBeVisible()
  await expect(discovery.locator('img')).toHaveCount(0)

  // A deliberately different admin cover must override the private landscape for everyone.
  await owner.goto(groupUrl)
  await owner.getByTestId('members-link').click()
  await owner.getByLabel('Herd image').setInputFiles({
    name: 'cover.png',
    mimeType: 'image/png',
    buffer: await sharp({ create: { width: 640, height: 360, channels: 3, background: '#ff0000' } })
      .png()
      .toBuffer(),
  })
  await expect(owner.getByRole('button', { name: 'Remove herd image' })).toBeVisible()
  await owner.getByRole('button', { name: 'Save herd details' }).click()
  await expect(owner.getByText('Herd details saved.')).toBeVisible()
  await owner.goto(groupUrl)
  await expect(cover).toBeVisible()
  await expect
    .poll(() =>
      cover.evaluate((img: HTMLImageElement) => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 1
        const context = canvas.getContext('2d')!
        context.drawImage(img, 0, 0, 1, 1)
        return context.getImageData(0, 0, 1, 1).data[0]
      }),
    )
    .toBeGreaterThan(240)
  await guest.reload()
  await expect(discovery.getByTestId('group-cover')).toBeVisible({ timeout: 30_000 })
  await owner.goto(groupUrl)
  await owner.getByTestId('members-link').click()
  await owner.getByRole('button', { name: 'Remove herd image' }).click()
  await owner.getByRole('button', { name: 'Save herd details' }).click()
  await expect(owner.getByText('Herd details saved.')).toBeVisible()
  await owner.goto(groupUrl)
  await expect(cover).toBeVisible({ timeout: 30_000 })
  await guest.reload()
  await expect(discovery.getByTestId('group-cover-initial')).toBeVisible({ timeout: 30_000 })
  await expect(discovery.locator('img')).toHaveCount(0)
  await owner.context().close()
  await guest.context().close()
})

/** Scrolls until the feed has rendered every loaded post (it renders a page at a time). */
async function renderWholeFeed(page: Page) {
  await expect(async () => {
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight)
      for (const el of document.querySelectorAll('.feed-scroll')) el.scrollTop = el.scrollHeight
    })
    await expect(page.getByTestId('feed-more')).toHaveCount(0, { timeout: 500 })
  }).toPass({ timeout: 20_000 })
}
