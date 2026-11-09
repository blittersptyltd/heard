import { expect, test } from '@playwright/test'

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAwklEQVR4nO3QQRGEQBTE0PGElJWCEzRgYfWBiH94NUUOfU466/wdz2T/+xpN85cW0PwCaAHNL4AW0PwCaAHNL4AW0PwCaAHNL4AW0PwCaAHNX7sfmPILoAU0vwBaQPMLoAU0vwBaQPMLoAU0vwBaQPMLoAU0vwC7H5jyC6AFNL8AWkDzC6AFNL8AWkDzC6AFNL8AWkDzC6AFNL8Aux+Y8gugBTS/AFpA8wugBTS/AFpA8wugBTS/AFpA8wugBTT/8wFeiz4SSnUYguUAAAAASUVORK5CYII=',
  'base64',
)
const image = (name: string) => ({ name, mimeType: 'image/png', buffer: png })
const gate = () => {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`posting shows a stable round upload action at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    if (width === 1440) await page.emulateMedia({ reducedMotion: 'reduce' })
    const first = gate(),
      second = gate(),
      publishing = gate()
    let uploads = 0,
      posts = 0
    await page.route('**/storybook/post-upload', async (route) => {
      const upload = ++uploads
      if (upload === 1) await first.promise
      if (upload === 3) await second.promise
      await route.fulfill({ json: { content_uri: `mxc://fixture.test/image-${upload}` } })
    })
    await page.route('**/storybook/post-submit', async (route) => {
      posts++
      const payload = route.request().postDataJSON()
      expect(payload.roomId).toBe('!connections:fixture.test')
      expect(payload.content.body).toBe('Nice day in Melbourne.')
      expect(payload.content.images).toHaveLength(2)
      await publishing.promise
      await route.fulfill({ json: { event_id: '$posted' } })
    })
    await page.goto(
      `/iframe.html?id=heard-post-composer--images&viewMode=story&globals=theme:${width === 390 || width === 1440 ? 'dark' : 'light'}`,
    )
    await page.getByRole('button', { name: 'Create a post', exact: true }).click()
    const dialog = page.getByRole('dialog')
    const post = dialog.getByRole('button', { name: 'Post', exact: true })
    await expect(post).toBeDisabled()
    await page.getByRole('textbox', { name: 'Share something' }).fill('Nice day in Melbourne.')
    await page.getByTestId('post-photo-input').setInputFiles([image('one.png'), image('two.png')])
    await page.getByTestId('audience').selectOption('1')
    const before = await post.boundingBox()
    expect(before!.width).toBe(44)
    expect(before!.height).toBe(44)
    await post.click()
    const button = dialog.locator('.composer-submit')
    await expect(dialog.getByRole('status', { name: 'Post progress' })).toHaveText(
      'Uploading file 1 of 2…',
    )
    await expect(button).toBeDisabled()
    await expect(button).toHaveAttribute('aria-busy', 'true')
    await expect(button.locator('.composer-submit-arrow')).toBeVisible()
    await expect(button.locator('.composer-submit-progress')).toHaveCSS(
      'stroke',
      'rgb(181, 164, 146)',
    )
    await expect(button).toHaveCSS('background-color', 'rgb(245, 234, 219)')
    await expect(button.locator('rect')).toHaveCSS(
      'animation-name',
      width === 1440 ? 'none' : 'chat-send-border',
    )
    expect(await button.boundingBox()).toEqual(before)
    await expect(page.getByTestId('audience')).toBeDisabled()
    first.release()
    await expect(dialog.getByRole('status', { name: 'Post progress' })).toHaveText(
      'Uploading file 2 of 2…',
    )
    expect(
      (await page.getByTestId('composer-previews').boundingBox())!.height,
    ).toBeGreaterThanOrEqual(80)
    await expect(page.getByTestId('composer-previews').locator('img')).toHaveCount(2)
    await page.screenshot({ path: `/tmp/heard-post-upload-${width}.png` })
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    second.release()
    await expect(dialog.getByRole('status', { name: 'Post progress' })).toHaveText('Posting…')
    await expect(button.locator('.composer-submit-progress')).toBeVisible()
    await expect.poll(() => posts).toBe(1)
    publishing.release()
    await expect(dialog).not.toBeVisible()
    await expect(page.getByRole('status')).toHaveText('Post published.')
    expect(uploads).toBe(4)
    expect(posts).toBe(1)
  })
}

test('failed image uploads stop the animation and preserve the draft for retry', async ({
  page,
}) => {
  let fail = true,
    posts = 0
  await page.route('**/storybook/post-upload', (route) =>
    route.fulfill(fail ? { status: 503 } : { json: { content_uri: 'mxc://fixture.test/image' } }),
  )
  await page.route('**/storybook/post-submit', (route) => {
    posts++
    return route.fulfill({ json: { event_id: '$posted' } })
  })
  await page.goto('/iframe.html?id=heard-post-composer--images&viewMode=story')
  await page.getByRole('button', { name: 'Create a post', exact: true }).click()
  const text = page.getByRole('textbox', { name: 'Share something' })
  await text.fill('Keep this draft')
  await page.getByTestId('post-photo-input').setInputFiles(image('one.png'))
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(page.getByTestId('composer-error')).toHaveText('Could not post. Try again.')
  await expect(text).toHaveValue('Keep this draft')
  await expect(page.getByTestId('composer-previews').locator('img')).toHaveCount(1)
  await expect(page.locator('.composer-submit-progress')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Post', exact: true })).toBeEnabled()
  expect(posts).toBe(0)
  fail = false
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  expect(posts).toBe(1)
})
