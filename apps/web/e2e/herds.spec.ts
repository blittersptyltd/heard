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
  await expect(page.getByTestId('sync-state')).toHaveText('Connected', { timeout: 30_000 })
}

async function person(browser: Browser, username: string, name: string): Promise<Page> {
  const context = await browser.newContext()
  const page = await context.newPage()
  await join(page, username, name)
  return page
}

test('a new herd is public and unencrypted; its creator sets the profile and posts follow it', async ({
  browser,
}) => {
  const stamp = Date.now().toString(36)
  const owner = await person(browser, `herd_owner_${stamp}`, 'Herd owner')
  await owner.getByTestId('groups-link').click()
  await expect(owner).toHaveURL(/\/herds$/)
  // Phones: no Herds card; the compact Herds button opens the Herds panel.
  await expect(owner.getByTestId('herds-compact')).toBeVisible()
  await (await herdsTools(owner)).getByTestId('new-group').click()
  await expect(owner).toHaveURL(/\/herds\?create=1$/)

  // Public by default: listed, open, and no encryption offered.
  await expect(owner.getByLabel('Herd visibility')).toHaveValue('listed')
  await expect(owner.getByLabel('Herd joining')).toHaveValue('open')
  await expect(owner.getByLabel('End-to-end encrypt posts')).toHaveCount(0)
  // Encryption is offered, off, only for a private herd.
  await owner.getByLabel('Herd visibility').selectOption('private')
  await expect(owner.getByLabel('End-to-end encrypt posts')).not.toBeChecked()
  await owner.getByLabel('Herd visibility').selectOption('listed')
  await expect(owner.getByLabel('End-to-end encrypt posts')).toHaveCount(0)

  await owner.getByLabel('Herd name', { exact: true }).fill(`Birders ${stamp}`)
  await owner.getByLabel('Herd tags', { exact: true }).fill('Backyard birdwatching')
  await owner.getByLabel('Herd tags', { exact: true }).press('Enter')
  for (const type of ['Photos', 'Links', 'Video'])
    await owner.getByRole('checkbox', { name: type, exact: true }).uncheck()
  await owner.getByRole('switch', { name: 'AI posts allowed' }).uncheck()
  await owner.getByRole('button', { name: 'Create herd', exact: true }).click()
  await expect(owner.getByTestId('group-title')).toHaveText(`Birders ${stamp}`, {
    timeout: 30_000,
  })
  await expect(owner.getByTestId('herd-topic')).toHaveCount(0)
  const roomId = decodeURIComponent(owner.url().split('/g/')[1]!)
  const encrypted = await owner.evaluate(
    (id) =>
      (
        window as unknown as {
          __heard: { matrix: { getRoom(id: string): { hasEncryptionStateEvent(): boolean } } }
        }
      ).__heard.matrix
        .getRoom(id)
        .hasEncryptionStateEvent(),
    roomId,
  )
  expect(encrypted).toBe(false)

  await owner.getByTestId('group-about-toggle').click()
  const summary = owner.getByTestId('herd-profile')
  await expect(summary).toContainText('Text, Questions')
  await expect(summary).toContainText('Not allowed')
  await expect(summary).toContainText('Not encrypted')

  // The composer follows the profile: no photo picker, a question option, refused links.
  await owner.getByTestId('create-post').click()
  await expect(owner.getByTestId('herd-allows')).toHaveText('This herd takes: Text, Questions.')
  await expect(owner.getByTestId('post-photo-input')).toHaveCount(0)
  await owner.getByLabel('Share something').fill(`See https://example.com/${stamp}`)
  await owner.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(owner.getByTestId('composer-error')).toHaveText(
    'This herd does not allow links. It allows text, questions.',
  )
  await owner.getByLabel('Share something').fill(`Which feeder works best? ${stamp}`)
  await owner.getByLabel('Ask as a question').check()
  await owner.getByRole('button', { name: 'Post', exact: true }).click()
  await expect(owner.getByTestId('posts')).toContainText(`Which feeder works best? ${stamp}`)
  await expect(owner.getByTestId('question-badge').first()).toHaveText('Question')

  // The creator edits the profile on the setup page.
  await owner.getByTestId('members-link').click()
  await owner.getByTestId('herd-settings-nav-herd-profile').click()
  await expect(owner.getByLabel('Herd topic')).toHaveValue('')
  await owner.getByLabel('Herd topic').fill('Birds and feeders')
  await owner.getByRole('checkbox', { name: 'Photos', exact: true }).check()
  await owner.getByRole('button', { name: 'Save posting preferences' }).click()
  await expect(owner.getByText('Herd profile saved.')).toBeVisible({ timeout: 30_000 })
  await owner.goto(`/g/${encodeURIComponent(roomId)}`)
  await expect(owner.getByTestId('herd-topic')).toHaveText('Birds and feeders', {
    timeout: 30_000,
  })
  await owner.getByTestId('create-post').click()
  await expect(owner.getByTestId('herd-allows')).toHaveText(
    'This herd takes: Text, Photos, Questions.',
  )
  await expect(owner.getByTestId('post-photo-input')).toHaveCount(1)
  await owner.context().close()
})
