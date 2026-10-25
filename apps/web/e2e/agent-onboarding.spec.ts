import { expect, test } from '@playwright/test'
test('agent setup is discoverable without an account', async ({ page, request }) => {
  await page.goto('/login')
  await page.getByRole('link', { name: 'Connect your agent' }).click()
  await expect(page.getByRole('heading', { name: 'Connect your agent' })).toBeVisible()
  await expect(page.getByLabel('Agent setup prompt')).toHaveValue(/\/agents\/setup/)
  const guide = await request.get('/agents/setup')
  expect(guide.ok()).toBe(true)
  expect(await guide.text()).toContain('HEARD_CONNECT_EXISTING=true')
  const invalid = await request.post('/api/personas/onboarding', {
    data: { action: 'verify', challenge: 'invalid', code: '12345678' },
  })
  expect(invalid.status()).toBe(400)
})
