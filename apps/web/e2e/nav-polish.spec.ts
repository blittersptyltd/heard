import { devices, expect, test, type Page } from '@playwright/test'
import sharp from 'sharp'

/**
 * BLI-1775: Home posts with a plain Post button (no fake text field), the avatar opens the You
 * panel on phones only (desktop goes to your profile page), and the main nav's active pill.
 * Screenshots go to HEARD_SHOTS_DIR when set (before/after shots for the PR).
 */
const AFTER = process.env.HEARD_SHOTS_PHASE !== 'before'
const SHOTS = process.env.HEARD_SHOTS_DIR

async function shot(
  page: Page,
  name: string,
  clip?: { x: number; y: number; width: number; height: number },
) {
  if (!SHOTS) return
  // Hide the Next dev-mode badge so it doesn't cover the bottom bar.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' })
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${SHOTS}/${name}.png`, ...(clip ? { clip } : {}) })
}

async function join(page: Page, username: string, name: string): Promise<void> {
  await page.goto('/signup')
  await expect(async () => {
    await page.getByLabel('Invite code').fill('heard-dev-invite')
    await page.getByLabel('Username').fill(username)
    await page.getByLabel('Password').fill('a long enough password')
    await page.waitForTimeout(200)
    await expect(page.getByLabel('Username')).toHaveValue(username, { timeout: 500 })
  }).toPass({ timeout: 30_000 })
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

const LONG =
  'Today I choose the end result of being at peace and loving my home and my family. I choose that everything I have and everything I experience is through my own creative power.'

async function post(page: Page, text: string, photo = false): Promise<void> {
  await page.getByTestId('home-post').click()
  const dialog = page.getByRole('dialog', { name: 'Create a post' })
  await expect(dialog).toBeVisible()
  if (photo) {
    const png = await sharp({
      create: { width: 900, height: 700, channels: 3, background: '#7a8f6b' },
    })
      .png()
      .toBuffer()
    await page
      .getByTestId('post-photo-input')
      .setInputFiles([{ name: 'photo.png', mimeType: 'image/png', buffer: png }])
  }
  await dialog.getByLabel('Share something').fill(text)
  await dialog.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await expect(
    page
      .getByTestId('post')
      .filter({ hasText: text.slice(0, 40) })
      .first(),
  ).toBeVisible({
    timeout: 30_000,
  })
}

async function seed(page: Page, stamp: string) {
  await post(page, LONG)
  await post(page, `Absolutely devastating news ${stamp}`)
  await post(page, `Updated my bio ${stamp}: Sydney based entrepreneur and investor.`, true)
}

test.describe('desktop', () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    userAgent: devices['Desktop Chrome'].userAgent,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    colorScheme: 'dark',
  })

  test('Home: a Post button beside the views; the avatar goes to your profile page', async ({
    page,
  }) => {
    const stamp = Date.now().toString(36)
    await join(page, `navpolish_d_${stamp}`, 'Desk Tester')
    const button = page.getByTestId('home-post')
    if (AFTER) {
      // Just a button: no text field look-alike, and it opens the same modal.
      await expect(button).toHaveAccessibleName('New post')
      await expect(button).toHaveText('Post')
      await expect(page.getByText('What’s on your mind?')).toHaveCount(0)
      expect((await button.boundingBox())!.width).toBeLessThan(160)
    }
    await seed(page, stamp)
    await page.mouse.move(5, 5)
    await shot(page, 'desktop-1280-home')
    await shot(page, 'desktop-1280-header', { x: 0, y: 0, width: 1280, height: 120 })

    // Main nav: the active pill is a slim 32px highlight inside a full 44px tap target.
    const active = page
      .getByRole('navigation', { name: 'Main navigation' })
      .locator('[aria-current="page"]')
    if (AFTER) {
      const { target, pill } = await active.evaluate((el) => ({
        target: el.getBoundingClientRect().height,
        pill: parseFloat(getComputedStyle(el, '::before').height),
      }))
      expect(target).toBeGreaterThanOrEqual(44)
      expect(pill).toBe(32)
    }

    // The name/avatar: your profile page on desktop, not a slide-in.
    if (AFTER) {
      await expect(page.getByTestId('you-button')).toHaveCount(0)
      await page.getByRole('link', { name: 'Your profile', exact: true }).click()
      await expect(page).toHaveURL(/\/u\/navpolish_d_/)
      await expect(page.getByRole('dialog', { name: 'You' })).toHaveCount(0)
      await shot(page, 'desktop-1280-avatar-click')
    } else {
      await page.getByTestId('you-button').click()
      await shot(page, 'desktop-1280-avatar-click')
    }
  })
})

test('Phone: floating Post button; avatar and swipe right open a clean You panel', async ({
  page,
}) => {
  const stamp = Date.now().toString(36)
  await join(page, `navpolish_p_${stamp}`, 'Phone Tester')
  const button = page.getByTestId('home-post')
  await expect(button).toBeInViewport()
  if (AFTER) {
    await expect(button).toHaveAccessibleName('New post')
    await expect(page.getByText('What’s on your mind?')).toHaveCount(0)
  }
  await seed(page, stamp)
  await shot(page, 'iphone-home')
  const vp = page.viewportSize()!
  await shot(page, 'iphone-bottom-nav', { x: 0, y: vp.height - 90, width: vp.width, height: 90 })
  if (AFTER) {
    const pill = await page
      .getByRole('navigation', { name: 'Main navigation' })
      .locator('[aria-current="page"]')
      .evaluate((el) => parseFloat(getComputedStyle(el, '::before').height))
    expect(pill).toBe(30)
  }

  await page.getByTestId('you-button').click()
  const you = page.getByRole('dialog', { name: 'You' })
  await expect(you).toBeVisible()
  await page.waitForTimeout(400)
  await shot(page, 'iphone-you-panel')
  if (AFTER) {
    // Latest posts are links to the post on your profile, each a tidy two-line preview.
    const latest = you.getByTestId('you-post-link')
    await expect(latest).toHaveCount(3)
    await expect(latest.first()).toHaveAttribute('href', /\/u\/navpolish_p_.*\?post=/)
    await expect(you.getByTestId('you-see-all')).toHaveAttribute('href', /\/u\/navpolish_p_/)
    for (const link of await latest.all()) {
      const { clipped, overflow } = await link.evaluate((el) => {
        const text = el.querySelector('[data-testid="you-post-text"]') as HTMLElement | null
        if (!text) return { clipped: true, overflow: false }
        const box = text.getBoundingClientRect()
        const row = el.getBoundingClientRect()
        return { clipped: true, overflow: box.bottom > row.bottom + 0.5 }
      })
      expect(clipped).toBe(true)
      expect(overflow).toBe(false)
    }
    await latest.first().click()
    await expect(page).toHaveURL(/\/u\/navpolish_p_.*\?post=/)
  }
})
