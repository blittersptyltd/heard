import { openProfileComposer } from './posting'
import { devices, expect, test, type Page } from '@playwright/test'
import sharp from 'sharp'

/**
 * BLI-1775: Desktop Home has a plain Post button; all avatars navigate to the profile.
 * Mobile posting lives in the profile card, leaving the feed unobstructed.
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
  const homePost = page.getByTestId('home-post')
  if (await homePost.isVisible()) await homePost.click()
  else await openProfileComposer(page)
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
  await page.getByRole('link', { name: 'Home', exact: true }).click()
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

  test('Home: avatar and Post share a link to your profile page', async ({ page }) => {
    const stamp = Date.now().toString(36)
    await join(page, `navpolish_d_${stamp}`, 'Desk Tester')
    const button = page.getByTestId('profile-post')
    if (AFTER) {
      // One identity-aware link opens the profile and its posting action.
      await expect(button).toHaveAccessibleName('Post as Desk Tester — your profile')
      await expect(button).toContainText('Post')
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
      await page.getByTestId('profile-post').click()
      await expect(page).toHaveURL(/\/u\/navpolish_d_/)
      await expect(page.getByRole('dialog', { name: 'You' })).toHaveCount(0)
      await shot(page, 'desktop-1280-avatar-click')
    } else {
      await page.getByTestId('you-button').click()
      await shot(page, 'desktop-1280-avatar-click')
    }
  })
})

test('Phone: unobstructed feed; avatar opens profile card and full posts', async ({ page }) => {
  const stamp = Date.now().toString(36)
  await join(page, `navpolish_p_${stamp}`, 'Phone Tester')
  const button = page.getByTestId('profile-post')
  await expect(button).toBeVisible()
  await expect(page.getByTestId('home-post')).toHaveCount(0)
  await expect(page.getByTestId('view-title')).toHaveText('All')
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

  await page.getByTestId('profile-post').click()
  await expect(page).toHaveURL(/\/u\/navpolish_p_/)
  await expect(page.getByTestId('profile-tile')).toContainText('Phone Tester')
  await expect(page.getByTestId('create-post')).toHaveText('Post')
  await expect(page.getByTestId('post')).toHaveCount(3)
  await expect(page.getByRole('dialog', { name: 'You' })).toHaveCount(0)
  await shot(page, 'iphone-profile')
})
