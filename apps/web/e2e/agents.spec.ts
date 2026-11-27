import { expect, test, type Page } from '@playwright/test'

async function join(page: Page, username: string, name: string): Promise<void> {
  await page.goto('/signup')
  await page.getByLabel('Invite code').fill('heard-dev-invite')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill('a long enough password')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page).toHaveURL(/\/recovery\/setup$/, { timeout: 60_000 })
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/welcome$/)
  await page.getByLabel('Your name').fill(name)
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/home$/, { timeout: 30_000 })
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
}

test('a person registers an agent, gets its token once, rotates and revokes it', async ({
  page,
  request,
}) => {
  const stamp = Date.now().toString(36)
  await join(page, `ned_${stamp}`, 'Ned')
  await page.goto('/settings')
  await page.getByTestId('connect-agent-link').click()
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  const setupDialog = page.getByRole('dialog', { name: 'Connect an agent' })
  await setupDialog.getByRole('button', { name: /Help with my profile/ }).click()
  await setupDialog.getByRole('link', { name: 'Open your assistants' }).click()
  await page.getByText('Add a publishing assistant', { exact: true }).click()
  await page.getByLabel('Agent id').fill('jarvis')
  await page.getByLabel('Name').fill('Jarvis')
  await page.getByLabel('Where it runs').fill('Ned’s laptop')
  await page.getByRole('button', { name: 'Create agent' }).click()
  await expect(page.getByTestId('agent-token')).toBeVisible({ timeout: 30_000 })
  const token =
    (await page.getByTestId('agent-token').locator('p.font-mono').first().textContent())?.trim() ??
    ''
  expect(token.length).toBeGreaterThan(20)
  const agentId = `@agent.ned_${stamp}.jarvis:localhost`
  await expect(page.getByTestId('agent-token')).toContainText(agentId)
  await expect(page.getByTestId('agents')).toContainText('Jarvis')

  await page.getByRole('button', { name: 'I have saved it' }).click()
  await page.getByRole('link', { name: 'Permissions for Jarvis' }).click()
  await expect(page).toHaveURL(new RegExp('/settings/agents/' + encodeURIComponent(agentId)))
  await expect(page.getByTestId('agent-row')).toHaveCount(1)
  await expect(page.getByLabel('Agent id')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('agent-row')).toHaveCount(1)
  await page.getByText('Connection and access', { exact: true }).click()

  // Setup is available for existing agents without copying their secret token.
  await page.getByText('Setup prompt', { exact: true }).click()
  const prompt = page.getByRole('textbox', { name: 'Setup prompt for Jarvis' })
  const setup = await prompt.inputValue()
  expect(setup).toContain(agentId)
  expect(setup).toContain('http://localhost:6167')
  expect(setup).toContain(`@ned_${stamp}:localhost`)
  expect(setup).toContain('Ned’s laptop')
  expect(setup).toContain('currently disabled')
  expect(setup).toContain('For my profile, omit herdId; no herd invitation is needed')
  expect(setup).toContain('assistant_access')
  expect(setup).toContain('An empty list_rooms result does not block profile posting')
  expect(setup).toContain(
    'Only if I ask you to participate under your own agent identity in a herd or group chat',
  )
  expect(setup).not.toContain(token)
  await page.evaluate(() => {
    let copied = ''
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          copied = value
        },
        readText: async () => copied,
      },
    })
  })
  await page.getByRole('button', { name: 'Copy setup prompt' }).click()
  await expect(page.getByRole('status')).toHaveText('Copied')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(setup)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error('Clipboard denied')
        },
      },
    })
  })
  await page.getByRole('button', { name: 'Copy setup prompt' }).click()
  await expect(page.getByRole('status')).toContainText('Select and copy')
  await expect(prompt).toHaveValue(setup)

  // The token really is the agent's, and the agent carries its heard display name.
  const whoami = await request.get('http://localhost:6167/_matrix/client/v3/account/whoami', {
    headers: { Authorization: `Bearer ${token}` },
  })
  expect((await whoami.json()).user_id).toBe(agentId)
  const profile = await request.get(
    `http://localhost:6167/_matrix/client/v3/profile/${encodeURIComponent(agentId)}`,
  )
  expect((await profile.json()).displayname).toBe('Jarvis (agent)')

  // Anyone can look it up: owner and runtime are public by design.
  const lookup = await request.get(`/api/agents/lookup?ids=${encodeURIComponent(agentId)}`)
  const found = (await lookup.json()).agents[0]
  expect(found.ownerUserId).toBe(`@ned_${stamp}:localhost`)
  expect(found.runtimeLabel).toBe('Ned’s laptop')

  // Rotating kills the old token and shows a new one once.
  await page.getByRole('button', { name: 'New token' }).click()
  await expect(page.getByTestId('agent-token')).toBeVisible({ timeout: 30_000 })
  const token2 =
    (await page.getByTestId('agent-token').locator('p.font-mono').first().textContent())?.trim() ??
    ''
  expect(token2).not.toBe(token)
  expect(
    (
      await request.get('http://localhost:6167/_matrix/client/v3/account/whoami', {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).status(),
  ).toBe(401)
  expect(
    (
      await request.get('http://localhost:6167/_matrix/client/v3/account/whoami', {
        headers: { Authorization: `Bearer ${token2}` },
      })
    ).ok(),
  ).toBe(true)

  // Revoking signs it out everywhere.
  page.on('dialog', (d) => d.accept())
  await page.getByRole('button', { name: 'Revoke' }).click()
  await expect(page.getByTestId('agents')).toContainText('revoked', { timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Copy setup prompt' })).toHaveCount(0)
  expect(
    (
      await request.get('http://localhost:6167/_matrix/client/v3/account/whoami', {
        headers: { Authorization: `Bearer ${token2}` },
      })
    ).status(),
  ).toBe(401)

  // A second person cannot touch it.
  const other = await (await page.context().browser()!.newContext()).newPage()
  await join(other, `olly_${stamp}`, 'Olly')
  const otherToken = await other.evaluate(() =>
    (
      window as unknown as { __heard: { matrix: { getAccessToken(): string } } }
    ).__heard.matrix.getAccessToken(),
  )
  const forbidden = await request.post(`/api/agents/${encodeURIComponent(agentId)}`, {
    headers: { Authorization: `Bearer ${otherToken}` },
    data: { action: 'rotate' },
  })
  expect(forbidden.status()).toBe(403)
  await other.context().close()
})
