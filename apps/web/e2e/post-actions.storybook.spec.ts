import { test, expect } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`compact profile and herd post actions at ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width, height: 1000 },
      hasTouch: width < 821,
    })
    const page = await context.newPage()
    for (const kind of ['profile', 'herd']) {
      await page.goto(
        `/iframe.html?id=heard-herds-feed--own-${kind}-post&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
      )
      const feed = page.locator('.feed-post')
      await expect(feed.getByRole('group', { name: 'Post actions' })).toHaveCount(0)
      await feed.locator('.feed-open').press('Enter')
      const card = page.getByRole('dialog', { name: 'Focused post' })
      const actions = card.getByRole('group', { name: 'Post actions' })
      const buttons = actions.getByRole('button').filter({ visible: true })
      await expect(buttons).toHaveCount(5)
      for (const [index, name] of [
        'Show Markdown',
        'Copy post',
        'Edit post',
        'Delete post',
      ].entries()) {
        await expect(buttons.nth(index)).toHaveAccessibleName(name)
      }
      const boxes = await buttons.evaluateAll((elements) =>
        elements.map((el) => {
          const r = el.getBoundingClientRect()
          return { x: r.x, y: r.y, width: r.width, height: r.height }
        }),
      )
      for (let i = 1; i < boxes.length; i++) {
        expect(boxes[i]!.y).toBe(boxes[0]!.y)
        expect(boxes[i]!.x - boxes[i - 1]!.x - boxes[i - 1]!.width).toBeCloseTo(2)
      }
      if (width < 821) expect(boxes[0]!.width).toBeGreaterThanOrEqual(44)
      await actions.getByRole('button', { name: 'Show Markdown' }).press('Enter')
      await expect(card.locator('.message-markdown-source')).toBeVisible()
      await actions.getByRole('button', { name: 'Show formatted' }).click()
      await page.screenshot({
        path: `/tmp/heard-post-actions-${kind}-${width}.png`,
        fullPage: true,
      })
      await actions.getByRole('button', { name: 'Edit post', exact: true }).click()
      await expect(card.getByRole('textbox', { name: 'Edit post text' })).toHaveValue(/# My update/)
      await card.getByRole('button', { name: 'Cancel', exact: true }).click()
      page.once('dialog', (dialog) => dialog.dismiss())
      await actions.getByRole('button', { name: 'Delete post', exact: true }).click()
      await expect(card.getByRole('alert')).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      )
      if (width === 1440) {
        await page.addStyleTag({ content: 'html {zoom:2}' })
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        )
      }
    }
    await context.close()
  })
}

test('plain posts keep copy and owner controls without a Markdown toggle', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/iframe.html?id=heard-herds-feed--own-plain-post&viewMode=story')
  await expect(page.locator('.feed-post').getByRole('group', { name: 'Post actions' })).toHaveCount(
    0,
  )
  await page.locator('.feed-open').press('Enter')
  const actions = page
    .getByRole('dialog', { name: 'Focused post' })
    .getByRole('group', { name: 'Post actions' })
  await expect(actions.getByRole('button')).toHaveCount(4)
  await expect(actions.getByRole('button', { name: 'Show Markdown' })).toHaveCount(0)
  await expect(actions.getByRole('button', { name: 'Copy post' })).toBeVisible()
})

