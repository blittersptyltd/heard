import { test, expect } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`Summer can reply and safely retry at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 860 })
    const requests: { id: string; body: string; object: string }[] = []
    await page.route('**/api/activitypub/discussion/**', async (route) => {
      requests.push(route.request().postDataJSON())
      await route.fulfill({ status: requests.length === 1 ? 503 : 202, body: '' })
    })
    await page.goto(
      '/iframe.html?id=heard-post-comments-fediverse-replies--reply-as-summer&viewMode=story',
    )
    await expect(page.getByText('Thanks for dropping by!')).toBeVisible()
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
