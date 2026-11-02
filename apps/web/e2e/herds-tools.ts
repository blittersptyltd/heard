import { expect, type Locator, type Page } from '@playwright/test'

/** Search, joined herds and creation share one inline directory on mobile and desktop. */
export async function herdsTools(page: Page): Promise<Locator> {
  const dialog = page.getByTestId('herds-directory')
  if (!(await dialog.isVisible())) {
    const options = page.getByRole('button', { name: /^Page options/ })
    if (await options.isVisible()) {
      await options.click()
      await page.getByRole('menuitem', { name: 'Find Herds' }).click()
    } else await page.getByTestId('herds-browse').click()
  }
  await expect(dialog).toBeVisible()
  return dialog
}

export async function pickHerdFilter(page: Page, filter: string): Promise<void> {
  const dialog = page.getByTestId('herds-directory')
  if (await dialog.isVisible())
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  const tab = page.getByTestId(`view-tab-${filter}`)
  await tab.focus()
  await tab.press('Enter')
  await tab.blur()
}

export async function shuffleHerdPosts(page: Page): Promise<void> {
  const dialog = await herdsTools(page)
  await dialog.getByTestId('herd-shuffle').click()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
}