test('public Heard card saves privately, shares its permalink, reposts and undoes', async ({
  page,
}) => {
  let saved: Record<string, unknown> | null = null
  let active = false
  await page.route('**/api/bookmarks**', async (route) => {
    const method = route.request().method()
    if (method === 'PUT') saved = route.request().postDataJSON()
    if (method === 'DELETE') saved = null
    await route.fulfill(
      method === 'GET'
        ? { json: saved ? [{ ...saved, saved_at: '2026-01-01' }] : [] }
        : { status: 204 },
    )
  })
  await page.route('**/api/activitypub/reposts**', async (route) => {
    if (route.request().method() === 'PUT') {
      active = route.request().postDataJSON().active
      await route.fulfill({ status: 204 })
    } else await route.fulfill({ json: { active } })
  })
  await page.route('**/api/activitypub/discussion/**', (route) =>
    route.fulfill({
      json: {
        objectUrl: 'https://heard.example/ap/brad/posts/%24example',
        likes: 0,
        reposts: Number(active),
        comments: 0,
        replies: [],
      },
    }),
  )
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'share', {
      value: async ({ url }: { url: string }) => {
        document.documentElement.dataset.shared = url
      },
    }),
  )
  await page.goto('/iframe.html?id=heard-herds-feed--own-herd-post&viewMode=story')
  const card = page.locator('.feed-post').first()
  await card.getByRole('button', { name: 'Save post', exact: true }).click()
  await card.getByRole('button', { name: 'Remove from saved posts' }).click()
  await expect(card.getByRole('button', { name: 'Save post', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  await card.getByRole('button', { name: 'Repost', exact: true }).click()
  await expect(card.getByRole('button', { name: 'Undo repost' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await card.getByRole('button', { name: 'Undo repost' }).click()
  await expect(card.getByRole('button', { name: 'Repost', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  await card.getByRole('button', { name: 'Share post' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-shared', /\/g\/.+\?post=%24/)
})

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`focused engagement uses icons and keeps reporting in More at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.route('**/api/activitypub/discussion/**', (route) =>
      route.fulfill({
        json: {
          objectUrl: 'https://heard.example/ap/alex/posts/%24reading',
          likes: 1,
          reposts: 2,
          comments: 0,
          replies: [],
        },
      }),
    )
    await page.route('**/api/activitypub/reposts**', (route) =>
      route.fulfill({ json: { active: false } }),
    )
    await page.route('**/api/bookmarks**', (route) => route.fulfill({ json: [] }))
    await page.goto('/iframe.html?id=heard-post-feed-focus--discussion&viewMode=story')
    await page.locator('.feed-open').first().press('Enter')
    const focused = page.getByRole('dialog', { name: 'Focused post' })
    const bar = focused.getByTestId('reactions')
    await bar.scrollIntoViewIfNeeded()
    await expect(bar.getByRole('button', { name: 'Repost', exact: true })).toHaveText('2')
    await expect(bar).toHaveText(/^[\s\d]+$/)
    const likeGap = await bar.locator('.post-like-actions').evaluate((group) => {
      const heart = group.querySelector('svg')!.getBoundingClientRect()
      const count = document.createRange()
      count.selectNodeContents(group.querySelector('[data-testid="like-count"]')!)
      return count.getBoundingClientRect().left - heart.right
    })
    expect(likeGap).toBeCloseTo(4, 0)
    const menu = bar.getByRole('button', { name: 'More post actions' })
    const first = await bar.getByTestId('comments-toggle').boundingBox()
    expect((await menu.boundingBox())!.y).toBeCloseTo(first!.y, 0)
    await menu.press('Enter')
    await expect(focused.getByRole('menuitem', { name: 'Copy link to post' })).toBeFocused()
    await expect(focused.getByRole('menuitem', { name: 'Report post' })).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(menu).toBeFocused()
    await expect(focused).toBeVisible()
    await bar.screenshot({ path: `/tmp/heard-engagement-toolbar-${width}.png` })
  })
}

for (const section of ['people', 'herds']) {
  test(`Saved ${section} shows the matching card and removes it immediately`, async ({ page }) => {
    const selected = {
      room_id: '!owned:heardme.app',
      event_id: '$owned',
      author: '@brad:heardme.app',
      herd: section === 'herds',
      saved_at: '2026-12-01',
    }
    const other = { ...selected, event_id: '$other', herd: !selected.herd }
    let bookmarks = [selected, other]
    await page.route('**/api/bookmarks**', async (route) => {
      if (route.request().method() === 'DELETE') {
        expect(new URL(route.request().url()).searchParams.get('event')).toBe('$owned')
        bookmarks = [other]
        await route.fulfill({ status: 204 })
      } else await route.fulfill({ json: bookmarks })
    })
    await page.goto(`/iframe.html?id=heard-herds-feed--saved-${section}&viewMode=story`)
    await expect(page.getByTestId('posts')).toContainText('My update')
    await expect(page.getByText('Saved post links')).toHaveCount(0)
    await page.getByRole('button', { name: 'Remove from saved posts' }).first().press('Enter')
    await expect(page.getByRole('status')).toContainText('posts you save will appear here.')
  })
}
