import { expect, type Locator, type Page } from '@playwright/test'

/**
 * Where the Herds tools (filters, New herd, Your herds, Find herds) are: the Herds card atop the
 * feed on desktop, or the Herds panel behind the compact Herds button on phones (opened here).
 */
export async function herdsTools(page: Page): Promise<Page | Locator> {
  const panel = page.getByRole('dialog', { name: 'Herds' })
  if (await panel.isVisible()) return panel
  const menu = page.getByTestId('herds-menu')
  const header = page.getByTestId('herds-header')
  await expect(menu.or(header).first()).toBeVisible({ timeout: 30_000 })
  if (!(await menu.isVisible())) return page
  await menu.click()
  await expect(panel).toBeVisible()
  return panel
}
