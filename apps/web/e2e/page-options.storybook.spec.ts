import { expect, test } from '@playwright/test'

for (const width of [390, 1440]) {
  test(`profile loading uses a border ring at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(
      `/iframe.html?id=heard-app-header--profile-loading&viewMode=story&globals=theme:${width === 390 ? 'dark' : 'light'}`,
    )
    const avatar = page.locator('.profile-avatar-image')
    const ring = avatar.locator('.profile-avatar-progress')
    await expect(avatar).toHaveAttribute('aria-busy', 'true')
    await expect(ring).toBeVisible()
    await expect(ring).toHaveCSS('color', 'rgb(181, 164, 146)')
    expect(await ring.boundingBox()).toEqual(await avatar.boundingBox())
    await expect(avatar.locator('.spinner')).toHaveCount(0)
    await expect(ring.locator('circle')).toHaveCSS('animation-name', 'chat-send-border')
    await page.screenshot({ path: `/tmp/heard-profile-ring-${width}.png` })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(ring.locator('circle')).toHaveCSS('animation-name', 'none')
    await page.goto('/iframe.html?id=heard-app-header--member&viewMode=story')
    await expect(avatar).toHaveAttribute('aria-busy', 'false')
    await expect(ring).toHaveCount(0)
  })
}

for (const width of [320, 390, 768, 820]) {
  test(`Herd options fit ${width}px and retain filter state on desktop`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/iframe.html?id=heard-app-header--herds-phone&viewMode=story')
    const trigger = page.getByRole('button', { name: /^Page options/ })
    await expect(trigger).toBeVisible()
    await expect(page.getByTestId('herds-browse')).not.toBeVisible()
    await expect(
      page.locator('.profile-post-control').getByRole('button', { name: /^Page options/ }),
    ).toBeVisible()
    const pill = (await page.locator('.profile-post-control').boundingBox())!
    const button = (await trigger.boundingBox())!
    expect(button.x).toBeGreaterThanOrEqual(pill.x)
    expect(button.x + button.width).toBeLessThanOrEqual(pill.x + pill.width)
    const profile = (await page.getByTestId('profile-link').boundingBox())!
    expect(button.width).toBeGreaterThanOrEqual(44)
    expect(button.x + button.width).toBeLessThanOrEqual(profile.x)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await trigger.click()
    await page.screenshot({ path: `test-results/page-options-${width}.png` })
    const menu = page.getByRole('menu', { name: 'Page options' })
    const bounds = (await menu.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width)
    await page.getByRole('menuitemcheckbox', { name: 'Media only' }).click()
    await expect(menu).not.toBeVisible()
    await expect(trigger).toHaveAccessibleName('Page options, filters active')
    await trigger.click()
    await expect(page.getByRole('menuitemcheckbox', { name: 'Media only' })).toBeChecked()
    await page.getByRole('menuitemcheckbox', { name: 'Human only' }).click()
    await trigger.click()
    await expect(page.getByRole('menuitemcheckbox', { name: 'Human only' })).toBeChecked()
    await page.getByRole('menuitem', { name: 'Find Herds' }).click()
    await expect(page.getByTestId('herds-directory')).toBeVisible()
    await expect(menu).not.toBeVisible()
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(trigger).not.toBeVisible()
    await expect(page.getByTestId('herds-browse')).toBeVisible()
    await expect(page.getByLabel('Media only', { exact: true })).toBeChecked()
    await expect(page.getByLabel('Human only', { exact: true })).toBeChecked()
  })
}

test('page options support keyboard navigation, dismissal and dark mode', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(
    '/iframe.html?id=heard-app-header--herds-phone-dark&viewMode=story&globals=theme:dark',
  )
  const trigger = page.getByRole('button', { name: 'Page options', exact: true })
  await trigger.focus()
  await trigger.press('ArrowDown')
  await expect(page.getByRole('menuitemcheckbox', { name: 'Media only' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitemcheckbox', { name: 'Human only' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'Find Herds' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(page.getByRole('menu')).not.toBeVisible()
  await trigger.press('ArrowUp')
  await expect(page.getByRole('menuitem', { name: 'Find Herds' })).toBeFocused()
  await expect(page.locator('.dark .page-options-menu')).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('profile-link')).toBeFocused()
  await trigger.click()
  await page.getByTestId('sample-post').getByText('Back on the trails this weekend.').click()
  await expect(page.getByRole('menu')).not.toBeVisible()
})

test('pages without options have no overflow trigger', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/iframe.html?id=heard-app-header--compact-home&viewMode=story')
  await expect(page.getByTestId('profile-link')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Page options/ })).toHaveCount(0)
})

test('shuffle is available only for random feeds and menu stays inside a short viewport', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1180, height: 900 })
  await page.goto('/iframe.html?id=heard-app-header--herds&viewMode=story')
  for (const name of ['Random', 'Followed Mix', 'Latest']) {
    await page.setViewportSize({ width: 1180, height: 900 })
    await page.getByRole('tab', { name, exact: true }).click()
    await page.setViewportSize({ width: 390, height: 320 })
    await page.getByRole('button', { name: /^Page options/ }).click()
    const menu = page.getByRole('menu', { name: 'Page options' })
    const bounds = (await menu.boundingBox())!
    expect(bounds.y).toBeGreaterThanOrEqual(0)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(320)
    if (name === 'Latest') {
      await expect(page.getByRole('menuitem', { name: 'Shuffle' })).toHaveCount(0)
      await page.keyboard.press('Escape')
    } else {
      await page.getByRole('menuitem', { name: 'Shuffle' }).click()
      await expect(menu).not.toBeVisible()
    }
  }
})

for (const width of [390, 1440]) {
  test(`profile AI identity uses the Messages robot at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(
      `/iframe.html?id=heard-people--connected&viewMode=story&globals=theme:${width === 390 ? 'light' : 'dark'}`,
    )
    const name = page.getByTestId('profile-name')
    await expect(name).toHaveText('Salem Silva')
    await expect(name.getByRole('img', { name: 'AI persona' })).toHaveCount(0)
    await expect(
      page.getByTestId('ai-avatar').getByRole('img', { name: 'AI persona' }),
    ).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/profile-robot-${width}.png`, fullPage: true })
    await page.goto('/iframe.html?id=heard-people--long-ai-identity&viewMode=story')
    await expect(page.getByTestId('profile-name')).toHaveText('Tilly Hargreaves')
    const avatar = page.getByTestId('ai-avatar')
    await expect(avatar.getByRole('img', { name: 'AI persona' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `/tmp/profile-robot-long-${width}.png`, fullPage: true })
  })
}
