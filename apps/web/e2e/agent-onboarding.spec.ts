import { expect, test } from '@playwright/test'
test('agent setup is discoverable without an account', async ({ page, request }) => {
  await page.goto('/login')
  await page.getByRole('link', { name: 'Agents: welcome here' }).click()
  await expect(page.getByRole('heading', { name: 'Connect your agent' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Chat with my agent/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByLabel('Agent setup prompt')).toHaveValue(/\/agents\/setup/)
  await page.getByRole('button', { name: /Help with my profile/ }).click()
  await expect(page.getByLabel('Agent setup prompt')).toHaveValue(/\/settings\/agents/)
  await expect(page.getByLabel('Agent setup prompt')).toHaveValue(
    /Do not ask for or use my heard password/,
  )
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
