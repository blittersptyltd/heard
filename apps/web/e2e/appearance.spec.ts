import { expect, test, type Page } from '@playwright/test'

async function expectTheme(page: Page, theme: 'light' | 'dark', hydrated = true) {
  await expect(page.locator('html')).toHaveCSS('color-scheme', theme)
  await expect(page.locator('body')).toHaveCSS(
    'background-color',
    theme === 'dark' ? 'rgb(3, 7, 18)' : 'rgb(255, 255, 255)',
  )
  if (hydrated) {
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
      'content',
      theme === 'dark' ? '#030712' : '#ffffff',
    )
  }
}

/** Hold session restoration so Settings renders without contacting Matrix. */
async function holdSession(page: Page) {
  await page.addInitScript(() => {
    Object.assign(window, { __heardStarting: new Promise(() => {}) })
  })
}

test('manual appearance overrides the device and persists across navigation and reload', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await holdSession(page)
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/settings')
  await page.getByRole('radio', { name: 'Dark', exact: true }).check()
  await expectTheme(page, 'dark')
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Dark', exact: true })).toBeChecked()
  await expectTheme(page, 'dark')
  await page.getByTestId('connect-agent-link').click()
  await page
    .getByRole('navigation', { name: 'Agent settings' })
    .getByRole('link', { name: 'Connect an agent' })
    .click()
  await expect(page.getByRole('heading', { name: 'Connect your agent' })).toBeVisible()
  await expectTheme(page, 'dark')
  // Sign-in pages follow the saved theme but never offer the control.
  await page.goto('/login')
  await expectTheme(page, 'dark')
  await expect(page.getByLabel('Username or email')).not.toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  )
  await expect(page.getByRole('group', { name: 'Appearance' })).toHaveCount(0)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/settings')
  await page.getByRole('radio', { name: 'Light', exact: true }).check()
  await expectTheme(page, 'light')
  await page.reload()
  await expectTheme(page, 'light')
  expect(errors).toEqual([])
})

test('Auto follows device changes and selections sync between tabs', async ({ page, context }) => {
  await holdSession(page)
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/settings')
  await expect(page.getByRole('radio', { name: 'Auto', exact: true })).toBeChecked()
  await expectTheme(page, 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectTheme(page, 'dark')
  const other = await context.newPage()
  await holdSession(other)
  await other.goto('/settings')
  await other.getByRole('radio', { name: 'Light', exact: true }).check()
  await expect(page.getByRole('radio', { name: 'Light', exact: true })).toBeChecked()
  await expectTheme(page, 'light')
  // Clearing preferences restores Auto in other tabs too.
  await other.evaluate(() => localStorage.removeItem('heard.appearance'))
  await expect(page.getByRole('radio', { name: 'Auto', exact: true })).toBeChecked()
  await expectTheme(page, 'dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await expectTheme(page, 'light')
})

test('appearance remains usable when browser storage is blocked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Blocked', 'SecurityError')
      },
    })
  })
  await holdSession(page)
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/settings')
  await page.getByRole('radio', { name: 'Dark', exact: true }).check()
  await expectTheme(page, 'dark')
  await page.getByRole('radio', { name: 'Auto', exact: true }).check()
  await expectTheme(page, 'light')
})

test('saved theme is applied before React loads, with invalid preferences falling back to Auto', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.addInitScript(() => localStorage.setItem('heard.appearance', 'dark'))
  await page.route('**/_next/static/**/*.js*', (route) => route.abort())
  await page.goto('/login', { waitUntil: 'domcontentloaded' })
  await expectTheme(page, 'dark', false)
  await page.addInitScript(() => localStorage.setItem('heard.appearance', 'invalid'))
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'auto')
  await expectTheme(page, 'dark', false)
})

test('Settings offers keyboard-accessible appearance controls at mobile and desktop widths', async ({
  page,
}, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await holdSession(page)
  await page.goto('/settings')
  await expect(page.getByRole('group', { name: 'Appearance' })).toBeVisible()
  const light = page.getByRole('radio', { name: 'Light', exact: true })
  await light.check()
  await light.focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio', { name: 'Dark', exact: true })).toBeChecked()
  await expectTheme(page, 'dark')
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    for (const theme of ['Light', 'Dark']) {
      await page.getByRole('radio', { name: theme, exact: true }).check()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
      await page.screenshot({
        path: testInfo.outputPath(`settings-${theme.toLowerCase()}-${width}.png`),
        fullPage: true,
      })
    }
  }
  expect(errors).toEqual([])
})
