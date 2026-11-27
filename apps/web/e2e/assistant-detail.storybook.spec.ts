import { expect, test } from '@playwright/test'

for (const width of [320, 390, 820, 1180, 1440]) {
  test(`focused assistant permissions at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1100 })
    await page.goto(
      `/iframe.html?id=heard-assistant-detail--focused&viewMode=story&globals=theme:${width === 1440 ? 'dark' : 'light'}`,
    )
    await expect(
      page.getByRole('heading', { name: 'Personal Branding Expert', exact: true }),
    ).toBeVisible()
    await expect(page.getByTestId('agent-row')).toHaveCount(1)
    await expect(page.getByLabel('Agent id')).toHaveCount(0)
    await expect(page.getByText('Content Developer', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'New token' })).not.toBeVisible()
    await expect(page.getByRole('link', { name: 'Close settings' })).toHaveAttribute(
      'href',
      '/agents',
    )
    await page.getByLabel('Update my public profile details', { exact: false }).check()
    await page.getByRole('button', { name: 'Save permissions' }).click()
    await expect(page.getByText('Permissions saved', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `/tmp/heard-assistant-detail-${width}.png`, fullPage: true })
    await page.getByText('Connection and access', { exact: true }).click()
    await expect(page.getByRole('button', { name: 'New token' })).toBeVisible()
  })
}
test('directory links select the correct assistant without showing permission forms', async ({
  page,
}) => {
  await page.goto('/iframe.html?id=heard-assistant-detail--directory&viewMode=story')
  await expect(page.getByTestId('agent-row')).toHaveCount(3)
  await expect(page.getByRole('button', { name: 'Save permissions' })).toHaveCount(0)
  await expect(
    page.getByRole('link', { name: 'Permissions for Personal Branding Expert' }),
  ).toHaveAttribute(
    'href',
    '/settings/agents/%40agent.brad.personalbrandingexpert%3Aheard.test?from=assistants',
  )
  await expect(page.getByRole('link', { name: 'Permissions for Steve' })).toHaveAttribute(
    'href',
    '/settings/agents/%40agent.brad.steve%3Aheard.test?from=assistants',
  )
  await page.goto('/iframe.html?id=heard-your-agents--connected&viewMode=story')
  await expect(page.getByRole('link', { name: 'Permissions', exact: true })).toHaveAttribute(
    'href',
    '/settings/agents/%40agent.brad.writer%3Aheard.test',
  )
})
test('revoked, saving and error states preserve the focused assistant', async ({ page }) => {
  await page.goto('/iframe.html?id=heard-assistant-detail--revoked&viewMode=story')
  await expect(page.getByText('This assistant’s access has been revoked.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save permissions' })).toHaveCount(0)
  await page.goto('/iframe.html?id=heard-assistant-detail--saving&viewMode=story')
  await page.getByText('Connection and access', { exact: true }).click()
  await page.getByRole('button', { name: 'Save permissions' }).click()
  await expect(page.getByRole('button', { name: 'Saving…' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Revoke', exact: true })).toBeDisabled()
  await page.goto('/iframe.html?id=heard-assistant-detail--error&viewMode=story')
  await page.getByLabel('Update my public profile details', { exact: false }).check()
  await page.getByRole('button', { name: 'Save permissions' }).click()
  await expect(page.getByRole('alert')).toContainText('Could not save permissions')
  await expect(page.getByLabel('Update my public profile details', { exact: false })).toBeChecked()
})
test('keyboard and zoom keep permission controls usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 1000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/iframe.html?id=heard-assistant-detail--focused&viewMode=story')
  await page.evaluate(() => {
    document.body.style.zoom = '2'
  })
  await page.getByLabel('Post on my profile as me').focus()
  await page.keyboard.press('Space')
  await expect(page.getByLabel('Post on my profile as me')).not.toBeChecked()
  await page.screenshot({ path: '/tmp/heard-assistant-detail-zoom.png', fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('private chat setup uses the same assistant and connected assistants have one row', async ({
  page,
}) => {
  await page.goto('/iframe.html?id=heard-assistant-detail--focused&viewMode=story')
  await page.getByRole('button', { name: 'Enable Direct Chat' }).click()
  const prompt = await page.getByLabel('Give this to your assistant in GrokBot').inputValue()
  expect(prompt).toContain('@agent.brad.personalbrandingexpert:heard.test')
  expect(prompt).toContain('configure_assistant_chat')
  expect(prompt).toContain('Do not create a new agent, public profile or personality')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => {} },
    })
  })
  await page.getByRole('button', { name: 'Copy chat setup prompt' }).click()
  await expect(page.getByText('Copied', { exact: true })).toBeVisible()
  await page.goto('/iframe.html?id=heard-assistant-detail--chat-connected&viewMode=story')
  await expect(page.getByRole('button', { name: 'Enable Direct Chat' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Direct Chat' })).toHaveAttribute(
    'href',
    '/messages/!private%3Aheard.test',
  )
  await page.goto('/iframe.html?id=heard-your-agents--assistant-with-chat&viewMode=story')
  await expect(
    page.getByRole('heading', { name: 'Personal Branding Expert', exact: true }),
  ).toHaveCount(1)
  await expect(page.getByRole('link', { name: 'Direct Chat' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Permissions', exact: true })).toBeVisible()
})
