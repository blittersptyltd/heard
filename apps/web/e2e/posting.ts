import { expect, type Page } from '@playwright/test'

/** The avatar opens the full profile on every screen size. */
export async function openOwnProfile(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Your profile', exact: true }).click()
  await expect(page).toHaveURL(/\/u\//)
}

export async function openProfileComposer(page: Page): Promise<void> {
  await openOwnProfile(page)
  await page.getByTestId('profile-tile').getByTestId('create-post').click()
  await expect(page.getByRole('dialog', { name: 'Create a post' })).toBeVisible()
}

/** Existing feed scenarios publish from the profile card, then view their Home feed. */
export async function publishAndViewHome(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  await page.getByRole('link', { name: 'Home', exact: true }).press('Enter')
  await expect(page).toHaveURL(/\/home$/)
}
