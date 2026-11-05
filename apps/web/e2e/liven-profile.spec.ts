import { expect, test } from '@playwright/test'
const intent = '4d96da49-4d12-4a72-9eac-417141eb0fe3'
const profile = {
  schemaVersion: 'liven.heard-profile/1',
  profileId: 'fixture',
  projectionId: 'revision',
  revision: 1,
  contentHash: 'a'.repeat(64),
  approvedAt: '2026-11-05T00:00:00Z',
  status: 'approved',
  displayName: 'Alex from Liven',
  description: 'My approved Liven description.',
  featuredImage: null,
}

for (const interrupted of [false, true]) {
  test(`applies a Liven preview through the real encrypted Heard client${interrupted ? ' after reload' : ''}`, async ({
    page,
  }) => {
    const operations: string[] = []
    let recorded = false
    await page.route('**/api/liven/profile-link/preview?*', async (route) =>
      route.fulfill({ json: { intentId: intent, targetUserId: 'self', projection: profile } }),
    )
    await page.route('**/api/liven/profile-link/apply', async (route) => {
      const body = route.request().postDataJSON()
      if (route.request().method() === 'PATCH') {
        if (body.success) recorded = true
        return route.fulfill({ json: { recorded: true } })
      }
      operations.push(body.operationId)
      if (interrupted && operations.length === 1) return route.abort('failed')
      return route.fulfill({
        json: {
          status: 'authorized',
          operationId: body.operationId,
          attemptId: body.operationId,
          expiresAt: new Date(Date.now() + 60000).toISOString(),
          projection: profile,
          avatar: null,
        },
      })
    })
    await page.goto('/signup')
    await page.getByLabel('Invite code').fill('heard-dev-invite')
    await page.getByLabel('Username').fill(`liven_${Date.now().toString(36)}`)
    await page.getByLabel('Password').fill('a long enough password')
    await page.getByRole('button', { name: 'Create account' }).click()
    await expect(page).toHaveURL(/\/recovery\/setup$/, { timeout: 60000 })
    await page.getByRole('checkbox').check()
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByLabel('Your name').fill('Original Alex')
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page).toHaveURL(/\/home$/, { timeout: 30000 })
    await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30000 })
    const userId = await page.evaluate(
      () => JSON.parse(localStorage.getItem('heard.session')!).userId,
    )
    await page.goto(`/settings/profile/liven?intent=${intent}&status=candidate`)
    await expect(page.getByRole('button', { name: 'Apply profile' })).toBeEnabled()
    await page.getByRole('button', { name: 'Apply profile' }).click()
    if (interrupted) {
      await expect(page.getByRole('alert')).toBeVisible()
      await page.reload()
      await expect(page.getByRole('button', { name: 'Apply profile' })).toBeEnabled()
      await page.getByRole('button', { name: 'Apply profile' }).click()
    }
    await expect(page.getByText('Your Liven profile is now on Heard.')).toBeVisible({
      timeout: 30000,
    })
    expect(recorded).toBe(true)
    if (interrupted) expect(operations[1]).toBe(operations[0])
    expect(
      await page.evaluate(() => JSON.parse(localStorage.getItem('heard.session')!).userId),
    ).toBe(userId)
    await page.getByRole('link', { name: 'Back to your profile' }).click()
    await expect(page.getByLabel('Your name')).toHaveValue(profile.displayName)
    await expect(page.getByLabel('About me')).toHaveValue(profile.description)
  })
}
