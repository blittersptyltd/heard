import { test, expect } from '@playwright/test'
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
)
for (const width of [320, 390, 820, 1180, 1440]) {
  test(`chats open at the latest message and retain drafts and attachments at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(
      `/iframe.html?id=heard-chat-drafts--switch-conversations&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
    )
    const field = page.getByRole('textbox', { name: 'Message', exact: true })
    const list = page.getByRole('list', { name: 'Messages' })
    const latest = (room: string) => list.getByText(`${room} message 35.`, { exact: false })
    await expect(latest('Steve')).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(844)
    await field.fill('Please review this screenshot')
    await page
      .getByTestId('chat-photo-input')
      .setInputFiles({ name: 'draft.png', mimeType: 'image/png', buffer: png })
    const bottom = await list.evaluate((el) => el.scrollTop)
    await list.hover()
    await page.mouse.wheel(0, -500)
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeLessThan(bottom - 100)
    await expect(latest('Steve')).not.toBeInViewport()
    await page.getByRole('button', { name: 'Nova', exact: true }).click()
    await expect(field).toHaveValue('')
    await expect(page.getByLabel('Attached images')).toHaveCount(0)
    await expect(latest('Nova')).toBeInViewport()
    await field.fill('Separate Nova draft')
    await page.getByRole('button', { name: 'Steve', exact: true }).click()
    await expect(field).toHaveValue('Please review this screenshot')
    await expect(page.getByLabel('Attached images').getByRole('img')).toHaveCount(1)
    await expect(latest('Steve')).toBeInViewport()
    await page.screenshot({ path: `/tmp/heard-chat-draft-${width}.png` })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await field.press('Enter')
    await expect(page.getByRole('button', { name: 'Sending…', exact: true })).toBeDisabled()
    await expect(field).toHaveValue('', { timeout: 700 })
    await page.getByRole('button', { name: 'Nova', exact: true }).click()
    await expect(field).toHaveValue('Separate Nova draft')
    await page.getByRole('button', { name: 'Steve', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Sending…', exact: true })).toBeDisabled()
    await expect(field).toHaveValue('')
    await expect(page.getByLabel('Attached images')).toHaveCount(0)
    await field.fill('Fail this send')
    await page
      .getByTestId('chat-photo-input')
      .setInputFiles({ name: 'retry.png', mimeType: 'image/png', buffer: png })
    await field.press('Enter')
    await expect(page.getByRole('button', { name: 'Sending…', exact: true })).toBeDisabled()
    await expect(field).toHaveValue('', { timeout: 700 })
    await page.getByRole('button', { name: 'Nova', exact: true }).click()
    await page.waitForTimeout(1700)
    await page.getByRole('button', { name: 'Steve', exact: true }).click()
    await expect(field).toHaveValue('Fail this send')
    await expect(page.getByRole('alert')).toContainText('Your draft is still here')
    await expect(
      page.getByLabel('Attached images').getByRole('img', { name: 'retry.png' }),
    ).toHaveCount(1)
  })
}
