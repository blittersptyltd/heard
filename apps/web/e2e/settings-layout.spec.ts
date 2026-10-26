import { expect, test } from '@playwright/test'

test('account workspace adapts across phone, tablet and desktop', async ({ page }) => {
  // Keep provider delivery deterministic; this test still uses a real encrypted account.
  await page.route('**/api/security', async (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: {
          email: null,
          phone: null,
          totpEnabled: false,
          smsEnabled: false,
          backupCodesRemaining: 0,
        },
      })
    expect(route.request().postDataJSON()).toMatchObject({
      action: 'email.start',
      email: 'alex@example.com',
      password: 'a long enough password',
    })
    return route.fulfill({ json: { challengeId: 'layout-email', message: 'Check your email.' } })
  })
  await page.goto('/signup')
  await page.getByLabel('Invite code').fill('heard-dev-invite')
  await page.getByLabel('Username').fill(`layout_${Date.now().toString(36)}`)
  await page.getByLabel('Password').fill('a long enough password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/recovery\/setup$/, { timeout: 60_000 })
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Your name').fill('Alex Morgan')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/home$/, { timeout: 30_000 })
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })

  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.emulateMedia({ colorScheme: width === 820 || width === 1440 ? 'dark' : 'light' })
    await page.goto('/settings')
    const sections = page.getByRole('navigation', { name: 'Settings sections' })
    await expect(sections.getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await sections.getByRole('link', { name: 'Devices', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Your devices', exact: true })).toBeVisible()
    await expect(page.getByTestId('device-row').first()).toBeVisible()
    const navBox = await sections.boundingBox()
    const contentBox = await page.locator('#workspace-content').boundingBox()
    expect(navBox).not.toBeNull()
    expect(contentBox).not.toBeNull()
    if (width >= 768) expect(contentBox!.x).toBeGreaterThan(navBox!.x + navBox!.width)
    else expect(contentBox!.y).toBeGreaterThan(navBox!.y)

    for (const route of [
      '/settings',
      '/settings/profile',
      '/agents',
      '/settings/agents',
      '/security',
      '/settings/data',
      '/notifications',
    ]) {
      await page.goto(route)
      await expect(page.locator('.workspace-content h1')).toBeVisible()
      if (route === '/agents')
        await expect(page.getByRole('navigation', { name: 'Settings sections' })).toBeVisible()
      if (route === '/settings/data')
        await expect(page.getByRole('button', { name: 'Export everything' })).toBeEnabled()
      if (route === '/security') await expect(page.getByLabel('Current password')).toBeVisible()
      if (route === '/security' || route === '/settings/data') {
        await expect(
          page
            .getByRole('navigation', { name: 'Settings sections' })
            .locator('[aria-current="page"]'),
        ).toHaveAttribute('href', route)
        await page.screenshot({
          path: `/tmp/heard-${route.replaceAll('/', '-')}-${width}.png`,
          fullPage: true,
        })
      }
      if (route === '/settings/profile') {
        await expect(page.getByRole('button', { name: 'Save profile', exact: true })).toBeEnabled()
        await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0)
        await page.screenshot({
          path: `/tmp/heard-profile-settings-${width}.png`,
          fullPage: true,
        })
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        `${route} at ${width}px`,
      ).toBe(true)
    }
    await page.screenshot({ path: `/tmp/heard-activity-${width}.png`, fullPage: true })
    await page.goto('/settings')
    await page.screenshot({ path: `/tmp/heard-settings-${width}.png`, fullPage: true })
  }
  await page.goto('/security')
  await page.getByLabel('Current password').fill('a long enough password')
  await page.getByLabel('Recovery email', { exact: true }).fill('alex@example.com')
  await page.getByRole('button', { name: 'Verify email', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Verify your code', exact: true })).toBeVisible()
  await expect(page.getByLabel('Email code', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel setup' }).click()
  await expect(page.getByLabel('Recovery email', { exact: true })).toBeVisible()
  await page
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('link', { name: 'Profile', exact: true })
    .click()
  await page.getByLabel('Your name').fill('Alex Updated')
  await page.getByRole('button', { name: 'Save profile', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/profile$/)
  await expect(page.getByRole('status')).toHaveText('Profile saved.')
  await page.goto('/home')
  await expect(page.getByTestId('display-name')).toHaveText('Alex Updated')
})
