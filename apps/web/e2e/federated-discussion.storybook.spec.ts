import { test, expect } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`Summer can reply and safely retry at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 860 })
    const requests: { id: string; body: string; object: string }[] = []
    await page.route('**/api/activitypub/discussion/**', async (route) => {
      if (route.request().method() === 'GET')
        return route.fulfill({
          json: { name: 'Trail Reader', profile: 'https://social.example/@reader' },
        })
      requests.push(route.request().postDataJSON())
      await route.fulfill({ status: requests.length === 1 ? 503 : 202, body: '' })
    })
    await page.goto(
      '/iframe.html?id=heard-post-comments-fediverse-replies--reply-as-summer&viewMode=story',
    )
    await expect(page.getByText('Thanks for dropping by!')).toBeVisible()
    await expect(page.getByRole('link', { name: /Trail Reader/ })).toHaveAttribute(
      'href',
      'https://social.example/@reader',
    )
    await page.getByRole('button', { name: 'Reply', exact: true }).press('Enter')
    const draft = page.getByLabel('Reply publicly as Summer Hamilton')
    await draft.fill('Hello back!')
    await page.getByRole('button', { name: 'Post reply' }).click()
    await expect(page.getByText('Could not post your reply. Try again.')).toBeVisible()
    await expect(draft).toHaveValue('Hello back!')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.getByRole('button', { name: 'Post reply' }).click()
    await expect(page.getByText('Reply posted on Heard.')).toBeVisible()
    expect(requests).toHaveLength(2)
    expect(requests[0]).toEqual(requests[1])
    expect(requests[1]).toMatchObject({
      body: 'Hello back!',
      object: 'https://social.example/users/reader/statuses/17',
    })
    if (width === 390)
      await page.screenshot({ path: test.info().outputPath('summer-reply-phone.png') })
  })
}

test('a public boost appears on the photo by itself and disappears after undo', async ({
  page,
}) => {
  const objectUrl = 'https://heardme.app/ap/ai.summerhamilton/posts/%24summer-photo'
  let reposts = 1
  await page.route('**/api/activitypub/discussion/**', (route) =>
    route.fulfill({ json: { objectUrl, reposts, likes: 0, comments: 0, replies: [] } }),
  )
  await page.goto(
    '/iframe.html?id=heard-post-comments-fediverse-replies--public-post-engagement&viewMode=story',
  )
  await expect(page.getByRole('button', { name: 'Repost 1 repost', exact: true })).toBeVisible()
  const refresh = () =>
    page.evaluate(() =>
      window.dispatchEvent(
        new CustomEvent('heard:federated-discussion-updated', { detail: '$summer-photo' }),
      ),
    )
  reposts = 2
  await refresh()
  await expect(page.getByRole('button', { name: 'Repost 2 reposts', exact: true })).toBeVisible()
  reposts = 0
  await refresh()
  const repost = page.getByRole('button', { name: 'Repost', exact: true })
  await expect(repost).toBeVisible()
  await repost.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Repost on Mastodon' })
  const server = dialog.getByLabel('Your Mastodon server')
  await server.fill('https://social.example/path')
  await expect(dialog.getByRole('link')).toHaveCount(0)
  await server.fill('social.example')
  const link = dialog.getByRole('link', { name: 'Open on Mastodon' })
  const href =
    'https://social.example/authorize_interaction?' + new URLSearchParams({ uri: objectUrl })
  await expect(link).toHaveAttribute('href', href)
  await page
    .context()
    .route('https://social.example/**', (route) => route.fulfill({ body: 'Fixture post' }))
  const opened = page.waitForEvent('popup')
  await link.click()
  const mastodon = await opened
  await expect(mastodon).toHaveURL(href)
  await expect(dialog).toHaveCount(0)
  await mastodon.close()
  await page.route('**/api/activitypub/discussion/**', (route) => route.fulfill({ status: 404 }))
  await refresh()
  await expect(repost).toHaveCount(0)
})
