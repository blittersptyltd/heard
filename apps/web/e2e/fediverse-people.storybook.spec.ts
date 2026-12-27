import { expect, test } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(
    'Find people follows a remote address and still finds local people at ' + width,
    async ({ page }) => {
      const handle = 'river@town.example'
      const actor = 'https://town.example/users/river'
      const contact = {
        handle,
        actor,
        id: '73446968-22d4-439c-bb94-fabd7f7555f8',
        state: 'pending',
      }
      let following = false
      let posts = 0
      let checks = 0
      let approval = false
      const terms: string[] = []
      await page.route('**/api/ai-directory?*', async (route) => {
        terms.push(new URL(route.request().url()).searchParams.get('q')!)
        await route.fulfill({ json: { entries: [], posts: [], more: false } })
      })
      await page.route('**/api/activitypub/subscriptions*', async (route) => {
        const req = route.request()
        const query = new URL(req.url()).searchParams
        expect(req.headers().authorization).toBe('Bearer fixture-token')
        if (req.method() === 'POST') {
          expect(req.postDataJSON()).toEqual({ handle, actor })
          posts++
          following = true
          return route.fulfill({ status: 202, json: contact })
        }
        if (req.method() === 'DELETE') {
          expect(query.get('id')).toBe(contact.id)
          following = false
          return route.fulfill({ status: 204 })
        }
        if (query.has('id')) {
          checks++
          return route.fulfill({ json: { state: approval ? 'accepted' : 'requested' } })
        }
        if (query.get('handle') !== handle) return route.fulfill({ status: 404 })
        return route.fulfill({
          json: { name: 'River Green', handle, actor, subscription: following ? contact : null },
        })
      })
      await page.setViewportSize({ width, height: 850 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto(
        '/iframe.html?id=heard-app-header--home-discovery-flow&viewMode=story&globals=theme:' +
          (width === 320 || width === 1440 ? 'dark' : 'light'),
      )
      if (width < 1024) {
        await page.getByRole('button', { name: /^Page options/ }).click()
        await page.getByRole('menuitem', { name: 'Find people', exact: true }).click()
      } else await page.getByRole('button', { name: 'Find people', exact: true }).click()
      const field = page.getByRole('searchbox', { name: 'Find people' })
      await expect(field).toHaveAttribute('placeholder', /Fediverse handle/)
      await expect(page.getByText('Follow a Fediverse account')).toHaveCount(0)
      const panel = page.locator('#people-directory')
      await panel.screenshot({ path: '/tmp/heard-find-empty-' + width + '.png' })
      await field.fill('  @river@TOWN.EXAMPLE  ')
      await field.press('Enter')
      await expect(panel.getByRole('link', { name: /River Green/ })).toHaveAttribute('href', actor)
      expect(posts).toBe(0)
      expect(terms).toEqual([])
      const button = panel.getByRole('button', { name: /@river/ })
      await expect(button).toHaveText('Follow')
      await button.click()
      await expect(button).toHaveText('Requested')
      if (width === 390) await expect.poll(() => checks).toBeGreaterThan(0)
      await expect(button).toHaveText('Requested')
      approval = true
      await expect(button).toHaveText('Following')
      expect(posts).toBe(1)
      await panel.screenshot({ path: '/tmp/heard-find-result-' + width + '.png' })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      )
      await button.click()
      await expect(button).toHaveText('Follow')
      expect(following).toBe(false)
      await field.fill('none@town.example')
      await field.press('Enter')
      await expect(panel.getByRole('alert')).toContainText('No account found')
      await field.fill('@alex@heardme.app')
      await field.press('Enter')
      await expect(panel.getByRole('link', { name: 'Alex' })).toHaveAttribute('href', '/u/alex')
      expect(terms).toEqual(['alex'])
    },
  )
}

test('Following includes existing remote accounts and lets me cancel pending requests', async ({
  page,
}) => {
  const contact = {
    handle: 'river@town.example',
    actor: 'https://town.example/users/river',
    id: '73446968-22d4-439c-bb94-fabd7f7555f8',
    state: 'requested',
  }
  let active = true
  await page.route('**/api/activitypub/subscriptions*', async (route) => {
    if (route.request().method() === 'DELETE') {
      expect(new URL(route.request().url()).searchParams.get('id')).toBe(contact.id)
      active = false
      return route.fulfill({ status: 204 })
    }
    if (new URL(route.request().url()).searchParams.has('profile'))
      return route.fulfill({ json: {} })
    expect(new URL(route.request().url()).searchParams.get('contacts')).toBe('1')
    return route.fulfill({ json: { following: active ? [contact] : [] } })
  })
  await page.goto('/iframe.html?id=heard-profile-relationships--manage&viewMode=story')
  await page.getByRole('button', { name: '2 Following', exact: true }).click({ timeout: 6000 })
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('searchbox').fill('town.example')
  await dialog.getByRole('button', { name: 'Cancel request @river@town.example' }).click()
  await expect(dialog.getByRole('button', { name: 'Following (1)', exact: true })).toBeVisible()
  await expect(dialog).toContainText('No matching people')
})

