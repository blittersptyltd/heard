import { expect, test, type Browser, type Page } from '@playwright/test'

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

async function person(browser: Browser, username: string, name: string): Promise<Page> {
  const context = await browser.newContext()
  const page = await context.newPage()
  await join(page, username, name)
  return page
}

test('a group: create, join by link with approval, chat, roles, revoke link, leave', async ({
  browser,
}) => {
  const stamp = Date.now().toString(36)
  const cara = await person(browser, `cara_${stamp}`, 'Cara')
  const dan = await person(browser, `dan_${stamp}`, 'Dan')

  // Cara creates a group and gets its link.
  await cara
    .locator('summary')
    .filter({ hasText: /^Groups/ })
    .click()
  await cara.getByTestId('new-group').click()
  await cara.getByLabel('Group name').fill('Family')
  await cara.getByRole('button', { name: 'Create group' }).click()
  await expect(cara).toHaveURL(/\/g\//, { timeout: 30_000 })
  await expect(cara.getByTestId('group-title')).toHaveText('Family')
  await cara.getByTestId('members-link').click()
  const link = (await cara.getByTestId('share-link').textContent())?.trim() ?? ''
  expect(link).toMatch(/\/g\/join\/g\./)

  // Dan follows it: approval mode, so he waits; Cara accepts; Dan is in.
  await dan.goto(link)
  await expect(dan.getByTestId('join-status')).toHaveText(/Request sent/, { timeout: 30_000 })
  await expect(cara.getByTestId('group-requests')).toContainText('Dan', { timeout: 30_000 })
  await cara.getByRole('button', { name: 'Accept' }).click()
  await expect(dan).toHaveURL(/\/g\//, { timeout: 30_000 })
  await expect(cara.getByTestId('group-members')).toContainText('Dan', { timeout: 30_000 })

  // Chat both ways, with sender names in a group.
  const hello = `hello from dan ${stamp}`
  await dan.getByLabel('Message').fill(hello)
  await dan.getByRole('button', { name: 'Send' }).click()
  await cara.goto(cara.url().replace(/\/members$/, ''))
  await expect(cara.getByTestId('messages')).toContainText(hello, { timeout: 30_000 })
  const reply = `welcome dan ${stamp}`
  await cara.getByLabel('Message').fill(reply)
  await cara.getByRole('button', { name: 'Send' }).click()
  await expect(dan.getByTestId('messages')).toContainText(reply, { timeout: 30_000 })

  // Roles: Dan is a member and cannot rename; Cara promotes him.
  await cara.getByTestId('members-link').click()
  const danId = `@dan_${stamp}:localhost`
  await expect(cara.getByTestId(`role-${danId}`)).toHaveText('Member')
  await cara.getByRole('button', { name: 'Make admin' }).click()
  await expect(cara.getByTestId(`role-${danId}`)).toHaveText('Admin', { timeout: 30_000 })

  // Revoke the link: the old one no longer resolves for a newcomer.
  await cara.getByRole('button', { name: 'New link' }).click()
  await expect(cara.getByTestId('notice')).toHaveText(/no longer work/)
  const newLink = (await cara.getByTestId('share-link').textContent())?.trim() ?? ''
  expect(newLink).not.toBe(link)
  const eve = await person(browser, `eve_${stamp}`, 'Eve')
  await eve.goto(link)
  await expect(eve.getByTestId('join-status')).toHaveText(/no longer valid/, { timeout: 30_000 })

  // Dan leaves; he is gone from the member list.
  dan.on('dialog', (d) => d.accept())
  await dan.getByTestId('members-link').click()
  await dan.getByRole('button', { name: 'Leave group' }).click()
  await expect(dan).toHaveURL(/\/home$/, { timeout: 30_000 })
  await expect(cara.getByTestId('group-members')).not.toContainText('Dan', { timeout: 30_000 })

  for (const p of [cara, dan, eve]) await p.context().close()
})
