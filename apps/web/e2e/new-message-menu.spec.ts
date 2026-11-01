import { expect, test, type Browser, type Page } from '@playwright/test'

/**
 * Regression for the Messages + menu being clipped by the conversation-list column on desktop.
 * The menu must be fully visible and hit-testable at its corners, inside the viewport, at
 * desktop widths and on a phone. Needs the local homeserver and Supabase stack.
 */

const SHOTS = process.env['HEARD_SHOTS_DIR'] ?? '/tmp'

async function join(page: Page, username: string, name: string): Promise<void> {
  await page.goto('/signup')
  await page.getByLabel('Invite code').fill('heard-dev-invite')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill('a long enough password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/recovery\/setup$/, { timeout: 60_000 })
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/welcome$/)
  await page.getByLabel('Your name').fill(name)
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/home$/, { timeout: 30_000 })
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
}

async function person(browser: Browser, username: string, name: string) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  await join(page, username, name)
  return page
}

/** Every corner of the menu (inset a few px) and its search field must hit the menu itself. */
async function expectFullyVisible(page: Page, label: string) {
  const menu = page.getByTestId('new-message-menu')
  await expect(menu).toBeVisible()
  // Screenshot first; soft checks so every width is captured and reported.
  await page.screenshot({ path: `${SHOTS}/e2e-menu-${label}.png` })
  const viewport = page.viewportSize()!
  const box = (await menu.boundingBox())!
  expect.soft(box.x, `${label}: left edge in view`).toBeGreaterThanOrEqual(0)
  expect.soft(box.y, `${label}: top edge in view`).toBeGreaterThanOrEqual(0)
  expect.soft(box.x + box.width, `${label}: right edge in view`).toBeLessThanOrEqual(viewport.width)
  expect
    .soft(box.y + box.height, `${label}: bottom edge in view`)
    .toBeLessThanOrEqual(viewport.height)
  expect
    .soft(box.width, `${label}: usable width`)
    .toBeGreaterThanOrEqual(Math.min(288, viewport.width - 32))
  const inset = 6
  const points = [
    [box.x + inset, box.y + inset],
    [box.x + box.width - inset, box.y + inset],
    [box.x + inset, box.y + box.height - inset],
    [box.x + box.width - inset, box.y + box.height - inset],
  ]
  const hits = await page.evaluate(
    (pts) =>
      pts.map(([x, y]) => {
        const el = document.elementFromPoint(x!, y!)
        return !!el?.closest('[data-testid="new-message-menu"]')
      }),
    points,
  )
  expect.soft(hits, `${label}: corners not clipped or covered`).toEqual([true, true, true, true])
  const search = (await page.getByRole('searchbox', { name: 'Search connections' }).boundingBox())!
  expect
    .soft(search.x, `${label}: search field starts inside the menu`)
    .toBeGreaterThanOrEqual(box.x)
  expect.soft(search.x + search.width).toBeLessThanOrEqual(box.x + box.width)
}

test('the + menu renders fully at 1280px, 1920px and on a phone', async ({ browser }) => {
  const stamp = Date.now().toString(36)
  const ann = await person(browser, `mann_${stamp}`, 'Ann')
  const ben = await person(browser, `mben_${stamp}`, 'Ben Ortiz-Whitfield the Third')
  await ben.goto(`/u/mann_${stamp}`)
  await ben.getByRole('button', { name: 'Connect' }).click()
  await ann.goto('/connections')
  await expect(ann.getByTestId('requests')).toContainText('Ben', { timeout: 30_000 })
  await ann.getByTestId('requests').getByRole('button', { name: 'Accept' }).first().click()
  await expect(ben.getByTestId('relation')).toHaveText(/You are connected/, { timeout: 30_000 })

  for (const [label, size] of [
    ['desktop-1280', { width: 1280, height: 800 }],
    ['desktop-1920', { width: 1920, height: 1080 }],
  ] as const) {
    await ann.setViewportSize(size)
    await ann.goto('/messages')
    const plus = ann.locator('.app-header').getByRole('button', { name: 'New message' })
    await expect(ann.getByRole('button', { name: 'New message' })).toHaveCount(1)
    await expect(plus).toBeVisible({ timeout: 30_000 })
    await plus.click()
    await expect(ann.getByRole('menuitem', { name: /Ben Ortiz/ })).toBeVisible()
    await expectFullyVisible(ann, label)
    // Anchored to the + button: just below it, overlapping it horizontally.
    const button = (await plus.boundingBox())!
    const box = (await ann.getByTestId('new-message-menu').boundingBox())!
    expect.soft(box.y).toBeGreaterThanOrEqual(button.y + button.height)
    expect.soft(box.y).toBeLessThan(button.y + button.height + 24)
    expect.soft(box.x).toBeLessThanOrEqual(button.x + button.width)
    expect.soft(box.x + box.width).toBeGreaterThanOrEqual(button.x)
    // Still a working menu: keyboard, then click outside closes it.
    await ann.keyboard.press('ArrowDown')
    await expect(ann.getByRole('menuitem', { name: 'New group' })).toBeFocused()
    await ann.keyboard.press('Escape')
    await expect(ann.getByTestId('new-message-menu')).toHaveCount(0)
    await expect(plus).toBeFocused()
    await plus.click()
    await ann.mouse.click(size.width - 20, size.height - 20)
    await expect(ann.getByTestId('new-message-menu')).toHaveCount(0)
  }

  // A phone-sized window (390px): the list is the whole screen.
  const phone = ann
  await phone.setViewportSize({ width: 390, height: 844 })
  await phone.goto('/messages')
  const plus = phone.locator('.app-header').getByRole('button', { name: 'New message' })
  await expect(phone.getByRole('button', { name: 'New message' })).toHaveCount(1)
  await expect(plus).toBeVisible({ timeout: 60_000 })
  await plus.click()
  await expect(phone.getByRole('menuitem', { name: /Ben Ortiz/ })).toBeVisible({
    timeout: 30_000,
  })
  await expectFullyVisible(phone, 'phone-390')
  await phone.getByRole('menuitem', { name: /Ben Ortiz/ }).click()
  await expect(phone).toHaveURL(/\/messages\/.+/, { timeout: 60_000 })
})