test('Following shows and filters the remote display name, portrait and full handle', async ({
  page,
}) => {
  await page.route('**/api/activitypub/subscriptions*', (route) => {
    const params = new URL(route.request().url()).searchParams
    return route.fulfill({
      json: params.has('profile')
        ? { name: 'River Green', avatar: '/icon-192.png', profile: 'https://town.example/@rg' }
        : {
            following: [
              {
                id: 'abc',
                state: 'accepted',
                actor: 'https://town.example/users/rg',
                handle: 'rg@town.example',
              },
            ],
          },
    })
  })
  await page.goto('/iframe.html?id=heard-profile-relationships--manage&viewMode=story')
  await page.getByRole('button', { name: /\d+ Following/ }).click()
  const list = page.getByRole('dialog')
  const link = list.getByRole('link', { name: /River Green.*@rg@town.example/ })
  await expect(link).toHaveAttribute('href', 'https://town.example/@rg')
  await expect(link.locator('img')).toHaveAttribute('src', '/icon-192.png')
  const toggle = list.getByRole('checkbox', { name: 'Show reposts from @rg@town.example' })
  const local = list.getByRole('checkbox', { name: 'Show reposts from River Park' })
  await expect(toggle).toBeChecked()
  await toggle.focus()
  await page.keyboard.press('Space')
  await expect(toggle).not.toBeChecked()
  await expect(local).toBeChecked()
  await list.getByRole('searchbox').fill('Park')
  await expect(toggle).toHaveCount(0)
  await list.getByRole('searchbox').fill('Green')
  await expect(toggle).not.toBeChecked()
  await toggle.check()
  await expect(toggle).toBeChecked()
  await expect(link).toBeVisible()
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()
    await page.screenshot({ path: '/tmp/heard-relationships-' + width + '.png' })
  }
})

test('a failed save leaves reposts enabled and reports the failure', async ({ page }) => {
  await page.goto('/iframe.html?id=heard-find-people--save-failed&viewMode=story')
  const option = page.getByRole('checkbox', { name: /Show reposts/ })
  await option.click()
  await expect(page.getByRole('alert')).toContainText('Could not save')
  await expect(option).toBeChecked()
})

test('credits a Fediverse repost on the card and in the original discussion', async ({ page }) => {
  await page.route('**/api/activitypub/subscriptions?*', (route) =>
    route.fulfill({ json: { name: 'River Green' } }),
  )
  await page.route('**/api/activitypub/remote?*', (route) =>
    route.fulfill({
      json: new URL(route.request().url()).searchParams.has('profile')
        ? { name: 'Avery Park' }
        : { comments: [], partial: false },
    }),
  )
  await page.goto('/iframe.html?id=heard-find-people--repost&viewMode=story')
  const card = page.getByRole('article', { name: 'Post by Avery Park' })
  await expect(card).toContainText('River Green')
  await expect(card.getByText('reposted', { exact: true })).toBeVisible()
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy()
    await page.screenshot({ path: '/tmp/heard-repost-card-' + width + '.png' })
    await card.getByRole('button', { name: 'Open post by Avery Park' }).click()
    const header = page.locator('.post-reader-header')
    await expect(header).toContainText('River Green')
    await expect(header).toContainText('Avery Park')
    await expect(header.getByText('reposted', { exact: true })).toBeVisible()
    await page.screenshot({ path: '/tmp/heard-repost-focus-' + width + '.png' })
    await page.keyboard.press('Escape')
    await expect(header).toHaveCount(0)
  }
})

test('the post menu hides only the selected sharer’s reposts and keeps their own posts', async ({
  page,
}) => {
  await page.goto('/iframe.html?id=heard-herds-feed--repost-options&viewMode=story')
  const remote = page.getByRole('button', { name: 'Repost options for @river@town.example' })
  const local = page.getByRole('button', { name: 'Repost options for @ai.salem_silva' })
  await expect(remote).toBeVisible({ timeout: 15000 })
  await expect(local).toBeVisible()
  await remote.click()
  await page.getByRole('menuitem', { name: 'Turn off reposts from @river@town.example' }).click()
  await expect(remote).toHaveCount(0)
  await expect(page.getByText(/tawny frogmouths/)).toHaveCount(0)
  await expect(page.getByText(/hydration/)).toBeVisible()
  await local.click()
  await page.getByRole('menuitem', { name: 'Turn off reposts from @ai.salem_silva' }).click()
  await expect(local).toHaveCount(0)
  await expect(page.getByText(/Manly Dam/)).toHaveCount(0)
  await expect(page.getByText(/hydration/)).toBeVisible()
})

