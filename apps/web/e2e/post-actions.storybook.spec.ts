import { test, expect, type Locator } from '@playwright/test'

async function expectTrailingActions(row: Locator, width: number) {
  const group = row.locator('.post-personal-actions')
  const buttons = group.getByRole('button')
  const targetWidth = width < 1024 ? 44 : 30
  for (const button of await buttons.all()) {
    expect((await button.boundingBox())!.width).toBe(targetWidth)
  }
  const remaining = await group.evaluate((el) => {
    const row = el.parentElement!
    const css = getComputedStyle(row)
    return (
      row.getBoundingClientRect().right -
      parseFloat(css.paddingRight) -
      el.getBoundingClientRect().right
    )
  })
  expect(remaining).toBeCloseTo(0, 0)
}

async function expectAlignedMetrics(row: Locator) {
  await expect(row.getByRole('button', { name: 'Repost', exact: true })).toHaveText('2')
  const metrics = await row.evaluate((el) =>
    Array.from(el.querySelectorAll(':scope > button, :scope > .post-like-actions')).map(
      (control) => {
        const icon = control.querySelector('svg')!.getBoundingClientRect()
        const walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT)
        let text = walker.nextNode()
        while (text && !/^\d+$/.test(text.textContent?.trim() ?? '')) text = walker.nextNode()
        const range = document.createRange()
        range.selectNodeContents(text!)
        const count = range.getBoundingClientRect()
        return { left: icon.left, top: icon.top, inset: count.left - icon.right, end: count.right }
      },
    ),
  )
  expect(metrics).toHaveLength(3)
  for (const metric of metrics) {
    expect(metric.inset).toBeCloseTo(4, 0)
    expect(metric.top).toBeCloseTo(metrics[0]!.top, 0)
  }
  expect(metrics[2]!.left - metrics[1]!.end).toBeCloseTo(metrics[1]!.left - metrics[0]!.end, 0)
}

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
  await page.getByRole('menuitem', { name: 'Repost', exact: true }).click()
  await expect(card.getByRole('button', { name: 'Undo repost' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await card.getByRole('button', { name: 'Undo repost' }).click()
  await page.getByRole('menuitem', { name: 'Undo repost', exact: true }).click()
  await expect(card.getByRole('button', { name: 'Repost', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  await card.getByRole('button', { name: 'Share post' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-shared', /\/g\/.+\?post=%24/)
})

for (const width of [320, 390, 820, 1180, 1440]) {
  test.describe(`Engagement at ${width}px`, () => {
    test.use({ hasTouch: width < 1024 })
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
      const cardBar = page.locator('.feed-post .post-engagement-row').first()
      await expectAlignedMetrics(cardBar)
      await expectTrailingActions(cardBar, width)
      await page.locator('.feed-open').first().press('Enter')
      const focused = page.getByRole('dialog', { name: 'Focused post' })
      const bar = focused.getByTestId('reactions')
      await bar.scrollIntoViewIfNeeded()
      await expect(bar.getByRole('button', { name: 'Repost', exact: true })).toHaveText('2')
      await expect(bar).toHaveText(/^[\s\d]+$/)
      await expectAlignedMetrics(bar)
      await expectTrailingActions(bar, width)
      if (width >= 1024) {
        const body = await focused
          .locator('.post-focus-main')
          .evaluate(
            (el) =>
              el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight),
          )
        expect((await bar.boundingBox())!.x + (await bar.boundingBox())!.width).toBeCloseTo(body, 0)
      }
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

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`author can review an audience change at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-herds-feed--own-connections-post&viewMode=story')
    await page.locator('.feed-open').first().press('Enter')
    const post = page.getByRole('dialog', { name: 'Focused post' })
    const surface = post.locator('.post-reader-surface')
    const more = post.getByRole('button', { name: 'More post actions' })
    await more.scrollIntoViewIfNeeded()
    const bounds = await surface.boundingBox()
    const triggerBounds = await more.boundingBox()
    await more.click()
    await expect(post.getByRole('menuitem', { name: 'Change audience…' })).toBeFocused()
    expect(await surface.boundingBox()).toEqual(bounds)
    expect(await more.boundingBox()).toEqual(triggerBounds)
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    expect(await surface.boundingBox()).toEqual(bounds)
    await more.press('Enter')
    await page.getByRole('menuitem', { name: 'Change audience…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Change audience' })
    const quoting = dialog.getByRole('checkbox', { name: 'Allow quoting' })
    await expect(quoting).toHaveCount(0)
    await dialog.getByRole('combobox', { name: 'Audience', exact: true }).selectOption('everyone')
    await expect(quoting).not.toBeChecked()
    await expect(dialog).toContainText(
      'Earlier likes and replies stay visible only to Connections.',
    )
    await page.screenshot({ path: `/tmp/heard-change-audience-${width}.png` })
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    await page.goto('/iframe.html?id=heard-herds-feed--own-profile-post&viewMode=story')
    await page.getByRole('button', { name: 'More post actions' }).first().click()
    await page.getByRole('menuitem', { name: 'Change audience…' }).click()
    await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    await quoting.check()
    await expect(dialog.getByRole('combobox', { name: 'Audience', exact: true })).toHaveValue(
      'everyone',
    )
    await expect(dialog.getByRole('button', { name: 'Save changes' })).toBeEnabled()
    await dialog.screenshot({ path: `/tmp/heard-allow-quoting-${width}.png` })
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await page.goto('/iframe.html?id=heard-herds-feed--own-herd-post&viewMode=story')
    await page.getByRole('button', { name: 'More post actions' }).first().click()
    await expect(page.getByRole('menuitem', { name: 'Change audience…' })).toHaveCount(0)
  })
}

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`write a quote above the original at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.route('**/api/activitypub/reposts?**', (route) =>
      route.fulfill({ json: { active: false } }),
    )
    await page.route('**/api/activitypub/discussion/**', (route) =>
      route.fulfill({
        json: {
          objectUrl: 'https://heard.example/ap/alex/posts/%24source',
          allowQuotes: true,
          likes: 0,
          reposts: 0,
          comments: 0,
          replies: [],
        },
      }),
    )
    await page.route('**/fixture/alex-avatar.png', (route) =>
      route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3xkAAAAASUVORK5CYII=',
          'base64',
        ),
      }),
    )
    let submitted
    await page.route('**/api/activitypub/quotes**', async (route) => {
      if (route.request().method() === 'PUT') {
        submitted = route.request().postDataJSON()
        await route.fulfill({ status: 204 })
      } else
        await route.fulfill({
          json: {
            author: '@alex:local',
            displayName: 'Alex Chen',
            avatarUrl: '/fixture/alex-avatar.png',
            body: 'Original from Alex',
            preview: {
              url: 'https://example.com/article',
              title: 'The original article',
              description: 'Article summary',
              ...(width > 390 && { image: '/fixture/alex-avatar.png' }),
            },
            ...(width === 820 && {
              images: [
                { url: '/fixture/alex-avatar.png', alt: 'First landscape' },
                { url: '/fixture/alex-avatar.png', alt: 'Second landscape' },
              ],
            }),
            ...(width === 1180 && {
              videos: [{ url: '/fixture/clip.mp4', poster: '/fixture/alex-avatar.png' }],
            }),
            href: '/u/alex?post=%24source',
          },
        })
    })
    await page.goto('/iframe.html?id=heard-herds-feed--own-herd-post&viewMode=story')
    await page.getByRole('button', { name: 'Repost', exact: true }).first().click()
    await page.getByRole('menuitem', { name: 'Quote post' }).click()
    const dialog = page.getByRole('dialog', { name: 'Quote post' })
    const comment = dialog.getByRole('textbox', { name: 'Your comment' })
    const source = dialog.getByText('Original from Alex')
    await expect(source).toBeVisible()
    const quoted = dialog.getByRole('blockquote', { name: 'Quoted post' })
    const article = quoted.getByTestId('link-preview')
    await expect(article).toHaveAttribute('href', 'https://example.com/article')
    await expect(article.getByText('The original article')).toBeVisible()
    await expect(article.getByText('Article summary')).toBeVisible()
    if (width > 390) await expect(article.locator('img')).toHaveJSProperty('naturalWidth', 1)
    const profile = dialog.getByRole('link', { name: 'Alex Chen @alex' })
    await expect(profile).toHaveAttribute('href', '/u/alex')
    await expect(profile.locator('img')).toHaveJSProperty('naturalWidth', 1)
    await expect(profile.locator('img')).toHaveCSS('width', '24px')
    await expect(dialog.getByRole('link', { name: 'Open original post by @alex' })).toHaveAttribute(
      'href',
      '/u/alex?post=%24source',
    )
    await expect(comment).toBeFocused()
    if (width === 820) {
      await quoted.getByRole('button', { name: 'Next photo' }).click()
      await expect(quoted.getByTestId('image-carousel-count')).toHaveText('2 / 2')
      await expect(quoted.getByAltText('Second landscape')).toBeVisible()
    }
    if (width === 1180) {
      await expect(quoted.locator('video[controls]')).toHaveAttribute('src', '/fixture/clip.mp4')
      await expect(quoted.locator('video')).toHaveAttribute('preload', 'none')
    }
    expect((await comment.boundingBox())!.y).toBeLessThan((await source.boundingBox())!.y)
    await comment.fill('My take')
    await comment.press('Home')
    await comment.press('ArrowRight')
    await comment.press('ArrowRight')
    await dialog.getByRole('button', { name: 'Add emoji' }).click()
    const picker = dialog.getByRole('dialog', { name: 'Emoji', exact: true })
    await picker.getByRole('button', { name: '😀', exact: true }).click()
    await expect(comment).toHaveValue('My😀 take')
    await expect(comment).toBeFocused()
    await page.screenshot({ path: `/tmp/heard-quote-composer-${width}.png` })
    await dialog.getByRole('button', { name: 'Post quote' }).click()
    await expect(dialog).toHaveCount(0)
    expect(submitted).toMatchObject({
      body: 'My😀 take',
      original: { actor: 'alex', event: '$source' },
    })
  })
}

test('a repost credits the sharer and shows the original author at comment size', async ({
  page,
}) => {
  await page.goto('/iframe.html?id=heard-herds-feed--reposted-post&viewMode=story')
  await expect(page.getByText('You reposted')).toBeVisible()
  const preview = page.getByTestId('link-preview')
  await expect(preview).toHaveAttribute('href', 'https://example.org/news')
  await expect(preview).toContainText('Community news')
  await expect(preview).toContainText('The latest updates from the neighbourhood.')
  await expect(preview.locator('img')).toHaveAttribute('src', '/icon-192.png')
  const profile = page.getByRole('link', { name: 'Alex Chen @alex' })
  await expect(profile).toHaveAttribute('href', '/u/alex')
  await expect(profile.getByText('A', { exact: true })).toHaveCSS('width', '24px')
  const original = page.getByRole('link', { name: /Open original post/ })
  await expect(original).toHaveAttribute('href', '/u/alex?post=%24original')
  await expect(page.getByText('Open original post', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Next photo' }).click()
  await expect(page.getByTestId('image-carousel-count')).toHaveText('2 / 2')
  const photo = page.getByRole('img', { name: 'Second artwork' })
  await expect(photo).toBeVisible()
  await photo.click()
  await expect(page).toHaveURL(/\/u\/alex\?post=%24original/)
})

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`AI mark stays in the top right of the card at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/iframe.html?id=heard-herds-feed--desktop&viewMode=story')
    const header = page
      .getByRole('article', { name: 'Post by Salem Silva' })
      .first()
      .locator('.mobile-post-meta')
    const icon = header.getByRole('img', { name: 'AI persona' })
    await expect(icon).toBeVisible()
    const card = (await header.boundingBox())!
    const mark = (await icon.boundingBox())!
    expect(Math.round(card.x + card.width - mark.x - mark.width)).toBe(20)
    expect(mark.y - card.y).toBeLessThan(24)
    await header.screenshot({ path: `/tmp/heard-ai-card-header-${width}.png` })
  })
}

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`a Connections like appears on the promoted post heart at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.route('**/api/activitypub/discussion/**', (route) =>
      route.fulfill({ json: { likes: 0, reposts: 0, comments: 0, replies: [] } }),
    )
    await page.goto('/iframe.html?id=heard-herds-feed--promoted-post&viewMode=story')
    const card = page.getByTestId('post').first()
    await expect(card.getByRole('button', { name: 'Unlike post' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(card.getByTestId('like-count')).toHaveText('1')
    await card.locator('.feed-open').press('Enter')
    const focus = page.getByRole('dialog', { name: 'Focused post' })
    const like = focus.getByRole('button', { name: 'React ❤️', exact: true })
    await expect(like).toHaveAttribute('aria-pressed', 'true')
    await expect(focus.getByTestId('like-count')).toHaveText('1')
    await expect(focus.getByRole('region', { name: 'Connections only' })).toHaveCount(0)
    await focus.screenshot({ path: `/tmp/heard-promoted-post-like-${width}.png` })
    await like.click()
    await expect(like).toHaveAttribute('aria-pressed', 'false')
    await expect(focus.getByLabel('0 likes')).toBeVisible()
    await page.goto('/iframe.html?id=heard-herds-feed--promoted-post-non-connection&viewMode=story')
    await expect(page.getByTestId('post').first().getByLabel('0 likes')).toBeVisible()
  })
}
