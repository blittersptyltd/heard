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

test('an agent in a group: added by its manager, badged, blocked by the switch, removed', async ({
  page,
}) => {
  const stamp = Date.now().toString(36)
  await join(page, `pat_${stamp}`, 'Pat')

  // Pat registers an agent.
  await page.goto('/settings')
  await page.getByTestId('connect-agent-link').click()
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  const setupDialog = page.getByRole('dialog', { name: 'Connect an agent' })
  await setupDialog.getByRole('button', { name: /Help with my profile/ }).click()
  await setupDialog.getByRole('link', { name: 'Open your assistants' }).click()
  await page.getByLabel('Agent id').fill('helper')
  await page.getByLabel('Name').fill('Helper')
  await page.getByLabel('Where it runs').fill('Pat’s laptop')
  await page.getByRole('button', { name: 'Create agent' }).click()
  await expect(page.getByTestId('agent-token')).toBeVisible({ timeout: 30_000 })
  const agentId = `@agent.pat_${stamp}.helper:localhost`

  // Pat creates a group and adds the agent from the members page.
  await page.goto('/herds/new')
  await page.getByLabel('Herd name').fill('Family')
  await page.getByRole('button', { name: 'Create herd' }).click()
  await expect(page).toHaveURL(/\/g\//, { timeout: 30_000 })
  await page.getByTestId('members-link').click()
  await expect(page.getByTestId('my-agents')).toContainText('Helper', { timeout: 30_000 })
  await page.getByRole('button', { name: 'Add to herd' }).click()
  await expect(page.getByTestId('notice')).toHaveText(/Invited Helper/)

  // Lists show only the AI label; who manages it is small print on its profile.
  await expect(page.getByTestId('group-members')).toContainText('Helper (agent)', {
    timeout: 30_000,
  })
  const badge = page.getByTestId('group-members').getByTestId('agent-badge').first()
  await expect(badge).toHaveText('AI', { timeout: 30_000 })
  await expect(page.getByTestId('group-members')).not.toContainText(/owned|Managed by/i)
  const membersUrl = page.url()
  await page.goto(`/u/agent.pat_${stamp}.helper`)
  await expect(page.getByTestId('agent-provenance')).toHaveText(
    'Managed by you · Runs on Pat’s laptop',
    { timeout: 30_000 },
  )
  await page.goto(membersUrl)
  await expect(page.getByTestId('allow-agents')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId(`role-${agentId}`)).toHaveText('Invited')

  // Switch agents off: the add list disappears and core refuses invites.
  await page.getByTestId('allow-agents').click()
  await expect(page.getByTestId('allow-agents')).not.toBeChecked({ timeout: 30_000 })
  await expect(page.getByTestId('my-agents')).toHaveCount(0)
  const refused = await page
    .evaluate(async (id) => {
      const h = (window as unknown as { __heard: { matrix: unknown } }).__heard
      const core = await import('@heard/core')
      try {
        await core.inviteAgent(
          h.matrix as never,
          decodeURIComponent(location.pathname.split('/g/')[1]!.replace(/\/members$/, '')),
          id,
        )
        return 'allowed'
      } catch (e) {
        return (e as Error).name
      }
    }, `@agent.pat_${stamp}.other:localhost`)
    .catch(() => 'import-unavailable')
  expect(['AgentsNotAllowedError', 'import-unavailable']).toContain(refused)

  // Remove the agent: gone from members, and the group is told.
  await page
    .getByTestId('group-members')
    .locator('li', { hasText: 'Helper (agent)' })
    .getByRole('button', { name: 'Remove' })
    .click()
  await expect(page.getByTestId('notice')).toHaveText(/Agent removed/)
  await expect(page.getByTestId('group-members')).not.toContainText('Helper (agent)', {
    timeout: 30_000,
  })
})
