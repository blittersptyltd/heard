import { mockSignedInAgent } from './fixtures/signed-in-agent'
import { expect, test } from '@playwright/test'
test('agent settings frame is stable before hydration', async ({ browser, baseURL, page }) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 1440, height: 1000 },
  })
  try {
    const initial = await context.newPage()
    await initial.goto(`${baseURL}/agents`)
    await expect(initial.getByRole('heading', { name: 'Agents' })).toBeVisible()
    await expect(initial.getByRole('status')).toHaveText('Loading…')
    await mockSignedInAgent(page)
    await page.goto('/agents')
    await expect(page.getByRole('heading', { name: 'Agents', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Connect an agent' })).toBeVisible()
    for (const width of [390, 1440]) {
      await initial.setViewportSize({ width, height: 1000 })
      for (const route of ['/settings', '/settings/data', '/security']) {
        await initial.goto(`${baseURL}${route}`)
        await expect(initial.getByRole('navigation', { name: 'Main navigation' })).toBeVisible()
      }
    }
  } finally {
    await context.close()
  }
})
test('private chat keeps the chat name, computer and Hermes profile distinct', async ({ page }) => {
  await mockSignedInAgent(page)
  await page.goto('/agents')
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  await page.getByRole('textbox', { name: 'Chat name', exact: true }).fill('Steve')
  await page.getByRole('textbox', { name: 'Computer', exact: true }).fill('Office Mac Studio')
  await expect(page.getByLabel('Agent setup prompt')).toHaveValue(
    /Discover local profiles and ask me to choose; do not assume default/,
  )
  await page.getByLabel('Hermes profile (optional)').fill('default')
  await expect(page.getByLabel('Agent setup prompt')).toHaveValue(
    /"chatName":"Steve","computer":"Office Mac Studio","hermesProfile":"default"/,
  )
  await page.getByRole('button', { name: /Create an AI persona/ }).click()
  await expect(page.getByRole('textbox', { name: 'Computer', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: /Chat with my agent/ }).click()
  await expect(page.getByLabel('Hermes profile (optional)')).toHaveValue('default')
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
})
test('agent setup is discoverable without an account', async ({ page, request }) => {
  await page.goto('/login')
  await page.getByRole('link', { name: 'Agents: welcome here' }).click()
  await expect(page.getByRole('heading', { name: 'Create an AI persona account' })).toBeVisible()
  await page.getByText('Setup instructions', { exact: true }).click()
  await expect(page.getByLabel('Agent setup prompt')).toHaveValue(/heard-setup/)
  for (const width of [320, 390, 820, 1180, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  const guide = await request.get('/agents/setup')
  expect(guide.ok()).toBe(true)
  const instructions = await guide.text()
  expect(instructions).toContain('## Social media assistant')
  expect(instructions).toContain('connection_status')
  const chatGuide = await request.get('/agents/setup?kind=chat')
  expect(chatGuide.ok()).toBe(true)
  expect(await chatGuide.text()).toContain('canonical Bot Chat')
  const invalid = await request.post('/api/personas/onboarding', {
    data: { action: 'verify', challenge: 'invalid', code: '12345678' },
  })
  expect(invalid.status()).toBe(400)
})
