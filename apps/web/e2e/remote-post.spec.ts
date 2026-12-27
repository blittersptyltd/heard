import { test, expect } from '@playwright/test'
import { mockSignedInAgent } from './fixtures/signed-in-agent'

test('Fediverse cards share portraits, open a discussion, post, like and undo a repost', async ({
  page,
}) => {
  await mockSignedInAgent(page)
  await page.addInitScript(() => {
    const heard = (window as unknown as { __heard: { matrix: object } }).__heard
    if (!heard) return
    Object.assign(heard, {
      profileRoomId: '!fixture:heard.test',
      acceptPendingProfileInvites: async () => {},
      connections: () => [],
      pendingConnections: () => [],
    })
    Object.assign(heard.matrix, {
      getIgnoredUsers: () => [],
      getRoom: () => null,
      removeListener: () => {},
      getRoomIdForAlias: async () => ({ room_id: '!fixture:heard.test' }),
      roomState: async () => [],
      getSyncStateData: () => null,
      getSyncState: () => 'SYNCING',
      isUserIgnored: () => false,
      getUser: () => null,
      getAccountDataFromServer: async () => null,
    })
  })
  const author = 'https://town.example/ap/users/117690839025873343'
  const engagement = {
    likes: 0,
    reposts: 0,
    comments: 0,
    liked: false,
    liked_at: null as string | null,
    reposted: false,
  }
  const posts = [1, 2].map((n) => ({
    author,
    object_id: author + '/statuses/' + n,
    activity_id: author + '/statuses/' + n,
    subscription: 'a32ba383-bf19-433a-bb1b-b57a040a7a07',
    href: 'https://town.example/@river/' + n,
    body:
      n === 1
        ? 'A new trail through the mountains. What’s your favourite walk?'
        : 'https://example.org/' + 'x'.repeat(140),
    photos: n === 1 ? [{ src: '/icon-192.png', alt: 'Sample' }] : [],
    published: new Date(Date.now() - n * 120000).toISOString(),
    engagement,
  }))
  let requests = 0
  const comments: {
    name: string
    likes?: number
    sourceLikes?: number
    handle?: string
    portrait?: string
    profile?: string
    id: string
    body: string
    userId?: string
    photos?: { src: string; alt: string }[]
  }[] = [
    {
      name: 'Sky Woods',
      likes: 4,
      sourceLikes: 4,
      handle: '@sky@town.example',
      portrait: 'a'.repeat(64),
      profile: 'https://town.example/@sky',
      body: 'Down by the lake.',
      id: '1',
    },
    {
      name: '@' + 'long'.repeat(32) + '@town.example',
      body: 'Some more thoughts on the trail.',
      id: '2',
    },
  ]
  const sent: string[] = []
  let retry = ''
  let finishCheck!: () => void
  const check = new Promise<void>((resolve) => {
    finishCheck = resolve
  })
  await page.route('**/api/**', async (route) => {
    const request = route.request(),
      url = new URL(request.url())
    if (url.searchParams.has('verify')) await check
    if (url.searchParams.has('counts'))
      return route.fulfill({
        json: {
          counts: { [posts[0]!.object_id]: 3 },
          totals: {
            [posts[0]!.object_id]: {
              comments: 3,
              likes: 26,
              reposts: 6,
              visible: url.searchParams.has('verify') ? 2 : undefined,
            },
          },
        },
      })
    if (url.pathname.endsWith('/subscriptions'))
      return route.fulfill({ json: { following: [], posts } })
    if (url.pathname.endsWith('/reposts')) return route.fulfill({ json: [] })
    if (!url.pathname.endsWith('/remote')) return route.fulfill({ json: {} })
    expect(request.headers()['authorization']).toBe('Bearer fixture')
    if (url.searchParams.has('portrait'))
      return route.fulfill({ json: { avatar: '/icon-192.png' } })
    if (url.searchParams.has('profile')) {
      requests++
      return route.fulfill({
        json: {
          name: 'River Green',
          username: 'river',
          profile: 'https://town.example/@river',
          avatar: '/icon-32.png',
        },
      })
    }
    if (request.method() === 'GET') return route.fulfill({ json: { comments, partial: false } })
    const type = request.headers()['content-type']!
    const form = type.startsWith('multipart/')
      ? await new Response(new Uint8Array(request.postDataBuffer()!), {
          headers: { 'content-type': type },
        }).formData()
      : null
    const v = form ? JSON.parse(String(form.get('payload'))) : request.postDataJSON()
    if (v.kind === 'reply-like') {
      expect(v.reply).toBe('1')
      sent.push(v.kind)
      return route.fulfill({ json: { engagement: { likes: Number(v.active), liked: v.active } } })
    }
    expect(v.activity).toBe(posts[0]!.activity_id)
    expect(v.subscription).toBe(posts[0]!.subscription)
    if (v.kind === 'comment') {
      expect(form?.getAll('photos')).toHaveLength(1)
      expect((form!.get('photos') as File).name).toBe('photo.jpg')
      if (!retry) {
        retry = v.request
        return route.fulfill({ status: 503 })
      }
      if (v.body) expect(v.request).toBe(retry)
      else expect(v.request).not.toBe(retry)
      comments.push({
        name: '@admin',
        userId: '@admin:heard.test',
        body: v.body,
        id: String(comments.length + 1),
        photos: [{ src: '/icon-192.png', alt: 'Reply photo' }],
      })
      engagement.comments++
    } else if (v.kind === 'like') {
      engagement.liked = v.active
      engagement.liked_at = v.active ? new Date().toISOString() : null
      engagement.likes = Number(v.active)
    } else {
      engagement.reposted = v.active
      engagement.reposts = Number(v.active)
    }
    sent.push(v.kind)
    return route.fulfill({ status: 202, json: { engagement } })
  })
  await page.goto('/home')
  const card = page.getByRole('article', { name: 'Post by River Green' }).first()
  await expect(card).toBeVisible({ timeout: 20000 })
  await expect(card.getByRole('link', { name: 'River Green' })).toHaveAttribute(
    'title',
    '@river@town.example',
  )
  await expect(card.getByRole('link', { name: 'River Green' })).toHaveAttribute(
    'href',
    'https://town.example/@river',
  )
  await expect(card.locator('a img')).toHaveAttribute('src', '/icon-32.png')
  await expect(card.getByRole('link', { name: 'Open original post' })).toHaveAttribute(
    'href',
    posts[0]!.href,
  )
  for (const width of [390, 320, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 890 })
    await expect(card.getByRole('button', { name: 'Like', exact: true })).toBeVisible()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true)
  }
  await expect(card.getByRole('button', { name: 'Open comments, 3' })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Like', exact: true })).toHaveText('26')
  await expect(card.getByRole('button', { name: 'Repost publicly' })).toHaveText('6')
  expect(requests).toBe(1)
  await card.getByRole('button', { name: 'Like', exact: true }).click()
  await expect(card.getByRole('button', { name: 'Unlike' })).toHaveText('27')
  finishCheck()
  await expect(card.getByRole('button', { name: 'Open comments, 2' })).toBeVisible()
  await expect(card.getByRole('button', { name: 'Unlike' })).toHaveText('27')
  await page.getByText('Liked', { exact: true }).first().click()
  await expect(page.getByTestId('home-feed')).toHaveAttribute('data-view', 'liked')
  await expect(page.getByRole('article', { name: 'Post by River Green' })).toHaveCount(1)
  await page.getByText('Followed', { exact: true }).first().click()
  await expect(page.getByRole('article', { name: 'Post by River Green' })).toHaveCount(2)
  await page.setViewportSize({ width: 390, height: 844 })
  for (const name of ['Unlike', 'Repost publicly', 'Undo repost']) {
    await card.getByRole('button', { name, exact: true }).click()
    if (name === 'Repost publicly')
      await expect(card.getByRole('button', { name: 'Undo repost' })).toHaveText('7')
  }
  await card.getByRole('button', { name: /Open comments/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Post and comments' })
  await expect(dialog.getByText('Down by the lake.')).toBeVisible()
  const input = dialog.getByLabel('Public comment')
  await expect(input).toBeFocused()
  await expect(dialog.getByRole('heading', { name: 'Comments (2)' })).toBeVisible()
  await expect(dialog.getByTestId('comment-bubble')).toHaveCount(2)
  await expect(dialog.getByRole('link', { name: /Sky Woods/ })).toHaveAttribute(
    'href',
    'https://town.example/@sky',
  )
  await expect(dialog.getByTestId('comment-author').first().locator('img')).toHaveAttribute(
    'src',
    '/icon-192.png',
  )
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 890 })
    const post = await dialog.getByRole('region', { name: 'Post body' }).boundingBox()
    const thread = await dialog.getByRole('region', { name: 'Comments', exact: true }).boundingBox()
    if (width >= 1100) expect(thread!.x).toBeGreaterThanOrEqual(post!.x + post!.width - 1)
    else expect(thread!.y).toBeGreaterThanOrEqual(post!.y + post!.height - 1)
    expect(
      await dialog
        .locator('.post-reader-content')
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true)
    expect(
      await dialog
        .getByRole('region', { name: 'Comment thread' })
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  const heart = dialog.getByRole('button', { name: 'Like comment by Sky Woods' })
  await expect(heart).toHaveText('4')
  await heart.click()
  await expect(dialog.getByRole('button', { name: 'Unlike comment by Sky Woods' })).toHaveText('5')
  await dialog.getByRole('button', { name: 'Unlike comment by Sky Woods' }).click()
  await expect(heart).toHaveAttribute('aria-pressed', 'false')
  const picker = dialog.getByTestId('comment-photo-input')
  const file = {
    name: 'private.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  }
  await picker.setInputFiles([file, file])
  await dialog.getByLabel('Remove photo 2').click()
  await input.fill('By the river.')
  await dialog.getByRole('button', { name: 'Send comment', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(input).toHaveValue('By the river.')
  await expect(dialog.getByLabel('Remove photo 1')).toBeVisible()
  await dialog.getByRole('button', { name: 'Send comment', exact: true }).click()
  await expect(input).toHaveValue('')
  await expect(dialog.getByText('By the river.')).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'Comments (3)' })).toBeVisible()
  await expect(dialog.getByTestId('comment-author').last().locator('a')).toHaveAttribute(
    'href',
    '/u/admin',
  )
  await expect(dialog.getByAltText('Reply photo')).toBeVisible()
  await picker.setInputFiles(file)
  await dialog.getByRole('button', { name: 'Send comment', exact: true }).click()
  await expect(dialog.getByAltText('Reply photo')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await expect(card.getByRole('button', { name: 'Open comments, 4' })).toBeVisible()
  expect(sent).toEqual([
    'like',
    'like',
    'repost',
    'repost',
    'reply-like',
    'reply-like',
    'comment',
    'comment',
  ])
})
