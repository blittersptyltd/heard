import { expect, test } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`covers the original, media preview, repost and quote at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.route('**/api/activitypub/quotes?**', (route) =>
      route.fulfill({
        json: {
          author: '@alex:local',
          body: 'Quoted race result',
          contentWarning: 'Race spoilers',
          href: '/u/alex?post=race',
          images: [{ url: '/icon-192.png', alt: 'Race winner' }],
        },
      }),
    )
    await page.goto('/iframe.html?id=heard-herds-feed--content-warnings&viewMode=story')
    const cards = page.getByTestId('post')
    const first = cards.nth(0)
    await expect(first.getByText('Race results')).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('The winning team was Blue.')).toHaveCount(0)
    await first.getByRole('button', { name: 'Show post', exact: true }).click()
    await expect(first.getByText('The winning team was Blue.')).toBeVisible()
    const showPhoto = { name: 'Show photo', exact: true }
    await expect(first.getByRole('button', showPhoto)).toBeVisible()
    await expect(first.locator('.sensitive-cover-preview img')).toHaveCSS('object-fit', 'cover')
    await expect(first.locator('.sensitive-cover-preview')).toHaveCSS('filter', /blur/)
    await first.locator('.feed-open').press('Enter')
    const focused = page.getByRole('dialog', { name: 'Focused post' })
    await expect(focused.getByText('The winning team was Blue.')).toBeVisible()
    await expect(focused.getByRole('button', { name: 'Enlarge photo 1' })).toHaveCount(0)
    await focused.getByRole('button', showPhoto).click()
    await expect(focused.getByRole('button', { name: 'Enlarge photo 1' })).toBeVisible()
    await focused.getByRole('button', { name: 'Close focused post' }).click()
    await expect(first.getByRole('button', { name: 'Hide photo' })).toHaveCount(0)
    await expect(first.getByRole('button', { name: 'Hide post' })).toBeVisible()
    await first.getByTestId('attachment-image').click()
    await focused.getByRole('button', { name: 'Enlarge photo 1' }).click()
    const viewer = page.getByRole('dialog', { name: 'Full-size photo' })
    await expect(viewer.getByRole('img', { name: 'Full-size photo' })).toBeVisible()
    await viewer.getByRole('button', { name: 'Close photo' }).click()
    await focused.getByRole('button', { name: 'Hide post', exact: true }).click()
    await focused.getByRole('button', { name: 'Close focused post' }).click()
    await expect(first.getByText('The winning team was Blue.')).toHaveCount(0)
    await first.getByRole('button', { name: 'Show post', exact: true }).click()
    await expect(first.getByRole('button', showPhoto)).toBeVisible()

    const media = cards.nth(1)
    await expect(media.getByText('A clip from the race', { exact: false }).first()).toBeVisible()
    await expect(media.getByTestId('link-preview')).toHaveCount(0)
    await media.getByRole('button', { name: 'Show media', exact: true }).click()
    await expect(media.getByRole('button', { name: /Play video/ })).toBeVisible()
    await media.getByRole('button', { name: 'Hide media', exact: true }).click()
    await expect(media.getByTestId('link-preview')).toHaveCount(0)
    await expect(media.getByRole('button', { name: 'Show media', exact: true })).toBeVisible()
    const repost = page.locator('article').filter({ hasText: 'Reposted caption' })
    await expect(repost.getByAltText('Race photo')).toHaveCount(0)
    await repost.getByRole('button', showPhoto).click()
    await expect(repost.getByAltText('Race photo')).toBeVisible()
    const quote = page.getByRole('blockquote', { name: 'Quoted post' })
    await expect(quote.getByText('Race spoilers')).toBeVisible()
    await expect(quote.getByText('Quoted race result')).toHaveCount(0)
    await expect(quote.getByAltText('Race winner')).toHaveCount(0)
    await quote.getByRole('button', { name: 'Show post', exact: true }).click()
    await expect(quote.getByAltText('Race winner')).toBeVisible()
    await quote.getByRole('button', { name: 'Hide post', exact: true }).click()
  })
}

test('publishes warning and sensitive media independently of the audience', async ({ page }) => {
  await page.route('**/storybook/post-submit', (route) =>
    route.fulfill({ json: { event_id: '$test' } }),
  )
  await page.goto('/iframe.html?id=heard-post-composer--images&viewMode=story')
  await page.getByRole('button', { name: 'Create a post', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Share something' }).fill('The winner')
  await dialog.getByText('Content warning and sensitive media', { exact: true }).click()
  await dialog.getByRole('textbox', { name: 'Content warning', exact: true }).fill('Final results')
  await dialog.getByLabel('Mark media as sensitive').check()
  await dialog.getByTestId('audience').selectOption('1')
  const request = page.waitForRequest('**/storybook/post-submit')
  await dialog.getByRole('button', { name: 'Post', exact: true }).click()
  expect((await request).postDataJSON()).toMatchObject({
    roomId: '!connections:fixture.test',
    content: { body: 'The winner', contentWarning: 'Final results', sensitive: true },
  })
})

test('account preference opens warned posts but keeps sensitive media covered', async ({
  page,
}) => {
  await page.goto('/iframe.html?id=heard-settings-post-visibility--default&viewMode=story')
  const toggle = page.getByRole('checkbox', { name: 'Show content warnings', exact: true })
  await expect(toggle).toBeChecked()
  await expect(page.getByText('The winning team was Blue.')).toHaveCount(0)
  await toggle.press('Space')
  await expect(toggle).not.toBeChecked()
  await expect(page.getByText('The winning team was Blue.', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Show post' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Show photo' })).toBeVisible()
  await expect(page.getByText('Photo revealed')).toHaveCount(0)
  await toggle.check()
  await expect(page.getByRole('button', { name: 'Show post' })).toHaveCount(2)
  await expect(page.getByText('The winning team was Blue.')).toHaveCount(0)
})

test('a failed change leaves warnings on and allows retry', async ({ page }) => {
  await page.goto('/iframe.html?id=heard-settings-post-visibility--save-error&viewMode=story')
  const toggle = page.getByRole('checkbox', { name: 'Show content warnings', exact: true })
  await toggle.click()
  await expect(page.getByRole('alert')).toContainText('Could not save')
  await expect(toggle).toBeChecked()
  await expect(toggle).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Show post' })).toHaveCount(2)
})

test('the sensitive media preference works independently of content warnings', async ({ page }) => {
  await page.goto('/iframe.html?id=heard-settings-post-visibility--default&viewMode=story')
  const media = page.getByRole('checkbox', { name: 'Cover sensitive media', exact: true })
  const warnings = page.getByRole('checkbox', { name: 'Show content warnings', exact: true })
  await expect(media).toBeChecked()
  await media.press('Space')
  await expect(media).not.toBeChecked()
  await expect(warnings).toBeChecked()
  await expect(page.getByText('Photo revealed')).toHaveCount(0)
  await page.getByRole('button', { name: 'Show post' }).last().click()
  await expect(page.getByText('Photo revealed')).toBeVisible()
  await warnings.uncheck()
  await expect(page.getByText('Photo revealed')).toBeVisible()
  await media.check()
  await expect(warnings).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'Show photo' })).toBeVisible()
  await expect(page.getByText('Photo revealed')).toHaveCount(0)
})

for (const width of [390, 1440]) {
  test(
    'revealing a photo or carousel keeps it above the caption at ' + width + 'px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/iframe.html?id=heard-herds-feed--sensitive-photos&viewMode=story')
      const cards = page.getByTestId('post')
      for (const index of [0, 1]) {
        const card = cards.nth(index)
        const cover = card.locator('.sensitive-cover')
        const caption = card.locator('.mobile-post-copy')
        await expect(cover).toBeVisible()
        await cover.scrollIntoViewIfNeeded()
        const relativeTop = async (selector: string) =>
          card.evaluate(
            (el, child) =>
              el.querySelector(child)!.getBoundingClientRect().top - el.getBoundingClientRect().top,
            selector,
          )
        const top = await relativeTop('.sensitive-cover')
        const textTop = await relativeTop('.mobile-post-copy')
        expect(top).toBeLessThan(textTop)
        await cover.getByRole('button').click()
        await expect(card.getByTestId('attachment-image').first()).toBeVisible()
        await expect(caption).toBeVisible()
        expect(await relativeTop('.mobile-post-media')).toBeCloseTo(top, 0)
        expect(await relativeTop('.mobile-post-copy')).toBeCloseTo(textTop, 0)
        await card.getByRole('button', { name: /^Hide photo/ }).click()
        await expect(cover).toBeVisible()
        expect(await relativeTop('.mobile-post-copy')).toBeCloseTo(textTop, 0)
      }
    },
  )
}
