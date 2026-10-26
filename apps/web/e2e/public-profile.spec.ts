import { openProfileComposer, publishAndViewHome } from './posting'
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

test('a public profile: readable logged out, followable, owner-only, and switchable off', async ({
  browser,
}) => {
  const stamp = Date.now().toString(36)
  const lou = await person(browser, `lou_${stamp}`, 'Lou')
  const mo = await person(browser, `mo_${stamp}`, 'Mo')
  const visitor = await (await browser.newContext()).newPage()

  // Private by default: logged-out visitors see nothing.
  await visitor.goto(`/p/lou_${stamp}`)
  await expect(visitor.getByTestId('public-status')).toHaveText(/not public/)

  // Lou turns public on and posts to everyone, and one to connections only.
  await lou.goto('/settings')
  lou.on('dialog', (d) => d.accept())
  await lou.getByTestId('public-toggle').click()
  await expect(lou.getByTestId('public-toggle')).toBeChecked({ timeout: 30_000 })
  await lou.goto('/home')
  await openProfileComposer(lou)
  await expect(lou.getByTestId('audience')).toBeVisible({ timeout: 30_000 })
  const open = `open to all ${stamp}`
  await lou.getByTestId('audience').selectOption({ label: 'Everyone' })
  await lou.getByLabel('Share something').fill(open)
  await publishAndViewHome(lou)
  await expect(lou.getByTestId('posts')).toContainText(open, { timeout: 30_000 })
  await expect(lou.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  await openProfileComposer(lou)
  const secret = `just us ${stamp}`
  await lou.getByTestId('audience').selectOption({ label: 'Connections' })
  await lou.getByLabel('Share something').fill(secret)
  await publishAndViewHome(lou)
  await expect(lou.getByTestId('posts')).toContainText(secret, { timeout: 30_000 })

  // Logged out: the public post is readable, the private one is not, and there is no composer.
  await visitor.goto(`/p/lou_${stamp}`)
  await expect(visitor.getByTestId('public-name')).toHaveText('Lou')
  await expect(visitor.getByTestId('public-posts')).toContainText(open)
  await expect(visitor.getByTestId('public-posts')).not.toContainText(secret)
  await expect(visitor.getByLabel('Add a comment')).toHaveCount(0)

  // Public edits update the existing post for logged-out visitors as well.
  await lou
    .getByTestId('post')
    .filter({ hasText: open })
    .getByRole('button', { name: 'Read post', exact: true })
    .press('Enter')
  const ownerPost = lou.getByTestId('focused-post')
  await ownerPost.getByLabel('Post options').click()
  await ownerPost.getByRole('button', { name: 'Edit post', exact: true }).click()
  await ownerPost.getByLabel('Edit post text').fill(`${open} edited`)
  await ownerPost.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(ownerPost.getByLabel('Edit post text')).toHaveCount(0)
  await visitor.reload()
  await expect(visitor.getByTestId('public-posts')).toContainText(`${open} edited`)
  await expect(visitor.getByTestId('public-posts').locator('li')).toHaveCount(1)
  await expect(visitor.getByTestId('public-posts')).toContainText('Edited')
  await lou.getByRole('button', { name: 'Close', exact: true }).click()

  // Mo can read public posts before following, without gaining private access or interaction.
  await mo.goto(`/u/lou_${stamp}`)
  await expect(mo.getByTestId('posts')).toContainText(open, { timeout: 30_000 })
  await expect(mo.getByTestId('posts')).not.toContainText(secret)
  await mo
    .getByTestId('post')
    .first()
    .getByRole('button', { name: 'Read post', exact: true })
    .press('Enter')
  await expect(mo.getByTestId('focused-post').getByLabel('Add a comment')).toHaveCount(0)
  await expect(mo.getByTestId('focused-post')).toContainText(
    'Follow public posts to react or comment.',
  )
  await mo.getByRole('button', { name: 'Close', exact: true }).click()

  // Following adds the public feed and enables interaction, but is still not a connection.
  await mo.getByRole('button', { name: 'Follow public posts' }).click()
  await expect(mo.getByTestId('relation')).toContainText('follow', { timeout: 30_000 })
  await expect(mo.getByRole('button', { name: 'Connect', exact: true })).toBeVisible()
  await expect(mo.getByRole('button', { name: 'Message', exact: true })).toHaveCount(0)
  await expect(mo.getByTestId('posts')).toContainText(open, { timeout: 30_000 })
  await expect(mo.getByTestId('posts')).not.toContainText(secret)
  await expect(mo.getByTestId('post').filter({ hasText: open })).toHaveCount(1)
  await mo
    .getByTestId('post')
    .first()
    .getByRole('button', { name: 'Read post', exact: true })
    .press('Enter')
  const post = mo.getByTestId('focused-post')
  await expect(post.getByLabel('Post options')).toHaveCount(0)
  await post.getByLabel('Add a comment').fill(`hello from mo ${stamp}`)
  await post.getByRole('button', { name: 'Reply' }).click()
  await expect(post.getByTestId('comments')).toContainText(`hello from mo ${stamp}`, {
    timeout: 30_000,
  })
  await mo.getByRole('button', { name: 'Close', exact: true }).click()

  // Unfollowing removes interaction access while the public posts remain readable.
  await mo.getByRole('button', { name: 'Unfollow', exact: true }).click()
  await expect(mo.getByRole('button', { name: 'Follow public posts' })).toBeVisible({
    timeout: 30_000,
  })
  await expect(mo.getByRole('button', { name: 'Connect', exact: true })).toBeVisible()
  await expect(mo.getByRole('button', { name: 'Message', exact: true })).toHaveCount(0)
  await expect(mo.getByTestId('posts')).toContainText(open, { timeout: 30_000 })
  await expect(mo.getByTestId('posts')).not.toContainText(secret)

  // Lou switches public off: logged-out readers are shut out again.
  await lou.goto('/settings')
  await lou.getByTestId('public-toggle').click()
  await expect(lou.getByTestId('public-toggle')).not.toBeChecked({ timeout: 30_000 })
  await visitor.goto(`/p/lou_${stamp}`)
  await expect(visitor.getByTestId('public-status')).toHaveText(/not public/, { timeout: 30_000 })

  for (const p of [lou, mo, visitor]) await p.context().close()
})
