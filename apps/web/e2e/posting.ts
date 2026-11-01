import { expect, type Page } from '@playwright/test'

/**
 * Opens your own profile page. On Home and Herds on phones the avatar opens the You panel, which
 * links to the profile; on desktop and other pages the avatar is the link.
 */
export async function openOwnProfile(page: Page): Promise<void> {
  const you = page.getByTestId('you-button')
  if (await you.isVisible()) {
    await you.click()
    await page.getByTestId('you-profile-link').click()
  } else {
    await page.getByRole('link', { name: 'Your profile', exact: true }).click()
  }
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
