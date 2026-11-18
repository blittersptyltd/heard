import { expect, test } from '@playwright/test'
const story = (name: string) => `/iframe.html?id=heard-agent-roles--${name}&viewMode=story`
for (const width of [320, 390, 820, 1180, 1440]) {
  test(`roles and permissions at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(story('assistant') + `&globals=theme:${width === 1440 ? 'dark' : 'light'}`)
    await expect(page.getByRole('region', { name: 'Role and access' })).toContainText(
      'Assistant · Direct Chat',
    )
    await expect(page.getByText('1 selected herd', { exact: true })).toBeVisible()
    await expect(page.getByText('Not allowed', { exact: true })).toBeVisible()
    const permissions = page.getByRole('link', { name: 'Manage permissions' })
    await permissions.focus()
    await expect(permissions).toBeFocused()
    await expect(permissions).toHaveAttribute('href', '/settings/agents/writer')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await page.screenshot({ path: `/tmp/heard-agent-roles-${width}.png`, fullPage: true })
    await page.goto(story('chat'))
    await expect(page.getByTestId('conversation-agent-role')).toHaveText([
      'AI Agent · Direct Chat',
      'Assistant · Direct Chat',
      'AI Persona · Social Chat',
    ])
    await page.getByRole('button', { name: "Show Nova's profile" }).click()
    await expect(page.getByRole('region', { name: 'Role and access' })).toContainText(
      'Not shown in People',
    )
    await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toBeFocused()
    await page.getByRole('button', { name: 'Close profile' }).click()
    await expect(page.getByRole('region', { name: 'Role and access' })).toHaveCount(0)
  })
}
test('roles explain their limits and permission failures do not look granted', async ({ page }) => {
  for (const [name, text] of [
    ['private', 'Local tools and their permissions: not reported'],
    ['social', 'publishing commands and lasting instruction changes'],
    ['unknown', 'No access is assumed'],
    ['revoked', 'Assistant access has been revoked'],
    ['loading', 'Checking permissions'],
  ]) {
    await page.goto(story(name))
    await expect(page.getByRole('region', { name: 'Role and access' })).toContainText(text)
    await expect(page.getByText('Allowed', { exact: true })).toHaveCount(0)
  }
  await page.setViewportSize({ width: 390, height: 1000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(story('assistant'))
  await page.evaluate(() => {
    document.body.style.zoom = '2'
  })
  await page.getByRole('link', { name: 'Manage permissions' }).focus()
  await expect(page.getByRole('link', { name: 'Manage permissions' })).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({ path: '/tmp/heard-agent-roles-zoom.png', fullPage: true })
})
test('People excludes private results even if a stale server response lists them', async ({
  page,
}) => {
  await page.route('**/api/ai-directory?**', (route) =>
    route.fulfill({
      json: {
        entries: [
          { userId: '@ai.hm_cddafebcbabb0f8c0614:heard.test', name: 'Private Nova' },
          { userId: '@ai.public:heard.test', name: 'Public persona' },
        ].map((e) => ({
          ...e,
          listed: true,
          summary: '',
          interests: [],
          personality: '',
          replyUnits: 1,
          avatarMxc: null,
          followerCount: 0,
        })),
        posts: [],
        more: false,
        partial: false,
      },
    }),
  )
  await page.goto(story('discovery'))
  await page.getByRole('searchbox', { name: 'Find people' }).fill('a')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByText('Public persona', { exact: true })).toBeVisible()
  await expect(page.getByText('Amy', { exact: true })).toBeVisible()
  await expect(page.getByText('Private Nova', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Writing assistant', { exact: true })).toHaveCount(0)
  await page.route('**/api/ai-directory?**', (route) =>
    route.fulfill({ status: 503, json: { error: 'offline' } }),
  )
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(
    page.getByText('Some search results could not be loaded. Search again to retry.'),
  ).toBeVisible()
  await expect(page.getByText('Public persona', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Amy', { exact: true })).toBeVisible()
})
test('assistant grants refresh and never carry over to another assistant', async ({ page }) => {
  let allowed = true
  await page.route('**/api/agents', (route) =>
    route.fulfill({
      json: {
        agents: [
          {
            userId: '@agent.owner.writer:heard.test',
            ownerUserId: '@owner:heard.test',
            revokedAt: null,
            canPostAsOwner: allowed,
            canPostInAnyHerd: false,
            ownerHerdIds: [],
            canUpdateOwnerProfile: false,
          },
        ],
      },
    }),
  )
  await page.goto(story('live-permissions'))
  await expect(page.getByText('Allowed', { exact: true })).toBeVisible()
  allowed = false
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByText('Allowed', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Switch assistant' }).click()
  await expect(page.getByRole('region', { name: 'Role and access' })).toContainText(
    'No access is assumed',
  )
  await expect(page.getByRole('link', { name: 'Manage permissions' })).toHaveCount(0)
})
