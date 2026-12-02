import { expect, type Page } from '@playwright/test'

/** The avatar opens the full profile on every screen size. */
export async function openOwnProfile(page: Page): Promise<void> {
  await page.getByTestId('profile-link').click()
  await expect(page).toHaveURL(/\/u\//)
}

export async function openProfileComposer(page: Page): Promise<void> {
  const fromHome = new URL(page.url()).pathname === '/home'
  await page.getByTestId('profile-post').click()
  if (fromHome) await expect(page).toHaveURL(/\/home(?:[?#].*)?$/)
  else await expect(page).toHaveURL(/\/u\/.*[?&]compose=1/)
  await expect(page.getByRole('dialog', { name: 'Create a post' })).toBeVisible()
}

/** Publishing from Home keeps the feed open. Other entry points can return to People. */
export async function publishAndViewHome(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  if (new URL(page.url()).pathname !== '/home')
    await page.getByRole('link', { name: 'People', exact: true }).click()
  await expect(page).toHaveURL(/\/home$/)
}
