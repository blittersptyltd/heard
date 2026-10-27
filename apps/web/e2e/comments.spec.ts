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
  await page.setViewportSize({ width: 390, height: 844 })
  await join(page, username, name)
  return page
}

test('comments and reactions on a post, with activity for the owner', async ({ browser }) => {
  const stamp = Date.now().toString(36)
  const hal = await person(browser, `hal_${stamp}`, 'Hal')
  const ivy = await person(browser, `ivy_${stamp}`, 'Ivy')

  // Hal posts; Ivy connects and Hal accepts.
  const body = `movie night ${stamp}`
  if (!(await hal.getByLabel('Share something').isVisible())) await openProfileComposer(hal)
  await hal.getByLabel('Share something').fill(body)
  await publishAndViewHome(hal)
  await expect(hal.getByTestId('posts')).toContainText(body)
  await expect(hal.getByRole('dialog', { name: 'Create a post' })).not.toBeVisible()
  await hal.goto('/settings')
  const link = (await hal.getByTestId('share-link').textContent())?.trim() ?? ''
  await ivy.goto(link)
  await ivy.getByRole('button', { name: 'Connect' }).click()
  await hal.goto('/connections')
  await expect(hal.getByTestId('requests')).toContainText('Ivy', { timeout: 30_000 })
  await hal.getByRole('button', { name: 'Accept' }).click()
  await expect(ivy.getByTestId('relation')).toHaveText(/You are connected/, { timeout: 30_000 })

  // Ivy reacts and comments on Hal's post from his profile.
  await expect(ivy.getByTestId('posts')).toContainText(body, { timeout: 30_000 })
  const post = ivy.getByTestId('inline-post').first()
  await post.getByTestId('comments-toggle').click()
  await expect(ivy.getByRole('dialog', { name: 'Post details' })).toHaveCount(0)
  await post.getByRole('button', { name: 'React ❤️' }).click()
  await expect(post.getByRole('button', { name: 'React ❤️' })).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 30_000 },
  )
  await expect(post.getByRole('button', { name: 'React ❤️' })).toContainText('1')
  const reply = `yes please ${stamp}`
  await post.getByLabel('Add a comment').fill(reply)
  await post.getByRole('button', { name: 'Reply' }).click()
  await expect(post.getByTestId('comments')).toContainText(reply, { timeout: 30_000 })
  await expect(post.getByTestId('comments-toggle')).toHaveText('1 comment')

  // Hal sees the badge, the activity, the comment and the tally, and reacts too.
  await hal.goto('/home')
  await expect(hal.getByTestId('activity-badge')).toHaveText('2', { timeout: 30_000 })
  const halPost = hal.getByTestId('inline-post').first()
  await halPost.getByTestId('comments-toggle').click()
  await expect(halPost.getByTestId('comments-toggle')).toHaveText('1 comment', { timeout: 30_000 })
  await expect(halPost.getByTestId('comments')).toContainText(reply, { timeout: 30_000 })
  const ivyCommentAuthor = halPost.getByRole('link', { name: 'Ivy', exact: true })
  await expect(ivyCommentAuthor).toHaveAttribute('href', new RegExp(`/u/ivy_${stamp}$`))
  await ivyCommentAuthor.focus()
  await expect(halPost.getByText(`@ivy_${stamp}`, { exact: true })).toBeVisible()
  const ivyComment = halPost.getByTestId('comment').filter({ hasText: reply })
  await ivyComment.getByRole('button', { name: 'React to comment ❤️' }).click()
  await expect(ivyComment.getByRole('button', { name: 'React to comment ❤️' })).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 30_000 },
  )
  await expect(ivyComment.getByRole('button', { name: 'React to comment ❤️' })).toContainText('1')
  await expect(ivyComment.getByRole('button', { name: /^React to comment / })).toHaveCount(1)
  for (const width of [320, 390, 820]) {
    await hal.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    const reactionBounds = await ivyComment.getByTestId('comment-reactions').boundingBox()
    expect(reactionBounds).not.toBeNull()
    expect(reactionBounds!.x).toBeGreaterThanOrEqual(0)
    expect(reactionBounds!.x + reactionBounds!.width).toBeLessThanOrEqual(width)
    expect(await hal.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await hal.screenshot({ path: `/tmp/heard-comment-reactions-${width}.png` })
  }
  await halPost.getByRole('button', { name: 'React ❤️' }).click()
  await expect(halPost.getByRole('button', { name: 'React ❤️' })).toContainText('2', {
    timeout: 30_000,
  })
  await expect(post.getByRole('button', { name: 'React ❤️' })).toContainText('2', {
    timeout: 30_000,
  })

  await hal.getByTestId('activity-link').click()
  await expect(hal.getByTestId('notifications')).toContainText('Ivy commented', { timeout: 30_000 })
  await expect(hal.getByTestId('notifications')).toContainText('Ivy reacted ❤️')
  // Activity interleaves event types by time, rather than pinning old connections above comments.
  await expect(hal.getByTestId('notifications').locator('li').first()).toContainText(
    'Ivy commented',
  )
  const activityRows = await hal.getByTestId('notifications').locator('li').allTextContents()
  expect(activityRows.findIndex((row) => row.includes('Ivy reacted'))).toBeLessThan(
    activityRows.findIndex((row) => row.includes('Ivy connected with you')),
  )
  for (const width of [320, 390, 820, 1180, 1440]) {
    await hal.setViewportSize({ width, height: 900 })
    expect(await hal.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await hal.screenshot({ path: `/tmp/heard-activity-newest-${width}.png` })
  }
  await hal.setViewportSize({ width: 390, height: 844 })
  await hal
    .getByTestId('notifications')
    .getByRole('link')
    .filter({ hasText: 'Ivy commented' })
    .click()
  await expect(hal).toHaveURL(/\/u\/.*[?]event=.*&post=/)
  await expect(hal.getByTestId('inline-post').getByTestId('comments')).toContainText(reply)
  await expect(
    hal.getByTestId('inline-post').getByTestId('comment').filter({ hasText: reply }),
  ).toBeFocused()
  const focusedComment = hal
    .getByTestId('inline-post')
    .getByTestId('comment')
    .filter({ hasText: reply })
  await expect(focusedComment).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(focusedComment.getByRole('button', { name: 'Edit comment' })).toHaveCount(0)

  // Ivy edits her comment inline. Cancel preserves it; saving retains its heart and identity.
  const ownComment = post.getByTestId('comment').first()
  const originalCommentId = await ownComment.getAttribute('id')
  await ownComment.getByRole('button', { name: 'Edit comment' }).click()
  await ownComment.getByRole('textbox', { name: 'Edit comment' }).fill('   ')
  await expect(ownComment.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
  await ownComment.getByRole('button', { name: 'Cancel' }).click()
  await expect(ownComment).toContainText(reply)
  await ownComment.getByRole('button', { name: 'Edit comment' }).click()
  const revisedReply = `Yes please, I'll bring dessert ${stamp}`
  await ownComment.getByRole('textbox', { name: 'Edit comment' }).fill(revisedReply)
  for (const width of [320, 390, 820]) {
    await ivy.setViewportSize({ width, height: 900 })
    await expect(ownComment.getByRole('button', { name: 'Save', exact: true })).toBeVisible()
    expect(await ivy.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await ivy.screenshot({ path: `/tmp/heard-comment-edit-${width}.png` })
  }
  await ownComment.getByRole('button', { name: 'Save', exact: true }).click()
  const editedComment = post.getByTestId('comment').filter({ hasText: revisedReply })
  await expect(editedComment).toContainText('Edited')
  await expect(editedComment).toHaveAttribute('id', originalCommentId!)
  await expect(post.getByTestId('comments-toggle')).toHaveText('1 comment')
  await expect(editedComment.getByRole('button', { name: 'React to comment ❤️' })).toContainText(
    '1',
  )
  await expect(hal.getByTestId('inline-post').getByTestId('comments')).toContainText(revisedReply)
  await ivy.reload()
  const restoredPost = ivy.getByTestId('inline-post').first()
  await restoredPost.getByTestId('comments-toggle').click()
  await expect(restoredPost.getByTestId('comments')).toContainText(revisedReply, {
    timeout: 30_000,
  })
  await expect(restoredPost.getByTestId('comments')).toContainText('Edited')
  for (const width of [1180, 1440]) {
    await ivy.setViewportSize({ width, height: 900 })
    await ivy
      .getByRole('button', { name: 'Open comments', exact: true })
      .first()
      .click({ timeout: 15_000 })
    const panel = ivy.getByRole('dialog', { name: 'Post details' })
    const desktopComment = panel.getByTestId('comment').first()
    await desktopComment.getByRole('button', { name: 'Edit comment' }).click()
    await expect(desktopComment.getByRole('textbox', { name: 'Edit comment' })).toHaveValue(
      revisedReply,
    )
    expect(await ivy.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await ivy.screenshot({ path: `/tmp/heard-comment-edit-${width}.png` })
    await desktopComment.getByRole('textbox', { name: 'Edit comment' }).press('Escape')
    await expect(desktopComment.getByRole('textbox', { name: 'Edit comment' })).toHaveCount(0)
    await expect(panel).toBeVisible()
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
  }
  await ivy.setViewportSize({ width: 390, height: 844 })
  await hal.goto('/home')
  await expect(hal.getByTestId('activity-badge')).toHaveCount(0, { timeout: 30_000 })

  // A selected @ tag links to the profile, appears in Activity and has a Tagged view.
  if (!(await hal.getByLabel('Share something').isVisible())) await openProfileComposer(hal)
  const taggedBody = `This one is for @ivy_${stamp}`
  await hal.getByLabel('Share something').fill(taggedBody)
  const option = hal.getByRole('option').filter({ hasText: 'Ivy' })
  await expect(option).toBeVisible({ timeout: 30_000 })
  await option.click()
  await publishAndViewHome(hal)
  await ivy.goto('/notifications')
  await expect(ivy.getByTestId('notifications')).toContainText('Hal mentioned you', {
    timeout: 30_000,
  })
  await expect(ivy.getByTestId('notifications').locator('li').first()).toContainText(
    'Hal mentioned you',
  )
  await ivy.goto(`/u/ivy_${stamp}`)
  await ivy.getByRole('tab', { name: /Tagged/ }).click()
  await expect(ivy.getByTestId('posts')).toContainText('This one is for Ivy', {
    timeout: 30_000,
  })
  const taggedLink = ivy.getByTestId('post').getByRole('link', { name: 'Ivy', exact: true })
  await expect(taggedLink).toHaveAttribute('href', `/u/ivy_${stamp}`)

  await hal.context().close()
  await ivy.context().close()
})
