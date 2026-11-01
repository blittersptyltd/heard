import { expect, test, type Browser, type Page } from '@playwright/test'
import { herdsTools } from './herds-tools'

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
}

async function person(browser: Browser, username: string, name: string): Promise<Page> {
  const context = await browser.newContext()
  const page = await context.newPage()
  await join(page, username, name)
  return page
}

test('delete herd: only the creator can, members are told, and it leaves search and the feed', async ({
  browser,
}) => {
  test.setTimeout(300_000)
  const stamp = Date.now().toString(36)
  const owner = await person(browser, `del_owner_${stamp}`, 'Herd creator')
  const member = await person(browser, `del_member_${stamp}`, 'Herd member')
  const name = `Doomed ${stamp}`
  const post = `Soon gone ${stamp}`
  await owner.goto('/herds/new')
  await owner.getByLabel('Herd name', { exact: true }).fill(name)
  await owner.getByLabel('Herd description').fill('A herd that will be deleted.')
  await owner.getByRole('button', { name: 'Create herd', exact: true }).click()
  await expect(owner.getByTestId('group-title')).toHaveText(name)
  const herdUrl = owner.url()
  await owner.getByTestId('create-post').click()
  await owner.getByLabel('Share something').fill(post)
  await owner.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(owner.getByTestId('posts')).toContainText(post)

  // The member joins (public, open) and sees the post.
  await member.goto(herdUrl)
  await member.getByTestId('join-herd').click()
  await expect(member.getByTestId('create-post')).toBeVisible({ timeout: 30_000 })
  await expect(member.getByTestId('posts')).toContainText(post, { timeout: 30_000 })
  // A member who is not the creator gets no Delete herd.
  await member.getByTestId('members-link').click()
  await expect(member.getByRole('button', { name: 'Leave herd' })).toBeVisible({ timeout: 30_000 })
  await expect(member.getByTestId('delete-herd')).toHaveCount(0)

  // The creator deletes it from herd setup, after typing the name exactly.
  await owner.reload()
  await owner.getByTestId('members-link').click()
  await expect(owner.getByTestId('group-members')).toContainText('Herd member', {
    timeout: 30_000,
  })
  await owner.getByTestId('delete-herd').click()
  const dialog = owner.getByTestId('delete-herd-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading')).toHaveText(`Delete ${name}?`)
  const submit = dialog.getByTestId('delete-herd-submit')
  await expect(submit).toBeDisabled()
  await dialog.getByTestId('delete-herd-confirm').fill(name.toUpperCase())
  await expect(submit).toBeDisabled()
  await dialog.getByTestId('delete-herd-confirm').fill(name)
  await expect(submit).toBeEnabled()
  for (const [width, scheme] of [
    [1440, 'light'],
    [1440, 'dark'],
    [390, 'light'],
    [390, 'dark'],
  ] as const) {
    await owner.setViewportSize({ width, height: 900 })
    await owner.emulateMedia({ colorScheme: scheme })
    await owner.screenshot({ path: `/tmp/heard-delete-herd-${width}-${scheme}.png` })
  }
  await owner.emulateMedia({ colorScheme: 'light' })
  await submit.click()
  await expect(owner).toHaveURL(/\/herds$/, { timeout: 60_000 })

  // The member is removed and told, in Activity and on the herd's page.
  await expect
    .poll(
      async () => {
        await member.goto('/notifications')
        await expect(member.getByRole('heading', { name: 'Activity' })).toBeVisible()
        await member.waitForTimeout(1000)
        return (await member.locator('main').textContent()) ?? ''
      },
      { timeout: 60_000, intervals: [3_000] },
    )
    .toContain(`Herd creator deleted the herd ${name}`)
  // It survives a reload (remembered in account data).
  await member.reload()
  await expect(member.getByTestId('notifications')).toContainText(`deleted the herd ${name}`, {
    timeout: 30_000,
  })
  await member.goto(herdUrl)
  await expect(member.getByTestId('herd-deleted')).toContainText(
    `${name} was deleted by Herd creator.`,
    { timeout: 30_000 },
  )
  await expect(member.getByTestId('posts')).toHaveCount(0)
  for (const [width, scheme] of [
    [1440, 'light'],
    [390, 'dark'],
  ] as const) {
    await member.setViewportSize({ width, height: 900 })
    await member.emulateMedia({ colorScheme: scheme })
    await member.screenshot({ path: `/tmp/heard-herd-deleted-${width}-${scheme}.png` })
  }
  await member.emulateMedia({ colorScheme: 'light' })

  // Gone from Your herds, Find herds and the herds feed, for both.
  for (const page of [member, owner]) {
    await page.goto('/herds')
    await expect(page.getByTestId('herds-feed')).toBeVisible({ timeout: 30_000 })
    // After a reload the stored rooms catch up with the server within a sync or two.
    await expect((await herdsTools(page)).getByTestId('herds-header')).not.toContainText(name, {
      timeout: 30_000,
    })
    await (await herdsTools(page)).getByLabel('Find herds').fill(stamp)
    await (await herdsTools(page)).getByRole('button', { name: 'Search', exact: true }).click()
    await expect((await herdsTools(page)).getByTestId('directory-group')).toHaveCount(0)
  }
  await expect
    .poll(
      async () => {
        await member.goto('/herds?filter=latest')
        await expect(member.getByTestId('herds-feed')).toBeVisible()
        await member.waitForTimeout(1500)
        return (await member.locator('main').textContent()) ?? ''
      },
      // The server feed is cached for up to 30 seconds.
      { timeout: 90_000, intervals: [5_000] },
    )
    .not.toContain(post)
  // Nobody can join it again.
  const result = await member.evaluate(
    async (id) => {
      const h = (
        window as unknown as {
          __heard: { matrix: { joinRoom(id: string): Promise<unknown> } }
        }
      ).__heard
      return h.matrix.joinRoom(id).then(
        () => 'joined',
        () => 'refused',
      )
    },
    decodeURIComponent(herdUrl.split('/g/')[1]!),
  )
  expect(result).toBe('refused')
  await owner.context().close()
  await member.context().close()
})
