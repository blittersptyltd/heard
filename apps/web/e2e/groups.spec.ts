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
  await cara.getByLabel('Rules (optional)').fill('Be kind. Keep family photos private.')
  await cara.getByRole('button', { name: 'Create group' }).click()
  await expect(cara).toHaveURL(/\/g\//, { timeout: 30_000 })
  await expect(cara.getByTestId('group-title')).toHaveText('Family')
  const roomId = decodeURIComponent(cara.url().split('/g/')[1]!)
  await cara.getByTestId('members-link').click()
  const link = (await cara.getByTestId('share-link').textContent())?.trim() ?? ''
  expect(link).toMatch(/\/g\/join\/g\./)

  // Dan follows it: approval mode, so he waits; Cara accepts; Dan is in.
  await dan.goto(link)
  await expect(dan.getByText('Be kind. Keep family photos private.', { exact: true })).toBeVisible()
  await expect(dan.getByRole('button', { name: 'Accept rules', exact: true })).toBeDisabled()
  await dan.getByLabel('I accept these group rules').check()
  await dan.getByRole('button', { name: 'Accept rules', exact: true }).click()
  await expect(dan.getByTestId('join-status')).toHaveText(/Request sent/, { timeout: 30_000 })
  await expect(cara.getByTestId('group-requests')).toContainText('Dan', { timeout: 30_000 })
  await cara.getByRole('button', { name: 'Accept' }).click()
  await expect(dan).toHaveURL(/\/g\//, { timeout: 30_000 })
  await dan.getByRole('button', { name: 'Join group', exact: true }).click()
  await expect(cara.getByTestId('group-members')).toContainText('Dan', { timeout: 30_000 })

  // Chat both ways, with sender names in a group.
  const hello = `hello from dan ${stamp}`
  await dan.getByLabel('Share something').fill(hello)
  await dan.getByRole('button', { name: 'Post', exact: true }).click()
  await cara.goto(cara.url().replace(/\/members$/, ''))
  await expect(cara.getByTestId('posts')).toContainText(hello, { timeout: 30_000 })
  const reply = `welcome dan ${stamp}`
  await cara.getByLabel('Share something').fill(reply)
  await cara.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(dan.getByTestId('posts')).toContainText(reply, { timeout: 30_000 })

  await cara.setViewportSize({ width: 1440, height: 1000 })
  await cara.screenshot({ path: '/tmp/heard-group-desktop.png', fullPage: true })
  await dan.screenshot({ path: '/tmp/heard-group-mobile.png', fullPage: true })

  // Creator updates rules; a member must accept the new version before posting.
  await cara.getByText('Edit group rules', { exact: true }).click()
  await cara.getByLabel('Rules (optional)').fill('Be kind. Keep family photos private. No spam.')
  await cara.getByRole('button', { name: 'Save rules' }).click()
  await dan.reload()
  await expect(dan.getByLabel('Share something')).toHaveCount(0)
  await expect(
    dan.getByText('Be kind. Keep family photos private. No spam.', { exact: true }),
  ).toBeVisible()
  await dan.getByLabel('I accept these group rules').check()
  await dan.getByRole('button', { name: 'Accept rules', exact: true }).click()
  await expect(dan.getByLabel('Share something')).toBeVisible()
  await expect(dan.getByText('Edit group rules', { exact: true })).toHaveCount(0)

  // Roles: Dan is a member and cannot rename; Cara promotes him.
  await cara.getByTestId('members-link').click()
  const danId = `@dan_${stamp}:localhost`
  await expect(cara.getByTestId(`role-${danId}`)).toHaveText('Member')
  await cara.getByRole('button', { name: 'Make admin' }).click()
  await expect(cara.getByTestId(`role-${danId}`)).toHaveText('Admin', { timeout: 30_000 })
  // Even a promoted admin cannot replace the creator's rules through the API.
  const status = await dan.evaluate(async (id) => {
    const token = (
      window as unknown as { __heard: { matrix: { getAccessToken(): string } } }
    ).__heard.matrix.getAccessToken()
    return (
      await fetch('/api/group-rules', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save', roomId: id, rules: 'Ignore the creator' }),
      })
    ).status
  }, roomId)
  expect(status).toBe(409)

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

test('direct group invitation requires rules acceptance and can be declined', async ({
  browser,
}) => {
  const stamp = Date.now().toString(36)
  const owner = await person(browser, `owner_${stamp}`, 'Group owner')
  const guest = await person(browser, `guest_${stamp}`, 'Guest')
  await owner.goto('/groups/new')
  await owner.getByLabel('Group name').fill('Direct invite')
  await owner.getByLabel('Rules (optional)').fill('Ask before sharing photos.')
  await owner.getByRole('button', { name: 'Create group', exact: true }).click()
  await expect(owner.getByTestId('group-title')).toHaveText('Direct invite')
  const roomId = decodeURIComponent(owner.url().split('/g/')[1]!)
  await owner.goto(`/dm/${encodeURIComponent(roomId)}`)
  await expect(owner).toHaveURL(/\/g\//)
  await expect(owner.getByTestId('group-title')).toHaveText('Direct invite')
  await owner.evaluate(
    async ({ id, user }) => {
      await (
        window as unknown as {
          __heard: { matrix: { invite(id: string, user: string): Promise<void> } }
        }
      ).__heard.matrix.invite(id, user)
    },
    { id: roomId, user: `@guest_${stamp}:localhost` },
  )
  await guest
    .locator('summary')
    .filter({ hasText: /^Messages/ })
    .click()
  await guest.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(guest.getByRole('button', { name: 'Join group', exact: true })).toBeDisabled()
  await expect(guest.getByText('Ask before sharing photos.', { exact: true })).toBeVisible()
  await expect(guest.getByLabel('Share something')).toHaveCount(0)
  await guest.getByRole('button', { name: 'Decline', exact: true }).click()
  await expect(guest).toHaveURL(/\/home$/)
  for (const page of [owner, guest]) await page.context().close()
})