test('repost options protect drafts and work inside the focused discussion', async ({ page }) => {
  await page.route('**/api/activitypub/subscriptions?*', (route) =>
    route.fulfill({ json: { name: 'River Green' } }),
  )
  await page.route('**/api/activitypub/remote?*', (route) =>
    route.fulfill({
      json: new URL(route.request().url()).searchParams.has('profile')
        ? { name: 'Avery Park' }
        : { comments: [], partial: false },
    }),
  )
  await page.goto('/iframe.html?id=heard-find-people--repost&viewMode=story')
  await page.getByRole('button', { name: 'Open post by Avery Park' }).click()
  const dialog = page.getByRole('dialog')
  const button = dialog.getByRole('button', { name: 'Repost options for @river@town.example' })
  const item = dialog.getByRole('menuitem', { name: /Turn off reposts from @river@town.example/ })
  const comment = dialog.getByRole('textbox', { name: 'Public comment' })
  await comment.fill('Unsent reply')
  await button.click()
  await expect(item).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
  await expect(comment).toHaveValue('Unsent reply')
  await comment.fill('')
  await button.focus()
  await page.keyboard.press('Enter')
  await expect(item).toBeFocused()
  await page.keyboard.press('Enter')
  await button.click()
  await expect(
    dialog.getByRole('menuitem', { name: 'Turn on reposts from @river@town.example' }),
  ).toBeVisible()
})

test('a long handle fits the repost menu and a failed write leaves the post visible', async ({
  page,
}) => {
  await page.route('**/api/activitypub/**', (route) =>
    route.fulfill({ json: { name: 'Avery Park' } }),
  )
  await page.goto('/iframe.html?id=heard-find-people--repost-save-failed&viewMode=story')
  const button = page.getByRole('button', { name: /Repost options for @river.green/ })
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    await button.click()
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    expect(
      await menu.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth,
      ),
    ).toBeTruthy()
    await page.screenshot({ path: '/tmp/heard-repost-menu-' + width + '.png' })
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
  }
  await button.click()
  await page.getByRole('menuitem', { name: /Turn off reposts/ }).click()
  await expect(page.getByRole('alert')).toContainText('Could not save')
  await button.click()
  await expect(page.getByRole('menuitem', { name: /Turn off reposts/ })).toBeVisible()
})

test('home feed wraps Fediverse links and shows the profile and actions on each card', async ({
  page,
}) => {
  await page.route('**/api/activitypub/remote?*', (route) =>
    route.fulfill({
      json: new URL(route.request().url()).searchParams.has('profile')
        ? { name: 'River Green', avatar: '/icon-192.png', profile: 'https://town.example/@river' }
        : { comments: [], partial: true },
    }),
  )
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const url = 'https://town.example/@avery/' + '1234567890'.repeat(9)
  for (const width of [390, 320, 820, 1180, 1440, 2532]) {
    await page.setViewportSize({ width, height: 850 })
    await page.goto(
      '/iframe.html?id=heard-herds-feed--fediverse-links&viewMode=story&globals=theme:' +
        (width === 390 || width === 1180 ? 'light' : 'dark'),
    )
    const card = page.getByRole('article', { name: 'Post by River Green' })
    const author = card.getByRole('link', { name: /River Green/ })
    await expect(author).toHaveAttribute('href', 'https://town.example/@river')
    await expect(author.locator('img')).toHaveJSProperty('naturalWidth', 192)
    const link = card.getByRole('link', { name: url })
    await expect(link).toHaveAttribute('href', url)
    await expect(card.getByRole('button', { name: 'Like', exact: true })).toHaveText('12')
    await expect(card.getByRole('button', { name: 'Repost publicly' })).toHaveText('4')
    await expect(card.getByRole('button', { name: 'Copy post link' })).toBeVisible()
    await expect(card.getByRole('link', { name: 'Open original post' })).toBeVisible()
    expect(
      await link.evaluate((el) => {
        const box = el.closest('article')!.getBoundingClientRect()
        return Array.from(el.getClientRects()).every(
          (r) => r.left >= box.left && r.right <= box.right,
        )
      }),
    ).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: '/tmp/heard-fediverse-links-' + width + '.png' })
    await card.getByRole('button', { name: 'Open comments, 3' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('link', { name: url })).toHaveAttribute('href', url)
    expect(
      await dialog
        .getByRole('region', { name: 'Post content' })
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true)
    const text = dialog.getByTestId('post-reading-text')
    expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.screenshot({ path: '/tmp/heard-fediverse-focus-' + width + '.png' })
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }
})
