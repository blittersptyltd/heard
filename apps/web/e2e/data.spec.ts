import { openProfileComposer, publishAndViewHome } from './posting'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync, strFromU8 } from 'fflate'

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

test('export everything, then delete the account', async ({ page, request }) => {
  const stamp = Date.now().toString(36)
  const username = `vic_${stamp}`
  await join(page, username, 'Vic')
  const body = `keep this ${stamp}`
  if (!(await page.getByLabel('Share something').isVisible())) await openProfileComposer(page)
  await page.getByLabel('Share something').fill(body)
  await publishAndViewHome(page)
  await expect(page.getByTestId('posts')).toContainText(body)

  // An agent, so deletion has something to revoke.
  await page.goto('/settings')
  await page.getByTestId('connect-agent-link').click()
  await page.getByRole('button', { name: 'Connect an agent' }).click()
  const setupDialog = page.getByRole('dialog', { name: 'Connect an agent' })
  await setupDialog.getByRole('button', { name: /Help with my profile/ }).click()
  await setupDialog.getByRole('link', { name: 'Open your assistants' }).click()
  await page.getByLabel('Agent id').fill('bot')
  await page.getByLabel('Name').fill('Bot')
  await page.getByRole('button', { name: 'Create agent' }).click()
  await expect(page.getByTestId('agent-token')).toBeVisible({ timeout: 30_000 })
  const agentId = `@agent.${username}.bot:localhost`

  // Export: the zip holds the post, decrypted.
  await page.goto('/settings/data')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export everything' }).click()
  const file = await download
  await expect(page.getByTestId('export-done')).toBeVisible({ timeout: 60_000 })
  const path = await file.path()
  const zip = unzipSync(new Uint8Array(await (await import('node:fs/promises')).readFile(path!)))
  const names = Object.keys(zip)
  expect(names).toContain('manifest.json')
  const roomFiles = names.filter((n) => n.startsWith('rooms/'))
  expect(roomFiles.length).toBeGreaterThan(0)
  const all = roomFiles.map((n) => strFromU8(zip[n]!)).join('')
  expect(all).toContain(body)

  // Delete: password, confirmation, then the account is gone and heard forgot the agent.
  page.on('dialog', (d) => d.accept())
  await page.getByLabel('Password').fill('a long enough password')
  await page.getByTestId('confirm-delete').check()
  await page.getByRole('button', { name: 'Delete my account' }).click()
  await expect(page).toHaveURL(/\/$/, { timeout: 60_000 })
  const login = await request.post('http://localhost:6167/_matrix/client/v3/login', {
    data: {
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user: username },
      password: 'a long enough password',
    },
  })
  expect(login.ok()).toBe(false)
  const lookup = await request.get(`/api/agents/lookup?ids=${encodeURIComponent(agentId)}`)
  expect((await lookup.json()).agents).toEqual([])
})
